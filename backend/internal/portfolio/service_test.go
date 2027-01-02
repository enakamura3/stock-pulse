package portfolio

import (
	"bytes"
	"context"
	"errors"
	"math"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"github.com/onigiri/stock-pulse/backend/internal/dividend"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

type MockPortfolioRepo struct {
	mock.Mock
}

func (m *MockPortfolioRepo) CreatePortfolio(ctx context.Context, userID, name, baseCurrency string) (*Portfolio, error) {
	args := m.Called(ctx, userID, name, baseCurrency)
	if args.Get(0) != nil {
		return args.Get(0).(*Portfolio), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) GetPortfoliosByUserID(ctx context.Context, userID string) ([]Portfolio, error) {
	args := m.Called(ctx, userID)
	if args.Get(0) != nil {
		return args.Get(0).([]Portfolio), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) GetPortfolioByID(ctx context.Context, id, userID string) (*Portfolio, error) {
	args := m.Called(ctx, id, userID)
	if args.Get(0) != nil {
		return args.Get(0).(*Portfolio), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) SetDefaultPortfolio(ctx context.Context, portfolioID, userID string) error {
	return m.Called(ctx, portfolioID, userID).Error(0)
}

func (m *MockPortfolioRepo) DeletePortfolio(ctx context.Context, id, userID string) error {
	return m.Called(ctx, id, userID).Error(0)
}

func (m *MockPortfolioRepo) CreateTransaction(ctx context.Context, tx *Transaction) (*Transaction, error) {
	args := m.Called(ctx, tx)
	if args.Get(0) != nil {
		return args.Get(0).(*Transaction), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) UpdateTransaction(ctx context.Context, tx Transaction) error {
	return m.Called(ctx, tx).Error(0)
}

func (m *MockPortfolioRepo) GetTransactionsByPortfolioID(ctx context.Context, portfolioID, userID string) ([]Transaction, error) {
	args := m.Called(ctx, portfolioID, userID)
	if args.Get(0) != nil {
		return args.Get(0).([]Transaction), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) DeleteTransaction(ctx context.Context, txID, portfolioID, userID string) error {
	return m.Called(ctx, txID, portfolioID, userID).Error(0)
}

func (m *MockPortfolioRepo) SaveDailyPrices(ctx context.Context, assetID string, prices []DailyPrice) error {
	return m.Called(ctx, assetID, prices).Error(0)
}

func (m *MockPortfolioRepo) GetDailyPrices(ctx context.Context, assetID string, startDate, endDate time.Time) ([]DailyPrice, error) {
	args := m.Called(ctx, assetID, startDate, endDate)
	if args.Get(0) != nil {
		return args.Get(0).([]DailyPrice), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) GetDailyPricesBatch(ctx context.Context, assetIDs []string, startDate, endDate time.Time) ([]DailyPrice, error) {
	var allPrices []DailyPrice
	for _, id := range assetIDs {
		prices, err := m.GetDailyPrices(ctx, id, startDate, endDate)
		if err != nil && err.Error() != "ignored" { // Avoid failing immediately if a specific test ignores some errors
			// Wait, the tests might mock errors. If err is returned, maybe we just return it.
			return nil, err
		}
		allPrices = append(allPrices, prices...)
	}
	return allPrices, nil
}

func (m *MockPortfolioRepo) GetAssetByTicker(ctx context.Context, ticker string) (string, error) {
	args := m.Called(ctx, ticker)
	return args.String(0), args.Error(1)
}

func (m *MockPortfolioRepo) GetAssetAndCurrencyByTicker(ctx context.Context, ticker string) (string, string, error) {
	args := m.Called(ctx, ticker)
	return args.String(0), args.String(1), args.Error(2)
}

func (m *MockPortfolioRepo) GetAssetMetadataByTicker(ctx context.Context, ticker string) (*AssetMetadata, error) {
	args := m.Called(ctx, ticker)
	if args.Get(0) != nil {
		return args.Get(0).(*AssetMetadata), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) UpdateAssetType(ctx context.Context, assetID, assetType string) error {
	args := m.Called(ctx, assetID, assetType)
	return args.Error(0)
}

func (m *MockPortfolioRepo) UpdateAssetSector(ctx context.Context, assetID, sector string) error {
	args := m.Called(ctx, assetID, sector)
	return args.Error(0)
}

func (m *MockPortfolioRepo) CreateAsset(ctx context.Context, ticker, name, assetType, currency string) (string, error) {
	args := m.Called(ctx, ticker, name, assetType, currency)
	return args.String(0), args.Error(1)
}

func (m *MockPortfolioRepo) GetAllAssets(ctx context.Context) ([]AssetCompact, error) {
	args := m.Called(ctx)
	if args.Get(0) != nil {
		return args.Get(0).([]AssetCompact), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) GetAllAssetsMetadata(ctx context.Context) ([]AssetMetadata, error) {
	args := m.Called(ctx)
	if args.Get(0) != nil {
		return args.Get(0).([]AssetMetadata), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) UpsertAssetEvent(ctx context.Context, event AssetEvent) error {
	args := m.Called(ctx, event)
	return args.Error(0)
}

func (m *MockPortfolioRepo) GetAssetEvents(ctx context.Context, assetID string) ([]AssetEvent, error) {
	args := m.Called(ctx, assetID)
	if args.Get(0) != nil {
		return args.Get(0).([]AssetEvent), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockPortfolioRepo) GetAssetEventsByDate(ctx context.Context, assetID string, exDate time.Time) ([]AssetEvent, error) {
	args := m.Called(ctx, assetID, exDate)
	return args.Get(0).([]AssetEvent), args.Error(1)
}

func (m *MockPortfolioRepo) UpdateAssetEventValueByID(ctx context.Context, eventID, newType string, newGross, newNet float64, newPayment time.Time) error {
	args := m.Called(ctx, eventID, newType, newGross, newNet, newPayment)
	return args.Error(0)
}

type MockMarketService struct {
	mock.Mock
}

func (m *MockMarketService) GetQuote(ctx context.Context, ticker string) (*market.Quote, error) {
	args := m.Called(ctx, ticker)
	if args.Get(0) != nil {
		return args.Get(0).(*market.Quote), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockMarketService) GetFundamentals(ctx context.Context, ticker string) (*market.Fundamentals, error) {
	args := m.Called(ctx, ticker)
	if args.Get(0) != nil {
		return args.Get(0).(*market.Fundamentals), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockMarketService) SearchAssets(ctx context.Context, query string) ([]market.SearchResult, error) {
	args := m.Called(ctx, query)
	return args.Get(0).([]market.SearchResult), args.Error(1)
}

func (m *MockMarketService) GetDividends(ctx context.Context, ticker string, assetType string) ([]dividend.Event, error) {
	args := m.Called(ctx, ticker, assetType)
	return args.Get(0).([]dividend.Event), args.Error(1)
}

type mockMarketServiceWithSector struct {
	*MockMarketService
}

func (m *mockMarketServiceWithSector) ResolveAssetSector(ctx context.Context, ticker, assetType string) (string, error) {
	args := m.Called(ctx, ticker, assetType)
	return args.String(0), args.Error(1)
}

func (m *MockMarketService) GetHistoricalPrices(ctx context.Context, ticker string, rangePeriod string) ([]market.HistoricalPrice, error) {
	args := m.Called(ctx, ticker, rangePeriod)
	if args.Get(0) != nil {
		return args.Get(0).([]market.HistoricalPrice), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockMarketService) GetHistoricalPricesBetween(ctx context.Context, ticker string, period1, period2 int64) ([]market.HistoricalPrice, error) {
	args := m.Called(ctx, ticker, period1, period2)
	if args.Get(0) != nil {
		return args.Get(0).([]market.HistoricalPrice), args.Error(1)
	}
	return nil, args.Error(1)
}

type MockMarketProvider struct {
	mock.Mock
}

func (m *MockMarketProvider) GetQuote(ctx context.Context, ticker string) (*market.Quote, error) {
	args := m.Called(ctx, ticker)
	if args.Get(0) != nil {
		return args.Get(0).(*market.Quote), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockMarketProvider) SearchAssets(ctx context.Context, query string) ([]market.SearchResult, error) {
	args := m.Called(ctx, query)
	return args.Get(0).([]market.SearchResult), args.Error(1)
}

func (m *MockMarketProvider) GetHistoricalPrices(ctx context.Context, ticker string, rangePeriod string) ([]market.HistoricalPrice, error) {
	args := m.Called(ctx, ticker, rangePeriod)
	if args.Get(0) != nil {
		return args.Get(0).([]market.HistoricalPrice), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockMarketProvider) GetHistoricalPricesBetween(ctx context.Context, ticker string, period1, period2 int64) ([]market.HistoricalPrice, error) {
	args := m.Called(ctx, ticker, period1, period2)
	if args.Get(0) != nil {
		return args.Get(0).([]market.HistoricalPrice), args.Error(1)
	}
	return nil, args.Error(1)
}

type dummyUOW struct{}

func (d *dummyUOW) Do(ctx context.Context, fn func(ctx context.Context) error) error {
	return fn(ctx)
}

func setupServiceTest() (*Service, *MockPortfolioRepo, *MockMarketService, *MockMarketProvider) {
	repo := new(MockPortfolioRepo)
	ms := new(MockMarketService)
	mp := new(MockMarketProvider)
	uow := &dummyUOW{}
	s := NewService(repo, ms, mp, nil, uow)
	s.WithAssetEnsurer(s.assetEnsurer)
	return s, repo, ms, mp
}

func TestService_CreatePortfolio(t *testing.T) {
	s, repo, _, _ := setupServiceTest()
	repo.On("CreatePortfolio", mock.Anything, "u1", "My Port", "USD").Return(&Portfolio{ID: "p1"}, nil)

	p, err := s.CreatePortfolio(context.Background(), "u1", "My Port", "USD")
	assert.NoError(t, err)
	assert.Equal(t, "p1", p.ID)

	_, err = s.CreatePortfolio(context.Background(), "u1", "  ", "USD")
	assert.ErrorContains(t, err, "não pode ser vazio")

	repo.On("CreatePortfolio", mock.Anything, "u2", "My Port", "BRL").Return(&Portfolio{ID: "p2"}, nil)
	p, err = s.CreatePortfolio(context.Background(), "u2", "My Port", "")
	assert.NoError(t, err)
	assert.Equal(t, "p2", p.ID)
}
func TestService_GetPortfolios(t *testing.T) {
	t.Run("Existing lists", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfoliosByUserID", mock.Anything, "u1").Return([]Portfolio{{ID: "p1", IsDefault: true}}, nil)

		lists, err := s.GetPortfolios(context.Background(), "u1")
		assert.NoError(t, err)
		assert.Len(t, lists, 1)
	})

	t.Run("Onboarding create default", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfoliosByUserID", mock.Anything, "u2").Return([]Portfolio{}, nil)
		repo.On("CreatePortfolio", mock.Anything, "u2", "Principal", "BRL").Return(&Portfolio{ID: "p2", IsDefault: true}, nil)

		lists, err := s.GetPortfolios(context.Background(), "u2")
		assert.NoError(t, err)
		assert.Len(t, lists, 1)
		assert.Equal(t, "p2", lists[0].ID)
	})

	t.Run("Repo Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfoliosByUserID", mock.Anything, "u3").Return(nil, errors.New("db error"))

		_, err := s.GetPortfolios(context.Background(), "u3")
		assert.ErrorContains(t, err, "db error")
	})

	t.Run("Onboarding Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfoliosByUserID", mock.Anything, "u4").Return([]Portfolio{}, nil)
		repo.On("CreatePortfolio", mock.Anything, "u4", "Principal", "BRL").Return(nil, errors.New("err"))

		_, err := s.GetPortfolios(context.Background(), "u4")
		assert.ErrorContains(t, err, "falha ao criar portfólio")
	})
}

func TestService_SetDefaultPortfolio(t *testing.T) {
	t.Run("Invalid IDs", func(t *testing.T) {
		s, _, _, _ := setupServiceTest()
		err := s.SetDefaultPortfolio(context.Background(), "", "u1")
		assert.ErrorContains(t, err, "IDs inválidos")
	})

	t.Run("Success", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("SetDefaultPortfolio", mock.Anything, "p1", "u1").Return(nil)
		err := s.SetDefaultPortfolio(context.Background(), "p1", "u1")
		assert.NoError(t, err)
	})
}

func TestService_GetPortfolioDetails(t *testing.T) {
	t.Run("Not found", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(nil, errors.New("err"))

		_, _, err := s.GetPortfolioDetails(context.Background(), "p1", "u1")
		assert.ErrorContains(t, err, "não encontrada ou acesso")
	})

	t.Run("Tx error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(nil, errors.New("err"))

		_, _, err := s.GetPortfolioDetails(context.Background(), "p1", "u1")
		assert.ErrorContains(t, err, "erro ao carregar")
	})

	t.Run("Success with conversion and missing quote", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)

		now := time.Now()
		txs := []Transaction{
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 10, UnitPrice: 150, ExchangeRate: 5.0, ExecutedAt: now, CreatedAt: now},
			{AssetID: "a1", Ticker: "AAPL", Type: "SELL", Quantity: 5, UnitPrice: 160, ExchangeRate: 5.0, ExecutedAt: now.Add(time.Hour), CreatedAt: now.Add(time.Hour)},
			{AssetID: "a2", Ticker: "INVALID", Type: "BUY", Quantity: 10, UnitPrice: 10, ExchangeRate: 1.0, ExecutedAt: now},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		ms.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{Price: 170.0, Currency: "USD"}, nil)
		ms.On("GetFundamentals", mock.Anything, "AAPL").Return(&market.Fundamentals{Sector: "Technology"}, nil)
		repo.On("UpdateAssetSector", mock.Anything, "a1", "Tecnologia").Return(errors.New("persist warn")).Once()
		ms.On("GetQuote", mock.Anything, "INVALID").Return(nil, errors.New("err"))
		ms.On("GetFundamentals", mock.Anything, "INVALID").Return(nil, errors.New("err"))
		ms.On("GetQuote", mock.Anything, "BRL=X").Return(nil, errors.New("err"))
		ms.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Price: 5.2}, nil)

		_, pos, err := s.GetPortfolioDetails(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, pos, 2)
		for _, p := range pos {
			if p.Ticker == "AAPL" {
				assert.Equal(t, "Tecnologia", p.Sector)
			}
		}
	})

	t.Run("Uses SectorResolver when available and preserves existing DB sector", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		sm := &mockMarketServiceWithSector{MockMarketService: ms}
		s.marketService = sm

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		now := time.Now()
		txs := []Transaction{
			{AssetID: "a1", Ticker: "ABCD11", AssetType: "FII", AssetSector: "", Currency: "BRL", Type: "BUY", Quantity: 10, UnitPrice: 100, ExchangeRate: 1.0, ExecutedAt: now},
			{AssetID: "a2", Ticker: "ITUB4", AssetType: "STOCK_BR", AssetSector: "Setor Manual", Currency: "BRL", Type: "BUY", Quantity: 10, UnitPrice: 30, ExchangeRate: 1.0, ExecutedAt: now},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)
		ms.On("GetQuote", mock.Anything, "ABCD11").Return(&market.Quote{Price: 100.0, Currency: "BRL"}, nil)
		ms.On("GetQuote", mock.Anything, "ITUB4").Return(&market.Quote{Price: 30.0, Currency: "BRL"}, nil)
		ms.On("GetFundamentals", mock.Anything, "ABCD11").Return(&market.Fundamentals{Sector: "Logística"}, nil)
		ms.On("GetFundamentals", mock.Anything, "ITUB4").Return(&market.Fundamentals{Sector: "Financeiro", DividendYield: 12.0, BazinValue: 0}, nil)
		sm.On("ResolveAssetSector", mock.Anything, "ABCD11", "FII").Return("FII Papel — Recebíveis", nil).Once()
		repo.On("UpdateAssetSector", mock.Anything, "a1", "FII Papel — Recebíveis").Return(nil).Once()

		_, pos, err := s.GetPortfolioDetails(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, pos, 2)
		for _, p := range pos {
			if p.Ticker == "ABCD11" {
				assert.Equal(t, "FII Papel — Recebíveis", p.Sector)
			}
			if p.Ticker == "ITUB4" {
				assert.Equal(t, "Setor Manual", p.Sector)
				assert.InDelta(t, 60.0, p.BazinValue, 1e-6)
			}
		}
		repo.AssertNotCalled(t, "UpdateAssetSector", mock.Anything, "a2", mock.Anything)
	})

	t.Run("Sell more than holding", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)

		now := time.Now()
		txs := []Transaction{
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 5, UnitPrice: 150, ExchangeRate: 5.0, ExecutedAt: now, CreatedAt: now},
			{AssetID: "a1", Ticker: "AAPL", Type: "SELL", Quantity: 10, UnitPrice: 160, ExchangeRate: 5.0, ExecutedAt: now.Add(time.Hour), CreatedAt: now.Add(time.Hour)},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		_, pos, err := s.GetPortfolioDetails(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, pos, 0) // because qty becomes 0
	})
}

func TestService_GetCurrencyRate(t *testing.T) {
	s, repo, ms, _ := setupServiceTest()
	assert.Equal(t, 1.0, s.getCurrencyRate(context.Background(), "USD", "USD"))

	ms.On("GetQuote", mock.Anything, "USDEUR=X").Return(&market.Quote{Price: 0.85}, nil)
	assert.Equal(t, 0.85, s.getCurrencyRate(context.Background(), "USD", "EUR"))

	ms.On("GetQuote", mock.Anything, "CADBRL=X").Return(nil, errors.New("err"))
	assert.Equal(t, 1.0, s.getCurrencyRate(context.Background(), "CAD", "BRL"))

	ms.On("GetQuote", mock.Anything, "USDBRL=X").Return(nil, errors.New("err"))

	// Quote falha, repo retorna cotação do banco
	repo.On("GetExchangeRateByDate", mock.Anything, "USDBRL=X", mock.Anything).Return(5.65, nil).Once()
	assert.Equal(t, 5.65, s.getCurrencyRate(context.Background(), "USD", "BRL"))

	// Quote falha e repo falha -> fallback 5.20
	repo.On("GetExchangeRateByDate", mock.Anything, "USDBRL=X", mock.Anything).Return(0.0, errors.New("db err")).Once()
	assert.Equal(t, 5.20, s.getCurrencyRate(context.Background(), "USD", "BRL")) // fallback
}

func TestService_DeleteMethods(t *testing.T) {
	t.Run("Success", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("DeletePortfolio", mock.Anything, "p1", "u1").Return(nil)

		err := s.DeletePortfolio(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		repo.AssertExpectations(t)
	})

	s, repo, _, _ := setupServiceTest()
	repo.On("DeleteTransaction", mock.Anything, "tx1", "p1", "u1").Return(nil)
	assert.NoError(t, s.DeleteTransaction(context.Background(), "tx1", "p1", "u1"))
}

func TestService_GetPortfolioTransactions(t *testing.T) {
	t.Run("Success", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		txs := []Transaction{{ID: "tx1"}}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		res, err := s.GetPortfolioTransactions(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Equal(t, txs, res)
		repo.AssertExpectations(t)
	})
}

func TestService_AddTransaction(t *testing.T) {
	t.Run("Portfolio Not Found", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(nil, errors.New("err"))
		_, err := s.AddTransaction(context.Background(), "u1", &Transaction{PortfolioID: "p1"})
		assert.ErrorContains(t, err, "carteira não encontrada")
	})

	t.Run("Invalid Ticker", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		_, err := s.AddTransaction(context.Background(), "u1", &Transaction{PortfolioID: "p1", Ticker: "  "})
		assert.ErrorContains(t, err, "ticker do ativo inválido")
	})

	t.Run("Existing Asset", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "USD"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return(&AssetMetadata{ID: "a1", Currency: "USD", AssetType: "STOCK_US"}, nil)

		tx := &Transaction{PortfolioID: "p1", Ticker: "AAPL", Quantity: 10, UnitPrice: 150}
		repo.On("CreateTransaction", mock.Anything, tx).Return(&Transaction{ID: "tx1"}, nil)

		repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{{}}, nil)
		repo.On("GetOldestPriceDate", mock.Anything, "a1").Return(time.Time{}, nil)

		res, err := s.AddTransaction(context.Background(), "u1", tx)
		assert.NoError(t, err)
		assert.Equal(t, "tx1", res.ID)
	})

	t.Run("Existing Asset Ignores User AssetType", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "TAEE11").Return(&AssetMetadata{ID: "a1", Currency: "BRL", AssetType: "FII"}, nil)

		tx := &Transaction{PortfolioID: "p1", Ticker: "TAEE11.SA", AssetType: "STOCK_BR", Quantity: 10, UnitPrice: 35}
		repo.On("CreateTransaction", mock.Anything, tx).Return(&Transaction{ID: "tx1"}, nil)

		repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{{}}, nil)
		repo.On("GetOldestPriceDate", mock.Anything, "a1").Return(time.Time{}, nil)

		res, err := s.AddTransaction(context.Background(), "u1", tx)
		assert.NoError(t, err)
		assert.Equal(t, "tx1", res.ID)
		repo.AssertNotCalled(t, "UpdateAssetType", mock.Anything, mock.Anything, mock.Anything)
	})

	t.Run("Asset Lookup DB Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return((*AssetMetadata)(nil), errors.New("db connection failed"))

		_, err := s.AddTransaction(context.Background(), "u1", &Transaction{PortfolioID: "p1", Ticker: "AAPL"})
		assert.ErrorContains(t, err, "erro ao consultar ativo no banco")
	})

	t.Run("New Asset - Provider Error", func(t *testing.T) {
		s, repo, _, mp := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return((*AssetMetadata)(nil), pgx.ErrNoRows)
		mp.On("GetQuote", mock.Anything, "AAPL").Return(nil, errors.New("err"))

		_, err := s.AddTransaction(context.Background(), "u1", &Transaction{PortfolioID: "p1", Ticker: "AAPL"})
		assert.ErrorContains(t, err, "não encontrado no mercado")
	})

	t.Run("New Crypto Asset - Repo Error", func(t *testing.T) {
		s, repo, _, mp := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "BTC-USD").Return((*AssetMetadata)(nil), pgx.ErrNoRows)
		mp.On("GetQuote", mock.Anything, "BTC-USD").Return(&market.Quote{Currency: "USD", Name: "Bitcoin"}, nil)
		repo.On("CreateAsset", mock.Anything, "BTC-USD", "Bitcoin", "CRYPTO", "USD").Return("", errors.New("err"))

		_, err := s.AddTransaction(context.Background(), "u1", &Transaction{PortfolioID: "p1", Ticker: "BTC-USD"})
		assert.ErrorContains(t, err, "erro ao registrar ativo")
	})

	t.Run("New US Equity Asset - Repo Error", func(t *testing.T) {
		s, repo, _, mp := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return((*AssetMetadata)(nil), pgx.ErrNoRows)
		mp.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{Currency: "USD", Name: "Apple"}, nil)
		repo.On("CreateAsset", mock.Anything, "AAPL", "Apple", "STOCK_US", "USD").Return("", errors.New("err"))

		_, err := s.AddTransaction(context.Background(), "u1", &Transaction{PortfolioID: "p1", Ticker: "AAPL"})
		assert.ErrorContains(t, err, "erro ao registrar ativo")
	})

	t.Run("New Asset with Custom AssetType", func(t *testing.T) {
		s, repo, _, mp := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "HGLG11").Return((*AssetMetadata)(nil), pgx.ErrNoRows)
		mp.On("GetQuote", mock.Anything, "HGLG11").Return(&market.Quote{Currency: "BRL", Name: "CSHG Logística"}, nil)
		repo.On("CreateAsset", mock.Anything, "HGLG11", "CSHG Logística", "FII", "BRL").Return("hglg-id", nil)

		tx := &Transaction{PortfolioID: "p1", Ticker: "HGLG11.SA", AssetType: "FII", Quantity: 10, UnitPrice: 160}
		repo.On("CreateTransaction", mock.Anything, tx).Return(&Transaction{ID: "tx-hglg"}, nil)
		repo.On("GetDailyPrices", mock.Anything, "hglg-id", mock.Anything, mock.Anything).Return([]DailyPrice{{}}, nil)
		repo.On("GetOldestPriceDate", mock.Anything, "hglg-id").Return(time.Time{}, nil)

		res, err := s.AddTransaction(context.Background(), "u1", tx)
		assert.NoError(t, err)
		assert.Equal(t, "tx-hglg", res.ID)
	})

	t.Run("Create Tx Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "USD"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return(&AssetMetadata{ID: "a1", Currency: "USD", AssetType: "STOCK_US"}, nil)

		tx := &Transaction{PortfolioID: "p1", Ticker: "AAPL", Quantity: 10, UnitPrice: 150}
		repo.On("CreateTransaction", mock.Anything, tx).Return((*Transaction)(nil), errors.New("db error"))

		_, err := s.AddTransaction(context.Background(), "u1", tx)
		assert.ErrorContains(t, err, "db error")
	})
}

func TestService_GetPortfolioPerformance(t *testing.T) {
	t.Run("Not Found", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(nil, errors.New("err"))

		_, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
		assert.ErrorContains(t, err, "carteira não encontrada")
	})

	t.Run("Tx Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(nil, errors.New("err"))

		_, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
		assert.ErrorContains(t, err, "erro ao carregar transações")
	})

	t.Run("Empty Tx", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{}, nil)

		res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
		assert.NoError(t, err)
		assert.Len(t, res, 0)
	})

	t.Run("Success 1M", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "USD"}, nil)
		now := time.Now()
		start := now.AddDate(0, -1, 0)

		txs := []Transaction{
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 10, UnitPrice: 150, ExchangeRate: 1.0, Currency: "USD", ExecutedAt: start.Add(time.Hour)},
			{AssetID: "a1", Ticker: "AAPL", Type: "SELL", Quantity: 5, UnitPrice: 160, ExchangeRate: 1.0, Currency: "USD", ExecutedAt: start.Add(24 * time.Hour)},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)
		repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{
			{AssetID: "a1", PriceDate: start, ClosePrice: 150},
			{AssetID: "a1", PriceDate: start.Add(24 * time.Hour), ClosePrice: 160},
		}, nil)

		res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
		assert.NoError(t, err)
		assert.True(t, len(res) > 0)
	})

	t.Run("Periods", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "USD"}, nil)
		now := time.Now()
		start := now.AddDate(-2, 0, 0)

		txs := []Transaction{
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 10, UnitPrice: 150, ExchangeRate: 1.0, Currency: "USD", ExecutedAt: start},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)
		repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{}, nil)

		// Test various periods
		for _, period := range []string{"1M", "3M", "6M", "1Y", "ALL"} {
			res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", period, nil)
			assert.NoError(t, err)
			assert.True(t, len(res) >= 0)
		}
	})

	t.Run("USD to BRL Conversion", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		now := time.Now()
		start := now.AddDate(0, -1, 0)

		txs := []Transaction{
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 10, UnitPrice: 150, ExchangeRate: 5.0, Currency: "USD", ExecutedAt: start.Add(time.Hour)},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)
		repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("usd1", nil)
		repo.On("GetDailyPrices", mock.Anything, "usd1", mock.Anything, mock.Anything).Return([]DailyPrice{
			{AssetID: "usd1", PriceDate: start, ClosePrice: 5.2},
		}, nil)
		repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{
			{AssetID: "a1", PriceDate: start, ClosePrice: 150},
		}, nil)

		res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
		assert.NoError(t, err)
		assert.True(t, len(res) > 0)
	})

	t.Run("Missing Quote Fallback Avoids Double FX and Split", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		now := time.Now().UTC().Truncate(24 * time.Hour)
		buyDate := now.AddDate(0, 0, -5)
		splitDate := now.AddDate(0, 0, -2)

		txs := []Transaction{
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 10, UnitPrice: 100, ExchangeRate: 5.0, Currency: "USD", ExecutedAt: buyDate},
			{AssetID: "a1", Ticker: "AAPL", Type: "SPLIT", Quantity: 2, Currency: "USD", ExecutedAt: splitDate},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)
		repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("usd1", nil)
		repo.On("GetDailyPrices", mock.Anything, "usd1", mock.Anything, mock.Anything).Return([]DailyPrice{
			{AssetID: "usd1", PriceDate: buyDate, ClosePrice: 5.5},
		}, nil)
		repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{}, nil)

		res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "ALL", nil)
		assert.NoError(t, err)
		assert.NotEmpty(t, res)
		assert.InDelta(t, 5000.0, res[0].TotalInvested, 1e-6)
		assert.InDelta(t, 5000.0, res[0].Value, 1e-6)
		assert.InDelta(t, 5000.0, res[len(res)-1].TotalInvested, 1e-6)
		assert.InDelta(t, 5000.0, res[len(res)-1].Value, 1e-6)
	})
}

// Backfill Test
func TestService_BackfillHistoricalPrices(t *testing.T) {
	t.Run("Success", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		ms.On("GetHistoricalPrices", mock.Anything, "AAPL", "10y").Return([]market.HistoricalPrice{
			{Date: time.Date(2021, 1, 1, 0, 0, 0, 0, time.UTC), Close: 150.0},
		}, nil).Once()

		repo.On("SaveDailyPrices", mock.Anything, "a1", mock.Anything).Return(nil).Once()

		err := s.BackfillHistoricalPrices(context.Background(), "a1", "AAPL")
		assert.NoError(t, err)
	})

	t.Run("Market Service Error", func(t *testing.T) {
		s, _, ms, _ := setupServiceTest()
		ms.On("GetHistoricalPrices", mock.Anything, "AAPL", "10y").Return([]market.HistoricalPrice{}, errors.New("market error")).Once()

		err := s.BackfillHistoricalPrices(context.Background(), "a1", "AAPL")
		assert.ErrorContains(t, err, "market error")
	})

	t.Run("Empty Prices", func(t *testing.T) {
		s, _, ms, _ := setupServiceTest()
		ms.On("GetHistoricalPrices", mock.Anything, "AAPL", "10y").Return([]market.HistoricalPrice{}, nil).Once()

		err := s.BackfillHistoricalPrices(context.Background(), "a1", "AAPL")
		assert.NoError(t, err)
	})

	t.Run("Save Error", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		ms.On("GetHistoricalPrices", mock.Anything, "AAPL", "10y").Return([]market.HistoricalPrice{
			{Date: time.Date(2021, 1, 1, 0, 0, 0, 0, time.UTC), Close: 150.0},
		}, nil).Once()

		repo.On("SaveDailyPrices", mock.Anything, "a1", mock.Anything).Return(errors.New("db error")).Once()

		err := s.BackfillHistoricalPrices(context.Background(), "a1", "AAPL")
		assert.ErrorContains(t, err, "falha ao gravar histórico")
	})
}

func (m *MockMarketService) GetHistoricalExchangeRate(ctx context.Context, date time.Time) (float64, error) {
	args := m.Called(ctx, date)
	return args.Get(0).(float64), args.Error(1)
}

func (m *MockPortfolioRepo) GetExchangeRateByDate(ctx context.Context, currencyPairTicker string, date time.Time) (float64, error) {
	args := m.Called(ctx, currencyPairTicker, date)
	return args.Get(0).(float64), args.Error(1)
}

func (m *MockPortfolioRepo) GetOldestPriceDate(ctx context.Context, assetID string) (time.Time, error) {
	args := m.Called(ctx, assetID)
	return args.Get(0).(time.Time), args.Error(1)
}

func (m *MockPortfolioRepo) GetTelegramLinkedPortfolios(ctx context.Context) ([]LinkedPortfolio, error) {
	args := m.Called(ctx)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).([]LinkedPortfolio), args.Error(1)
}

func TestService_DetermineAssetType(t *testing.T) {
	assert.Equal(t, "CRYPTO", determineAssetType("BTC-USD", "Bitcoin", "USD"))
	assert.Equal(t, "ETF_US", determineAssetType("SPY", "SPDR S&P 500 ETF Trust", "USD"))
	assert.Equal(t, "STOCK_US", determineAssetType("AAPL", "Apple", "USD"))
	assert.Equal(t, "BDR", determineAssetType("AAPL34.SA", "Apple BDR", "BRL"))
	assert.Equal(t, "BDR", determineAssetType("AAPL35.SA", "Apple BDR", "BRL"))
	assert.Equal(t, "BDR", determineAssetType("AAPL39.SA", "Apple BDR", "BRL"))
	assert.Equal(t, "ETF_BR", determineAssetType("BOVA11.SA", "iShares Ibovespa ETF", "BRL"))
	assert.Equal(t, "FIAGRO", determineAssetType("RZAG11.SA", "Riza Fiagro", "BRL"))
	assert.Equal(t, "FII", determineAssetType("HGLG11.SA", "FII CSHG", "BRL"))
	assert.Equal(t, "STOCK_BR", determineAssetType("PETR4.SA", "Petrobras", "BRL"))
}

func TestService_GetFixedIncomeService(t *testing.T) {
	s, _, _, _ := setupServiceTest()
	assert.Nil(t, s.GetFixedIncomeService())
}

func TestService_UpdateTransaction(t *testing.T) {
	t.Run("Portfolio Not Found", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(nil, errors.New("err"))
		err := s.UpdateTransaction(context.Background(), "u1", "p1", "tx1", &Transaction{Ticker: "AAPL"})
		assert.ErrorContains(t, err, "carteira não encontrada")
	})

	t.Run("Invalid Ticker", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		err := s.UpdateTransaction(context.Background(), "u1", "p1", "tx1", &Transaction{Ticker: ""})
		assert.ErrorContains(t, err, "ticker do ativo inválido")
	})

	t.Run("Asset Not Found", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return((*AssetMetadata)(nil), errors.New("err"))
		err := s.UpdateTransaction(context.Background(), "u1", "p1", "tx1", &Transaction{Ticker: "AAPL"})
		assert.ErrorContains(t, err, "ativo não encontrado na base")
	})

	t.Run("Success", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "USD"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "AAPL").Return(&AssetMetadata{ID: "a1", Currency: "USD", AssetType: "STOCK_US"}, nil)
		repo.On("UpdateTransaction", mock.Anything, mock.Anything).Return(nil)
		repo.On("GetOldestPriceDate", mock.Anything, "a1").Return(time.Time{}, errors.New("err")) // Ignore background

		err := s.UpdateTransaction(context.Background(), "u1", "p1", "tx1", &Transaction{Ticker: "AAPL", Quantity: 10, UnitPrice: 150})
		assert.NoError(t, err)
	})

	t.Run("Success Ignores User AssetType", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "TAEE11").Return(&AssetMetadata{ID: "a1", Currency: "BRL", AssetType: "FII"}, nil)
		repo.On("UpdateTransaction", mock.Anything, mock.Anything).Return(nil)
		repo.On("GetOldestPriceDate", mock.Anything, "a1").Return(time.Time{}, errors.New("err"))

		err := s.UpdateTransaction(context.Background(), "u1", "p1", "tx1", &Transaction{Ticker: "TAEE11.SA", AssetType: "STOCK_BR", Quantity: 10, UnitPrice: 35})
		assert.NoError(t, err)
		repo.AssertNotCalled(t, "UpdateAssetType", mock.Anything, mock.Anything, mock.Anything)
	})
}

func TestService_AdminAssets(t *testing.T) {
	t.Run("ListAssetsAdmin Success", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetAllAssetsMetadata", mock.Anything).Return([]AssetMetadata{
			{ID: "a1", Ticker: "TAEE11.SA", Name: "Taesa", AssetType: "STOCK_BR", Currency: "BRL"},
		}, nil)

		assets, err := s.ListAssetsAdmin(context.Background())
		assert.NoError(t, err)
		assert.Len(t, assets, 1)
		assert.Equal(t, "TAEE11.SA", assets[0].Ticker)
	})

	t.Run("UpdateAssetTypeAdmin Success", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("UpdateAssetType", mock.Anything, "a1", "STOCK_BR").Return(nil)

		err := s.UpdateAssetTypeAdmin(context.Background(), "a1", "STOCK_BR")
		assert.NoError(t, err)
	})

	t.Run("UpdateAssetSectorAdmin Success", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("UpdateAssetSector", mock.Anything, "a1", "Tecnologia").Return(nil)

		err := s.UpdateAssetSectorAdmin(context.Background(), "a1", "  Tecnologia  ")
		assert.NoError(t, err)
	})
}

func TestService_GetAssetMetadata(t *testing.T) {
	t.Run("Invalid Ticker", func(t *testing.T) {
		s, _, _, _ := setupServiceTest()
		_, err := s.GetAssetMetadata(context.Background(), "")
		assert.ErrorContains(t, err, "ticker inválido")
	})

	t.Run("Success", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4").Return(&AssetMetadata{
			ID: "a1", Ticker: "PETR4", Name: "Petrobras", AssetType: "STOCK_BR", Currency: "BRL",
		}, nil)

		meta, err := s.GetAssetMetadata(context.Background(), "petr4.sa")
		assert.NoError(t, err)
		assert.NotNil(t, meta)
		assert.Equal(t, "STOCK_BR", meta.AssetType)
	})
}

func TestService_GetUnifiedTransactions(t *testing.T) {
	s, repo, _, _ := setupServiceTest()
	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
		{ID: "tx1", PortfolioID: "p1", Ticker: "AAPL", Type: "BUY", Quantity: 10, UnitPrice: 150, Fee: 5.0, ExchangeRate: 1.0, Currency: "USD"},
		{ID: "tx2", PortfolioID: "p1", Ticker: "AAPL", Type: "SELL", Quantity: 5, UnitPrice: 160, Fee: 2.5, ExchangeRate: 1.0, Currency: "USD"},
		{ID: "tx3", PortfolioID: "p1", Ticker: "AAPL", Type: "SPLIT", Quantity: 2, UnitPrice: 0, Fee: 0, ExchangeRate: 1.0, Currency: "USD"},
	}, nil)

	unified, err := s.GetUnifiedTransactions(context.Background(), "p1", "u1")
	assert.NoError(t, err)
	assert.Len(t, unified, 3)

	assert.InDelta(t, 1505.0, unified[0].TotalValue, 1e-6)
	if assert.NotNil(t, unified[0].Fee) {
		assert.InDelta(t, 5.0, *unified[0].Fee, 1e-6)
	}

	assert.InDelta(t, 797.5, unified[1].TotalValue, 1e-6)
	if assert.NotNil(t, unified[1].Fee) {
		assert.InDelta(t, 2.5, *unified[1].Fee, 1e-6)
	}

	assert.InDelta(t, 0.0, unified[2].TotalValue, 1e-6)
	if assert.NotNil(t, unified[2].Fee) {
		assert.InDelta(t, 0.0, *unified[2].Fee, 1e-6)
	}

	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p2", "u1").Return(([]Transaction)(nil), errors.New("err"))
	_, err = s.GetUnifiedTransactions(context.Background(), "p2", "u1")
	assert.ErrorContains(t, err, "err")
}

func TestService_BackfillGap(t *testing.T) {
	t.Run("Create Asset Fallback", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("", errors.New("err"))
		repo.On("CreateAsset", mock.Anything, "USDBRL=X", "USDBRL=X", "CURRENCY", "BRL").Return("", errors.New("err"))

		err := s.BackfillGap(context.Background(), "USDBRL=X", time.Now())
		assert.ErrorContains(t, err, "falha ao criar ativo cambial")
	})

	t.Run("No Gap", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetAssetByTicker", mock.Anything, "AAPL").Return("a1", nil)
		repo.On("GetOldestPriceDate", mock.Anything, "a1").Return(time.Now().AddDate(0, 0, -10), nil)

		err := s.BackfillGap(context.Background(), "AAPL", time.Now())
		assert.NoError(t, err)
	})

	t.Run("Market Service Error", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetAssetByTicker", mock.Anything, "AAPL").Return("a1", nil)
		repo.On("GetOldestPriceDate", mock.Anything, "a1").Return(time.Now(), nil)
		ms.On("GetHistoricalPricesBetween", mock.Anything, "AAPL", mock.Anything, mock.Anything).Return([]market.HistoricalPrice{}, errors.New("market gap error")).Once()

		err := s.BackfillGap(context.Background(), "AAPL", time.Now().AddDate(0, 0, -10))
		assert.ErrorContains(t, err, "market gap error")
	})

	t.Run("Success", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetAssetByTicker", mock.Anything, "AAPL").Return("a1", nil)
		repo.On("GetOldestPriceDate", mock.Anything, "a1").Return(time.Now(), nil)
		ms.On("GetHistoricalPricesBetween", mock.Anything, "AAPL", mock.Anything, mock.Anything).Return([]market.HistoricalPrice{
			{Date: time.Date(2021, 1, 1, 0, 0, 0, 0, time.UTC), Close: 150.0},
		}, nil).Once()
		repo.On("SaveDailyPrices", mock.Anything, "a1", mock.Anything).Return(nil).Once()

		err := s.BackfillGap(context.Background(), "AAPL", time.Now().AddDate(0, 0, -10))
		assert.NoError(t, err)
	})

	t.Run("Save Error", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetAssetByTicker", mock.Anything, "AAPL").Return("a1", nil)
		repo.On("GetOldestPriceDate", mock.Anything, "a1").Return(time.Now(), nil)
		ms.On("GetHistoricalPricesBetween", mock.Anything, "AAPL", mock.Anything, mock.Anything).Return([]market.HistoricalPrice{
			{Date: time.Date(2021, 1, 1, 0, 0, 0, 0, time.UTC), Close: 150.0},
		}, nil).Once()
		repo.On("SaveDailyPrices", mock.Anything, "a1", mock.Anything).Return(errors.New("db save error")).Once()

		err := s.BackfillGap(context.Background(), "AAPL", time.Now().AddDate(0, 0, -10))
		assert.ErrorContains(t, err, "falha ao gravar histórico")
	})
}

func TestService_GetPortfolioDividends(t *testing.T) {
	t.Run("Portfolio Not Found", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(nil, errors.New("err"))
		_, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.ErrorContains(t, err, "err")
	})

	t.Run("Tx Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(([]Transaction)(nil), errors.New("err"))
		_, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.ErrorContains(t, err, "err")
	})

	t.Run("Success Calculate", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)

		now := time.Now()
		txs := []Transaction{
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 10, ExecutedAt: now.AddDate(0, -1, 0), Currency: "USD", AssetType: "STOCK_US"},
			{AssetID: "a1", Ticker: "AAPL", Type: "SELL", Quantity: 5, ExecutedAt: now.AddDate(0, -1, 5), Currency: "USD", AssetType: "STOCK_US"},
			{AssetID: "a2", Ticker: "ITUB4", Type: "BUY", Quantity: 100, ExecutedAt: now.AddDate(0, -1, 0), Currency: "BRL", AssetType: "STOCK_BR"},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		repo.On("GetAssetEvents", mock.Anything, "a1").Return([]AssetEvent{
			{AssetID: "a1", CumDate: now.AddDate(0, -1, 10), PaymentDate: now, GrossAmount: 1.0, Type: "DIVIDEND"},
		}, nil)

		repo.On("GetAssetEvents", mock.Anything, "a2").Return([]AssetEvent{
			{AssetID: "a2", CumDate: now.AddDate(0, -1, 10), PaymentDate: now, GrossAmount: 0.5, Type: "JCP"},
		}, nil)

		ms.On("GetHistoricalExchangeRate", mock.Anything, mock.Anything).Return(5.0, nil)

		divs, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, divs, 2)
	})

	t.Run("Data Com Transaction Included", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)

		now := time.Now()
		cumDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
		txs := []Transaction{
			// Compra no cum_date (Data Com)
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 10, ExecutedAt: cumDate.Add(14 * time.Hour), Currency: "USD", AssetType: "STOCK_US"},
			// Compra depois do cum_date (não deve ser incluída)
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 20, ExecutedAt: cumDate.AddDate(0, 0, 1), Currency: "USD", AssetType: "STOCK_US"},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		repo.On("GetAssetEvents", mock.Anything, "a1").Return([]AssetEvent{
			{AssetID: "a1", CumDate: cumDate, PaymentDate: now, GrossAmount: 1.0, Type: "DIVIDEND"},
		}, nil)

		ms.On("GetHistoricalExchangeRate", mock.Anything, mock.Anything).Return(5.0, nil)

		divs, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, divs, 1)
		if len(divs) == 1 {
			// Deve calcular baseando-se apenas nas 10 ações compradas no cum_date (Data Com).
			// O valor bruto original deve ser 10 * 1.0 = 10.0
			assert.Equal(t, 10.0, divs[0].OriginalGross)
		}
	})

	t.Run("Market Rule - Past PaymentDate uses Historical Rate of PaymentDate", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)

		now := time.Now()
		pastPaymentDate := now.AddDate(0, 0, -10)
		cumDate := now.AddDate(0, 0, -20)

		txs := []Transaction{
			{AssetID: "a1", Ticker: "VOO", Type: "BUY", Quantity: 10, ExecutedAt: now.AddDate(0, -1, 0), Currency: "USD", AssetType: "ETF_US"},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		repo.On("GetAssetEvents", mock.Anything, "a1").Return([]AssetEvent{
			{AssetID: "a1", CumDate: cumDate, PaymentDate: pastPaymentDate, GrossAmount: 2.0, Type: "DIVIDEND"},
		}, nil)

		// Câmbio na PaymentDate = 5.40
		ms.On("GetHistoricalExchangeRate", mock.Anything, pastPaymentDate).Return(5.40, nil)

		divs, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, divs, 1)
		assert.InDelta(t, 20.0, divs[0].OriginalGross, 1e-6)     // 10 cotas * $2.00 = $20.00
		assert.InDelta(t, 20.0*0.70, divs[0].OriginalNet, 1e-6) // $14.00 líq após 30% US tax
		assert.InDelta(t, 20.0*5.40, divs[0].GrossAmount, 1e-6) // R$ 108.00 em BRL
		assert.InDelta(t, 14.0*5.40, divs[0].NetAmount, 1e-6)   // R$ 75.60 em BRL
	})

	t.Run("Market Rule - Future PaymentDate uses Spot Rate as projection", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)

		now := time.Now()
		futurePaymentDate := now.AddDate(0, 0, 15) // Daqui a 15 dias
		cumDate := now.AddDate(0, 0, -5)

		txs := []Transaction{
			{AssetID: "a1", Ticker: "VOO", Type: "BUY", Quantity: 10, ExecutedAt: now.AddDate(0, -1, 0), Currency: "USD", AssetType: "ETF_US"},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		repo.On("GetAssetEvents", mock.Anything, "a1").Return([]AssetEvent{
			{AssetID: "a1", CumDate: cumDate, PaymentDate: futurePaymentDate, GrossAmount: 2.0, Type: "DIVIDEND"},
		}, nil)

		// Cotação Spot de Hoje para USDBRL=X = 5.75
		ms.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Price: 5.75}, nil)

		divs, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, divs, 1)
		assert.InDelta(t, 20.0, divs[0].OriginalGross, 1e-6)
		assert.InDelta(t, 20.0*5.75, divs[0].GrossAmount, 1e-6) // R$ 115.00 projetado
	})

	t.Run("Market Rule - Zero PaymentDate uses Spot Rate as projection", func(t *testing.T) {
		s, repo, ms, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)

		now := time.Now()
		cumDate := now.AddDate(0, 0, -5)

		txs := []Transaction{
			{AssetID: "a1", Ticker: "SPY", Type: "BUY", Quantity: 5, ExecutedAt: now.AddDate(0, -1, 0), Currency: "USD", AssetType: "ETF_US"},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		repo.On("GetAssetEvents", mock.Anything, "a1").Return([]AssetEvent{
			{AssetID: "a1", CumDate: cumDate, PaymentDate: time.Time{}, GrossAmount: 3.0, Type: "DIVIDEND"},
		}, nil)

		// Cotação Spot de Hoje = 5.80
		ms.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Price: 5.80}, nil)

		divs, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, divs, 1)
		assert.InDelta(t, 15.0, divs[0].OriginalGross, 1e-6)   // 5 * $3.00 = $15.00
		assert.InDelta(t, 15.0*5.80, divs[0].GrossAmount, 1e-6) // R$ 87.00 projetado
	})

	t.Run("Multiple FII Payments in Same Month Preserved", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{}, nil)

		now := time.Now()
		txs := []Transaction{
			{AssetID: "fii1", Ticker: "MXRF11", Type: "BUY", Quantity: 100, ExecutedAt: now.AddDate(0, -2, 0), Currency: "BRL", AssetType: "FII"},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

		baseDate := time.Date(now.Year(), now.Month(), 5, 0, 0, 0, 0, time.UTC).AddDate(0, -1, 0)
		repo.On("GetAssetEvents", mock.Anything, "fii1").Return([]AssetEvent{
			{AssetID: "fii1", CumDate: baseDate, PaymentDate: baseDate.AddDate(0, 0, 10), GrossAmount: 0.10, Type: "Rendimento"},
			{AssetID: "fii1", CumDate: baseDate.AddDate(0, 0, 5), PaymentDate: baseDate.AddDate(0, 0, 15), GrossAmount: 0.50, Type: "Amortização"},
		}, nil)

		divs, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, divs, 2)
	})

	t.Run("USD BaseCurrency Portfolio Keeps USD Dividends Unconverted", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "USD"}, nil)

		now := time.Now().UTC()
		txs := []Transaction{
			{AssetID: "a1", Ticker: "AAPL", Type: "BUY", Quantity: 10, ExecutedAt: now.AddDate(0, -1, 0), Currency: "USD", AssetType: "STOCK_US"},
		}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)
		repo.On("GetAssetEvents", mock.Anything, "a1").Return([]AssetEvent{
			{AssetID: "a1", CumDate: now.AddDate(0, 0, -10), PaymentDate: now.AddDate(0, 0, -2), GrossAmount: 2.0, Type: "DIVIDEND"},
		}, nil)

		divs, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, divs, 1)
		assert.Equal(t, "USD", divs[0].Currency)
		assert.InDelta(t, 20.0, divs[0].GrossAmount, 1e-6)
		assert.InDelta(t, 14.0, divs[0].NetAmount, 1e-6)
		assert.InDelta(t, 0.0, divs[0].OriginalGross, 1e-6)
		assert.InDelta(t, 0.0, divs[0].OriginalNet, 1e-6)
	})
}

// ─── Testes de TWRR (Time-Weighted Rate of Return) ──────────────────────────

// TestTWRR_SimpleGain valida que quando a carteira sobe de valor sem nenhum
// aporte externo, o TWRR é matematicamente equivalente ao retorno simples.
func TestTWRR_SimpleGain(t *testing.T) {
	s, repo, _, _ := setupServiceTest()
	repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)

	now := time.Now()
	buyDate := now.AddDate(0, -1, -5) // 1 mês e 5 dias atrás — dentro da janela 1M

	// Compra 10 ações a R$100 (custo total: R$1.000)
	txs := []Transaction{
		{AssetID: "a1", Ticker: "PETR4", Type: "BUY", Quantity: 10, UnitPrice: 100, ExchangeRate: 1.0, Currency: "BRL", ExecutedAt: buyDate},
	}
	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)
	repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("", errors.New("not found"))

	// Preços: sobe de 100 para 110 (+10%) — preço atual recente
	repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{
		{AssetID: "a1", PriceDate: buyDate, ClosePrice: 100.0},
		{AssetID: "a1", PriceDate: now.AddDate(0, 0, -3), ClosePrice: 110.0},
	}, nil)

	res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
	assert.NoError(t, err)
	assert.NotEmpty(t, res)

	// O último ponto deve ter ReturnPct > 0 (carteira valorizou)
	lastPoint := res[len(res)-1]
	assert.Greater(t, lastPoint.ReturnPct, 0.0, "carteira que subiu deve ter ReturnPct positivo")
}

// TestTWRR_ExternalCashFlowDoesNotInflateReturn valida que um aporte externo
// (novo BUY) no segundo dia NÃO deve inflar artificialmente o TWRR.
// Sem TWRR, o aporte tornaria o retorno negativo ou distorcido.
func TestTWRR_ExternalCashFlowDoesNotInflateReturn(t *testing.T) {
	s, repo, _, _ := setupServiceTest()
	repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)

	now := time.Now()
	day0 := now.AddDate(0, -1, -3)
	day1 := now.AddDate(0, -1, -2)

	// Dia 0: compra 10 ações a 100 (R$1.000)
	// Dia 1: compra mais 10 ações a 100 (R$1.000 novo aporte, preço não mudou)
	txs := []Transaction{
		{AssetID: "a1", Ticker: "PETR4", Type: "BUY", Quantity: 10, UnitPrice: 100, ExchangeRate: 1.0, Currency: "BRL", ExecutedAt: day0},
		{AssetID: "a1", Ticker: "PETR4", Type: "BUY", Quantity: 10, UnitPrice: 100, ExchangeRate: 1.0, Currency: "BRL", ExecutedAt: day1},
	}
	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

	repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("", errors.New("not found"))
	// Preço estável em 100 durante todo o período
	repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{
		{AssetID: "a1", PriceDate: day0, ClosePrice: 100.0},
		{AssetID: "a1", PriceDate: day1, ClosePrice: 100.0},
	}, nil)

	res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
	assert.NoError(t, err)
	assert.NotEmpty(t, res)

	// Preço não mudou → TWRR deve ser ~0% (o aporte não deve inflar o retorno)
	lastPoint := res[len(res)-1]
	assert.InDelta(t, 0.0, lastPoint.ReturnPct, 0.1,
		"aporte externo com preço estável não deve alterar o TWRR (esperado ~0%%)")
}

// TestTWRR_ZeroReturnOnFlatPrice garante que retorno zero com preço constante
// resulta em ReturnPct = 0.
func TestTWRR_ZeroReturnOnFlatPrice(t *testing.T) {
	s, repo, _, _ := setupServiceTest()
	repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)

	now := time.Now()
	buyDate := now.AddDate(0, -1, -1)

	txs := []Transaction{
		{AssetID: "a1", Ticker: "PETR4", Type: "BUY", Quantity: 10, UnitPrice: 50, ExchangeRate: 1.0, Currency: "BRL", ExecutedAt: buyDate},
	}
	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

	repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("", errors.New("not found"))
	// Preço constante = sem valorização
	repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{
		{AssetID: "a1", PriceDate: buyDate, ClosePrice: 50.0},
	}, nil)

	res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
	assert.NoError(t, err)
	assert.NotEmpty(t, res)

	// Todos os pontos devem ter ReturnPct muito próximo de 0
	for _, pt := range res {
		assert.InDelta(t, 0.0, pt.ReturnPct, 0.01,
			"preço constante deve resultar em ReturnPct ≈ 0 no ponto %s", pt.Date)
	}
}

// TestTWRR_NegativeReturn valida que queda de preço resulta em ReturnPct < 0.
func TestTWRR_NegativeReturn(t *testing.T) {
	s, repo, _, _ := setupServiceTest()
	repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)

	now := time.Now()
	buyDate := now.AddDate(0, -1, -5) // 1 mês e 5 dias atrás — dentro da janela 1M

	txs := []Transaction{
		{AssetID: "a1", Ticker: "PETR4", Type: "BUY", Quantity: 10, UnitPrice: 100, ExchangeRate: 1.0, Currency: "BRL", ExecutedAt: buyDate},
	}
	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(txs, nil)

	repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("", errors.New("not found"))
	// Preço cai de 100 para 80 (-20%) — preço recente
	repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{
		{AssetID: "a1", PriceDate: buyDate, ClosePrice: 100.0},
		{AssetID: "a1", PriceDate: now.AddDate(0, 0, -3), ClosePrice: 80.0},
	}, nil)

	res, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "1M", nil)
	assert.NoError(t, err)
	assert.NotEmpty(t, res)

	lastPoint := res[len(res)-1]
	assert.Less(t, lastPoint.ReturnPct, 0.0, "queda de preço deve resultar em ReturnPct negativo")
}

type mockMultipartFile struct {
	*bytes.Reader
}

func (m *mockMultipartFile) Close() error {
	return nil
}

type mockErrorMultipartFile struct{}

func (m *mockErrorMultipartFile) Read(p []byte) (n int, err error) {
	return 0, errors.New("read error")
}
func (m *mockErrorMultipartFile) Seek(offset int64, whence int) (int64, error) {
	return 0, nil
}
func (m *mockErrorMultipartFile) ReadAt(p []byte, off int64) (n int, err error) {
	return 0, errors.New("read error")
}
func (m *mockErrorMultipartFile) Close() error {
	return nil
}

func TestService_BulkAddTransactions(t *testing.T) {
	s, repo, ms, _ := setupServiceTest()

	t.Run("Portfolio Not Found", func(t *testing.T) {
		repo.On("GetPortfolioByID", mock.Anything, "p-err", "u1").Return(nil, errors.New("err"))
		file := &mockMultipartFile{bytes.NewReader([]byte("date;ticker;type;qty;price"))}
		_, err := s.BulkAddTransactions(context.Background(), "u1", "p-err", file)
		assert.ErrorContains(t, err, "carteira não encontrada")
	})

	t.Run("CSV Read All Error", func(t *testing.T) {
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		file := &mockErrorMultipartFile{}
		_, err := s.BulkAddTransactions(context.Background(), "u1", "p1", file)
		assert.ErrorContains(t, err, "erro ao ler arquivo CSV")
	})

	t.Run("CSV Read Error (Empty)", func(t *testing.T) {
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		file := &mockMultipartFile{bytes.NewReader([]byte(""))}
		_, err := s.BulkAddTransactions(context.Background(), "u1", "p1", file)
		assert.ErrorContains(t, err, "arquivo CSV vazio")
	})

	t.Run("CSV Parsing and Validation Errors", func(t *testing.T) {
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4").Return(&AssetMetadata{ID: "a1", Currency: "BRL", AssetType: "STOCK_BR"}, nil)
		repo.On("GetAssetByTicker", mock.Anything, "PETR4").Return("a1", nil)
		repo.On("GetAssetByTicker", mock.Anything, "VALE3").Return("a2", nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "VALE3").Return(&AssetMetadata{ID: "a2", Currency: "BRL", AssetType: "STOCK_BR"}, nil)
		repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("c1", nil)
		repo.On("GetDailyPrices", mock.Anything, "a1", mock.Anything, mock.Anything).Return([]DailyPrice{}, nil)
		repo.On("GetDailyPrices", mock.Anything, "a2", mock.Anything, mock.Anything).Return([]DailyPrice{}, nil)
		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Ticker == "PETR4"
		})).Return(&Transaction{ID: "tx1"}, nil)
		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Ticker == "VALE3"
		})).Return(nil, errors.New("db insert tx error"))
		ms.On("GetHistoricalPrices", mock.Anything, "PETR4", "10y").Return([]market.HistoricalPrice{}, nil).Maybe()
		ms.On("GetHistoricalPrices", mock.Anything, "VALE3", "10y").Return([]market.HistoricalPrice{}, nil).Maybe()

		csvContent := "Data;Ticker;Tipo;Quantidade;Preco;Cambio;Taxa\n" +
			"invalid_row\n" +
			";;;;\n" +
			"2024-01-10;PETR4.SA;INVALID;10;30.0\n" +
			"2024-01-10;PETR4.SA;BUY;-5;30.0\n" +
			"2024-01-10;PETR4.SA;BUY;10;-10.0\n" +
			"invalid_date;PETR4.SA;BUY;10;30.0\n" +
			"2024-01-05;PETR4.SA;BUY;20;30.0;1.0;0.0\n" +
			"2024-01-05;PETR4.SA;BUY;20;30.0;1.0;0.0\n" +
			"2024-01-10;PETR4.SA;BUY;10;30.0;1.0;2.5\n" +
			"10/01/2024;PETR4.SA;BUY;10;30.0;1.0;2.5\n" +
			"2024-01-10;PETR4.SA;CONVERSION_OUT;5;0;1.0;0\n" +
			"2024-01-10;PETR4.SA;CONVERSION_IN;5;10.0;1.0;0\n" +
			"2024-01-10;VALE3.SA;BUY;5;60.0;1.0;0.0\n"

		file := &mockMultipartFile{bytes.NewReader([]byte(csvContent))}
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "tx-prev", AssetID: "a1", Ticker: "PETR4.SA", Type: "BUY", Quantity: 20, UnitPrice: 30, ExecutedAt: time.Date(2024, 1, 5, 0, 0, 0, 0, time.UTC)},
		}, nil)
		res, err := s.BulkAddTransactions(context.Background(), "u1", "p1", file)
		assert.NoError(t, err)
		assert.Equal(t, 5, res.Success)
		assert.Equal(t, 1, res.Skipped)
		assert.Len(t, res.Errors, 7)

		commaCSV := "Date,Ticker,Type,Quantity,UnitPrice\n2024-02-01,PETR4,BUY,5,32.0\n"
		commaRes, err := s.BulkAddTransactions(context.Background(), "u1", "p1", &mockMultipartFile{bytes.NewReader([]byte(commaCSV))})
		assert.NoError(t, err)
		assert.Equal(t, 1, commaRes.Success)
	})
}

type failingUOW struct{}

func (f *failingUOW) Do(ctx context.Context, fn func(ctx context.Context) error) error {
	return errors.New("uow commit failure")
}

func TestService_ConvertAsset(t *testing.T) {
	execDate := time.Date(2025, 6, 15, 0, 0, 0, 0, time.UTC)

	t.Run("Portfolio Not Found", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(nil, errors.New("not found"))
		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11.SA", TargetTicker: "DEST11.SA", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "carteira não encontrada")
	})

	t.Run("Same Ticker Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11.SA", TargetTicker: "ORIG11", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "origem e destino devem ser diferentes")
	})

	t.Run("Invalid Quantities or Price", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11.SA", TargetTicker: "DEST11.SA", SourceQuantity: 0, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "maiores que zero")
	})

	t.Run("Insufficient Balance Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(&AssetMetadata{ID: "a-orig", Ticker: "ORIG11", Currency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "a-orig", Ticker: "ORIG11", Type: "BUY", Quantity: 100, UnitPrice: 10.0, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -1, 0)},
		}, nil)

		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11.SA", TargetTicker: "DEST11.SA", SourceQuantity: 200, TargetQuantity: 160, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "saldo insuficiente")
	})

	t.Run("Success Atomic Conversion with Automatic Source Average Price", func(t *testing.T) {
		s, repo, ms, mp := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(&AssetMetadata{ID: "a-orig", Ticker: "ORIG11", Currency: "BRL", AssetType: "FII"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "a-orig", Ticker: "ORIG11", Type: "BUY", Quantity: 60, UnitPrice: 10.00, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -2, 0)},
			{ID: "t2", AssetID: "a-orig", Ticker: "ORIG11", Type: "BUY", Quantity: 40, UnitPrice: 15.00, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -1, 0)},
		}, nil)

		// Target DEST11 imported as new asset (input may still carry .SA)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "DEST11").Return((*AssetMetadata)(nil), pgx.ErrNoRows)
		mp.On("GetQuote", mock.Anything, "DEST11").Return(&market.Quote{Name: "Fundo Destino FII", Currency: "BRL"}, nil)
		repo.On("CreateAsset", mock.Anything, "DEST11", "Fundo Destino FII", "FII", "BRL").Return("a-dest", nil)

		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Type == "CONVERSION_OUT" && tx.AssetID == "a-orig" &&
				math.Abs(tx.Quantity-100) < calculator.FinancialEpsilon &&
				math.Abs(tx.UnitPrice-12.00) < calculator.FinancialEpsilon &&
				math.Abs(tx.TotalCost-1200.0) < calculator.FinancialEpsilon &&
				tx.Fee < calculator.FinancialEpsilon
		})).Return(&Transaction{ID: "tx-out", Type: "CONVERSION_OUT", Quantity: 100, UnitPrice: 12.00, TotalCost: 1200.0}, nil).Once()

		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Type == "CONVERSION_IN" && tx.AssetID == "a-dest" &&
				math.Abs(tx.Quantity-80) < calculator.FinancialEpsilon &&
				math.Abs(tx.UnitPrice-15.12345) < calculator.FinancialEpsilon &&
				tx.Fee < calculator.FinancialEpsilon
		})).Return(&Transaction{ID: "tx-in", Type: "CONVERSION_IN", Quantity: 80, UnitPrice: 15.12345, TotalCost: 80 * 15.12345}, nil).Once()

		repo.On("GetDailyPrices", mock.Anything, "a-dest", mock.Anything, mock.Anything).Return([]DailyPrice{{}}, nil).Maybe()
		repo.On("GetOldestPriceDate", mock.Anything, "a-dest").Return(time.Time{}, nil).Maybe()
		ms.On("GetHistoricalPrices", mock.Anything, "DEST11", "10y").Return([]market.HistoricalPrice{}, nil).Maybe()

		res, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker:    "ORIG11.SA",
			SourceQuantity:  100,
			TargetTicker:    "DEST11.SA",
			TargetAssetType: "FII",
			TargetQuantity:  80,
			TargetUnitPrice: 15.12345,
			ExecutedAt:      execDate,
		})
		assert.NoError(t, err)
		assert.NotNil(t, res)
		assert.Equal(t, "tx-out", res.ConversionOut.ID)
		assert.Equal(t, "tx-in", res.ConversionIn.ID)
	})

	t.Run("UnitOfWork Error", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		ms := new(MockMarketService)
		mp := new(MockMarketProvider)
		s := NewService(repo, ms, mp, nil, &failingUOW{})

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(&AssetMetadata{ID: "a-orig", Ticker: "ORIG11", Currency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "DEST11").Return(&AssetMetadata{ID: "a-dest", Ticker: "DEST11", Currency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "a-orig", Ticker: "ORIG11", Type: "BUY", Quantity: 100, UnitPrice: 10.0, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -1, 0)},
		}, nil)

		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11.SA", SourceQuantity: 100, TargetTicker: "DEST11.SA", TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "uow commit failure")
	})

	t.Run("Missing Tickers Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "", TargetTicker: "DEST11.SA", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "tickers de origem e destino são obrigatórios")
	})

	t.Run("Source Asset Not Found Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(nil, errors.New("not found"))
		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11.SA", TargetTicker: "DEST11.SA", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "ativo de origem 'ORIG11' não encontrado na base")
	})

	t.Run("GetTransactions Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(&AssetMetadata{ID: "a-orig", Ticker: "ORIG11", Currency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{}, errors.New("db failure"))
		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11.SA", TargetTicker: "DEST11.SA", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "erro ao consultar transações da carteira")
	})

	t.Run("Resolve Target Asset Error", func(t *testing.T) {
		s, repo, _, mp := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(&AssetMetadata{ID: "a-orig", Ticker: "ORIG11", Currency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "a-orig", Ticker: "ORIG11", Type: "BUY", Quantity: 100, UnitPrice: 10.0, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -1, 0)},
		}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "DEST11").Return((*AssetMetadata)(nil), pgx.ErrNoRows)
		mp.On("GetQuote", mock.Anything, "DEST11").Return(nil, errors.New("quote unavailable"))

		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11", TargetTicker: "DEST11", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "não encontrado no mercado")
	})

	t.Run("Same Resolved Asset ID Error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(&AssetMetadata{ID: "same-id", Ticker: "ORIG11", Currency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "same-id", Ticker: "ORIG11", Type: "BUY", Quantity: 100, UnitPrice: 10.0, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -1, 0)},
		}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "OLD11").Return(&AssetMetadata{ID: "same-id", Ticker: "OLD11", Currency: "BRL"}, nil)

		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11", TargetTicker: "OLD11", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "ativo de origem e destino devem ser diferentes")
	})

	t.Run("CreateTransaction Error on CONVERSION_OUT", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(&AssetMetadata{ID: "a-orig", Ticker: "ORIG11", Currency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "DEST11").Return(&AssetMetadata{ID: "a-dest", Ticker: "DEST11", Currency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "a-orig", Ticker: "ORIG11", Type: "BUY", Quantity: 100, UnitPrice: 10.0, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -1, 0)},
		}, nil)
		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Type == "CONVERSION_OUT"
		})).Return(nil, errors.New("insert out failed"))

		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11", TargetTicker: "DEST11", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "erro ao registrar saída da conversão")
	})

	t.Run("CreateTransaction Error on CONVERSION_IN", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "ORIG11").Return(&AssetMetadata{ID: "a-orig", Ticker: "ORIG11", Currency: "BRL"}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "DEST11").Return(&AssetMetadata{ID: "a-dest", Ticker: "DEST11", Currency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "a-orig", Ticker: "ORIG11", Type: "BUY", Quantity: 100, UnitPrice: 10.0, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -1, 0)},
		}, nil)
		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Type == "CONVERSION_OUT"
		})).Return(&Transaction{ID: "tx-out"}, nil)
		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Type == "CONVERSION_IN"
		})).Return(nil, errors.New("insert in failed"))

		_, err := s.ConvertAsset(context.Background(), "u1", "p1", ConversionRequest{
			SourceTicker: "ORIG11", TargetTicker: "DEST11", SourceQuantity: 100, TargetQuantity: 80, TargetUnitPrice: 12.50, ExecutedAt: execDate,
		})
		assert.ErrorContains(t, err, "erro ao registrar entrada da conversão")
	})

	t.Run("Helper Edge Cases", func(t *testing.T) {
		err := validateSellQuantityFromTxs(nil, "a-orig", "ORIG11", "", 0, execDate)
		assert.ErrorContains(t, err, "quantidade de venda deve ser maior que zero")

		avg := calculateAveragePriceFromTxs([]Transaction{
			{ID: "b1", AssetID: "a-orig", Ticker: "ORIG11", Type: "BONUS", Quantity: 10, UnitPrice: 0, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, -1, 0)},
			{ID: "t2", AssetID: "a-orig", Ticker: "ORIG11", Type: "BUY", Quantity: 100, UnitPrice: 10, ExchangeRate: 1.0, ExecutedAt: execDate.AddDate(0, 0, 5)},
		}, "a-orig", "ORIG11", execDate)
		assert.True(t, avg < calculator.FinancialEpsilon)
	})
}

func TestService_ConversionDividendsAndPerformance(t *testing.T) {
	t.Run("Dividends keep historical source asset events and compute target asset after conversion", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		d1 := time.Date(2025, 5, 1, 0, 0, 0, 0, time.UTC)
		dConv := time.Date(2025, 6, 15, 0, 0, 0, 0, time.UTC)
		dAfter := time.Date(2025, 7, 10, 0, 0, 0, 0, time.UTC)

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "a-orig", Ticker: "ORIG11", AssetType: "FII", Currency: "BRL", Type: "BUY", Quantity: 100, UnitPrice: 10.0, ExecutedAt: d1},
			{ID: "t2", AssetID: "a-orig", Ticker: "ORIG11", AssetType: "FII", Currency: "BRL", Type: "CONVERSION_OUT", Quantity: 100, UnitPrice: 10.0, ExecutedAt: dConv},
			{ID: "t3", AssetID: "a-dest", Ticker: "DEST11", AssetType: "FII", Currency: "BRL", Type: "CONVERSION_IN", Quantity: 80, UnitPrice: 12.50, ExecutedAt: dConv},
		}, nil)
		repo.On("GetAssetEvents", mock.Anything, "a-orig").Return([]AssetEvent{
			{AssetID: "a-orig", Type: "Rendimento", GrossAmount: 0.10, CumDate: d1.AddDate(0, 0, 10), PaymentDate: d1.AddDate(0, 0, 20)},
			{AssetID: "a-orig", Type: "Rendimento", GrossAmount: 0.10, CumDate: dAfter, PaymentDate: dAfter.AddDate(0, 0, 5)},
		}, nil)
		repo.On("GetAssetEvents", mock.Anything, "a-dest").Return([]AssetEvent{
			{AssetID: "a-dest", Type: "Rendimento", GrossAmount: 0.15, CumDate: dAfter, PaymentDate: dAfter.AddDate(0, 0, 5)},
		}, nil)

		divs, err := s.GetPortfolioDividends(context.Background(), "p1", "u1")
		assert.NoError(t, err)
		assert.Len(t, divs, 2)
	})

	t.Run("Performance treats full-portfolio conversion as zero external cash flow and single-ticker filter as inflow", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		nowUTC := time.Now().UTC()
		dStart := time.Date(nowUTC.Year(), nowUTC.Month(), nowUTC.Day()-5, 0, 0, 0, 0, time.UTC)
		dConv := dStart.AddDate(0, 0, 2)

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{BaseCurrency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{
			{ID: "t1", AssetID: "a-orig", Ticker: "ORIG11", AssetType: "FII", Currency: "BRL", Type: "BUY", Quantity: 100, UnitPrice: 10.0, TotalCost: 1000, ExchangeRate: 1.0, ExecutedAt: dStart},
			{ID: "t2", AssetID: "a-orig", Ticker: "ORIG11", AssetType: "FII", Currency: "BRL", Type: "CONVERSION_OUT", Quantity: 100, UnitPrice: 10.0, TotalCost: 1000, ExchangeRate: 1.0, ExecutedAt: dConv},
			{ID: "t3", AssetID: "a-dest", Ticker: "DEST11", AssetType: "FII", Currency: "BRL", Type: "CONVERSION_IN", Quantity: 80, UnitPrice: 12.5, TotalCost: 1000, ExchangeRate: 1.0, ExecutedAt: dConv},
		}, nil)
		repo.On("GetDailyPrices", mock.Anything, "a-orig", mock.Anything, mock.Anything).Return([]DailyPrice{
			{AssetID: "a-orig", PriceDate: dStart, ClosePrice: 10.0},
			{AssetID: "a-orig", PriceDate: dStart.AddDate(0, 0, 1), ClosePrice: 10.0},
		}, nil)
		repo.On("GetDailyPrices", mock.Anything, "a-dest", mock.Anything, mock.Anything).Return([]DailyPrice{
			{AssetID: "a-dest", PriceDate: dConv, ClosePrice: 12.5},
			{AssetID: "a-dest", PriceDate: dConv.AddDate(0, 0, 1), ClosePrice: 13.75},
		}, nil)
		repo.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("", errors.New("no usd"))

		ptsFull, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "ALL", nil)
		assert.NoError(t, err)
		assert.NotEmpty(t, ptsFull)
		// Last point: 80 * 13.75 = 1100 over 1000 => +10% TWRR with no conversion jump
		assert.InDelta(t, 10.0, ptsFull[len(ptsFull)-1].ReturnPct, 0.01)

		// Filtered by DEST11 only: starts on dConv with 80*12.5=1000, ends at 1100 => +10%
		ptsSingle, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "ALL", []string{"DEST11"})
		assert.NoError(t, err)
		assert.NotEmpty(t, ptsSingle)
		assert.InDelta(t, 10.0, ptsSingle[len(ptsSingle)-1].ReturnPct, 0.01)

		// Filtered by ORIG11 only: conversion out treats exit as outflow at dConv => 0% return
		ptsSourceOnly, err := s.GetPortfolioPerformance(context.Background(), "p1", "u1", "ALL", []string{"ORIG11"})
		assert.NoError(t, err)
		assert.NotEmpty(t, ptsSourceOnly)
		assert.InDelta(t, 0.0, ptsSourceOnly[len(ptsSourceOnly)-1].ReturnPct, 0.01)
	})
}
