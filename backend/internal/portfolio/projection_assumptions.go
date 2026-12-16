package portfolio

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
)

const macroAssumptionsCacheTTL = 24 * time.Hour

// AssumptionMetric representa uma premissa histórica anualizada com metadados de origem e cobertura.
type AssumptionMetric struct {
	Value      float64 `json:"value"`
	HasData    bool    `json:"has_data"`
	Source     string  `json:"source"`
	SampleSize int     `json:"sample_size"`
}

// AssumptionWindow consolida as médias históricas anualizadas para uma janela (5a ou 10a).
type AssumptionWindow struct {
	Years                    int              `json:"years"`
	StartDate                string           `json:"start_date"`
	EndDate                  string           `json:"end_date"`
	CDIAnnual                AssumptionMetric `json:"cdi_annual"`
	IPCAAnnual               AssumptionMetric `json:"ipca_annual"`
	RVAppreciationRealAnnual AssumptionMetric `json:"rv_appreciation_real_annual"`
	RVDYAnnual               AssumptionMetric `json:"rv_dy_annual"`
}

// ProjectionAssumptionsResponse agrega as médias históricas de 5 e 10 anos para preencher premissas de projeção.
type ProjectionAssumptionsResponse struct {
	AsOfDate    string           `json:"as_of_date"`
	Recommended string           `json:"recommended"`
	Window5Y    AssumptionWindow `json:"window_5y"`
	Window10Y   AssumptionWindow `json:"window_10y"`
}

type macroAssumptionsCache struct {
	Window5Y  AssumptionWindow `json:"window_5y"`
	Window10Y AssumptionWindow `json:"window_10y"`
}

func roundAssumptionPct(v float64) float64 {
	return math.Round(v*100) / 100
}

func filterSortedRates(rates []fixedincome.IndexRate, startDate, endDate time.Time) []fixedincome.IndexRate {
	out := make([]fixedincome.IndexRate, 0, len(rates))
	for _, r := range rates {
		d := time.Date(r.Date.Year(), r.Date.Month(), r.Date.Day(), 0, 0, 0, 0, time.UTC)
		if !d.Before(startDate) && !d.After(endDate) {
			out = append(out, fixedincome.IndexRate{
				Indexer: r.Indexer,
				Date:    d,
				Rate:    r.Rate,
			})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Date.Before(out[j].Date)
	})
	return out
}

func computeCDICAGR(rates []fixedincome.IndexRate, startDate, endDate time.Time) AssumptionMetric {
	filtered := filterSortedRates(rates, startDate, endDate)
	valid := make([]float64, 0, len(filtered))
	for _, r := range filtered {
		dailyFactor := 1.0 + (r.Rate / 100.0)
		if dailyFactor > calculator.FinancialEpsilon {
			valid = append(valid, dailyFactor)
		}
	}
	if len(valid) < 20 {
		return AssumptionMetric{Source: "BCB (CDI)"}
	}

	factor := 1.0
	for _, df := range valid {
		factor *= df
	}

	cagr := (math.Pow(factor, calculator.BusinessDaysPerYear/float64(len(valid))) - 1.0) * 100.0
	return AssumptionMetric{
		Value:      roundAssumptionPct(cagr),
		HasData:    true,
		Source:     "BCB (CDI)",
		SampleSize: len(valid),
	}
}

func computeIPCACAGR(rates []fixedincome.IndexRate, startDate, endDate time.Time) AssumptionMetric {
	filtered := filterSortedRates(rates, startDate, endDate)
	valid := make([]float64, 0, len(filtered))
	for _, r := range filtered {
		monthlyFactor := 1.0 + (r.Rate / 100.0)
		if monthlyFactor > calculator.FinancialEpsilon {
			valid = append(valid, monthlyFactor)
		}
	}
	if len(valid) < 2 {
		return AssumptionMetric{Source: "BCB (IPCA)"}
	}

	factor := 1.0
	for _, mf := range valid {
		factor *= mf
	}

	cagr := (math.Pow(factor, 12.0/float64(len(valid))) - 1.0) * 100.0
	return AssumptionMetric{
		Value:      roundAssumptionPct(cagr),
		HasData:    true,
		Source:     "BCB (IPCA)",
		SampleSize: len(valid),
	}
}

func computeIBOVRealCAGR(rates []fixedincome.IndexRate, ipca AssumptionMetric, startDate, endDate time.Time) AssumptionMetric {
	raw := filterSortedRates(rates, startDate, endDate)
	filtered := make([]fixedincome.IndexRate, 0, len(raw))
	for _, r := range raw {
		if r.Rate > calculator.FinancialEpsilon {
			filtered = append(filtered, r)
		}
	}
	if len(filtered) < 2 || !ipca.HasData {
		return AssumptionMetric{Source: "IBOV / IPCA"}
	}

	first := filtered[0]
	last := filtered[len(filtered)-1]
	years := last.Date.Sub(first.Date).Hours() / 24.0 / 365.25
	if years < 0.5 || 1.0+(ipca.Value/100.0) <= calculator.FinancialEpsilon {
		return AssumptionMetric{Source: "IBOV / IPCA"}
	}

	ibovNominal := math.Pow(last.Rate/first.Rate, 1.0/years) - 1.0
	realAnnual := ((1.0+ibovNominal)/(1.0+(ipca.Value/100.0)) - 1.0) * 100.0

	return AssumptionMetric{
		Value:      roundAssumptionPct(realAnnual),
		HasData:    true,
		Source:     "IBOV / IPCA",
		SampleSize: len(filtered),
	}
}

func buildMacroWindow(
	years int,
	asOf time.Time,
	cdiRates, ipcaRates, ibovRates []fixedincome.IndexRate,
) AssumptionWindow {
	startDate := asOf.AddDate(-years, 0, 0)
	ipca := computeIPCACAGR(ipcaRates, startDate, asOf)
	return AssumptionWindow{
		Years:                    years,
		StartDate:                startDate.Format("2006-01-02"),
		EndDate:                  asOf.Format("2006-01-02"),
		CDIAnnual:                computeCDICAGR(cdiRates, startDate, asOf),
		IPCAAnnual:               ipca,
		RVAppreciationRealAnnual: computeIBOVRealCAGR(ibovRates, ipca, startDate, asOf),
	}
}

func (s *Service) computeMacroAssumptions(ctx context.Context, asOf time.Time) macroAssumptionsCache {
	asOfStr := asOf.Format("2006-01-02")
	cacheKey := fmt.Sprintf("macro:assumptions:v1:%s", asOfStr)

	if s.rdb != nil {
		if val, err := s.rdb.Get(ctx, cacheKey).Result(); err == nil && val != "" {
			var cached macroAssumptionsCache
			if err := json.Unmarshal([]byte(val), &cached); err == nil {
				return cached
			}
		}
	}

	start10Y := asOf.AddDate(-10, 0, 0)
	var cdiRates, ipcaRates, ibovRates []fixedincome.IndexRate

	if s.fiService != nil {
		if r, err := s.fiService.GetIndexRates(ctx, "CDI", start10Y, asOf); err == nil {
			cdiRates = r
		}
		if r, err := s.fiService.GetIndexRates(ctx, "IPCA", start10Y, asOf); err == nil {
			ipcaRates = r
		}
		if r, err := s.fiService.GetIndexRates(ctx, "IBOV", start10Y, asOf); err == nil {
			ibovRates = r
		}
	}

	if len(ibovRates) < 2 && s.marketService != nil {
		if hist, err := s.marketService.GetHistoricalPrices(ctx, "^BVSP", "10y"); err == nil {
			for _, hp := range hist {
				d := time.Date(hp.Date.Year(), hp.Date.Month(), hp.Date.Day(), 0, 0, 0, 0, time.UTC)
				if !d.After(asOf) && hp.Close > calculator.FinancialEpsilon {
					ibovRates = append(ibovRates, fixedincome.IndexRate{
						Indexer: "IBOV",
						Date:    d,
						Rate:    hp.Close,
					})
				}
			}
		}
	}

	res := macroAssumptionsCache{
		Window5Y:  buildMacroWindow(5, asOf, cdiRates, ipcaRates, ibovRates),
		Window10Y: buildMacroWindow(10, asOf, cdiRates, ipcaRates, ibovRates),
	}

	hasAnyData := res.Window5Y.CDIAnnual.HasData ||
		res.Window5Y.IPCAAnnual.HasData ||
		res.Window10Y.CDIAnnual.HasData ||
		res.Window10Y.IPCAAnnual.HasData

	if s.rdb != nil && hasAnyData {
		if b, err := json.Marshal(res); err == nil {
			if errSet := s.rdb.Set(ctx, cacheKey, b, macroAssumptionsCacheTTL).Err(); errSet != nil {
				slog.WarnContext(ctx, "erro ao gravar cache de premissas macro", slog.Any("error", errSet))
			}
		}
	}

	return res
}

func eventReferenceDateUTC(ev AssetEvent) time.Time {
	ref := ev.PaymentDate
	if ref.IsZero() {
		ref = ev.CumDate
	}
	return time.Date(ref.Year(), ref.Month(), ref.Day(), 0, 0, 0, 0, time.UTC)
}

func computePortfolioHistoricalDY(
	positions []Position,
	pricesByAsset map[string][]DailyPrice,
	eventsByAsset map[string][]AssetEvent,
	asOf time.Time,
	years int,
) AssumptionMetric {
	var weightedDYSum, totalWeight float64
	totalSlices := 0

	for _, pos := range positions {
		if pos.Quantity <= calculator.FinancialEpsilon || pos.CurrentValue <= calculator.FinancialEpsilon || pos.AssetID == "" {
			continue
		}

		prices := pricesByAsset[pos.AssetID]
		events := eventsByAsset[pos.AssetID]

		var sliceDYs []float64
		for k := 0; k < years; k++ {
			sliceEnd := asOf.AddDate(-k, 0, 0)
			sliceStart := asOf.AddDate(-(k + 1), 0, 0)

			var priceSum float64
			var priceCount int
			for _, dp := range prices {
				d := time.Date(dp.PriceDate.Year(), dp.PriceDate.Month(), dp.PriceDate.Day(), 0, 0, 0, 0, time.UTC)
				if d.After(sliceStart) && !d.After(sliceEnd) && dp.ClosePrice > calculator.FinancialEpsilon {
					priceSum += dp.ClosePrice
					priceCount++
				}
			}

			if priceCount == 0 {
				continue
			}

			avgPrice := priceSum / float64(priceCount)
			var divSum float64
			for _, ev := range events {
				if ev.GrossAmount <= calculator.FinancialEpsilon {
					continue
				}
				refDate := eventReferenceDateUTC(ev)
				if refDate.After(sliceStart) && !refDate.After(sliceEnd) {
					divSum += ev.GrossAmount
				}
			}

			sliceDYs = append(sliceDYs, (divSum/avgPrice)*100.0)
		}

		if len(sliceDYs) > 0 {
			var sum float64
			for _, dy := range sliceDYs {
				sum += dy
			}
			avgDY := sum / float64(len(sliceDYs))
			weightedDYSum += avgDY * pos.CurrentValue
			totalWeight += pos.CurrentValue
			totalSlices += len(sliceDYs)
		} else if pos.DividendYield > calculator.FinancialEpsilon {
			weightedDYSum += pos.DividendYield * pos.CurrentValue
			totalWeight += pos.CurrentValue
		}
	}

	if totalWeight <= calculator.FinancialEpsilon {
		return AssumptionMetric{Source: "Carteira"}
	}

	return AssumptionMetric{
		Value:      roundAssumptionPct(weightedDYSum / totalWeight),
		HasData:    true,
		Source:     "Carteira",
		SampleSize: totalSlices,
	}
}

// GetProjectionAssumptions retorna médias históricas de 5 e 10 anos (CDI, IPCA, IBOV real e DY da carteira) até asOfStr.
func (s *Service) GetProjectionAssumptions(ctx context.Context, userID, portfolioID, asOfStr string) (*ProjectionAssumptionsResponse, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(portfolioID) == "" {
		return nil, fmt.Errorf("usuário e carteira são obrigatórios")
	}

	var asOf time.Time
	trimmedAsOf := strings.TrimSpace(asOfStr)
	if trimmedAsOf == "" {
		now := time.Now().UTC()
		asOf = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	} else {
		parsed, err := time.Parse("2006-01-02", trimmedAsOf)
		if err != nil {
			return nil, fmt.Errorf("parâmetro as_of inválido (use YYYY-MM-DD)")
		}
		asOf = time.Date(parsed.Year(), parsed.Month(), parsed.Day(), 0, 0, 0, 0, time.UTC)
	}

	_, positions, err := s.GetPortfolioDetails(ctx, portfolioID, userID)
	if err != nil {
		return nil, err
	}

	macro := s.computeMacroAssumptions(ctx, asOf)

	assetIDs := make([]string, 0, len(positions))
	seen := make(map[string]bool)
	for _, pos := range positions {
		if pos.Quantity > calculator.FinancialEpsilon && pos.CurrentValue > calculator.FinancialEpsilon && pos.AssetID != "" && !seen[pos.AssetID] {
			seen[pos.AssetID] = true
			assetIDs = append(assetIDs, pos.AssetID)
		}
	}

	pricesByAsset := make(map[string][]DailyPrice)
	eventsByAsset := make(map[string][]AssetEvent)

	if len(assetIDs) > 0 {
		start10Y := asOf.AddDate(-10, 0, 0)
		if batchPrices, err := s.repo.GetDailyPricesBatch(ctx, assetIDs, start10Y, asOf); err == nil {
			for _, dp := range batchPrices {
				pricesByAsset[dp.AssetID] = append(pricesByAsset[dp.AssetID], dp)
			}
		}
		for _, assetID := range assetIDs {
			if evs, err := s.repo.GetAssetEvents(ctx, assetID); err == nil {
				eventsByAsset[assetID] = evs
			}
		}
	}

	macro.Window5Y.RVDYAnnual = computePortfolioHistoricalDY(positions, pricesByAsset, eventsByAsset, asOf, 5)
	macro.Window10Y.RVDYAnnual = computePortfolioHistoricalDY(positions, pricesByAsset, eventsByAsset, asOf, 10)

	return &ProjectionAssumptionsResponse{
		AsOfDate:    asOf.Format("2006-01-02"),
		Recommended: "10Y",
		Window5Y:    macro.Window5Y,
		Window10Y:   macro.Window10Y,
	}, nil
}
