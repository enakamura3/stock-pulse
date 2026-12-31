package portfolio

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"github.com/onigiri/stock-pulse/backend/internal/database"
	"github.com/onigiri/stock-pulse/backend/internal/dividend"
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/onigiri/stock-pulse/backend/internal/history"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/redis/go-redis/v9"
)

// determineAssetType define a categoria oficial do ativo no banco
func determineAssetType(ticker, name, currency string) string {
	return asset.DetermineType(ticker, asset.ClassificationInput{
		Name:     name,
		Currency: currency,
	})
}

// PortfolioRepository define as operações de banco necessárias para o portfólio.
type PortfolioRepository interface {
	CreatePortfolio(ctx context.Context, userID, name, baseCurrency string) (*Portfolio, error)
	GetPortfoliosByUserID(ctx context.Context, userID string) ([]Portfolio, error)
	GetPortfolioByID(ctx context.Context, portfolioID, userID string) (*Portfolio, error)
	SetDefaultPortfolio(ctx context.Context, portfolioID, userID string) error
	DeletePortfolio(ctx context.Context, id, userID string) error
	CreateTransaction(ctx context.Context, tx *Transaction) (*Transaction, error)
	UpdateTransaction(ctx context.Context, tx Transaction) error
	GetTransactionsByPortfolioID(ctx context.Context, portfolioID, userID string) ([]Transaction, error)
	DeleteTransaction(ctx context.Context, txID, portfolioID, userID string) error
	SaveDailyPrices(ctx context.Context, assetID string, prices []DailyPrice) error
	GetDailyPrices(ctx context.Context, assetID string, startDate, endDate time.Time) ([]DailyPrice, error)
	GetDailyPricesBatch(ctx context.Context, assetIDs []string, startDate, endDate time.Time) ([]DailyPrice, error)
	GetAssetByTicker(ctx context.Context, ticker string) (string, error)
	GetAssetAndCurrencyByTicker(ctx context.Context, ticker string) (string, string, error)
	GetAssetMetadataByTicker(ctx context.Context, ticker string) (*AssetMetadata, error)
	UpdateAssetType(ctx context.Context, assetID, assetType string) error
	UpdateAssetSector(ctx context.Context, assetID, sector string) error
	CreateAsset(ctx context.Context, ticker, name, assetType, currency string) (string, error)
	GetAllAssets(ctx context.Context) ([]AssetCompact, error)
	GetAllAssetsMetadata(ctx context.Context) ([]AssetMetadata, error)
	UpsertAssetEvent(ctx context.Context, event AssetEvent) error
	GetAssetEvents(ctx context.Context, assetID string) ([]AssetEvent, error)
	GetAssetEventsByDate(ctx context.Context, assetID string, exDate time.Time) ([]AssetEvent, error)
	UpdateAssetEventValueByID(ctx context.Context, eventID, newType string, newGross, newNet float64, newPayment time.Time) error
	GetExchangeRateByDate(ctx context.Context, currencyPairTicker string, date time.Time) (float64, error)
	GetOldestPriceDate(ctx context.Context, assetID string) (time.Time, error)
	GetTelegramLinkedPortfolios(ctx context.Context) ([]LinkedPortfolio, error)
}

// LinkedPortfolio representa uma carteira de um usuário que vinculou sua conta ao Telegram.
type LinkedPortfolio struct {
	PortfolioID    string `json:"portfolio_id"`
	PortfolioName  string `json:"portfolio_name"`
	UserID         string `json:"user_id"`
	UserName       string `json:"user_name"`
	TelegramChatID int64  `json:"telegram_chat_id"`
}

// SectorResolver define contrato opcional para resolução normalizada de setor/segmento econômico.
type SectorResolver interface {
	ResolveAssetSector(ctx context.Context, ticker, assetType string) (string, error)
}

// MarketService define as operações de mercado suportadas.
type MarketService interface {
	GetQuote(ctx context.Context, ticker string) (*market.Quote, error)
	GetFundamentals(ctx context.Context, ticker string) (*market.Fundamentals, error)
	GetHistoricalExchangeRate(ctx context.Context, date time.Time) (float64, error)
	GetHistoricalPrices(ctx context.Context, ticker string, rangePeriod string) ([]market.HistoricalPrice, error)
	GetHistoricalPricesBetween(ctx context.Context, ticker string, period1, period2 int64) ([]market.HistoricalPrice, error)
}

// DividendProvider define o contrato para buscar proventos validados e deduplicados do pacote dividend.
type DividendProvider interface {
	GetDividends(ctx context.Context, ticker string, assetType string) ([]dividend.Event, error)
}

// Service gerencia as regras de negócio de carteiras, transações e histórico.
type Service struct {
	repo             PortfolioRepository
	marketService    MarketService
	marketProvider   market.QuoteProvider
	fiService        fixedincome.Service
	uow              database.UnitOfWork
	dividendProvider DividendProvider
	rdb              redis.Cmdable
	i10BaseURL       string
	yahooBaseURL     string
	i10HTTPClient    *http.Client
}

// NewService cria uma nova instância de Service.
func NewService(repo PortfolioRepository, marketService MarketService, marketProvider market.QuoteProvider, fiService fixedincome.Service, uow database.UnitOfWork) *Service {
	return &Service{
		repo:           repo,
		marketService:  marketService,
		marketProvider: marketProvider,
		fiService:      fiService,
		uow:            uow,
	}
}

// WithDividendProvider injeta o provedor de proventos para consultas sob demanda de ativos fora da carteira.
func (s *Service) WithDividendProvider(dp DividendProvider) *Service {
	s.dividendProvider = dp
	return s
}

// WithCache injeta o cliente Redis para cache de premissas macro históricas.
func (s *Service) WithCache(rdb redis.Cmdable) *Service {
	s.rdb = rdb
	return s
}

func (s *Service) GetFixedIncomeService() fixedincome.Service {
	return s.fiService
}

// CreatePortfolio cria uma nova carteira de investimentos para o usuário.
func (s *Service) CreatePortfolio(ctx context.Context, userID, name, baseCurrency string) (*Portfolio, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, errors.New("o nome da carteira não pode ser vazio")
	}
	baseCurrency = strings.ToUpper(strings.TrimSpace(baseCurrency))
	if baseCurrency == "" {
		baseCurrency = "BRL"
	}
	return s.repo.CreatePortfolio(ctx, userID, name, baseCurrency)
}

// SetDefaultPortfolio define uma carteira como padrão para o usuário.
func (s *Service) SetDefaultPortfolio(ctx context.Context, portfolioID, userID string) error {
	if portfolioID == "" || userID == "" {
		return errors.New("IDs inválidos")
	}
	return s.uow.Do(ctx, func(txCtx context.Context) error {
		return s.repo.SetDefaultPortfolio(txCtx, portfolioID, userID)
	})
}

// GetPortfolios lista os portfólios do usuário (cria "Principal" padrão se vazio).
func (s *Service) GetPortfolios(ctx context.Context, userID string) ([]Portfolio, error) {
	lists, err := s.repo.GetPortfoliosByUserID(ctx, userID)
	if err != nil {
		return nil, err
	}

	// UX Onboarding: Cria portfólio "Principal" se o usuário acabou de criar a conta
	if len(lists) == 0 {
		slog.InfoContext(ctx, "usuário não possui carteiras, criando padrão 'Principal'", slog.String("user_id", userID))
		p, err := s.repo.CreatePortfolio(ctx, userID, "Principal", "BRL")
		if err != nil {
			return nil, fmt.Errorf("falha ao criar portfólio de onboarding: %w", err)
		}
		lists = append(lists, *p)
	} else {
		hasDefault := false
		for _, p := range lists {
			if p.IsDefault {
				hasDefault = true
				break
			}
		}
		if !hasDefault {
			_ = s.SetDefaultPortfolio(ctx, lists[0].ID, userID)
			lists[0].IsDefault = true
		}
	}

	return lists, nil
}

// CalculatedDividend representa o dividendo calculado para o usuário.
type CalculatedDividend struct {
	AssetID        string    `json:"asset_id"`
	Ticker         string    `json:"ticker"`
	CumDate        time.Time `json:"cum_date"`
	PaymentDate    time.Time `json:"payment_date"`
	GrossAmount    float64   `json:"gross_amount"`
	NetAmount      float64   `json:"net_amount"`
	Currency       string    `json:"currency"`
	OriginalGross  float64   `json:"original_gross_amount,omitempty"`
	OriginalNet    float64   `json:"original_net_amount,omitempty"`
	Type           string    `json:"type"`
	Quantity       float64   `json:"quantity"`
	PerShareAmount float64   `json:"per_share_amount"`
	AssetType      string    `json:"asset_type"`
	AssetName      string    `json:"asset_name"`
}



// GetPortfolioDetails calcula o consolidado da carteira (posições ativas, custo e lucro médio).
func (s *Service) GetPortfolioDetails(ctx context.Context, portfolioID, userID string) (*Portfolio, []Position, error) {
	// Anti-IDOR: Valida se a carteira pertence ao usuário logado
	p, err := s.repo.GetPortfolioByID(ctx, portfolioID, userID)
	if err != nil {
		return nil, nil, errors.New("carteira não encontrada ou acesso não autorizado")
	}

	// Recupera todas as transações
	txs, err := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	if err != nil {
		return nil, nil, fmt.Errorf("erro ao carregar transações da carteira: %w", err)
	}

	// Ordena transações cronologicamente (mais antiga para mais recente) para calcular preço médio
	sort.Slice(txs, func(i, j int) bool {
		if txs[i].ExecutedAt.Equal(txs[j].ExecutedAt) {
			return txs[i].CreatedAt.Before(txs[j].CreatedAt)
		}
		return txs[i].ExecutedAt.Before(txs[j].ExecutedAt)
	})

	// Agrupa e calcula as posições
	posMap := make(map[string]*Position)
	for _, tx := range txs {
		pos, ok := posMap[tx.AssetID]
		if !ok {
			pos = &Position{
				AssetID:  tx.AssetID,
				Ticker:   tx.Ticker,
				Name:     tx.AssetName,
				Type:     tx.AssetType,
				Sector:   tx.AssetSector,
				Currency: tx.Currency,
			}
			posMap[tx.AssetID] = pos
		}

		pos.Quantity, pos.TotalCost, pos.AveragePrice = calculator.UpdatePositionOnTransaction(
			pos.Quantity, pos.TotalCost, pos.AveragePrice,
			tx.Type, tx.Quantity, tx.UnitPrice, tx.ExchangeRate, tx.Fee,
		)
	}

	// Filtra apenas posições ativas (quantidade > 0)
	var activePositions []Position
	var wg sync.WaitGroup
	var mu sync.Mutex

	for _, pos := range posMap {
		if pos.Quantity > calculator.FinancialEpsilon {
			wg.Add(1)
			go func(pos *Position) {
				defer wg.Done()

				// Injeta cotações em tempo real e calcula rentabilidade
				quote, err := s.marketService.GetQuote(ctx, pos.Ticker)
				if err != nil {
					slog.WarnContext(ctx, "erro ao recuperar cotação atual para ativo", slog.String("ticker", pos.Ticker), slog.Any("error", err))
					mu.Lock()
					activePositions = append(activePositions, *pos)
					mu.Unlock()
					return
				}

				// Conversão cambial em tempo real (se ativo for USD e carteira for BRL)
				rate := 1.0
				if pos.Currency != p.BaseCurrency {
					rate = s.getCurrencyRate(ctx, pos.Currency, p.BaseCurrency)
				}
				pos.FxRateToBRL = rate

				pos.CurrentPrice = quote.Price
				pos.DailyChange = quote.Change
				pos.DailyChangePercent = quote.ChangePercent
				pos.PreviousClose = quote.PreviousClose
				pos.OpenPrice = quote.Open
				pos.Volume = quote.Volume
				pos.CurrentValue, pos.ProfitLoss, pos.ReturnPercent = calculator.CalculatePositionMetrics(
					pos.Quantity, quote.Price, pos.TotalCost, rate,
				)

				// Injeta fundamentos (Graham, Bazin, P/VP, P/L)
				var fundSector string
				if f, errF := s.marketService.GetFundamentals(ctx, pos.Ticker); errF == nil && f != nil {
					pos.GrahamValue = f.GrahamValue
					pos.BazinValue = f.BazinValue
					pos.DividendYield = f.DividendYield
					if pos.BazinValue <= calculator.FinancialEpsilon && pos.CurrentPrice > calculator.FinancialEpsilon {
						pos.BazinValue = calculator.CalculateBazinValue(pos.CurrentPrice, pos.DividendYield)
					}
					pos.PVP, pos.PE = calculator.CalculateValuationRatios(pos.CurrentPrice, f.BookValue, f.EPS)
					fundSector = market.NormalizeSector(f.Sector)
				}

				// Auto-enriquecimento persistente de setor apenas quando ainda vazio no banco
				if pos.Sector == "" {
					resolvedSector := ""
					if sr, ok := s.marketService.(SectorResolver); ok {
						if sec, errS := sr.ResolveAssetSector(ctx, pos.Ticker, pos.Type); errS == nil && sec != "" {
							resolvedSector = sec
						}
					}
					if resolvedSector == "" && fundSector != "" && pos.Type != "FII" && pos.Type != "FIAGRO" {
						resolvedSector = fundSector
					}
					if resolvedSector != "" {
						pos.Sector = resolvedSector
						if errU := s.repo.UpdateAssetSector(ctx, pos.AssetID, resolvedSector); errU != nil {
							slog.WarnContext(ctx, "erro ao persistir setor do ativo", slog.String("ticker", pos.Ticker), slog.Any("error", errU))
						}
					}
				}

				mu.Lock()
				activePositions = append(activePositions, *pos)
				mu.Unlock()
			}(pos)
		}
	}
	wg.Wait()

	// Re-ordena as posições por Ticker alfabético para exibição elegante
	sort.Slice(activePositions, func(i, j int) bool {
		return activePositions[i].Ticker < activePositions[j].Ticker
	})

	return p, activePositions, nil
}

// ConversionRequest representa os parâmetros para registrar uma conversão/incorporação societária entre dois ativos.
type ConversionRequest struct {
	SourceTicker       string
	SourceQuantity     float64
	SourceUnitPrice    float64
	TargetTicker       string
	TargetAssetType    string
	TargetQuantity     float64
	TargetUnitPrice    float64
	TargetExchangeRate float64
	ExecutedAt         time.Time
}

// ConversionResult retorna as duas transações (saída e entrada) geradas atomicamente pela conversão.
type ConversionResult struct {
	ConversionOut *Transaction `json:"conversion_out"`
	ConversionIn  *Transaction `json:"conversion_in"`
}

func (s *Service) resolveOrCreateAsset(ctx context.Context, ticker, requestedAssetType string) (string, string, error) {
	meta, err := s.repo.GetAssetMetadataByTicker(ctx, ticker)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", "", fmt.Errorf("erro ao consultar ativo no banco: %w", err)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		slog.InfoContext(ctx, "ativo não existe na base, importando", slog.String("ticker", ticker))
		quote, err := s.marketProvider.GetQuote(ctx, ticker)
		if err != nil {
			return "", "", fmt.Errorf("ativo '%s' não encontrado no mercado: %w", ticker, err)
		}

		assetType := strings.ToUpper(strings.TrimSpace(requestedAssetType))
		if assetType == "" {
			assetType = asset.DetermineType(ticker, asset.ClassificationInput{
				Name:           quote.Name,
				Currency:       quote.Currency,
				Exchange:       quote.Exchange,
				InstrumentType: quote.InstrumentType,
			})
		}

		assetID, err := s.repo.CreateAsset(ctx, ticker, quote.Name, assetType, quote.Currency)
		if err != nil {
			return "", "", fmt.Errorf("erro ao registrar ativo localmente: %w", err)
		}
		return assetID, quote.Currency, nil
	}
	return meta.ID, meta.Currency, nil
}

func (s *Service) triggerAssetBackfillAsync(assetID, ticker, currency, baseCurrency string, executedAt time.Time) {
	go func(id, tkr, curr, base string, execAt time.Time) {
		bgCtx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()

		existing, err := s.repo.GetDailyPrices(bgCtx, id, time.Now().AddDate(0, 0, -7), time.Now())
		if err == nil && len(existing) > 0 {
			slog.InfoContext(bgCtx, "ativo já possui histórico recente", slog.String("ticker", tkr))

			oldestDate, err := s.repo.GetOldestPriceDate(bgCtx, id)
			if err == nil && !oldestDate.IsZero() && execAt.Before(oldestDate) {
				slog.InfoContext(bgCtx, "transação antiga detectada, disparando BackfillGap", slog.String("ticker", tkr), slog.String("oldest_date", oldestDate.Format("2006-01-02")))
				if err := s.BackfillGap(bgCtx, tkr, execAt); err != nil {
					slog.ErrorContext(bgCtx, "falha ao rodar BackfillGap", slog.String("ticker", tkr), slog.Any("error", err))
				}
			}
		} else {
			slog.InfoContext(bgCtx, "iniciando preenchimento histórico máximo para ativo", slog.String("ticker", tkr))
			if err := s.BackfillHistoricalPrices(bgCtx, id, tkr); err != nil {
				slog.ErrorContext(bgCtx, "falha ao rodar backfill histórico", slog.String("ticker", tkr), slog.Any("error", err))
			}
		}

		if curr == "USD" && base == "BRL" {
			usdBrlID, err := s.repo.GetAssetByTicker(bgCtx, "USDBRL=X")
			if err != nil {
				usdBrlID, err = s.repo.CreateAsset(bgCtx, "USDBRL=X", "USD/BRL Currency Pair", "CURRENCY", "BRL")
			}
			if err == nil {
				slog.InfoContext(bgCtx, "iniciando preenchimento cambial de USDBRL=X para carteira BRL")
				if err := s.BackfillHistoricalPrices(bgCtx, usdBrlID, "USDBRL=X"); err != nil {
					slog.ErrorContext(bgCtx, "falha ao rodar backfill histórico de USDBRL=X", slog.Any("error", err))
				}
			}
		}
	}(assetID, ticker, currency, baseCurrency, executedAt)
}

// AddTransaction registra uma nova transação, importando o ativo e disparando backfill se necessário.
func (s *Service) AddTransaction(ctx context.Context, userID string, tx *Transaction) (*Transaction, error) {
	// Anti-IDOR: Valida se a carteira pertence ao usuário logado
	p, err := s.repo.GetPortfolioByID(ctx, tx.PortfolioID, userID)
	if err != nil {
		return nil, errors.New("carteira não encontrada ou acesso não autorizado")
	}

	tx.Ticker = market.CleanTicker(tx.Ticker)
	if tx.Ticker == "" {
		return nil, errors.New("ticker do ativo inválido")
	}

	// Busca ou cria o ativo na base local
	assetID, currency, err := s.resolveOrCreateAsset(ctx, tx.Ticker, tx.AssetType)
	if err != nil {
		return nil, err
	}

	tx.AssetID = assetID

	// Correção Cambial: Se a taxa não foi fornecida, busca automaticamente
	tx.ExchangeRate = s.resolveTransactionExchangeRate(ctx, currency, p.BaseCurrency, tx.ExecutedAt, tx.ExchangeRate)

	if tx.Type == "SELL" || tx.Type == "CONVERSION_OUT" {
		if err := s.validateSellQuantity(ctx, userID, tx.PortfolioID, tx.AssetID, tx.Ticker, "", tx.Quantity, tx.ExecutedAt); err != nil {
			return nil, err
		}
		tx.TotalCost = (tx.Quantity * tx.UnitPrice) - tx.Fee
	} else {
		tx.TotalCost = (tx.Quantity * tx.UnitPrice) + tx.Fee
	}
	savedTx, err := s.repo.CreateTransaction(ctx, tx)
	if err != nil {
		return nil, err
	}

	// Dispara o Auto-Backfill de forma assíncrona (Goroutine controlada)
	s.triggerAssetBackfillAsync(assetID, tx.Ticker, currency, p.BaseCurrency, tx.ExecutedAt)

	return savedTx, nil
}

// ConvertAsset executa atomicamente a baixa por conversão do ativo de origem (CONVERSION_OUT) e a entrada no ativo de destino (CONVERSION_IN).
func (s *Service) ConvertAsset(ctx context.Context, userID, portfolioID string, req ConversionRequest) (*ConversionResult, error) {
	p, err := s.repo.GetPortfolioByID(ctx, portfolioID, userID)
	if err != nil {
		return nil, errors.New("carteira não encontrada ou acesso não autorizado")
	}

	sourceTicker := market.CleanTicker(req.SourceTicker)
	targetTicker := market.CleanTicker(req.TargetTicker)
	if sourceTicker == "" || targetTicker == "" {
		return nil, errors.New("tickers de origem e destino são obrigatórios")
	}
	if sourceTicker == targetTicker {
		return nil, errors.New("ativo de origem e destino devem ser diferentes")
	}
	if req.SourceQuantity <= calculator.FinancialEpsilon || req.TargetQuantity <= calculator.FinancialEpsilon || req.TargetUnitPrice <= calculator.FinancialEpsilon {
		return nil, errors.New("quantidades e preço de aquisição do ativo de destino devem ser maiores que zero")
	}

	sourceMeta, err := s.repo.GetAssetMetadataByTicker(ctx, sourceTicker)
	if err != nil {
		return nil, fmt.Errorf("ativo de origem '%s' não encontrado na base", sourceTicker)
	}

	txs, err := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	if err != nil {
		return nil, fmt.Errorf("erro ao consultar transações da carteira: %w", err)
	}

	if err := validateSellQuantityFromTxs(txs, sourceMeta.ID, sourceTicker, "", req.SourceQuantity, req.ExecutedAt); err != nil {
		return nil, err
	}

	sourceUnitPrice := req.SourceUnitPrice
	if sourceUnitPrice <= calculator.FinancialEpsilon {
		sourceUnitPrice = calculateAveragePriceFromTxs(txs, sourceMeta.ID, sourceTicker, req.ExecutedAt)
	}

	targetAssetID, targetCurrency, err := s.resolveOrCreateAsset(ctx, targetTicker, req.TargetAssetType)
	if err != nil {
		return nil, err
	}
	if targetAssetID == sourceMeta.ID {
		return nil, errors.New("ativo de origem e destino devem ser diferentes")
	}

	sourceRate := s.resolveTransactionExchangeRate(ctx, sourceMeta.Currency, p.BaseCurrency, req.ExecutedAt, 0)
	targetRate := s.resolveTransactionExchangeRate(ctx, targetCurrency, p.BaseCurrency, req.ExecutedAt, req.TargetExchangeRate)

	outTx := &Transaction{
		PortfolioID:  portfolioID,
		AssetID:      sourceMeta.ID,
		Ticker:       sourceTicker,
		Type:         "CONVERSION_OUT",
		Quantity:     req.SourceQuantity,
		UnitPrice:    sourceUnitPrice,
		TotalCost:    req.SourceQuantity * sourceUnitPrice,
		Fee:          0,
		ExchangeRate: sourceRate,
		ExecutedAt:   req.ExecutedAt,
	}

	inTx := &Transaction{
		PortfolioID:  portfolioID,
		AssetID:      targetAssetID,
		Ticker:       targetTicker,
		AssetType:    req.TargetAssetType,
		Type:         "CONVERSION_IN",
		Quantity:     req.TargetQuantity,
		UnitPrice:    req.TargetUnitPrice,
		TotalCost:    req.TargetQuantity * req.TargetUnitPrice,
		Fee:          0,
		ExchangeRate: targetRate,
		ExecutedAt:   req.ExecutedAt,
	}

	var savedOut, savedIn *Transaction
	err = s.uow.Do(ctx, func(txCtx context.Context) error {
		var txErr error
		savedOut, txErr = s.repo.CreateTransaction(txCtx, outTx)
		if txErr != nil {
			return fmt.Errorf("erro ao registrar saída da conversão: %w", txErr)
		}
		savedIn, txErr = s.repo.CreateTransaction(txCtx, inTx)
		if txErr != nil {
			return fmt.Errorf("erro ao registrar entrada da conversão: %w", txErr)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	s.triggerAssetBackfillAsync(targetAssetID, targetTicker, targetCurrency, p.BaseCurrency, req.ExecutedAt)

	return &ConversionResult{
		ConversionOut: savedOut,
		ConversionIn:  savedIn,
	}, nil
}

// DeleteTransaction apaga uma transação da carteira.
func (s *Service) DeleteTransaction(ctx context.Context, txID, portfolioID, userID string) error {
	return s.repo.DeleteTransaction(ctx, txID, portfolioID, userID)
}

func (s *Service) GetPortfolioTransactions(ctx context.Context, portfolioID, userID string) ([]Transaction, error) {
	return s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
}

// DeletePortfolio remove a carteira do banco de dados.
func (s *Service) DeletePortfolio(ctx context.Context, id, userID string) error {
	return s.uow.Do(ctx, func(txCtx context.Context) error {
		return s.repo.DeletePortfolio(txCtx, id, userID)
	})
}

// PerformancePoint representa o saldo consolidado de um portfólio em uma data histórica com retornos e benchmarks.
type PerformancePoint struct {
	Date             string  `json:"date"`
	Value            float64 `json:"value"`
	TotalInvested    float64 `json:"total_invested"`
	ReturnPct        float64 `json:"return_pct"`
	CdiReturnPct     float64 `json:"cdi_return_pct"`
	IpcaReturnPct    float64 `json:"ipca_return_pct"`
	IfixReturnPct    float64 `json:"ifix_return_pct"`
	IbovReturnPct    float64 `json:"ibov_return_pct"`
	Sp500ReturnPct   float64 `json:"sp500_return_pct"`
	Sp500TrReturnPct float64 `json:"sp500_tr_return_pct,omitempty"`
	IdivReturnPct    float64 `json:"idiv_return_pct,omitempty"`
	UsdReturnPct     float64 `json:"usd_return_pct,omitempty"`
}



// BackfillHistoricalPrices busca e persiste até 10 anos de histórico diário do ativo via MarketService.
func (s *Service) BackfillHistoricalPrices(ctx context.Context, assetID, ticker string) error {
	ticker = market.CleanTicker(ticker)
	historicalPrices, err := s.marketService.GetHistoricalPrices(ctx, ticker, "10y")
	if err != nil {
		return err
	}

	var prices []DailyPrice
	for _, hp := range historicalPrices {
		prices = append(prices, DailyPrice{
			AssetID:    assetID,
			PriceDate:  hp.Date,
			ClosePrice: hp.Close,
		})
	}

	if len(prices) > 0 {
		err = s.repo.SaveDailyPrices(ctx, assetID, prices)
		if err != nil {
			return fmt.Errorf("falha ao gravar histórico no banco: %w", err)
		}
		slog.InfoContext(ctx, "preços históricos sincronizados", slog.Int("count", len(prices)), slog.String("ticker", ticker))
	}

	return nil
}

func (s *Service) getCurrencyRate(ctx context.Context, fromCurrency, toCurrency string) float64 {
	if fromCurrency == toCurrency {
		return 1.0
	}
	ticker := fmt.Sprintf("%s%s=X", fromCurrency, toCurrency)
	quote, err := s.marketService.GetQuote(ctx, ticker)
	if err == nil && quote.Price > 0 {
		return quote.Price
	}

	if fromCurrency == "USD" && toCurrency == "BRL" {
		quote, err = s.marketService.GetQuote(ctx, "USDBRL=X")
		if err == nil && quote.Price > 0 {
			return quote.Price
		}
		if s.repo != nil {
			if rate, err := s.repo.GetExchangeRateByDate(ctx, "USDBRL=X", time.Now()); err == nil && rate > calculator.FinancialEpsilon {
				return rate
			}
		}
		return 5.20 // Fallback seguro e condizente com a média histórica recente
	}
	return 1.0
}

// resolveTransactionExchangeRate resolve a taxa de câmbio histórica para uma transação se não informada pelo usuário.
func (s *Service) resolveTransactionExchangeRate(ctx context.Context, currency, baseCurrency string, executedAt time.Time, existingRate float64) float64 {
	if existingRate > calculator.FinancialEpsilon {
		return existingRate
	}

	if currency == baseCurrency || currency == "" || baseCurrency == "" {
		return 1.0
	}

	currencyPair := fmt.Sprintf("%s%s=X", currency, baseCurrency)
	slog.InfoContext(ctx, "buscando câmbio histórico no banco de dados", slog.String("pair", currencyPair), slog.String("date", executedAt.Format("2006-01-02")))

	rate, err := s.repo.GetExchangeRateByDate(ctx, currencyPair, executedAt)
	if err != nil || rate <= calculator.FinancialEpsilon {
		slog.InfoContext(ctx, "taxa cambial não encontrada na base, disparando Micro-Backfill")
		s.BackfillGap(ctx, currencyPair, executedAt)

		// Tenta buscar novamente
		rate, err = s.repo.GetExchangeRateByDate(ctx, currencyPair, executedAt)
	}

	if err == nil && rate > calculator.FinancialEpsilon {
		slog.InfoContext(ctx, "câmbio encontrado na base", slog.Float64("rate", rate))
		return rate
	}

	slog.WarnContext(ctx, "falha ao buscar câmbio histórico após backfill, usando fallback 1.0", slog.Any("error", err))
	return 1.0
}

// UpdateTransaction edita uma transação existente de um portfólio.
func (s *Service) UpdateTransaction(ctx context.Context, userID, portfolioID, txID string, tx *Transaction) error {
	// Anti-IDOR: Valida se a carteira pertence ao usuário logado
	p, err := s.repo.GetPortfolioByID(ctx, portfolioID, userID)
	if err != nil {
		return errors.New("carteira não encontrada ou acesso não autorizado")
	}

	tx.Ticker = market.CleanTicker(tx.Ticker)
	if tx.Ticker == "" {
		return errors.New("ticker do ativo inválido")
	}

	meta, err := s.repo.GetAssetMetadataByTicker(ctx, tx.Ticker)
	if err != nil {
		return errors.New("ativo não encontrado na base")
	}
	tx.AssetID = meta.ID
	currency := meta.Currency

	// Correção Cambial: Se a taxa não foi fornecida, busca automaticamente
	tx.ExchangeRate = s.resolveTransactionExchangeRate(ctx, currency, p.BaseCurrency, tx.ExecutedAt, tx.ExchangeRate)

	tx.ID = txID
	tx.PortfolioID = portfolioID
	if tx.Type == "SELL" || tx.Type == "CONVERSION_OUT" {
		if err := s.validateSellQuantity(ctx, userID, portfolioID, tx.AssetID, tx.Ticker, txID, tx.Quantity, tx.ExecutedAt); err != nil {
			return err
		}
		tx.TotalCost = (tx.Quantity * tx.UnitPrice) - tx.Fee
	} else {
		tx.TotalCost = (tx.Quantity * tx.UnitPrice) + tx.Fee
	}

	// Executa atualização no banco
	err = s.repo.UpdateTransaction(ctx, *tx)
	if err != nil {
		return fmt.Errorf("falha ao atualizar transação: %w", err)
	}

	// Dispara verificação de Auto-Backfill de forma assíncrona para não travar o Update
	go func(id, ticker, curr string) {
		bgCtx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()

		oldestDate, err := s.repo.GetOldestPriceDate(bgCtx, id)
		if err == nil && !oldestDate.IsZero() && tx.ExecutedAt.Before(oldestDate) {
			slog.InfoContext(bgCtx, "transação antiga detectada, disparando BackfillGap", slog.String("ticker", ticker))
			if err := s.BackfillGap(bgCtx, ticker, tx.ExecutedAt); err != nil {
				slog.ErrorContext(bgCtx, "falha ao rodar BackfillGap", slog.String("ticker", ticker), slog.Any("error", err))
			}
		}
	}(tx.AssetID, tx.Ticker, currency)

	return nil
}

func (s *Service) GetUnifiedTransactions(ctx context.Context, portfolioID, userID string) ([]history.UnifiedTransaction, error) {
	txs, err := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	if err != nil {
		return nil, err
	}

	var unified []history.UnifiedTransaction
	for _, tx := range txs {
		assetName := tx.Ticker
		assetType := tx.AssetType

		qty := tx.Quantity
		price := tx.UnitPrice
		fee := tx.Fee
		exch := tx.ExchangeRate

		total := (qty * price) + fee
		if tx.Type == "SELL" || tx.Type == "CONVERSION_OUT" {
			total = (qty * price) - fee
		} else if tx.Type == "BONUS" || tx.Type == "SPLIT" || tx.Type == "REVERSE_SPLIT" {
			total = 0
		}

		unified = append(unified, history.UnifiedTransaction{
			ID:           tx.ID,
			PortfolioID:  tx.PortfolioID,
			Module:       "RV",
			Date:         tx.ExecutedAt,
			AssetName:    assetName,
			AssetType:    assetType,
			Type:         tx.Type,
			Quantity:     &qty,
			UnitPrice:    &price,
			Fee:          &fee,
			ExchangeRate: &exch,
			TotalValue:   total,
			Currency:     tx.Currency,
		})
	}
	return unified, nil
}

// BackfillGap realiza uma chamada histórica direcionada ao provedor para preencher buracos no histórico diário.
// Ele baixa desde missingDate-5 dias até a data mais antiga registrada no banco.
func (s *Service) BackfillGap(ctx context.Context, ticker string, missingDate time.Time) error {
	ticker = market.CleanTicker(ticker)
	assetID, err := s.repo.GetAssetByTicker(ctx, ticker)
	if err != nil {
		// Se a moeda nem existe, criamos como ativo silenciosamente
		assetID, err = s.repo.CreateAsset(ctx, ticker, ticker, "CURRENCY", "BRL")
		if err != nil {
			return fmt.Errorf("falha ao criar ativo cambial para backfill: %w", err)
		}
	}

	oldestDate, err := s.repo.GetOldestPriceDate(ctx, assetID)
	if err != nil || oldestDate.IsZero() {
		// Se não há histórico, preenchemos de missingDate até hoje
		oldestDate = time.Now()
	}

	// Queremos de (missingDate - 5 dias) até oldestDate
	period1 := missingDate.AddDate(0, 0, -5).Unix()
	period2 := oldestDate.Unix()

	if period1 >= period2 {
		return nil // Sem gap para baixar
	}

	historicalPrices, err := s.marketService.GetHistoricalPricesBetween(ctx, ticker, period1, period2)
	if err != nil {
		return err
	}

	var prices []DailyPrice
	for _, hp := range historicalPrices {
		prices = append(prices, DailyPrice{
			AssetID:    assetID,
			PriceDate:  hp.Date,
			ClosePrice: hp.Close,
		})
	}

	if len(prices) > 0 {
		err = s.repo.SaveDailyPrices(ctx, assetID, prices)
		if err != nil {
			return fmt.Errorf("falha ao gravar histórico no banco: %w", err)
		}
		slog.InfoContext(ctx, "preços sincronizados para cobrir gap", slog.Int("count", len(prices)), slog.String("ticker", ticker))
	}

	return nil
}

// GetAssetMetadata retorna os metadados cadastrados de um ativo pelo ticker.
func (s *Service) GetAssetMetadata(ctx context.Context, ticker string) (*AssetMetadata, error) {
	ticker = market.CleanTicker(ticker)
	if ticker == "" {
		return nil, errors.New("ticker inválido")
	}
	return s.repo.GetAssetMetadataByTicker(ctx, ticker)
}

// ListAssetsAdmin lista todos os ativos ativos cadastrados no catálogo global (uso administrativo).
func (s *Service) ListAssetsAdmin(ctx context.Context) ([]AssetMetadata, error) {
	return s.repo.GetAllAssetsMetadata(ctx)
}

// UpdateAssetTypeAdmin atualiza a categoria global de um ativo pelo ID (uso administrativo).
func (s *Service) UpdateAssetTypeAdmin(ctx context.Context, assetID, assetType string) error {
	return s.repo.UpdateAssetType(ctx, assetID, assetType)
}

// UpdateAssetSectorAdmin atualiza o setor/segmento econômico global de um ativo pelo ID (uso administrativo).
func (s *Service) UpdateAssetSectorAdmin(ctx context.Context, assetID, sector string) error {
	return s.repo.UpdateAssetSector(ctx, assetID, strings.TrimSpace(sector))
}

// validateSellQuantity verifica se há saldo suficiente do ativo no portfólio para realizar a venda ou saída por conversão.
// Na atualização (UpdateTransaction), excludeTxID permite desconsiderar a transação original do cálculo.
func (s *Service) validateSellQuantity(ctx context.Context, userID, portfolioID, assetID, ticker, excludeTxID string, sellQty float64, executedAt time.Time) error {
	if sellQty <= calculator.FinancialEpsilon {
		return errors.New("quantidade de venda deve ser maior que zero")
	}

	txs, err := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	if err != nil {
		return fmt.Errorf("erro ao consultar transações da carteira: %w", err)
	}

	return validateSellQuantityFromTxs(txs, assetID, ticker, excludeTxID, sellQty, executedAt)
}

func filterAndSortAssetTxs(txs []Transaction, assetID, ticker, excludeTxID string) []Transaction {
	var relevantTxs []Transaction
	upperTicker := market.CleanTicker(ticker)
	for _, t := range txs {
		match := (assetID != "" && t.AssetID == assetID) || (upperTicker != "" && market.CleanTicker(t.Ticker) == upperTicker)
		if match {
			if excludeTxID != "" && t.ID == excludeTxID {
				continue
			}
			relevantTxs = append(relevantTxs, t)
		}
	}

	sort.Slice(relevantTxs, func(i, j int) bool {
		if relevantTxs[i].ExecutedAt.Equal(relevantTxs[j].ExecutedAt) {
			return relevantTxs[i].CreatedAt.Before(relevantTxs[j].CreatedAt)
		}
		return relevantTxs[i].ExecutedAt.Before(relevantTxs[j].ExecutedAt)
	})

	return relevantTxs
}

func validateSellQuantityFromTxs(txs []Transaction, assetID, ticker, excludeTxID string, sellQty float64, executedAt time.Time) error {
	if sellQty <= calculator.FinancialEpsilon {
		return errors.New("quantidade de venda deve ser maior que zero")
	}

	relevantTxs := filterAndSortAssetTxs(txs, assetID, ticker, excludeTxID)
	simulatedTx := Transaction{
		Type:       "SELL",
		Quantity:   sellQty,
		ExecutedAt: executedAt,
		CreatedAt:  time.Now(),
	}
	relevantTxs = append(relevantTxs, simulatedTx)

	sort.Slice(relevantTxs, func(i, j int) bool {
		if relevantTxs[i].ExecutedAt.Equal(relevantTxs[j].ExecutedAt) {
			return relevantTxs[i].CreatedAt.Before(relevantTxs[j].CreatedAt)
		}
		return relevantTxs[i].ExecutedAt.Before(relevantTxs[j].ExecutedAt)
	})

	runningQty := 0.0
	for _, t := range relevantTxs {
		switch t.Type {
		case "BUY", "BONUS", "CONVERSION_IN":
			runningQty += t.Quantity
		case "SPLIT":
			if t.Quantity > calculator.FinancialEpsilon {
				runningQty *= t.Quantity
			}
		case "REVERSE_SPLIT":
			if t.Quantity > calculator.FinancialEpsilon {
				runningQty = math.Floor(runningQty / t.Quantity)
			}
		case "SELL", "CONVERSION_OUT":
			runningQty -= t.Quantity
		}

		if runningQty < -calculator.FinancialEpsilon {
			return errors.New("saldo insuficiente do ativo para realizar a venda")
		}
	}

	return nil
}

func calculateAveragePriceFromTxs(txs []Transaction, assetID, ticker string, upToDate time.Time) float64 {
	relevantTxs := filterAndSortAssetTxs(txs, assetID, ticker, "")
	var qty, totalCost, avgPrice float64
	for _, t := range relevantTxs {
		if t.ExecutedAt.After(upToDate) {
			break
		}
		qty, totalCost, avgPrice = calculator.UpdatePositionOnTransaction(
			qty, totalCost, avgPrice,
			t.Type, t.Quantity, t.UnitPrice, t.ExchangeRate, t.Fee,
		)
	}
	if avgPrice <= calculator.FinancialEpsilon {
		return 0
	}
	return avgPrice
}

