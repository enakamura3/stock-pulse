package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

func TestTaxPreview_Handler(t *testing.T) {
	t.Run("Unauthorized", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/tax-preview", nil)
		rec := httptest.NewRecorder()
		h.GetTaxPreview(rec, req)
		assert.Equal(t, http.StatusUnauthorized, rec.Code)
	})

	t.Run("Missing portfolio ID", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios//tax-preview", nil), "u1", map[string]string{})
		rec := httptest.NewRecorder()
		h.GetTaxPreview(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Service error", func(t *testing.T) {
		h, s := setupHandlerTest()
		s.On("GetPortfolioTaxPreview", mock.Anything, "u1", "p1").Return((*TaxPreviewResponse)(nil), errors.New("erro tax")).Once()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios/p1/tax-preview", nil), "u1", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()
		h.GetTaxPreview(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
		assert.Contains(t, rec.Body.String(), "erro tax")
	})

	t.Run("Success", func(t *testing.T) {
		h, s := setupHandlerTest()
		expected := &TaxPreviewResponse{
			Years:          []int{2026},
			ByYear:         map[int]IrpfYearSummary{2026: {Year: 2026, ExemptDividends: 100}},
			BensEDireitos:  []IrpfAssetCostBasisItem{},
			TotalCostBasis: 1000,
			HasAnyData:     true,
		}
		s.On("GetPortfolioTaxPreview", mock.Anything, "u1", "p1").Return(expected, nil).Once()
		req := reqWithUserAndParams(httptest.NewRequest("GET", "/portfolios/p1/tax-preview", nil), "u1", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()
		h.GetTaxPreview(rec, req)
		assert.Equal(t, http.StatusOK, rec.Code)

		var parsed TaxPreviewResponse
		assert.NoError(t, json.Unmarshal(rec.Body.Bytes(), &parsed))
		assert.True(t, parsed.HasAnyData)
		assert.Equal(t, []int{2026}, parsed.Years)
	})
}

func TestTaxPreview_ClassifyTaxAssetClass(t *testing.T) {
	assert.Equal(t, taxClassFIIFiagro, ClassifyTaxAssetClass("FII", "BRL"))
	assert.Equal(t, taxClassFIIFiagro, ClassifyTaxAssetClass("FIAGRO", "BRL"))
	assert.Equal(t, taxClassActionsB3, ClassifyTaxAssetClass("STOCK_BR", "BRL"))
	assert.Equal(t, taxClassActionsB3, ClassifyTaxAssetClass("stock", ""))
	assert.Equal(t, taxClassExterior, ClassifyTaxAssetClass("STOCK_BR", "USD"))
	assert.Equal(t, taxClassExterior, ClassifyTaxAssetClass("ETF_BR", "BRL"))
	assert.Equal(t, taxClassExterior, ClassifyTaxAssetClass("BDR", "BRL"))
}

func TestTaxPreview_Service(t *testing.T) {
	t.Run("Validation and dependency errors", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()

		_, err := s.GetPortfolioTaxPreview(context.Background(), "", "p1")
		assert.ErrorContains(t, err, "obrigatórios")

		repo.On("GetPortfolioByID", mock.Anything, "p-err1", "u1").Return(nil, errors.New("not found")).Once()
		_, err = s.GetPortfolioTaxPreview(context.Background(), "u1", "p-err1")
		assert.Error(t, err)

		repo.On("GetPortfolioByID", mock.Anything, "p-err2", "u1").Return(&Portfolio{ID: "p-err2", BaseCurrency: "BRL"}, nil).Once()
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p-err2", "u1").Return(nil, errors.New("tx err")).Once()
		_, err = s.GetPortfolioTaxPreview(context.Background(), "u1", "p-err2")
		assert.Error(t, err)
	})

	t.Run("Empty portfolio returns fallback current BRT year", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p-empty", "u1").Return(&Portfolio{ID: "p-empty", BaseCurrency: ""}, nil).Once()
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p-empty", "u1").Return([]Transaction{}, nil).Once()

		res, err := s.GetPortfolioTaxPreview(context.Background(), "u1", "p-empty")
		assert.NoError(t, err)
		assert.False(t, res.HasAnyData)
		assert.Equal(t, []int{time.Now().In(brtFixedZone).Year()}, res.Years)
		assert.Empty(t, res.BensEDireitos)
	})

	t.Run("Full IRPF preview with PositionCalculator, orphan sell, FX quote, dividends, loss pool, and FI/TD", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		ms := new(MockMarketService)
		mp := new(MockMarketProvider)
		fi := new(MockFixedIncomeService)
		s := NewService(repo, ms, mp, fi, &dummyUOW{})

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil).Once()

		d2024Jan := time.Date(2024, 1, 10, 0, 0, 0, 0, time.UTC)
		d2024Feb := time.Date(2024, 2, 10, 0, 0, 0, 0, time.UTC)
		d2024Mar := time.Date(2024, 3, 10, 0, 0, 0, 0, time.UTC)
		d2025Jan := time.Date(2025, 1, 10, 0, 0, 0, 0, time.UTC)

		txs := []Transaction{
			// Invalid / ignored zero-date transaction even with positive quantity
			{ID: "tx-zero", AssetID: "a1", Ticker: "PETR4", AssetType: "STOCK_BR", Currency: "BRL", Type: "BUY", Quantity: 10, UnitPrice: 10, ExecutedAt: time.Time{}},
			// Same-day ordering: SPLIT (rank 0), BUY (rank 1), SELL (rank 2)
			{ID: "tx-buy-1", AssetID: "a1", Ticker: "PETR4.SA", AssetType: "STOCK_BR", Currency: "BRL", Type: "BUY", Quantity: 100, UnitPrice: 40, TotalCost: 4000, ExchangeRate: 0, ExecutedAt: d2024Jan, CreatedAt: d2024Jan.Add(time.Minute)},
			{ID: "tx-buy-1b", AssetID: "a1", Ticker: "PETR4.SA", AssetType: "STOCK_BR", Currency: "BRL", Type: "BUY", Quantity: 100, UnitPrice: 40, TotalCost: 4000, ExchangeRate: 1, ExecutedAt: d2024Jan, CreatedAt: d2024Jan.Add(2 * time.Minute)},
			// Loss in 2024-02 (sell 200 @ 30 -> avg 40 -> -2000 loss)
			{ID: "tx-sell-loss", AssetID: "a1", Ticker: "PETR4.SA", AssetType: "STOCK_BR", Currency: "BRL", Type: "SELL", Quantity: 200, UnitPrice: 30, TotalCost: 6000, ExchangeRate: 0, ExecutedAt: d2024Feb},
			// Exempt gain in 2024-03 (buy 100 @ 20, sell 100 @ 25 -> +500 gain, sales=2500 <= 20000 -> pool stays 2000)
			{ID: "tx-buy-2", AssetID: "a1", Ticker: "PETR4", AssetType: "STOCK_BR", Currency: "BRL", Type: "BUY", Quantity: 100, UnitPrice: 20, TotalCost: 2000, ExchangeRate: 1, ExecutedAt: d2024Mar, CreatedAt: d2024Mar},
			{ID: "tx-sell-ex", AssetID: "a1", Ticker: "PETR4", AssetType: "STOCK_BR", Currency: "BRL", Type: "SELL", Quantity: 100, UnitPrice: 25, TotalCost: 2500, ExchangeRate: 1, ExecutedAt: d2024Mar, CreatedAt: d2024Mar.Add(time.Minute)},
			// Taxable gain in 2025-01 (sales = 25000 > 20000, gain = 1000 -> pool 2000 -> 1000)
			{ID: "tx-buy-3", AssetID: "a1", Ticker: "PETR4", AssetType: "STOCK_BR", Currency: "BRL", Type: "BUY", Quantity: 1000, UnitPrice: 24, TotalCost: 24000, ExchangeRate: 1, ExecutedAt: d2025Jan, CreatedAt: d2025Jan},
			{ID: "tx-sell-tax", AssetID: "a1", Ticker: "PETR4", AssetType: "STOCK_BR", Currency: "BRL", Type: "SELL", Quantity: 1000, UnitPrice: 25, TotalCost: 25000, ExchangeRate: 1, ExecutedAt: d2025Jan, CreatedAt: d2025Jan.Add(time.Minute)},
			// Orphan sell in 2025-01 (no prior buy -> pnl equals saleProceeds = 200)
			{ID: "tx-sell-orphan", AssetID: "a-orph", Ticker: "ORPH3", AssetType: "STOCK_BR", Currency: "BRL", Type: "SELL", Quantity: 10, UnitPrice: 20, TotalCost: 200, ExchangeRate: 1, ExecutedAt: d2025Jan},
			// Split and remaining open position with empty AssetID/Name (quote error fallback to TotalCost)
			{ID: "tx-buy-fii", AssetID: "", Ticker: "ABCD11", AssetName: "", AssetType: " fii ", Currency: "BRL", Type: "BUY", Quantity: 10, UnitPrice: 100, TotalCost: 1000, ExchangeRate: 1, ExecutedAt: d2024Jan},
			{ID: "tx-split-fii", AssetID: "", Ticker: "ABCD11", AssetType: " fii ", Currency: "BRL", Type: "SPLIT", Quantity: 2, UnitPrice: 0, ExchangeRate: 1, ExecutedAt: d2024Jan},
			// USD open position to cover live quote + FX conversion in Bens e Direitos
			{ID: "tx-buy-usd", AssetID: "a-usd", Ticker: "AAPL", AssetName: "Apple", AssetType: "STOCK_US", Currency: "USD", Type: "BUY", Quantity: 2, UnitPrice: 100, TotalCost: 1000, ExchangeRate: 5.0, ExecutedAt: d2024Jan},
			// Zero-cost open position skipped from Bens e Direitos
			{ID: "tx-bonus-zero", AssetID: "a-zero-cost", Ticker: "FREE3", AssetType: "STOCK_BR", Currency: "BRL", Type: "BONUS", Quantity: 5, UnitPrice: 0, TotalCost: 0, ExchangeRate: 1, ExecutedAt: d2024Jan},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil).Once()

		ms.On("GetQuote", mock.Anything, "ABCD11").Return((*market.Quote)(nil), errors.New("quote err")).Once()
		ms.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{Ticker: "AAPL", Price: 110, Currency: "USD"}, nil).Once()
		ms.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Ticker: "USDBRL=X", Price: 5.5, Currency: "BRL"}, nil).Once()

		repo.On("GetAssetEvents", mock.Anything, "a1").Return([]AssetEvent{
			// Ignored: zero amount on valid date
			{AssetID: "a1", Type: "Dividendo", GrossAmount: 0, NetAmount: 0, CumDate: d2024Jan, PaymentDate: d2024Jan},
			// Exempt dividend falling back to CumDate
			{AssetID: "a1", Type: "Dividendo", GrossAmount: 0.5, NetAmount: 0.5, CumDate: d2024Jan, PaymentDate: time.Time{}},
			// JCP with explicit Gross > Net
			{AssetID: "a1", Type: "JCP", GrossAmount: 1.0, NetAmount: 0.85, CumDate: d2024Jan, PaymentDate: d2024Feb},
			// JCP with Gross == Net (inferred 15% withholding)
			{AssetID: "a1", Type: "JCP", GrossAmount: 0.85, NetAmount: 0.85, CumDate: d2024Jan, PaymentDate: d2024Mar},
		}, nil)
		repo.On("GetAssetEvents", mock.Anything, "a-orph").Return([]AssetEvent{}, nil)
		repo.On("GetAssetEvents", mock.Anything, "").Return([]AssetEvent{
			{AssetID: "", Type: "Rendimento", GrossAmount: 1.0, NetAmount: 1.0, CumDate: d2024Jan, PaymentDate: d2024Feb},
		}, nil)
		repo.On("GetAssetEvents", mock.Anything, "a-usd").Return([]AssetEvent{}, nil)
		repo.On("GetAssetEvents", mock.Anything, "a-zero-cost").Return([]AssetEvent{}, nil)

		fi.On("GetPortfolioPositions", mock.Anything, "p1").Return([]fixedincome.Position{
			{TotalInvested: 0},
			{Asset: fixedincome.Asset{}, TotalInvested: 5000, NetValue: 5500},
		}, nil).Once()
		fi.On("GetTreasuryPositions", mock.Anything, "p1").Return([]fixedincome.TreasuryPosition{
			{TotalInvested: 0},
			{TransactionID: "td1", Ticker: "Tesouro Selic 2029", Quantity: 1, UnitPrice: 3000, TotalInvested: 3000, NetValue: 3200},
		}, nil).Once()

		res, err := s.GetPortfolioTaxPreview(context.Background(), "u1", "p1")
		assert.NoError(t, err)
		assert.True(t, res.HasAnyData)
		assert.Equal(t, []int{2025, 2024}, res.Years)
		assert.Len(t, res.BensEDireitos, 4) // FI (5000), TD (3000), ABCD11 (1000), AAPL (1000) sorted desc
		assert.InDelta(t, 10000.0, res.TotalCostBasis, 1e-6)

		var foundUSD bool
		for _, item := range res.BensEDireitos {
			if item.Ticker == "AAPL" {
				foundUSD = true
				assert.InDelta(t, 1210.0, item.CurrentValue, 1e-6) // 2 * 110 * 5.5
			}
		}
		assert.True(t, foundUSD)

		y2024 := res.ByYear[2024]
		assert.Greater(t, y2024.ExemptDividends, 0.0)
		assert.Greater(t, y2024.FIIYields, 0.0)
		assert.Greater(t, y2024.JCPNet, 0.0)
		assert.Greater(t, y2024.JCPIRWithheld, 0.0)
		assert.InDelta(t, 2000.0, y2024.Classes[0].AccumulatedLossEndOfYear, 1e-6)

		y2025 := res.ByYear[2025]
		// 2025-01 taxable gain: 1000 (PETR4) + 200 (ORPH3) = 1200 -> pool 2000 - 1200 = 800
		assert.InDelta(t, 800.0, y2025.Classes[0].AccumulatedLossEndOfYear, 1e-6)
		assert.InDelta(t, 25200.0, y2025.Classes[0].SalesVolume, 1e-6)

		repo.AssertNumberOfCalls(t, "GetPortfolioByID", 1)
		repo.AssertNumberOfCalls(t, "GetTransactionsByPortfolioID", 1)
	})

	t.Run("FI and Treasury errors are logged without failing response", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		ms := new(MockMarketService)
		mp := new(MockMarketProvider)
		fi := new(MockFixedIncomeService)
		s := NewService(repo, ms, mp, fi, &dummyUOW{})

		repo.On("GetPortfolioByID", mock.Anything, "p-fi-err", "u1").Return(&Portfolio{ID: "p-fi-err", BaseCurrency: "BRL"}, nil).Once()
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p-fi-err", "u1").Return([]Transaction{}, nil).Once()
		fi.On("GetPortfolioPositions", mock.Anything, "p-fi-err").Return(nil, errors.New("fi db err")).Once()
		fi.On("GetTreasuryPositions", mock.Anything, "p-fi-err").Return(nil, errors.New("td db err")).Once()

		res, err := s.GetPortfolioTaxPreview(context.Background(), "u1", "p-fi-err")
		assert.NoError(t, err)
		assert.False(t, res.HasAnyData)
		assert.Empty(t, res.BensEDireitos)
	})
}
