package market

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

// Quote representa os dados consolidados da cotação em tempo real de um ativo.
type Quote struct {
	Ticker        string  `json:"ticker"`
	Name          string  `json:"name"`
	Price         float64 `json:"price"`
	Change        float64 `json:"change"`
	ChangePercent float64 `json:"change_percent"`
	PreviousClose float64 `json:"previous_close,omitempty"`
	Open          float64 `json:"open,omitempty"`
	High          float64 `json:"high"`
	Low           float64 `json:"low"`
	Volume         int64   `json:"volume"`
	Currency           string  `json:"currency"`
	InstrumentType     string  `json:"instrument_type,omitempty"`
	Exchange           string  `json:"exchange,omitempty"`
	SuggestedAssetType string  `json:"suggested_asset_type,omitempty"`
}

// SearchResult representa um resultado de busca autocomplete de ativo.
type SearchResult struct {
	Ticker   string `json:"ticker"`
	Name     string `json:"name"`
	Exchange string `json:"exchange"`
	Type     string `json:"type"`
	Sector   string `json:"sector,omitempty"`
}

// HistoricalPrice representa uma cotação de fechamento diária histórica.
type HistoricalPrice struct {
	Timestamp int64     `json:"timestamp"`
	Date      time.Time `json:"date"`
	Close     float64   `json:"close"`
}

// QuoteProvider define o contrato para fornecer cotações, buscas de ativos e eventos corporativos.
type QuoteProvider interface {
	GetQuote(ctx context.Context, ticker string) (*Quote, error)
	SearchAssets(ctx context.Context, query string) ([]SearchResult, error)
	GetHistoricalPrices(ctx context.Context, ticker string, rangePeriod string) ([]HistoricalPrice, error)
	GetHistoricalPricesBetween(ctx context.Context, ticker string, period1, period2 int64) ([]HistoricalPrice, error)
}

// YahooFinanceProvider implementa QuoteProvider consumindo endpoints públicos do Yahoo Finance.
type YahooFinanceProvider struct {
	client *http.Client
}

// NewYahooFinanceProvider inicializa uma instância do provedor Yahoo.
func NewYahooFinanceProvider() *YahooFinanceProvider {
	return &YahooFinanceProvider{
		client: &http.Client{
			Timeout: 10 * time.Second,
		},
	}
}

type chartResponse struct {
	Chart struct {
		Result []struct {
			Meta struct {
				Currency             string  `json:"currency"`
				ExchangeName         string  `json:"exchangeName"`
				InstrumentType       string  `json:"instrumentType"`
				Symbol               string  `json:"symbol"`
				LongName             string  `json:"longName"`
				ShortName            string  `json:"shortName"`
				RegularMarketPrice   float64 `json:"regularMarketPrice"`
				ChartPreviousClose   float64 `json:"chartPreviousClose"`
				RegularMarketDayHigh float64 `json:"regularMarketDayHigh"`
				RegularMarketDayLow  float64 `json:"regularMarketDayLow"`
				RegularMarketVolume  int64   `json:"regularMarketVolume"`
			} `json:"meta"`
			Indicators struct {
				Quote []struct {
					Open []*float64 `json:"open"`
				} `json:"quote"`
			} `json:"indicators"`
		} `json:"result"`
		Error interface{} `json:"error"`
	} `json:"chart"`
}

type searchResponse struct {
	Quotes []struct {
		Symbol    string `json:"symbol"`
		LongName  string `json:"longname"`
		ShortName string `json:"shortname"`
		Exchange  string `json:"exchange"`
		QuoteType string `json:"quoteType"`
		Sector    string `json:"sector"`
	} `json:"quotes"`
}

// GetQuote obtém a cotação intradiária em tempo real usando o endpoint de Chart.
func (y *YahooFinanceProvider) GetQuote(ctx context.Context, ticker string) (*Quote, error) {
	yahooSymbol := ToYahooSymbol(ticker)
	apiURL := fmt.Sprintf("https://query1.finance.yahoo.com/v8/finance/chart/%s?interval=1d&range=1d", url.PathEscape(yahooSymbol))

	req, err := http.NewRequestWithContext(ctx, "GET", apiURL, nil)
	if err != nil {
		return nil, err
	}

	// User-Agent simulado para evitar rate-limiting e 401 Unauthorized do Yahoo Finance
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

	resp, err := y.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("api do yahoo finance retornou status %d", resp.StatusCode)
	}

	var data chartResponse
	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, err
	}

	if data.Chart.Error != nil {
		return nil, fmt.Errorf("erro retornado pelo provedor de mercado: %v", data.Chart.Error)
	}

	if len(data.Chart.Result) == 0 {
		return nil, errors.New("ativo não encontrado ou sem cotação recente")
	}

	meta := data.Chart.Result[0].Meta

	name := meta.LongName
	if name == "" {
		name = meta.ShortName
	}
	if name == "" {
		name = meta.Symbol
	}

	change := meta.RegularMarketPrice - meta.ChartPreviousClose
	changePercent := 0.0
	if meta.ChartPreviousClose > 0 {
		changePercent = (change / meta.ChartPreviousClose) * 100
	}

	var openPrice float64
	indicators := data.Chart.Result[0].Indicators
	if len(indicators.Quote) > 0 && len(indicators.Quote[0].Open) > 0 {
		for _, o := range indicators.Quote[0].Open {
			if o != nil {
				openPrice = *o
				break
			}
		}
	}

	quote := &Quote{
		Ticker:        CleanTicker(meta.Symbol),
		Name:          name,
		Price:         meta.RegularMarketPrice,
		Change:        change,
		ChangePercent: changePercent,
		PreviousClose: meta.ChartPreviousClose,
		Open:          openPrice,
		High:          meta.RegularMarketDayHigh,
		Low:           meta.RegularMarketDayLow,
		Volume:         meta.RegularMarketVolume,
		Currency:       meta.Currency,
		InstrumentType: meta.InstrumentType,
		Exchange:       meta.ExchangeName,
	}

	return quote, nil
}

// SearchAssets realiza a busca textual autocomplete de ativos globais e da B3.
func (y *YahooFinanceProvider) SearchAssets(ctx context.Context, query string) ([]SearchResult, error) {
	if query == "" {
		return []SearchResult{}, nil
	}

	apiURL := fmt.Sprintf("https://query1.finance.yahoo.com/v1/finance/search?q=%s", url.QueryEscape(query))

	req, err := http.NewRequestWithContext(ctx, "GET", apiURL, nil)
	if err != nil {
		return nil, err
	}

	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

	resp, err := y.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("api do yahoo finance retornou status %d", resp.StatusCode)
	}

	var data searchResponse
	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, err
	}

	var results []SearchResult
	for _, q := range data.Quotes {
		// Ignora registros vazios de tickers ou sem tipo de ativo
		if q.Symbol == "" || q.QuoteType == "" {
			continue
		}

		name := q.LongName
		if name == "" {
			name = q.ShortName
		}
		if name == "" {
			name = q.Symbol
		}

		results = append(results, SearchResult{
			Ticker:   CleanTicker(q.Symbol),
			Name:     name,
			Exchange: q.Exchange,
			Type:     q.QuoteType,
			Sector:   q.Sector,
		})
	}

	return results, nil
}

// GetHistoricalPrices busca série histórica diária baseada em um range (ex: "10y", "5y", "1y").
func (y *YahooFinanceProvider) GetHistoricalPrices(ctx context.Context, ticker string, rangePeriod string) ([]HistoricalPrice, error) {
	yahooSymbol := ToYahooSymbol(ticker)
	if rangePeriod == "" {
		rangePeriod = "10y"
	}
	apiURL := fmt.Sprintf("https://query1.finance.yahoo.com/v8/finance/chart/%s?interval=1d&range=%s", url.PathEscape(yahooSymbol), url.QueryEscape(rangePeriod))
	return y.fetchHistoricalPricesFromURL(ctx, apiURL)
}

// GetHistoricalPricesBetween busca série histórica diária entre dois timestamps Unix.
func (y *YahooFinanceProvider) GetHistoricalPricesBetween(ctx context.Context, ticker string, period1, period2 int64) ([]HistoricalPrice, error) {
	yahooSymbol := ToYahooSymbol(ticker)
	apiURL := fmt.Sprintf("https://query1.finance.yahoo.com/v8/finance/chart/%s?interval=1d&period1=%d&period2=%d", url.PathEscape(yahooSymbol), period1, period2)
	return y.fetchHistoricalPricesFromURL(ctx, apiURL)
}

func (y *YahooFinanceProvider) fetchHistoricalPricesFromURL(ctx context.Context, apiURL string) ([]HistoricalPrice, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

	resp, err := y.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("provedor yahoo retornou status %d", resp.StatusCode)
	}

	var data struct {
		Chart struct {
			Result []struct {
				Timestamp  []int64 `json:"timestamp"`
				Indicators struct {
					Quote []struct {
						Close []*float64 `json:"close"`
					} `json:"quote"`
				} `json:"indicators"`
			} `json:"result"`
			Error interface{} `json:"error"`
		} `json:"chart"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, err
	}

	if data.Chart.Error != nil {
		return nil, fmt.Errorf("erro no provedor: %v", data.Chart.Error)
	}

	if len(data.Chart.Result) == 0 {
		return nil, errors.New("resultado histórico vazio")
	}

	res := data.Chart.Result[0]
	if len(res.Timestamp) == 0 || len(res.Indicators.Quote) == 0 {
		return nil, errors.New("série histórica sem timestamps ou quotes")
	}

	closes := res.Indicators.Quote[0].Close
	if len(res.Timestamp) != len(closes) {
		return nil, errors.New("inconsistência de tamanho nos dados históricos do provedor")
	}

	var prices []HistoricalPrice
	for i := range res.Timestamp {
		if closes[i] == nil {
			continue // Ignora dias sem cotação
		}
		prices = append(prices, HistoricalPrice{
			Timestamp: res.Timestamp[i],
			Date:      time.Unix(res.Timestamp[i], 0).UTC(),
			Close:     *closes[i],
		})
	}

	return prices, nil
}

