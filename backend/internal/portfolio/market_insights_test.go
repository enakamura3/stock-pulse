package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

func TestMarketInsights_Handler(t *testing.T) {
	t.Run("Unauthorized", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/market-insights", nil)
		rec := httptest.NewRecorder()
		h.GetMarketInsights(rec, req)
		assert.Equal(t, http.StatusUnauthorized, rec.Code)
	})

	t.Run("Missing portfolio ID", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios//market-insights", nil), "u1", map[string]string{})
		rec := httptest.NewRecorder()
		h.GetMarketInsights(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Service error", func(t *testing.T) {
		h, s := setupHandlerTest()
		s.On("GetPortfolioMarketInsights", mock.Anything, "u1", "p1").Return((*PortfolioMarketInsightsResponse)(nil), errors.New("erro insights")).Once()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios/p1/market-insights", nil), "u1", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()
		h.GetMarketInsights(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
		assert.Contains(t, rec.Body.String(), "erro insights")
	})

	t.Run("Success", func(t *testing.T) {
		h, s := setupHandlerTest()
		expected := &PortfolioMarketInsightsResponse{
			AsOfDate:                  "2026-12-15",
			Range52W:                  []AssetRange52WItem{{Ticker: "PETR4", CurrentPrice: 35, Low52W: 30, High52W: 40, RangePositionPct: 50}},
			HasCorrelationData:        true,
			AvgPairCorrelation:        0.72,
			FalseDiversificationAlert: true,
			HighCorrelationPairs:      []CorrelationPairItem{{TickerA: "PETR4", TickerB: "VALE3", Correlation: 0.72, OverlapDays: 20, CombinedWeightPct: 60}},
			DiversifierPairs:          []CorrelationPairItem{},
		}
		s.On("GetPortfolioMarketInsights", mock.Anything, "u1", "p1").Return(expected, nil).Once()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios/p1/market-insights", nil), "u1", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()
		h.GetMarketInsights(rec, req)
		assert.Equal(t, http.StatusOK, rec.Code)

		var parsed PortfolioMarketInsightsResponse
		assert.NoError(t, json.Unmarshal(rec.Body.Bytes(), &parsed))
		assert.True(t, parsed.HasCorrelationData)
		assert.Len(t, parsed.Range52W, 1)
	})
}

func TestMarketInsights_PureHelpers(t *testing.T) {
	baseDate := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)

	t.Run("buildAssetRange52W edge cases and normal span", func(t *testing.T) {
		// No quote & no prices -> false
		_, okEmpty := buildAssetRange52W(Position{Ticker: "PETR4"}, nil, 1000)
		assert.False(t, okEmpty)

		// Fallback currentPrice to last close, constant span -> 50%
		itemConst, okConst := buildAssetRange52W(
			Position{Ticker: "PETR4", Type: "STOCK_BR", Currency: "BRL", CurrentValue: 1000},
			[]DailyPrice{{PriceDate: baseDate, ClosePrice: 20}, {PriceDate: baseDate.AddDate(0, 0, 1), ClosePrice: 0}},
			0,
		)
		assert.True(t, okConst)
		assert.InDelta(t, 20.0, itemConst.CurrentPrice, 1e-6)
		assert.InDelta(t, 50.0, itemConst.RangePositionPct, 1e-6)
		assert.InDelta(t, 0.0, itemConst.WeightPct, 1e-6)

		// Normal span
		itemSpan, okSpan := buildAssetRange52W(
			Position{Ticker: "VALE3", Type: "STOCK_BR", Currency: "BRL", CurrentPrice: 75, CurrentValue: 5000},
			[]DailyPrice{
				{PriceDate: baseDate.AddDate(0, 0, 2), ClosePrice: 100},
				{PriceDate: baseDate.AddDate(0, 0, 1), ClosePrice: 50},
			},
			10000,
		)
		assert.True(t, okSpan)
		assert.InDelta(t, 50.0, itemSpan.RangePositionPct, 1e-6)
		assert.InDelta(t, -25.0, itemSpan.DrawdownFromHighPct, 1e-6)
		assert.InDelta(t, 50.0, itemSpan.WeightPct, 1e-6)
	})

	t.Run("buildDailyReturnMap deduplicates dates and computePearsonCorrelation handles edge cases", func(t *testing.T) {
		assert.Empty(t, buildDailyReturnMap([]DailyPrice{{PriceDate: baseDate, ClosePrice: 10}}))

		prices := []DailyPrice{
			{PriceDate: baseDate, ClosePrice: 100},
			{PriceDate: baseDate.Add(2 * time.Hour), ClosePrice: 110}, // same day overwrite
			{PriceDate: baseDate.AddDate(0, 0, 1), ClosePrice: 121},
		}
		retMap := buildDailyReturnMap(prices)
		assert.Len(t, retMap, 1)
		assert.InDelta(t, 0.10, retMap[baseDate.AddDate(0, 0, 1).Format("2006-01-02")], 1e-6)

		// Less than 15 overlap days
		_, _, okShort := computePearsonCorrelation(retMap, retMap)
		assert.False(t, okShort)

		// 16 constant returns (denom == 0)
		constMap := make(map[string]float64)
		varMap := make(map[string]float64)
		invMap := make(map[string]float64)
		for i := 0; i < 16; i++ {
			day := baseDate.AddDate(0, 0, i).Format("2006-01-02")
			constMap[day] = 0.01
			delta := 0.01
			if i%2 == 1 {
				delta = -0.02
			}
			varMap[day] = delta
			invMap[day] = -delta
		}

		_, _, okConst := computePearsonCorrelation(constMap, varMap)
		assert.False(t, okConst)

		corrNeg, overlap, okNeg := computePearsonCorrelation(varMap, invMap)
		assert.True(t, okNeg)
		assert.Equal(t, 16, overlap)
		assert.InDelta(t, -1.0, corrNeg, 1e-6)
	})
}

func TestMarketInsights_Service(t *testing.T) {
	t.Run("Validation errors and empty portfolio", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()

		_, err := s.GetPortfolioMarketInsights(context.Background(), "", "p1")
		assert.ErrorContains(t, err, "obrigatórios")

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(nil, errors.New("not found")).Once()
		_, err = s.GetPortfolioMarketInsights(context.Background(), "u1", "p1")
		assert.Error(t, err)

		repo.On("GetPortfolioByID", mock.Anything, "p-empty", "u1").Return(&Portfolio{ID: "p-empty", BaseCurrency: "BRL"}, nil).Once()
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p-empty", "u1").Return([]Transaction{}, nil).Once()
		emptyRes, err := s.GetPortfolioMarketInsights(context.Background(), "u1", "p-empty")
		assert.NoError(t, err)
		assert.Empty(t, emptyRes.Range52W)
		assert.False(t, emptyRes.HasCorrelationData)
	})

	t.Run("Top-10 truncation, 52w tie sorting, high/diversifier truncation, and false diversification alert", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		now := time.Now().UTC()

		repo.On("GetPortfolioByID", mock.Anything, "p-big", "u1").Return(&Portfolio{ID: "p-big", BaseCurrency: "BRL"}, nil).Once()

		// Create 11 active assets:
		// a1..a6 move identically (15+ pairs >= 0.60 -> truncated to 5, alert triggered)
		// a7 moves inversely to a1..a6 (6 pairs <= 0.25 -> truncated to 5)
		// a8, a9 have equal current price and no history -> tie in RangePositionPct -> sorted alphabetically
		// a10 has short history (< 15 overlap days) -> skipped in pair loop
		// a11 is smallest -> truncated out of top 10 correlation assets
		var txs []Transaction
		for i := 1; i <= 11; i++ {
			id := fmt.Sprintf("a%d", i)
			ticker := fmt.Sprintf("AST%02d", i)
			price := float64(100 - i)
			qty := 10.0
			if i <= 2 {
				qty = 100.0
			}
			txs = append(txs, Transaction{
				AssetID:      id,
				Ticker:       ticker,
				AssetType:    "STOCK_BR",
				Currency:     "BRL",
				Type:         "BUY",
				Quantity:     qty,
				UnitPrice:    price,
				TotalCost:    qty * price,
				ExchangeRate: 1,
				ExecutedAt:   now.AddDate(0, -6, 0),
			})
			ms.On("GetQuote", mock.Anything, ticker).Return(&market.Quote{Ticker: ticker, Price: price, Currency: "BRL"}, nil)
			ms.On("GetFundamentals", mock.Anything, ticker).Return(&market.Fundamentals{}, nil)

			var dp []DailyPrice
			if i <= 6 {
				for d := 20; d >= 0; d-- {
					p := 50.0 + float64(20-d)*1.5
					if d%2 == 1 {
						p += 2.0
					}
					dp = append(dp, DailyPrice{AssetID: id, PriceDate: now.AddDate(0, 0, -d), ClosePrice: p})
				}
			} else if i == 7 {
				for d := 20; d >= 0; d-- {
					p := 90.0 - float64(20-d)*1.5
					if d%2 == 1 {
						p -= 2.0
					}
					dp = append(dp, DailyPrice{AssetID: id, PriceDate: now.AddDate(0, 0, -d), ClosePrice: p})
				}
			} else if i == 10 {
				dp = append(dp,
					DailyPrice{AssetID: id, PriceDate: now.AddDate(0, 0, -2), ClosePrice: 40},
					DailyPrice{AssetID: id, PriceDate: now.AddDate(0, 0, -1), ClosePrice: 60},
				)
			}
			repo.On("GetDailyPrices", mock.Anything, id, mock.Anything, mock.Anything).Return(dp, nil)
		}

		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p-big", "u1").Return(txs, nil).Once()

		res, err := s.GetPortfolioMarketInsights(context.Background(), "u1", "p-big")
		assert.NoError(t, err)
		assert.Len(t, res.Range52W, 11)
		assert.True(t, res.HasCorrelationData)
		assert.True(t, res.FalseDiversificationAlert)
		assert.Len(t, res.HighCorrelationPairs, 5)
		assert.Len(t, res.DiversifierPairs, 5)
	})
}
