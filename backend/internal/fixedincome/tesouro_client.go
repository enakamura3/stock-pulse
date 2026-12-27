package fixedincome

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	defaultTesouroCSVURL    = "https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv"
	tesouroMaxResponseBytes = 50 << 20 // 50 MB
)

// TreasuryAssetInfo descreve um título público cadastrado em treasury_assets.
type TreasuryAssetInfo struct {
	ID           string
	Ticker       string
	TreasuryType string
	MaturityDate time.Time
	HasCoupons   bool
}

// TreasuryPriceRecord representa uma linha de treasury_prices enriquecida com o ticker do ativo.
type TreasuryPriceRecord struct {
	AssetID         string
	Ticker          string
	PriceDate       time.Time
	YieldRate       float64
	SellingPrice    float64
	RedemptionPrice float64
}

// TreasuryRateQuery identifica um lançamento de Tesouro Direto para busca de taxa de compra histórica.
type TreasuryRateQuery struct {
	Key             string
	Ticker          string
	TreasuryType    string
	HasCoupons      bool
	MaturityDate    string // YYYY-MM-DD
	TransactionDate string // YYYY-MM-DD
}

// TesouroClient consulta o CSV público oficial de taxas e preços do Tesouro Transparente.
type TesouroClient interface {
	FetchPricesForAssets(ctx context.Context, assets []TreasuryAssetInfo) ([]TreasuryPriceRecord, error)
	ResolveBuyRates(ctx context.Context, queries []TreasuryRateQuery) (map[string]float64, error)
}

type tesouroClient struct {
	httpClient *http.Client
	csvURL     string
}

func NewTesouroClient() TesouroClient {
	return &tesouroClient{
		httpClient: &http.Client{Timeout: 45 * time.Second},
		csvURL:     defaultTesouroCSVURL,
	}
}

func canonicalTreasuryKind(ticker, treasuryType string, hasCoupons bool) string {
	upperTicker := strings.ToUpper(strings.TrimSpace(ticker))
	upperType := strings.ToUpper(strings.TrimSpace(treasuryType))
	coupons := hasCoupons || strings.Contains(upperTicker, "JUROS")

	switch {
	case strings.Contains(upperTicker, "RENDA+"):
		return "RENDA"
	case strings.Contains(upperTicker, "EDUCA+"):
		return "EDUCA"
	case strings.Contains(upperTicker, "IGPM"):
		return "IGPM_JUROS"
	case upperType == "SELIC" || strings.Contains(upperTicker, "SELIC") || strings.Contains(upperTicker, "LFT"):
		return "SELIC"
	case upperType == "PREFIXADO" || strings.Contains(upperTicker, "PREFIXADO") || strings.Contains(upperTicker, "LTN") || strings.Contains(upperTicker, "NTN-F"):
		if coupons {
			return "PRE_JUROS"
		}
		return "PRE"
	default:
		if coupons {
			return "IPCA_JUROS"
		}
		return "IPCA"
	}
}

func parseTesouroBRFloat(raw string) (float64, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return 0, false
	}
	s = strings.ReplaceAll(s, ".", "")
	s = strings.ReplaceAll(s, ",", ".")
	val, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0, false
	}
	return val, true
}

func parseTesouroDate(raw string) (time.Time, bool) {
	s := strings.TrimSpace(raw)
	if t, err := time.Parse("02/01/2006", s); err == nil {
		return t.UTC(), true
	}
	if t, err := time.Parse("2006-01-02", s); err == nil {
		return t.UTC(), true
	}
	return time.Time{}, false
}

func (c *tesouroClient) streamCSVRows(ctx context.Context, onRow func(kind, matDateStr, matYearStr string, baseDate time.Time, buyRate, buyPU, sellPU float64)) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.csvURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "StockPulse/1.0")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("tesouro transparente retornou status %d", resp.StatusCode)
	}

	reader := csv.NewReader(io.LimitReader(resp.Body, tesouroMaxResponseBytes))
	reader.Comma = ';'
	reader.LazyQuotes = true
	reader.FieldsPerRecord = -1

	// Ignora cabeçalho
	if _, err := reader.Read(); err != nil {
		return fmt.Errorf("erro ao ler cabeçalho do CSV do Tesouro: %w", err)
	}

	for {
		rec, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return fmt.Errorf("erro ao ler linha do CSV do Tesouro: %w", err)
		}
		if len(rec) < 7 {
			continue
		}

		kind := canonicalTreasuryKind(rec[0], "", false)
		matDate, okMat := parseTesouroDate(rec[1])
		baseDate, okBase := parseTesouroDate(rec[2])
		if !okMat || !okBase {
			continue
		}

		buyRate, okRate := parseTesouroBRFloat(rec[3])
		buyPU, okBuyPU := parseTesouroBRFloat(rec[5])
		sellPU, okSellPU := parseTesouroBRFloat(rec[6])
		if !okRate || !okBuyPU || !okSellPU || buyPU <= 1e-6 || sellPU <= 1e-6 {
			continue
		}

		onRow(kind, matDate.Format("2006-01-02"), matDate.Format("2006"), baseDate, buyRate, buyPU, sellPU)
	}

	return nil
}

func (c *tesouroClient) FetchPricesForAssets(ctx context.Context, assets []TreasuryAssetInfo) ([]TreasuryPriceRecord, error) {
	if len(assets) == 0 {
		return []TreasuryPriceRecord{}, nil
	}

	exactMap := make(map[string]TreasuryAssetInfo, len(assets))
	yearMap := make(map[string]TreasuryAssetInfo, len(assets))
	for _, a := range assets {
		kind := canonicalTreasuryKind(a.Ticker, a.TreasuryType, a.HasCoupons)
		exactKey := kind + "|" + a.MaturityDate.Format("2006-01-02")
		yearKey := kind + "|" + a.MaturityDate.Format("2006")
		exactMap[exactKey] = a
		yearMap[yearKey] = a
	}

	var records []TreasuryPriceRecord
	err := c.streamCSVRows(ctx, func(kind, matDateStr, matYearStr string, baseDate time.Time, buyRate, buyPU, sellPU float64) {
		asset, ok := exactMap[kind+"|"+matDateStr]
		if !ok {
			asset, ok = yearMap[kind+"|"+matYearStr]
		}
		if !ok {
			return
		}
		records = append(records, TreasuryPriceRecord{
			AssetID:         asset.ID,
			Ticker:          asset.Ticker,
			PriceDate:       baseDate,
			YieldRate:       buyRate,
			SellingPrice:    buyPU,
			RedemptionPrice: sellPU,
		})
	})
	if err != nil {
		return nil, err
	}

	return records, nil
}

func (c *tesouroClient) ResolveBuyRates(ctx context.Context, queries []TreasuryRateQuery) (map[string]float64, error) {
	result := make(map[string]float64)
	if len(queries) == 0 {
		return result, nil
	}

	type bondSeries map[string]float64
	exactNeeded := make(map[string]bondSeries)
	yearNeeded := make(map[string]bondSeries)
	for _, q := range queries {
		kind := canonicalTreasuryKind(q.Ticker, q.TreasuryType, q.HasCoupons)
		exactNeeded[kind+"|"+q.MaturityDate] = make(bondSeries)
		if len(q.MaturityDate) >= 4 {
			yearNeeded[kind+"|"+q.MaturityDate[:4]] = make(bondSeries)
		}
	}

	err := c.streamCSVRows(ctx, func(kind, matDateStr, matYearStr string, baseDate time.Time, buyRate, _, _ float64) {
		dateKey := baseDate.Format("2006-01-02")
		if buyRate < 0 {
			return
		}
		if s, ok := exactNeeded[kind+"|"+matDateStr]; ok {
			s[dateKey] = buyRate
		}
		if s, ok := yearNeeded[kind+"|"+matYearStr]; ok {
			s[dateKey] = buyRate
		}
	})
	if err != nil {
		return nil, err
	}

	for _, q := range queries {
		kind := canonicalTreasuryKind(q.Ticker, q.TreasuryType, q.HasCoupons)
		series := exactNeeded[kind+"|"+q.MaturityDate]
		if len(series) == 0 && len(q.MaturityDate) >= 4 {
			series = yearNeeded[kind+"|"+q.MaturityDate[:4]]
		}
		if len(series) == 0 {
			continue
		}
		txDate, ok := parseTesouroDate(q.TransactionDate)
		if !ok {
			continue
		}
		for d := 0; d <= 7; d++ {
			chk := txDate.AddDate(0, 0, -d).Format("2006-01-02")
			if rate, exists := series[chk]; exists {
				result[q.Key] = rate
				break
			}
		}
	}

	return result, nil
}
