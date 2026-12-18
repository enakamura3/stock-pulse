package portfolio

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
)

const (
	minCorrelationOverlapDays = 15
	maxCorrelationAssets      = 10
	maxCorrelationPairs       = 5
)

// AssetRange52WItem representa a posição da cotação atual na janela de 52 semanas.
type AssetRange52WItem struct {
	Ticker              string  `json:"ticker"`
	AssetType           string  `json:"asset_type"`
	Currency            string  `json:"currency"`
	CurrentPrice        float64 `json:"current_price"`
	Low52W              float64 `json:"low_52w"`
	High52W             float64 `json:"high_52w"`
	RangePositionPct    float64 `json:"range_position_pct"`
	DrawdownFromHighPct float64 `json:"drawdown_from_high_pct"`
	WeightPct           float64 `json:"weight_pct"`
	SampleDays          int     `json:"sample_days"`
}

// CorrelationPairItem representa a correlação de Pearson entre dois ativos da carteira.
type CorrelationPairItem struct {
	TickerA           string  `json:"ticker_a"`
	TickerB           string  `json:"ticker_b"`
	Correlation       float64 `json:"correlation"`
	OverlapDays       int     `json:"overlap_days"`
	CombinedWeightPct float64 `json:"combined_weight_pct"`
}

// PortfolioMarketInsightsResponse consolida a faixa de 52 semanas e a matriz resumida de correlação.
type PortfolioMarketInsightsResponse struct {
	AsOfDate                  string                `json:"as_of_date"`
	Range52W                  []AssetRange52WItem   `json:"range_52w"`
	HasCorrelationData        bool                  `json:"has_correlation_data"`
	AvgPairCorrelation        float64               `json:"avg_pair_correlation"`
	FalseDiversificationAlert bool                  `json:"false_diversification_alert"`
	HighCorrelationPairs      []CorrelationPairItem `json:"high_correlation_pairs"`
	DiversifierPairs          []CorrelationPairItem `json:"diversifier_pairs"`
}

func roundInsight2(v float64) float64 {
	return math.Round(v*100) / 100
}

func roundInsight3(v float64) float64 {
	return math.Round(v*1000) / 1000
}

func sortedValidDailyPrices(prices []DailyPrice) []DailyPrice {
	out := make([]DailyPrice, 0, len(prices))
	for _, dp := range prices {
		if dp.ClosePrice > calculator.FinancialEpsilon {
			out = append(out, dp)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].PriceDate.Before(out[j].PriceDate)
	})
	return out
}

func buildAssetRange52W(pos Position, prices []DailyPrice, totalRvValue float64) (AssetRange52WItem, bool) {
	sorted := sortedValidDailyPrices(prices)
	curr := pos.CurrentPrice
	if curr <= calculator.FinancialEpsilon && len(sorted) > 0 {
		curr = sorted[len(sorted)-1].ClosePrice
	}
	if curr <= calculator.FinancialEpsilon {
		return AssetRange52WItem{}, false
	}

	low, high := curr, curr
	for _, dp := range sorted {
		low = math.Min(low, dp.ClosePrice)
		high = math.Max(high, dp.ClosePrice)
	}

	span := high - low
	rangePos := 50.0
	if span > calculator.FinancialEpsilon {
		rangePos = ((curr - low) / span) * 100.0
	}

	drawdown := ((curr - high) / high) * 100.0
	weight := 0.0
	if totalRvValue > calculator.FinancialEpsilon {
		weight = (pos.CurrentValue / totalRvValue) * 100.0
	}

	return AssetRange52WItem{
		Ticker:              pos.Ticker,
		AssetType:           pos.Type,
		Currency:            pos.Currency,
		CurrentPrice:        roundInsight2(curr),
		Low52W:              roundInsight2(low),
		High52W:             roundInsight2(high),
		RangePositionPct:    roundInsight2(rangePos),
		DrawdownFromHighPct: roundInsight2(drawdown),
		WeightPct:           roundInsight2(weight),
		SampleDays:          len(sorted),
	}, true
}

func buildDailyReturnMap(prices []DailyPrice) map[string]float64 {
	sorted := sortedValidDailyPrices(prices)
	if len(sorted) < 2 {
		return map[string]float64{}
	}

	type dayPoint struct {
		day   string
		close float64
	}
	dedup := make([]dayPoint, 0, len(sorted))
	for _, dp := range sorted {
		day := dp.PriceDate.UTC().Format("2006-01-02")
		if len(dedup) > 0 && dedup[len(dedup)-1].day == day {
			dedup[len(dedup)-1].close = dp.ClosePrice
			continue
		}
		dedup = append(dedup, dayPoint{day: day, close: dp.ClosePrice})
	}

	returns := make(map[string]float64, len(dedup))
	for i := 1; i < len(dedup); i++ {
		returns[dedup[i].day] = (dedup[i].close / dedup[i-1].close) - 1.0
	}
	return returns
}

func computePearsonCorrelation(retA, retB map[string]float64) (float64, int, bool) {
	type pair struct{ a, b float64 }
	pairs := make([]pair, 0)
	for day, a := range retA {
		if b, ok := retB[day]; ok {
			pairs = append(pairs, pair{a: a, b: b})
		}
	}

	n := len(pairs)
	if n < minCorrelationOverlapDays {
		return 0, n, false
	}

	var sumA, sumB float64
	for _, p := range pairs {
		sumA += p.a
		sumB += p.b
	}
	meanA := sumA / float64(n)
	meanB := sumB / float64(n)

	var cov, varA, varB float64
	for _, p := range pairs {
		da := p.a - meanA
		db := p.b - meanB
		cov += da * db
		varA += da * da
		varB += db * db
	}

	denom := math.Sqrt(varA * varB)
	if denom <= calculator.FinancialEpsilon {
		return 0, n, false
	}

	r := math.Max(-1.0, math.Min(1.0, cov/denom))
	return roundInsight3(r), n, true
}

// GetPortfolioMarketInsights calcula faixa de 52 semanas e correlação real entre os ativos de RV da carteira.
func (s *Service) GetPortfolioMarketInsights(ctx context.Context, userID, portfolioID string) (*PortfolioMarketInsightsResponse, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(portfolioID) == "" {
		return nil, fmt.Errorf("usuário e carteira são obrigatórios")
	}

	_, positions, err := s.GetPortfolioDetails(ctx, portfolioID, userID)
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	asOf := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)

	resp := &PortfolioMarketInsightsResponse{
		AsOfDate:             asOf.Format("2006-01-02"),
		Range52W:             []AssetRange52WItem{},
		HighCorrelationPairs: []CorrelationPairItem{},
		DiversifierPairs:     []CorrelationPairItem{},
	}

	var activePositions []Position
	var assetIDs []string
	seen := make(map[string]bool)
	var totalRvValue float64

	for _, pos := range positions {
		if pos.Quantity > calculator.FinancialEpsilon && pos.CurrentValue > calculator.FinancialEpsilon && pos.AssetID != "" {
			activePositions = append(activePositions, pos)
			totalRvValue += pos.CurrentValue
			if !seen[pos.AssetID] {
				seen[pos.AssetID] = true
				assetIDs = append(assetIDs, pos.AssetID)
			}
		}
	}

	if len(activePositions) == 0 {
		return resp, nil
	}

	pricesByAsset := make(map[string][]DailyPrice)
	start52W := asOf.AddDate(-1, 0, 0)
	if batchPrices, errB := s.repo.GetDailyPricesBatch(ctx, assetIDs, start52W, asOf); errB == nil {
		for _, dp := range batchPrices {
			pricesByAsset[dp.AssetID] = append(pricesByAsset[dp.AssetID], dp)
		}
	}

	for _, pos := range activePositions {
		if item, ok := buildAssetRange52W(pos, pricesByAsset[pos.AssetID], totalRvValue); ok {
			resp.Range52W = append(resp.Range52W, item)
		}
	}

	sort.Slice(resp.Range52W, func(i, j int) bool {
		diff := resp.Range52W[i].RangePositionPct - resp.Range52W[j].RangePositionPct
		if math.Abs(diff) > calculator.FinancialEpsilon {
			return diff < 0
		}
		return resp.Range52W[i].Ticker < resp.Range52W[j].Ticker
	})

	topPositions := make([]Position, len(activePositions))
	copy(topPositions, activePositions)
	sort.Slice(topPositions, func(i, j int) bool {
		return topPositions[i].CurrentValue > topPositions[j].CurrentValue
	})
	if len(topPositions) > maxCorrelationAssets {
		topPositions = topPositions[:maxCorrelationAssets]
	}

	returnsByAsset := make(map[string]map[string]float64, len(topPositions))
	for _, pos := range topPositions {
		returnsByAsset[pos.AssetID] = buildDailyReturnMap(pricesByAsset[pos.AssetID])
	}

	var weightedCorrSum, weightProdSum float64
	validPairs := 0
	hasHeavyHighPair := false

	for i := 0; i < len(topPositions); i++ {
		for j := i + 1; j < len(topPositions); j++ {
			posA := topPositions[i]
			posB := topPositions[j]

			corr, overlapDays, ok := computePearsonCorrelation(returnsByAsset[posA.AssetID], returnsByAsset[posB.AssetID])
			if !ok {
				continue
			}

			weightA := (posA.CurrentValue / totalRvValue) * 100.0
			weightB := (posB.CurrentValue / totalRvValue) * 100.0
			combinedWeight := roundInsight2(weightA + weightB)
			weightProd := weightA * weightB

			weightedCorrSum += corr * weightProd
			weightProdSum += weightProd
			validPairs++

			pairItem := CorrelationPairItem{
				TickerA:           posA.Ticker,
				TickerB:           posB.Ticker,
				Correlation:       corr,
				OverlapDays:       overlapDays,
				CombinedWeightPct: combinedWeight,
			}

			if corr >= 0.60-calculator.FinancialEpsilon {
				resp.HighCorrelationPairs = append(resp.HighCorrelationPairs, pairItem)
			}
			if corr <= 0.25+calculator.FinancialEpsilon {
				resp.DiversifierPairs = append(resp.DiversifierPairs, pairItem)
			}
			if combinedWeight >= 35.0-calculator.FinancialEpsilon && corr >= 0.75-calculator.FinancialEpsilon {
				hasHeavyHighPair = true
			}
		}
	}

	if validPairs > 0 {
		resp.HasCorrelationData = true
		resp.AvgPairCorrelation = roundInsight3(weightedCorrSum / weightProdSum)
		resp.FalseDiversificationAlert = (len(topPositions) >= 3 && resp.AvgPairCorrelation >= 0.65-calculator.FinancialEpsilon) || hasHeavyHighPair

		sort.Slice(resp.HighCorrelationPairs, func(i, j int) bool {
			return resp.HighCorrelationPairs[i].Correlation > resp.HighCorrelationPairs[j].Correlation
		})
		if len(resp.HighCorrelationPairs) > maxCorrelationPairs {
			resp.HighCorrelationPairs = resp.HighCorrelationPairs[:maxCorrelationPairs]
		}

		sort.Slice(resp.DiversifierPairs, func(i, j int) bool {
			return resp.DiversifierPairs[i].Correlation < resp.DiversifierPairs[j].Correlation
		})
		if len(resp.DiversifierPairs) > maxCorrelationPairs {
			resp.DiversifierPairs = resp.DiversifierPairs[:maxCorrelationPairs]
		}
	}

	return resp, nil
}
