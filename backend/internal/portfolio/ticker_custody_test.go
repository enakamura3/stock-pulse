package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/onigiri/stock-pulse/backend/internal/dividend"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

type mockDividendProvider struct {
	mock.Mock
}

func (m *mockDividendProvider) GetDividends(ctx context.Context, ticker string, assetType string) ([]dividend.Event, error) {
	args := m.Called(ctx, ticker, assetType)
	if args.Get(0) != nil {
		return args.Get(0).([]dividend.Event), args.Error(1)
	}
	return nil, args.Error(1)
}

func TestService_GetAssetDividends(t *testing.T) {
	t.Run("Reads from asset_event when present in DB", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()

		repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4.SA").Return(&AssetMetadata{
			ID:        "asset-1",
			Ticker:    "PETR4.SA",
			Name:      "Petrobras PN",
			AssetType: "STOCK_BR",
			Currency:  "BRL",
		}, nil).Once()

		repo.On("GetAssetEvents", mock.Anything, "asset-1").Return([]AssetEvent{
			{
				ID:          "ev-1",
				AssetID:     "asset-1",
				Type:        "JCP",
				GrossAmount: 1.00,
				NetAmount:   1.00,
				CumDate:     time.Date(2025, 3, 10, 0, 0, 0, 0, time.UTC),
				PaymentDate: time.Date(2025, 3, 25, 0, 0, 0, 0, time.UTC),
			},
		}, nil).Once()

		items, err := s.GetAssetDividends(context.Background(), "PETR4")
		assert.NoError(t, err)
		assert.Len(t, items, 1)
		assert.Equal(t, "JCP", items[0].Type)
		assert.InDelta(t, 1.00, items[0].GrossAmount, 1e-6)
		assert.InDelta(t, 0.85, items[0].NetAmount, 1e-6)
		assert.Equal(t, "BRL", items[0].Currency)
	})

	t.Run("Falls back to DividendProvider for asset outside DB", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		dp := new(mockDividendProvider)
		s.WithDividendProvider(dp)

		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		ms.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{
			Ticker:   "AAPL",
			Name:     "Apple Inc.",
			Price:    200.0,
			Currency: "USD",
		}, nil).Once()
		dp.On("GetDividends", mock.Anything, "AAPL", "STOCK_US").Return([]dividend.Event{
			{
				Date:        time.Date(2025, 2, 10, 0, 0, 0, 0, time.UTC),
				PaymentDate: time.Date(2025, 2, 20, 0, 0, 0, 0, time.UTC),
				Amount:      0.50,
				Type:        "Dividendo",
			},
		}, nil).Once()

		items, err := s.GetAssetDividends(context.Background(), "AAPL")
		assert.NoError(t, err)
		assert.Len(t, items, 1)
		assert.InDelta(t, 0.50, items[0].GrossAmount, 1e-6)
		assert.InDelta(t, 0.35, items[0].NetAmount, 1e-6)
		assert.Equal(t, "USD", items[0].Currency)
	})

	t.Run("Returns empty slice for CRYPTO", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		dp := new(mockDividendProvider)
		s.WithDividendProvider(dp)

		repo.On("GetAssetMetadataByTicker", mock.Anything, "BTC-USD").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		ms.On("GetQuote", mock.Anything, "BTC-USD").Return(&market.Quote{
			Ticker:   "BTC-USD",
			Name:     "Bitcoin USD",
			Price:    60000.0,
			Currency: "USD",
		}, nil).Once()

		items, err := s.GetAssetDividends(context.Background(), "BTC-USD")
		assert.NoError(t, err)
		assert.Empty(t, items)
		dp.AssertNotCalled(t, "GetDividends", mock.Anything, mock.Anything, mock.Anything)
	})

	t.Run("Invalid empty ticker, DB CRYPTO, nil provider, provider error and sorting ties", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		_, err := s.GetAssetDividends(context.Background(), "  ")
		assert.Error(t, err)

		// DB asset with CRYPTO returns empty
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ETH-USD").Return(&AssetMetadata{
			ID: "a-eth", Ticker: "ETH-USD", AssetType: "CRYPTO", Currency: "USD",
		}, nil).Once()
		resCrypto, err := s.GetAssetDividends(context.Background(), "ETH-USD")
		assert.NoError(t, err)
		assert.Empty(t, resCrypto)

		// DB asset without events and nil dividendProvider returns empty
		repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4.SA").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4").Return(&AssetMetadata{
			ID: "a-petr", Ticker: "PETR4", AssetType: "STOCK_BR", Currency: "BRL",
		}, nil).Once()
		repo.On("GetAssetEvents", mock.Anything, "a-petr").Return([]AssetEvent{}, nil).Once()
		resNoProv, err := s.GetAssetDividends(context.Background(), "PETR4.SA")
		assert.NoError(t, err)
		assert.Empty(t, resNoProv)

		// Provider returns error -> graceful empty slice; and sorting with zero payment dates
		dp := new(mockDividendProvider)
		s.WithDividendProvider(dp)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "VALE3.SA").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		repo.On("GetAssetMetadataByTicker", mock.Anything, "VALE3").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		ms.On("GetQuote", mock.Anything, "VALE3.SA").Return((*market.Quote)(nil), errors.New("quote err")).Once()
		dp.On("GetDividends", mock.Anything, "VALE3.SA", "STOCK_BR").Return(([]dividend.Event)(nil), errors.New("ext err")).Once()
		resErr, err := s.GetAssetDividends(context.Background(), "VALE3.SA")
		assert.NoError(t, err)
		assert.Empty(t, resErr)

		// Sort tiebreaker & zero PaymentDate coverage (both sides)
		items := []AssetDividendItem{
			{CumDate: time.Date(2025, 2, 1, 0, 0, 0, 0, time.UTC), PaymentDate: time.Date(2025, 2, 15, 0, 0, 0, 0, time.UTC)},
			{CumDate: time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)},
			{CumDate: time.Date(2025, 2, 5, 0, 0, 0, 0, time.UTC), PaymentDate: time.Date(2025, 2, 15, 0, 0, 0, 0, time.UTC)},
		}
		sortAssetDividendsDesc(items)
		assert.Equal(t, time.Date(2025, 2, 5, 0, 0, 0, 0, time.UTC), items[0].CumDate)
	})
}

func TestService_GetTickerCustody(t *testing.T) {
	t.Run("Multi-portfolio with ACTIVE, CLOSED, NONE and CONSOLIDATED", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()

		now := time.Now().UTC()
		pastCum := now.AddDate(0, -2, 0)
		pastPay := now.AddDate(0, -1, 0)
		futureCum := now.AddDate(0, 0, 1)
		futurePay := now.AddDate(0, 0, 10)

		portfolios := []Portfolio{
			{ID: "p1", UserID: "u1", Name: "Carteira Principal", BaseCurrency: "BRL", IsDefault: true},
			{ID: "p2", UserID: "u1", Name: "Carteira Trade", BaseCurrency: "BRL", IsDefault: false},
			{ID: "p3", UserID: "u1", Name: "Carteira Reserva", BaseCurrency: "BRL", IsDefault: false},
		}
		repo.On("GetPortfoliosByUserID", mock.Anything, "u1").Return(portfolios, nil).Once()

		repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4.SA").Return(&AssetMetadata{
			ID:        "a-petr",
			Ticker:    "PETR4.SA",
			Name:      "Petrobras PN",
			AssetType: "STOCK_BR",
			Currency:  "BRL",
		}, nil).Once()

		ms.On("GetQuote", mock.Anything, "PETR4").Return((*market.Quote)(nil), errors.New("not found")).Once()
		ms.On("GetQuote", mock.Anything, "PETR4.SA").Return(&market.Quote{
			Ticker:   "PETR4.SA",
			Name:     "Petrobras PN",
			Price:    40.0,
			Currency: "BRL",
		}, nil).Once()
		ms.On("GetQuote", mock.Anything, "VALE3.SA").Return(&market.Quote{
			Ticker:   "VALE3.SA",
			Name:     "Vale ON",
			Price:    60.0,
			Currency: "BRL",
		}, nil).Once()

		repo.On("GetAssetEvents", mock.Anything, "a-petr").Return([]AssetEvent{
			{
				ID:          "ev-paid",
				AssetID:     "a-petr",
				Type:        "Dividendo",
				GrossAmount: 2.00,
				CumDate:     pastCum,
				PaymentDate: pastPay,
			},
			{
				ID:          "ev-future",
				AssetID:     "a-petr",
				Type:        "JCP",
				GrossAmount: 1.00,
				CumDate:     futureCum,
				PaymentDate: futurePay,
			},
		}, nil).Once()

		// p1: ACTIVE (100 PETR4.SA @ 30.00 = 3000 + 100 VALE3.SA @ 60.00 = 6000)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{
				ID:           "tx-1",
				PortfolioID:  "p1",
				AssetID:      "a-petr",
				Ticker:       "PETR4.SA",
				AssetName:    "Petrobras PN",
				AssetType:    "STOCK_BR",
				Currency:     "BRL",
				Type:         "BUY",
				Quantity:     100,
				UnitPrice:    30.0,
				TotalCost:    3000.0,
				ExchangeRate: 1.0,
				ExecutedAt:   now.AddDate(0, -6, 0),
			},
			{
				ID:           "tx-other",
				PortfolioID:  "p1",
				AssetID:      "a-vale",
				Ticker:       "VALE3.SA",
				AssetName:    "Vale ON",
				AssetType:    "STOCK_BR",
				Currency:     "BRL",
				Type:         "BUY",
				Quantity:     100,
				UnitPrice:    60.0,
				TotalCost:    6000.0,
				ExchangeRate: 1.0,
				ExecutedAt:   now.AddDate(0, -6, 0),
			},
		}, nil).Once()

		// p2: CLOSED (comprou 50 @ 20.00 = 1000, vendeu 50 @ 30.00 = 1500 => +500 realizado)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p2", "u1").Return([]Transaction{
			{
				ID:           "tx-2a",
				PortfolioID:  "p2",
				AssetID:      "a-petr",
				Ticker:       "PETR4.SA",
				AssetName:    "Petrobras PN",
				AssetType:    "STOCK_BR",
				Currency:     "BRL",
				Type:         "BUY",
				Quantity:     50,
				UnitPrice:    20.0,
				TotalCost:    1000.0,
				ExchangeRate: 1.0,
				ExecutedAt:   now.AddDate(0, -5, 0),
			},
			{
				ID:           "tx-2b",
				PortfolioID:  "p2",
				AssetID:      "a-petr",
				Ticker:       "PETR4.SA",
				AssetName:    "Petrobras PN",
				AssetType:    "STOCK_BR",
				Currency:     "BRL",
				Type:         "SELL",
				Quantity:     50,
				UnitPrice:    30.0,
				TotalCost:    1500.0,
				ExchangeRate: 1.0,
				ExecutedAt:   now.AddDate(0, -3, 0),
			},
		}, nil).Once()

		// p3: NONE
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p3", "u1").Return([]Transaction{}, nil).Once()

		resp, err := s.GetTickerCustody(context.Background(), "u1", "PETR4")
		assert.NoError(t, err)
		assert.NotNil(t, resp)
		assert.Equal(t, "PETR4.SA", resp.ResolvedTicker)
		assert.Equal(t, "STOCK_BR", resp.AssetType)
		assert.Len(t, resp.Portfolios, 3)

		p1 := resp.Portfolios[0]
		assert.Equal(t, "ACTIVE", p1.Status)
		assert.InDelta(t, 100.0, p1.Quantity, 1e-6)
		assert.InDelta(t, 30.0, p1.AveragePrice, 1e-6)
		assert.InDelta(t, 3000.0, p1.TotalCost, 1e-6)
		assert.InDelta(t, 4000.0, p1.CurrentValue, 1e-6)
		assert.InDelta(t, 1000.0, p1.ProfitLoss, 1e-6)
		assert.InDelta(t, 40.0, p1.PortfolioWeightPct, 1e-6) // 4000 / (4000 + 6000)
		assert.InDelta(t, 200.0, p1.DividendsReceived, 1e-6) // 100 * 2.00
		assert.InDelta(t, 85.0, p1.DividendsProvisioned, 1e-6) // 100 * 1.00 * 0.85 (JCP)
		assert.InDelta(t, (200.0/3000.0)*100.0, p1.YieldOnCost, 1e-6)
		assert.Len(t, p1.Transactions, 1)
		assert.Len(t, p1.Dividends, 2)

		p2 := resp.Portfolios[1]
		assert.Equal(t, "CLOSED", p2.Status)
		assert.InDelta(t, 0.0, p2.Quantity, 1e-6)
		assert.InDelta(t, 500.0, p2.RealizedPnL, 1e-6)
		assert.InDelta(t, 50.0, p2.TotalBoughtQty, 1e-6)
		assert.InDelta(t, 50.0, p2.TotalSoldQty, 1e-6)
		assert.Equal(t, 1, p2.BuyCount)
		assert.Equal(t, 1, p2.SellCount)
		assert.Len(t, p2.Transactions, 2)

		p3 := resp.Portfolios[2]
		assert.Equal(t, "NONE", p3.Status)
		assert.Empty(t, p3.Transactions)

		cons := resp.Consolidated
		assert.Equal(t, "CONSOLIDATED", cons.PortfolioID)
		assert.Equal(t, "ACTIVE", cons.Status)
		assert.InDelta(t, 100.0, cons.Quantity, 1e-6)
		assert.InDelta(t, 30.0, cons.AveragePrice, 1e-6)
		assert.InDelta(t, 1000.0, cons.ProfitLoss, 1e-6)
		assert.InDelta(t, 500.0, cons.RealizedPnL, 1e-6)
		assert.InDelta(t, 200.0, cons.DividendsReceived, 1e-6)
		assert.InDelta(t, 1700.0, cons.TotalReturn, 1e-6)
		assert.Equal(t, 2, cons.BuyCount)
		assert.Equal(t, 1, cons.SellCount)
		assert.Len(t, cons.Transactions, 3)
	})

	t.Run("Guards, corporate events, USD FX dividends, tx error fallback and all-CLOSED consolidated", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()

		_, err := s.GetTickerCustody(context.Background(), "", "AAPL")
		assert.Error(t, err)
		_, err = s.GetTickerCustody(context.Background(), "u1", " ")
		assert.Error(t, err)
		_, err = s.resolveAssetMetadataFlexible(context.Background(), "")
		assert.Error(t, err)

		repo.On("GetPortfoliosByUserID", mock.Anything, "u-err").Return(([]Portfolio)(nil), errors.New("db err")).Once()
		_, err = s.GetTickerCustody(context.Background(), "u-err", "AAPL")
		assert.Error(t, err)

		now := time.Now().UTC()
		repo.On("GetPortfoliosByUserID", mock.Anything, "u2").Return([]Portfolio{
			{ID: "p1", UserID: "u2", Name: "P1", BaseCurrency: "", IsDefault: true},
			{ID: "p2", UserID: "u2", Name: "P2", BaseCurrency: "BRL", IsDefault: false},
		}, nil).Once()

		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return(&AssetMetadata{
			ID: "a-aapl", Ticker: "AAPL", Name: "Apple Inc.", AssetType: "STOCK_US", Currency: "USD",
		}, nil).Once()
		ms.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{
			Ticker: "AAPL", Name: "Apple Inc.", Price: 200.0, Currency: "USD",
		}, nil).Once()
		ms.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Ticker: "USDBRL=X", Price: 5.0}, nil)
		ms.On("GetHistoricalExchangeRate", mock.Anything, mock.Anything).Return(5.0, nil).Once()
		ms.On("GetHistoricalExchangeRate", mock.Anything, mock.Anything).Return(0.0, errors.New("fx miss")).Once()

		evBeforeBuy := AssetEvent{ID: "ev0", AssetID: "a-aapl", Type: "Dividendo", GrossAmount: 1.0, CumDate: now.AddDate(0, -10, 0), PaymentDate: now.AddDate(0, -9, 0)}
		evPaid1 := AssetEvent{ID: "ev1", AssetID: "a-aapl", Type: "Dividendo", GrossAmount: 1.0, CumDate: now.AddDate(0, -4, 0), PaymentDate: now.AddDate(0, -3, 0)}
		evZeroPay1 := AssetEvent{ID: "ev3", AssetID: "a-aapl", Type: "Dividendo", GrossAmount: 0.5, CumDate: now.AddDate(0, -2, 0)}
		evZeroPay2 := AssetEvent{ID: "ev4", AssetID: "a-aapl", Type: "Dividendo", GrossAmount: 0.5, CumDate: now.AddDate(0, -2, 1)}
		evPaid2 := AssetEvent{ID: "ev2", AssetID: "a-aapl", Type: "Dividendo", GrossAmount: 1.0, CumDate: now.AddDate(0, -2, 0), PaymentDate: now.AddDate(0, -1, 0)}
		repo.On("GetAssetEvents", mock.Anything, "a-aapl").Return([]AssetEvent{evZeroPay1, evZeroPay2, evPaid1, evPaid2, evBeforeBuy}, nil).Once()

		// p1: BUY -> BONUS -> SPLIT -> REVERSE_SPLIT -> CONVERSION_OUT (all closed) on USD stock
		sameTime := now.AddDate(0, -5, 0)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u2").Return([]Transaction{
			{ID: "t1", PortfolioID: "p1", AssetID: "a-aapl", Ticker: "AAPL", Currency: "USD", Type: "BUY", Quantity: 10, UnitPrice: 100, ExecutedAt: sameTime, CreatedAt: sameTime},
			{ID: "t2", PortfolioID: "p1", AssetID: "a-aapl", Ticker: "AAPL", Currency: "USD", Type: "BONUS", Quantity: 2, UnitPrice: 0, ExecutedAt: sameTime, CreatedAt: sameTime.Add(time.Minute)},
			{ID: "t3", PortfolioID: "p1", AssetID: "a-aapl", Ticker: "AAPL", Currency: "USD", Type: "SPLIT", Quantity: 2, ExecutedAt: now.AddDate(0, -3, 0), CreatedAt: now},
			{ID: "t4", PortfolioID: "p1", AssetID: "a-aapl", Ticker: "AAPL", Currency: "USD", Type: "REVERSE_SPLIT", Quantity: 2, ExecutedAt: now.AddDate(0, -3, 0), CreatedAt: now.Add(time.Minute)},
			{ID: "t5", PortfolioID: "p1", AssetID: "a-aapl", Ticker: "AAPL", Currency: "USD", Type: "CONVERSION_OUT", Quantity: 12, UnitPrice: 0, ExecutedAt: now.AddDate(0, -1, 0), CreatedAt: now},
		}, nil).Once()
		// p2 returns error on GetTransactionsByPortfolioID -> graceful NONE
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p2", "u2").Return(([]Transaction)(nil), errors.New("tx err")).Once()

		resp, err := s.GetTickerCustody(context.Background(), "u2", "AAPL")
		assert.NoError(t, err)
		assert.Equal(t, "CLOSED", resp.Consolidated.Status)
		assert.Equal(t, "NONE", resp.Portfolios[1].Status)
		assert.True(t, resp.Consolidated.DividendsReceived > 0)

		// Also cover s.marketService == nil in fetchLiveQuoteForTicker and getCachedQuote, plus AssetID == "" and B3 miss returning nil
		sNilMarket := NewService(repo, nil, nil, nil, &dummyUOW{})
		assert.Nil(t, sNilMarket.fetchLiveQuoteForTicker(context.Background(), "AAPL"))

		ms.On("GetQuote", mock.Anything, "NONE4").Return((*market.Quote)(nil), errors.New("not found")).Once()
		ms.On("GetQuote", mock.Anything, "NONE4.SA").Return((*market.Quote)(nil), errors.New("not found")).Once()
		assert.Nil(t, s.fetchLiveQuoteForTicker(context.Background(), "NONE4"))

		repoNil := new(MockPortfolioRepo)
		sNilMktCustody := NewService(repoNil, nil, nil, nil, &dummyUOW{})
		repoNil.On("GetPortfoliosByUserID", mock.Anything, "u-nil").Return([]Portfolio{
			{ID: "p-nil", UserID: "u-nil", Name: "PNil", BaseCurrency: "BRL", IsDefault: true},
		}, nil).Once()
		repoNil.On("GetAssetMetadataByTicker", mock.Anything, "PETR4.SA").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		repoNil.On("GetAssetMetadataByTicker", mock.Anything, "PETR4").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		repoNil.On("GetTransactionsByPortfolioID", mock.Anything, "p-nil", "u-nil").Return([]Transaction{
			{ID: "tx-empty-aid", PortfolioID: "p-nil", AssetID: "", Ticker: "PETR4.SA", Currency: "BRL", Type: "BUY", Quantity: 10, UnitPrice: 30, TotalCost: 300, ExchangeRate: 1.0, ExecutedAt: now.AddDate(0, -1, 0)},
		}, nil).Once()
		respNilMkt, errNilMkt := sNilMktCustody.GetTickerCustody(context.Background(), "u-nil", "PETR4.SA")
		assert.NoError(t, errNilMkt)
		assert.Equal(t, "ACTIVE", respNilMkt.Consolidated.Status)

		// Also cover ACTIVE position in another ticker failing GetQuote (falls back to totalCost) + USD active position
		s2, repo2, ms2, _ := setupServiceTest()
		repo2.On("GetPortfoliosByUserID", mock.Anything, "u3").Return([]Portfolio{
			{ID: "p1", UserID: "u3", Name: "P1", BaseCurrency: "BRL", IsDefault: true},
		}, nil).Once()
		repo2.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
		ms2.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{Ticker: "AAPL", Name: "Apple", Price: 200.0, Currency: "USD"}, nil).Once()
		ms2.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Ticker: "USDBRL=X", Price: 5.0}, nil)
		ms2.On("GetQuote", mock.Anything, "FAIL3.SA").Return((*market.Quote)(nil), errors.New("quote err")).Once()
		repo2.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u3").Return([]Transaction{
			{ID: "t1", PortfolioID: "p1", AssetID: "a1", Ticker: "AAPL", Currency: "USD", Type: "BUY", Quantity: 1, UnitPrice: 100, ExchangeRate: 5.0, ExecutedAt: now.AddDate(0, -1, 0)},
			{ID: "t2", PortfolioID: "p1", AssetID: "a2", Ticker: "FAIL3.SA", Currency: "BRL", Type: "BUY", Quantity: 10, UnitPrice: 50, TotalCost: 500, ExchangeRate: 1.0, ExecutedAt: now.AddDate(0, -1, 0)},
		}, nil).Once()
		resp2, err := s2.GetTickerCustody(context.Background(), "u3", "AAPL")
		assert.NoError(t, err)
		assert.Equal(t, "ACTIVE", resp2.Consolidated.Status)
		assert.InDelta(t, 1000.0, resp2.Consolidated.CurrentValue, 1e-6)
		assert.InDelta(t, (1000.0/1500.0)*100.0, resp2.Consolidated.PortfolioWeightPct, 1e-6)

		// Also cover consolidated conversion across portfolios with different base currencies (BRL default + USD)
		s3, repo3, ms3, _ := setupServiceTest()
		repo3.On("GetPortfoliosByUserID", mock.Anything, "u-multi").Return([]Portfolio{
			{ID: "p-brl", UserID: "u-multi", Name: "Carteira BRL", BaseCurrency: "BRL", IsDefault: true},
			{ID: "p-usd", UserID: "u-multi", Name: "Carteira USD", BaseCurrency: "USD", IsDefault: false},
		}, nil).Once()
		repo3.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return(&AssetMetadata{
			ID: "a-aapl", Ticker: "AAPL", Name: "Apple Inc.", AssetType: "STOCK_US", Currency: "USD",
		}, nil).Once()
		repo3.On("GetAssetEvents", mock.Anything, "a-aapl").Return([]AssetEvent{}, nil).Once()
		ms3.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{Ticker: "AAPL", Name: "Apple Inc.", Price: 200.0, Currency: "USD"}, nil).Once()
		ms3.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Ticker: "USDBRL=X", Price: 5.0}, nil)
		repo3.On("GetTransactionsByPortfolioID", mock.Anything, "p-brl", "u-multi").Return([]Transaction{
			{ID: "tb1", PortfolioID: "p-brl", AssetID: "a-aapl", Ticker: "AAPL", Currency: "USD", Type: "BUY", Quantity: 10, UnitPrice: 100.0, TotalCost: 1000.0, ExchangeRate: 5.0, ExecutedAt: now.AddDate(0, -1, 0)},
		}, nil).Once()
		repo3.On("GetTransactionsByPortfolioID", mock.Anything, "p-usd", "u-multi").Return([]Transaction{
			{ID: "tu1", PortfolioID: "p-usd", AssetID: "a-aapl", Ticker: "AAPL", Currency: "USD", Type: "BUY", Quantity: 5, UnitPrice: 150.0, TotalCost: 750.0, ExchangeRate: 1.0, ExecutedAt: now.AddDate(0, -1, 0)},
		}, nil).Once()

		respMulti, errMulti := s3.GetTickerCustody(context.Background(), "u-multi", "AAPL")
		assert.NoError(t, errMulti)
		assert.Equal(t, "BRL", respMulti.Consolidated.BaseCurrency)
		assert.InDelta(t, 15.0, respMulti.Consolidated.Quantity, 1e-6)
		assert.InDelta(t, (10.0*100.0+5.0*150.0)/15.0, respMulti.Consolidated.AveragePrice, 1e-6)
		assert.InDelta(t, 8750.0, respMulti.Consolidated.TotalCost, 1e-6)
		assert.InDelta(t, 15000.0, respMulti.Consolidated.CurrentValue, 1e-6)
		assert.InDelta(t, 6250.0, respMulti.Consolidated.ProfitLoss, 1e-6)
	})
}

func TestHandler_TickerEndpoints(t *testing.T) {
	t.Run("GetAssetDividends success and missing ticker", func(t *testing.T) {
		h, s := setupHandlerTest()
		s.On("GetAssetDividends", mock.Anything, "PETR4.SA").Return([]AssetDividendItem{
			{Type: "Dividendo", GrossAmount: 1.5, NetAmount: 1.5, Currency: "BRL"},
		}, nil).Once()

		reqBad := reqWithUserAndParams(httptest.NewRequest("GET", "/assets//dividends", nil), "u1", map[string]string{})
		recBad := httptest.NewRecorder()
		h.GetAssetDividends(recBad, reqBad)
		assert.Equal(t, http.StatusBadRequest, recBad.Code)

		reqOk := reqWithUserAndParams(httptest.NewRequest("GET", "/assets/PETR4.SA/dividends", nil), "u1", map[string]string{"ticker": "PETR4.SA"})
		recOk := httptest.NewRecorder()
		h.GetAssetDividends(recOk, reqOk)
		assert.Equal(t, http.StatusOK, recOk.Code)
		assert.Contains(t, recOk.Body.String(), "Dividendo")

		s.On("GetAssetDividends", mock.Anything, "ERR.SA").Return(([]AssetDividendItem)(nil), errors.New("svc err")).Once()
		reqErr := reqWithUserAndParams(httptest.NewRequest("GET", "/assets/ERR.SA/dividends", nil), "u1", map[string]string{"ticker": "ERR.SA"})
		recErr := httptest.NewRecorder()
		h.GetAssetDividends(recErr, reqErr)
		assert.Equal(t, http.StatusInternalServerError, recErr.Code)
	})

	t.Run("GetTickerCustody unauthorized, missing ticker, and success", func(t *testing.T) {
		h, s := setupHandlerTest()

		reqUnauth := httptest.NewRequest("GET", "/assets/PETR4.SA/custody", nil)
		recUnauth := httptest.NewRecorder()
		h.GetTickerCustody(recUnauth, reqUnauth)
		assert.Equal(t, http.StatusUnauthorized, recUnauth.Code)

		reqBad := reqWithUserAndParams(httptest.NewRequest("GET", "/assets//custody", nil), "u1", map[string]string{})
		recBad := httptest.NewRecorder()
		h.GetTickerCustody(recBad, reqBad)
		assert.Equal(t, http.StatusBadRequest, recBad.Code)

		expected := &TickerCustodyResponse{
			ResolvedTicker: "PETR4.SA",
			AssetType:      "STOCK_BR",
			Currency:       "BRL",
			Consolidated: TickerPortfolioPosition{
				PortfolioID: "CONSOLIDATED",
				Status:      "ACTIVE",
				Quantity:    100,
			},
			Portfolios: []TickerPortfolioPosition{},
		}
		s.On("GetTickerCustody", mock.Anything, "u1", "PETR4.SA").Return(expected, nil).Once()

		reqOk := reqWithUserAndParams(httptest.NewRequest("GET", "/assets/PETR4.SA/custody", nil), "u1", map[string]string{"ticker": "PETR4.SA"})
		recOk := httptest.NewRecorder()
		h.GetTickerCustody(recOk, reqOk)
		assert.Equal(t, http.StatusOK, recOk.Code)

		var parsed TickerCustodyResponse
		err := json.Unmarshal(recOk.Body.Bytes(), &parsed)
		assert.NoError(t, err)
		assert.Equal(t, "PETR4.SA", parsed.ResolvedTicker)
		assert.Equal(t, "ACTIVE", parsed.Consolidated.Status)

		s.On("GetTickerCustody", mock.Anything, "u1", "ERR.SA").Return((*TickerCustodyResponse)(nil), errors.New("svc err")).Once()
		reqErr := reqWithUserAndParams(httptest.NewRequest("GET", "/assets/ERR.SA/custody", nil), "u1", map[string]string{"ticker": "ERR.SA"})
		recErr := httptest.NewRecorder()
		h.GetTickerCustody(recErr, reqErr)
		assert.Equal(t, http.StatusInternalServerError, recErr.Code)
	})
}
