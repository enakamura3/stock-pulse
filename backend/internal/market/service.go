package market

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"github.com/onigiri/stock-pulse/backend/internal/config"
	"github.com/redis/go-redis/v9"
)

const (
	historyCacheTTL    = 15 * time.Minute
	sectorMissCacheTTL = 6 * time.Hour
)

// FundamentalsDTO representa os indicadores fundamentalistas enriquecidos com múltiplos atuais para exibição por ativo.
type FundamentalsDTO struct {
	Ticker        string  `json:"ticker"`
	EPS           float64 `json:"eps"`
	BookValue     float64 `json:"book_value"`
	DividendYield float64 `json:"dividend_yield"`
	GrahamValue   float64 `json:"graham_value"`
	BazinValue    float64 `json:"bazin_value"`
	PE            float64 `json:"pe"`
	PVP           float64 `json:"pvp"`
	CurrentPrice  float64 `json:"current_price"`
	Currency      string  `json:"currency"`
	Sector        string  `json:"sector,omitempty"`
}

// Service gerencia cotações de ativos agregando cacheamento Redis de alta performance.
type Service struct {
	provider         QuoteProvider
	scraper          FundamentalsScraper
	rdb              *redis.Client
	ttlQuotes        time.Duration
	ttlFundamentals  time.Duration
	ttlExchangeRates time.Duration
}

// NewService cria uma nova instância de Service com TTLs configuráveis.
func NewService(provider QuoteProvider, rdb *redis.Client) *Service {
	return &Service{
		provider:         provider,
		scraper:          NewScraper(),
		rdb:              rdb,
		ttlQuotes:        config.Envs.RedisTTLQuotes,
		ttlFundamentals:  config.Envs.RedisTTLFundamentals,
		ttlExchangeRates: config.Envs.RedisTTLExchangeRates,
	}
}

func populateQuoteSuggestedType(ticker string, q *Quote) {
	q.SuggestedAssetType = asset.DetermineType(ticker, asset.ClassificationInput{
		Name:           q.Name,
		Currency:       q.Currency,
		Exchange:       q.Exchange,
		InstrumentType: q.InstrumentType,
	})
}

// GetQuoteWithCacheStatus retorna os dados de cotação atual e um boolean indicando se o resultado veio do cache (Redis).
func (s *Service) GetQuoteWithCacheStatus(ctx context.Context, ticker string) (*Quote, bool, error) {
	ticker = CleanTicker(ticker)
	if ticker == "" {
		return nil, false, fmt.Errorf("símbolo do ativo inválido")
	}

	key := fmt.Sprintf("quote:%s", ticker)

	// Tenta buscar no Redis (Cache Hit)
	val, err := s.rdb.Get(ctx, key).Result()
	if err == nil && val != "" {
		var cachedQuote Quote
		if err := json.Unmarshal([]byte(val), &cachedQuote); err == nil {
			populateQuoteSuggestedType(ticker, &cachedQuote)
			slog.DebugContext(ctx, "cache hit para ativo", slog.String("ticker", ticker))
			return &cachedQuote, true, nil
		}
	}

	// Se deu erro ou cache miss, busca do provedor externo
	slog.InfoContext(ctx, "cache miss para ativo, consultando provedor", slog.String("ticker", ticker))
	quote, err := s.provider.GetQuote(ctx, ticker)
	if err != nil {
		return nil, false, err
	}

	// Serializa e salva no Redis
	quoteJSON, err := json.Marshal(quote)
	if err == nil {
		err = s.rdb.Set(ctx, key, quoteJSON, s.ttlQuotes).Err()
		if err != nil {
			slog.WarnContext(ctx, "erro ao salvar cache de cotação", slog.String("ticker", ticker), slog.Any("error", err))
		} else {
			slog.DebugContext(ctx, "novo cache salvo com sucesso", slog.String("ticker", ticker))
		}
	}

	populateQuoteSuggestedType(ticker, quote)
	return quote, false, nil
}

// GetQuote faz o wrapper para manter retrocompatibilidade com interfaces existentes.
func (s *Service) GetQuote(ctx context.Context, ticker string) (*Quote, error) {
	q, _, err := s.GetQuoteWithCacheStatus(ctx, ticker)
	return q, err
}

// getExchangeRatesMap fetches the 10y history of BRL=X and returns it as a map[string]float64 (date string "YYYY-MM-DD" -> rate).
// It caches the entire map in Redis for 12 hours.
func (s *Service) getExchangeRatesMap(ctx context.Context) (map[string]float64, error) {
	cacheKey := "fx:BRL=X:10y"
	val, err := s.rdb.Get(ctx, cacheKey).Result()
	if err == nil {
		var rates map[string]float64
		if err := json.Unmarshal([]byte(val), &rates); err == nil {
			return rates, nil
		}
	}

	// Fetch from Yahoo Finance
	url := "https://query2.finance.yahoo.com/v8/finance/chart/BRL=X?interval=1d&range=10y"
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	req.Header.Set("User-Agent", "Mozilla/5.0")

	var resp *http.Response
	if yp, ok := s.provider.(*YahooFinanceProvider); ok {
		resp, err = yp.client.Do(req)
	} else {
		err = fmt.Errorf("not a YahooFinanceProvider")
	}
	// We need to use http.DefaultClient since we can't easily access the unexported client.
	// Actually, just create a temporary client here for simplicity, since it's just an internal helper.
	if err != nil {
		// fallback to generic http
		client := &http.Client{Timeout: 10 * time.Second}
		resp, err = client.Do(req)
		if err != nil {
			return nil, err
		}
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("yahoo finance fx error: %d", resp.StatusCode)
	}

	// Parse Yahoo Finance Chart response manually or use a map
	var data struct {
		Chart struct {
			Result []struct {
				Timestamp  []int64 `json:"timestamp"`
				Indicators struct {
					Quote []struct {
						Close []float64 `json:"close"`
					} `json:"quote"`
				} `json:"indicators"`
			} `json:"result"`
		} `json:"chart"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, err
	}

	rates := make(map[string]float64)
	if len(data.Chart.Result) > 0 {
		res := data.Chart.Result[0]
		if len(res.Indicators.Quote) > 0 {
			closes := res.Indicators.Quote[0].Close
			for i, ts := range res.Timestamp {
				if i < len(closes) && closes[i] > 0 {
					dateStr := time.Unix(ts, 0).Format("2006-01-02")
					rates[dateStr] = closes[i]
				}
			}
		}
	}

	if len(rates) > 0 {
		if cacheData, err := json.Marshal(rates); err == nil {
			s.rdb.Set(ctx, cacheKey, cacheData, s.ttlExchangeRates)
		}
	}

	return rates, nil
}

// GetHistoricalExchangeRate returns the USD to BRL exchange rate for a specific past date.
func (s *Service) GetHistoricalExchangeRate(ctx context.Context, date time.Time) (float64, error) {
	rates, err := s.getExchangeRatesMap(ctx)
	if err != nil {
		return 1.0, err // fallback to generic 1.0
	}

	// Try exactly the date
	dateStr := date.Format("2006-01-02")
	if rate, exists := rates[dateStr]; exists {
		return rate, nil
	}

	// If exact date (e.g. weekend/holiday) is missing, search backwards up to 7 days
	for i := 1; i <= 7; i++ {
		prevDateStr := date.AddDate(0, 0, -i).Format("2006-01-02")
		if rate, exists := rates[prevDateStr]; exists {
			return rate, nil
		}
	}

	return 1.0, fmt.Errorf("rate not found for date %s", dateStr)
}

// SearchAssets repassa a busca diretamente para o autocomplete do provedor.
func (s *Service) SearchAssets(ctx context.Context, query string) ([]SearchResult, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return []SearchResult{}, nil
	}

	// Busca dinâmica no provedor externo
	return s.provider.SearchAssets(ctx, query)
}

// GetFundamentals busca os fundamentos de uma ação com cache vitalício (24h)
func (s *Service) GetFundamentals(ctx context.Context, ticker string) (*Fundamentals, error) {
	ticker = CleanTicker(ticker)
	if ticker == "" {
		return nil, fmt.Errorf("símbolo do ativo inválido")
	}

	key := fmt.Sprintf("fundamentals:v4:%s", ticker)

	// Tenta buscar no Redis (Cache Hit)
	val, err := s.rdb.Get(ctx, key).Result()
	if err == nil && val != "" {
		var cachedFund Fundamentals
		if err := json.Unmarshal([]byte(val), &cachedFund); err == nil {
			return &cachedFund, nil
		}
	}

	// Se deu erro ou cache miss, faz scraping
	slog.InfoContext(ctx, "cache miss fundamentos, executando scraper", slog.String("ticker", ticker))
	fund, err := s.scraper.GetFundamentals(ctx, ticker)
	if err != nil {
		return nil, err
	}

	// Calcula Preço Teto de Bazin se soubermos a cotação.
	// Para não criar deadlock ou chamadas lentas demais, faremos depois.
	// Wait, we can get current price from s.GetQuote(ctx, ticker) to calc Bazin Yield Ceiling
	quote, errQ := s.GetQuote(ctx, ticker)
	if errQ == nil && quote != nil && quote.Price > calculator.FinancialEpsilon {
		fund.BazinValue = calculator.CalculateBazinValue(quote.Price, fund.DividendYield)
	}

	if hasFundamentalData(fund) || fund.Sector != "" {
		fundJSON, err := json.Marshal(fund)
		if err == nil {
			err = s.rdb.Set(ctx, key, fundJSON, s.ttlFundamentals).Err()
			if err != nil {
				slog.WarnContext(ctx, "erro ao salvar cache de fundamentos", slog.String("ticker", ticker), slog.Any("error", err))
			}
		}
	}

	return fund, nil
}

// InvalidateQuoteCache remove do Redis as chaves de cotação e benchmarks para os tickers informados.
// Se tickers estiver vazio ou não fornecido, invalida todas as chaves "quote:*" e "benchmarks:summary:v1".
func (s *Service) InvalidateQuoteCache(ctx context.Context, tickers []string) (int64, error) {
	if len(tickers) == 0 {
		var totalRemoved int64
		// Remove resumo de benchmarks
		if del, err := s.rdb.Del(ctx, "benchmarks:summary:v1").Result(); err == nil {
			totalRemoved += del
		}

		// Escaneia chaves de cotação
		var cursor uint64
		for {
			keys, nextCursor, err := s.rdb.Scan(ctx, cursor, "quote:*", 100).Result()
			if err != nil {
				slog.ErrorContext(ctx, "erro ao escanear chaves de cotações para invalidação", slog.Any("error", err))
				break
			}
			if len(keys) > 0 {
				deleted, err := s.rdb.Del(ctx, keys...).Result()
				if err == nil {
					totalRemoved += deleted
				}
			}
			cursor = nextCursor
			if cursor == 0 {
				break
			}
		}
		return totalRemoved, nil
	}

	var keys []string
	for _, t := range tickers {
		cleaned := CleanTicker(t)
		if cleaned != "" {
			keys = append(keys, fmt.Sprintf("quote:%s", cleaned))
		}
	}
	keys = append(keys, "benchmarks:summary:v1")

	deleted, err := s.rdb.Del(ctx, keys...).Result()
	if err != nil {
		return 0, err
	}
	return deleted, nil
}

// GetHistoricalPrices busca série histórica diária do provedor de mercado.
func (s *Service) GetHistoricalPrices(ctx context.Context, ticker string, rangePeriod string) ([]HistoricalPrice, error) {
	return s.provider.GetHistoricalPrices(ctx, ticker, rangePeriod)
}

// GetHistoricalPricesBetween busca série histórica delimitada por timestamps Unix do provedor de mercado.
func (s *Service) GetHistoricalPricesBetween(ctx context.Context, ticker string, period1, period2 int64) ([]HistoricalPrice, error) {
	return s.provider.GetHistoricalPricesBetween(ctx, ticker, period1, period2)
}

func mapPeriodToYahooRange(period string) string {
	switch strings.ToUpper(strings.TrimSpace(period)) {
	case "1M":
		return "1mo"
	case "3M":
		return "3mo"
	case "6M":
		return "6mo"
	case "1Y", "1A":
		return "1y"
	case "5Y", "5A":
		return "5y"
	case "MAX", "ALL", "MÁX":
		return "10y"
	default:
		return "1y"
	}
}

// GetTickerHistory retorna a série histórica diária de um ticker com cache Redis de 15 minutos.
func (s *Service) GetTickerHistory(ctx context.Context, ticker, period string) ([]HistoricalPrice, error) {
	cleanTicker := CleanTicker(ticker)
	if cleanTicker == "" {
		return nil, fmt.Errorf("símbolo do ativo inválido")
	}

	yahooRange := mapPeriodToYahooRange(period)
	cacheKey := fmt.Sprintf("history:v1:%s:%s", cleanTicker, yahooRange)

	if s.rdb != nil {
		if val, err := s.rdb.Get(ctx, cacheKey).Result(); err == nil && val != "" {
			var cached []HistoricalPrice
			if err := json.Unmarshal([]byte(val), &cached); err == nil {
				if cached == nil {
					return []HistoricalPrice{}, nil
				}
				return cached, nil
			}
		}
	}

	prices, err := s.provider.GetHistoricalPrices(ctx, cleanTicker, yahooRange)
	if err != nil {
		return nil, err
	}
	if prices == nil {
		prices = []HistoricalPrice{}
	}

	if s.rdb != nil && len(prices) > 0 {
		if data, errMarshal := json.Marshal(prices); errMarshal == nil {
			if errSet := s.rdb.Set(ctx, cacheKey, data, historyCacheTTL).Err(); errSet != nil {
				slog.WarnContext(ctx, "erro ao salvar cache de histórico", slog.String("ticker", cleanTicker), slog.Any("error", errSet))
			}
		}
	}

	return prices, nil
}

// GetTickerFundamentals retorna os fundamentos (LPA, VPA, DY, Graham, Bazin) enriquecidos com P/L e P/VP atuais.
func (s *Service) GetTickerFundamentals(ctx context.Context, ticker string) (*FundamentalsDTO, error) {
	cleanTicker := CleanTicker(ticker)
	if cleanTicker == "" {
		return nil, fmt.Errorf("símbolo do ativo inválido")
	}

	fund, err := s.GetFundamentals(ctx, cleanTicker)
	if err != nil {
		return nil, err
	}

	resolvedTicker := CleanTicker(fund.Ticker)
	if resolvedTicker == "" {
		resolvedTicker = cleanTicker
	}

	currency := "USD"
	if IsB3Ticker(resolvedTicker) {
		currency = "BRL"
	}

	var currentPrice float64
	if quote, errQ := s.GetQuote(ctx, cleanTicker); errQ == nil && quote != nil {
		currentPrice = quote.Price
		if quote.Currency != "" {
			currency = quote.Currency
		}
	}

	var pvp, pe float64
	if currentPrice > calculator.FinancialEpsilon {
		pvp, pe = calculator.CalculateValuationRatios(currentPrice, fund.BookValue, fund.EPS)
	}

	bazinValue := fund.BazinValue
	if bazinValue <= calculator.FinancialEpsilon && currentPrice > calculator.FinancialEpsilon {
		bazinValue = calculator.CalculateBazinValue(currentPrice, fund.DividendYield)
	}

	return &FundamentalsDTO{
		Ticker:        resolvedTicker,
		EPS:           fund.EPS,
		BookValue:     fund.BookValue,
		DividendYield: fund.DividendYield,
		GrahamValue:   fund.GrahamValue,
		BazinValue:    bazinValue,
		PE:            pe,
		PVP:           pvp,
		CurrentPrice:  currentPrice,
		Currency:      currency,
		Sector:        NormalizeSector(fund.Sector),
	}, nil
}

// ResolveAssetSector identifica e normaliza o setor/segmento econômico real de um ativo,
// respeitando o cache negativo Redis para evitar consultas externas repetidas.
func (s *Service) ResolveAssetSector(ctx context.Context, ticker, assetType string) (string, error) {
	return s.resolveAssetSector(ctx, ticker, "", assetType, false)
}

// RefreshAssetSector reavalia o setor/segmento de um ativo ignorando o cache negativo Redis,
// ideal para execução periódica no DailyWorker (incluindo classificação de ETFs e criptoativos).
func (s *Service) RefreshAssetSector(ctx context.Context, ticker, name, assetType string) (string, error) {
	return s.resolveAssetSector(ctx, ticker, name, assetType, true)
}

// ClassifyAsset orquestra metadados do Quote, descoberta dinâmica na B3 (código 11)
// e resolução de setor para devolver o ativo classificado pelas regras puras de domínio.
func (s *Service) ClassifyAsset(ctx context.Context, current asset.Asset, quote *Quote) (asset.Asset, error) {
	in := asset.ClassificationInput{
		Name:     current.Name,
		Currency: current.Currency,
	}
	if quote != nil {
		if qn := strings.TrimSpace(quote.Name); qn != "" && (strings.TrimSpace(in.Name) == "" || len(qn) > len(strings.TrimSpace(in.Name))) {
			in.Name = qn
		}
		if qc := strings.TrimSpace(quote.Currency); qc != "" {
			in.Currency = qc
		}
		in.Exchange = quote.Exchange
		in.InstrumentType = quote.InstrumentType
	}

	suffix, isB3 := asset.B3NumericSuffix(current.Ticker)
	upperInstr := strings.ToUpper(strings.TrimSpace(in.InstrumentType))
	if isB3 && suffix == 11 && upperInstr != "ETF" && upperInstr != "MUTUALFUND" {
		if cs, ok := s.scraper.(B3CategoryScraper); ok {
			if cat, sec, err := cs.DetectB3Category(ctx, current.Ticker); err == nil && cat != "" {
				in.ExternalCategory = cat
				in.ExternalSector = sec
			}
		}
	}

	classified := current
	classified.Classify(in)

	if classified.AssetType != asset.TypeCrypto && classified.AssetType != asset.TypeETFBR && classified.AssetType != asset.TypeETFUS && in.ExternalSector == "" {
		if sec, err := s.RefreshAssetSector(ctx, classified.Ticker, in.Name, classified.AssetType); err == nil && sec != "" {
			classified.Sector = sec
		}
	}

	return classified, nil
}

func (s *Service) resolveAssetSector(ctx context.Context, ticker, name, assetType string, bypassMissCache bool) (string, error) {
	clean := CleanTicker(ticker)
	if clean == "" {
		return "", nil
	}

	upperType := strings.ToUpper(strings.TrimSpace(assetType))
	switch upperType {
	case "TREASURY", "FIXED_INCOME", "CURRENCY":
		return "", nil
	case "CRYPTO":
		return "Cripto", nil
	case "ETF_BR", "ETF_US":
		if strings.TrimSpace(name) == "" {
			return "", nil
		}
		return ClassifyETFSector(name), nil
	}

	missKey := fmt.Sprintf("sector:miss:v1:%s", clean)
	if !bypassMissCache && s.rdb != nil {
		if val, err := s.rdb.Get(ctx, missKey).Result(); err == nil && val != "" {
			return "", nil
		}
	}

	sector, err := s.resolveAssetSectorUncached(ctx, clean, upperType)
	if s.rdb != nil {
		if sector == "" {
			_ = s.rdb.Set(ctx, missKey, "1", sectorMissCacheTTL).Err()
		} else if bypassMissCache {
			_ = s.rdb.Del(ctx, missKey).Err()
		}
	}
	return sector, err
}

func (s *Service) resolveAssetSectorUncached(ctx context.Context, clean, upperType string) (string, error) {
	switch upperType {
	case "FII", "FIAGRO":
		if fs, ok := s.scraper.(FIISectorScraper); ok {
			if sector, err := fs.FetchFIISector(ctx, clean); err == nil && sector != "" {
				return sector, nil
			}
		}
		if upperType == "FIAGRO" {
			return "Fiagro", nil
		}
		return "", nil
	}

	canonicalTarget := CanonicalTickerKey(clean)
	if results, err := s.provider.SearchAssets(ctx, clean); err == nil {
		for _, r := range results {
			if CanonicalTickerKey(r.Ticker) == canonicalTarget && strings.TrimSpace(r.Sector) != "" {
				return NormalizeSector(r.Sector), nil
			}
		}
	}

	var lastErr error
	if fund, err := s.GetFundamentals(ctx, clean); err == nil {
		if sec := NormalizeSector(fund.Sector); sec != "" {
			return sec, nil
		}
	} else {
		lastErr = err
	}

	if (upperType == "BDR" || upperType == "STOCK_BR") && s.scraper != nil {
		if es, ok := s.scraper.(EquitySectorScraper); ok {
			if sec, err := es.FetchEquitySector(ctx, clean, upperType); err == nil && sec != "" {
				return sec, nil
			}
		}
	}

	return "", lastErr
}


