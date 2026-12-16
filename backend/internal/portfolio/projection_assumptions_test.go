package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

func TestProjectionAssumptions_Handler(t *testing.T) {
	t.Run("Unauthorized", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/projection-assumptions", nil)
		rec := httptest.NewRecorder()
		h.GetProjectionAssumptions(rec, req)
		assert.Equal(t, http.StatusUnauthorized, rec.Code)
	})

	t.Run("Missing portfolio ID", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios//projection-assumptions", nil), "u1", map[string]string{})
		rec := httptest.NewRecorder()
		h.GetProjectionAssumptions(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Invalid as_of param", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios/p1/projection-assumptions?as_of=invalid-date", nil), "u1", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()
		h.GetProjectionAssumptions(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
		assert.Contains(t, rec.Body.String(), "as_of inválido")
	})

	t.Run("Service error", func(t *testing.T) {
		h, s := setupHandlerTest()
		s.On("GetProjectionAssumptions", mock.Anything, "u1", "p1", "2024-06-01").Return((*ProjectionAssumptionsResponse)(nil), errors.New("falha carteira")).Once()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios/p1/projection-assumptions?as_of=2024-06-01", nil), "u1", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()
		h.GetProjectionAssumptions(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
		assert.Contains(t, rec.Body.String(), "falha carteira")
	})

	t.Run("Success", func(t *testing.T) {
		h, s := setupHandlerTest()
		expected := &ProjectionAssumptionsResponse{
			AsOfDate:    "2025-01-15",
			Recommended: "10Y",
			Window5Y: AssumptionWindow{
				Years:      5,
				StartDate:  "2020-01-15",
				EndDate:    "2025-01-15",
				CDIAnnual:  AssumptionMetric{Value: 10.5, HasData: true, Source: "BCB (CDI)", SampleSize: 1260},
				IPCAAnnual: AssumptionMetric{Value: 5.5, HasData: true, Source: "BCB (IPCA)", SampleSize: 60},
			},
			Window10Y: AssumptionWindow{
				Years:      10,
				StartDate:  "2015-01-15",
				EndDate:    "2025-01-15",
				CDIAnnual:  AssumptionMetric{Value: 10.2, HasData: true, Source: "BCB (CDI)", SampleSize: 2520},
				IPCAAnnual: AssumptionMetric{Value: 5.8, HasData: true, Source: "BCB (IPCA)", SampleSize: 120},
			},
		}
		s.On("GetProjectionAssumptions", mock.Anything, "u1", "p1", "").Return(expected, nil).Once()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios/p1/projection-assumptions", nil), "u1", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()
		h.GetProjectionAssumptions(rec, req)
		assert.Equal(t, http.StatusOK, rec.Code)

		var parsed ProjectionAssumptionsResponse
		assert.NoError(t, json.Unmarshal(rec.Body.Bytes(), &parsed))
		assert.Equal(t, "10Y", parsed.Recommended)
		assert.InDelta(t, 10.5, parsed.Window5Y.CDIAnnual.Value, 1e-6)
	})
}

func TestProjectionAssumptions_Calculators(t *testing.T) {
	asOf := time.Date(2025, 1, 15, 0, 0, 0, 0, time.UTC)
	start5Y := asOf.AddDate(-5, 0, 0)

	t.Run("computeCDICAGR insufficient and valid", func(t *testing.T) {
		mShort := computeCDICAGR([]fixedincome.IndexRate{{Date: start5Y, Rate: 0.04}}, start5Y, asOf)
		assert.False(t, mShort.HasData)

		// Include invalid negative rate (dailyFactor <= 0) to verify filtering
		rates := []fixedincome.IndexRate{
			{Date: start5Y.AddDate(0, 0, 1), Rate: -150.0},
		}
		for i := 0; i < 252; i++ {
			rates = append(rates, fixedincome.IndexRate{
				Indexer: "CDI",
				Date:    asOf.AddDate(0, 0, -i),
				Rate:    0.04,
			})
		}
		mOk := computeCDICAGR(rates, start5Y, asOf)
		assert.True(t, mOk.HasData)
		assert.Equal(t, 252, mOk.SampleSize)
		assert.InDelta(t, 10.6, mOk.Value, 0.2)
	})

	t.Run("computeIPCACAGR insufficient and valid", func(t *testing.T) {
		mShort := computeIPCACAGR([]fixedincome.IndexRate{{Date: asOf, Rate: 0.4}}, start5Y, asOf)
		assert.False(t, mShort.HasData)

		var rates []fixedincome.IndexRate
		rates = append(rates, fixedincome.IndexRate{Date: start5Y, Rate: -120.0})
		for i := 0; i < 12; i++ {
			rates = append(rates, fixedincome.IndexRate{
				Indexer: "IPCA",
				Date:    asOf.AddDate(0, -i, 0),
				Rate:    0.40,
			})
		}
		mOk := computeIPCACAGR(rates, start5Y, asOf)
		assert.True(t, mOk.HasData)
		assert.Equal(t, 12, mOk.SampleSize)
		assert.InDelta(t, 4.91, mOk.Value, 0.05)
	})

	t.Run("computeIBOVRealCAGR edge cases and valid", func(t *testing.T) {
		ipcaOk := AssumptionMetric{Value: 5.0, HasData: true}
		ipcaMissing := AssumptionMetric{HasData: false}

		// No data or missing IPCA
		assert.False(t, computeIBOVRealCAGR(nil, ipcaOk, start5Y, asOf).HasData)
		assert.False(t, computeIBOVRealCAGR([]fixedincome.IndexRate{
			{Date: start5Y, Rate: 100000},
			{Date: asOf, Rate: 130000},
		}, ipcaMissing, start5Y, asOf).HasData)

		// Span < 0.5 year
		assert.False(t, computeIBOVRealCAGR([]fixedincome.IndexRate{
			{Date: asOf.AddDate(0, -2, 0), Rate: 100000},
			{Date: asOf, Rate: 110000},
		}, ipcaOk, start5Y, asOf).HasData)

		// Valid span + ignore zero/negative points
		mOk := computeIBOVRealCAGR([]fixedincome.IndexRate{
			{Date: start5Y, Rate: 0.0},
			{Date: asOf.AddDate(-5, 0, 0), Rate: 100000.0},
			{Date: asOf, Rate: 150000.0},
		}, ipcaOk, start5Y, asOf)
		assert.True(t, mOk.HasData)
		assert.Equal(t, 2, mOk.SampleSize)
		assert.Greater(t, mOk.Value, 2.0)
	})

	t.Run("computePortfolioHistoricalDY slices, PaymentDate fallback, zero events, DY fallback", func(t *testing.T) {
		posA := Position{AssetID: "a1", Ticker: "ABCD11.SA", Quantity: 100, CurrentValue: 10000, DividendYield: 8.0}
		posB := Position{AssetID: "a2", Ticker: "PETR4.SA", Quantity: 50, CurrentValue: 10000, DividendYield: 6.0}
		posSkip := Position{AssetID: "", Quantity: 0, CurrentValue: 0}

		prices := map[string][]DailyPrice{
			"a1": {
				{AssetID: "a1", PriceDate: asOf.AddDate(0, -3, 0), ClosePrice: 100.0},
				{AssetID: "a1", PriceDate: asOf.AddDate(-1, -3, 0), ClosePrice: 100.0},
			},
		}
		events := map[string][]AssetEvent{
			"a1": {
				// GrossAmount <= 0 skipped
				{AssetID: "a1", CumDate: asOf.AddDate(0, -2, 0), GrossAmount: 0},
				// PaymentDate zero falls back to CumDate
				{AssetID: "a1", CumDate: asOf.AddDate(0, -2, 0), GrossAmount: 10.0},
				// Explicit PaymentDate in slice 1 (1..2 years ago)
				{AssetID: "a1", CumDate: asOf.AddDate(-1, -4, 0), PaymentDate: asOf.AddDate(-1, -2, 0), GrossAmount: 8.0},
			},
		}

		// Both a1 (9.0% from 2 slices avg) and a2 (6.0% fallback because no daily prices)
		dyMetric := computePortfolioHistoricalDY([]Position{posSkip, posA, posB}, prices, events, asOf, 5)
		assert.True(t, dyMetric.HasData)
		assert.Equal(t, 2, dyMetric.SampleSize)
		assert.InDelta(t, 7.5, dyMetric.Value, 1e-6)

		// Empty portfolio -> HasData false
		emptyMetric := computePortfolioHistoricalDY([]Position{posSkip}, prices, events, asOf, 5)
		assert.False(t, emptyMetric.HasData)
	})
}

func TestProjectionAssumptions_Service(t *testing.T) {
	t.Run("Validation errors and portfolio details error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()

		_, err := s.GetProjectionAssumptions(context.Background(), "", "p1", "")
		assert.ErrorContains(t, err, "obrigatórios")

		_, err = s.GetProjectionAssumptions(context.Background(), "u1", "p1", "not-a-date")
		assert.ErrorContains(t, err, "as_of inválido")

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(nil, errors.New("not found")).Once()
		_, err = s.GetProjectionAssumptions(context.Background(), "u1", "p1", "2025-01-15")
		assert.Error(t, err)
	})

	t.Run("Full computation with market ^BVSP fallback and Redis set/hit/error", func(t *testing.T) {
		mr := miniredis.RunT(t)
		rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})

		repo := new(MockPortfolioRepo)
		ms := new(MockMarketService)
		mp := new(MockMarketProvider)
		fiService := new(MockFixedIncomeService)
		s := NewService(repo, ms, mp, fiService, &dummyUOW{}).WithCache(rdb)

		asOf := time.Date(2025, 1, 15, 0, 0, 0, 0, time.UTC)

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{AssetID: "a1", Ticker: "PETR4.SA", Currency: "BRL", Type: "BUY", Quantity: 100, UnitPrice: 30.0, TotalCost: 3000.0, ExchangeRate: 1.0, ExecutedAt: asOf.AddDate(-2, 0, 0)},
		}, nil)
		ms.On("GetQuote", mock.Anything, "PETR4.SA").Return(&market.Quote{Ticker: "PETR4.SA", Price: 40.0, Currency: "BRL"}, nil)
		ms.On("GetFundamentals", mock.Anything, "PETR4.SA").Return(&market.Fundamentals{DividendYield: 7.0}, nil)

		// Macro series: CDI (30 points), IPCA (24 monthly points), IBOV from index_rates empty -> falls back to ^BVSP
		var cdiRates, ipcaRates []fixedincome.IndexRate
		for i := 0; i < 60; i++ {
			cdiRates = append(cdiRates, fixedincome.IndexRate{Indexer: "CDI", Date: asOf.AddDate(0, 0, -i*10), Rate: 0.04})
		}
		for i := 0; i < 120; i++ {
			ipcaRates = append(ipcaRates, fixedincome.IndexRate{Indexer: "IPCA", Date: asOf.AddDate(0, -i, 0), Rate: 0.40})
		}
		fiService.On("GetIndexRates", mock.Anything, "CDI", mock.Anything, mock.Anything).Return(cdiRates, nil)
		fiService.On("GetIndexRates", mock.Anything, "IPCA", mock.Anything, mock.Anything).Return(ipcaRates, nil)
		fiService.On("GetIndexRates", mock.Anything, "IBOV", mock.Anything, mock.Anything).Return([]fixedincome.IndexRate{}, nil)
		ms.On("GetHistoricalPrices", mock.Anything, "^BVSP", "10y").Return([]market.HistoricalPrice{
			{Date: asOf.AddDate(-10, 0, 1), Close: 50000},
			{Date: asOf.AddDate(-5, 0, 1), Close: 100000},
			{Date: asOf, Close: 120000},
		}, nil)

		repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{
			{AssetID: "a1", PriceDate: asOf.AddDate(0, -3, 0), ClosePrice: 40.0},
		}, nil)
		repo.On("GetAssetEvents", mock.Anything, "a1").Return([]AssetEvent{
			{AssetID: "a1", CumDate: asOf.AddDate(0, -2, 0), PaymentDate: asOf.AddDate(0, -1, 0), GrossAmount: 4.0},
		}, nil)

		// 1st call: computes and caches in miniredis
		res1, err := s.GetProjectionAssumptions(context.Background(), "u1", "p1", "2025-01-15")
		assert.NoError(t, err)
		assert.Equal(t, "2025-01-15", res1.AsOfDate)
		assert.True(t, res1.Window10Y.CDIAnnual.HasData)
		assert.True(t, res1.Window10Y.IPCAAnnual.HasData)
		assert.True(t, res1.Window10Y.RVAppreciationRealAnnual.HasData)
		assert.True(t, res1.Window10Y.RVDYAnnual.HasData)
		assert.InDelta(t, 10.0, res1.Window10Y.RVDYAnnual.Value, 1e-6)

		// 2nd call: reads macro cache hit from miniredis without re-querying fiService
		res2, err := s.GetProjectionAssumptions(context.Background(), "u1", "p1", "2025-01-15")
		assert.NoError(t, err)
		assert.InDelta(t, res1.Window5Y.CDIAnnual.Value, res2.Window5Y.CDIAnnual.Value, 1e-6)
		fiService.AssertNumberOfCalls(t, "GetIndexRates", 3)

		// 3rd call with default asOf (empty string) after closing miniredis -> triggers Redis Set warning branch cleanly
		mr.Close()
		res3, err := s.GetProjectionAssumptions(context.Background(), "u1", "p1", "")
		assert.NoError(t, err)
		assert.Equal(t, "10Y", res3.Recommended)
	})
}
