package portfolio

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/mock"
)

type mockSectorRefresher struct {
	mock.Mock
}

func (m *mockSectorRefresher) RefreshAssetSector(ctx context.Context, ticker, name, assetType string) (string, error) {
	args := m.Called(ctx, ticker, name, assetType)
	return args.String(0), args.Error(1)
}

func TestDailyWorker_StartAndStop(t *testing.T) {
	repo := new(MockPortfolioRepo)
	mp := new(MockMarketService)

	worker := NewDailyWorker(repo, mp)

	// mock no assets to exit fast
	repo.On("GetAllAssetsMetadata", mock.Anything).Return([]AssetMetadata{}, nil)

	ctx, cancel := context.WithCancel(context.Background())

	done := make(chan struct{})
	go func() {
		worker.Run(ctx)
		close(done)
	}()

	time.Sleep(50 * time.Millisecond)
	cancel()

	select {
	case <-done:
	case <-time.After(1 * time.Second):
		t.Fatal("Worker did not stop on context cancel")
	}
}

func TestDailyWorker_Run(t *testing.T) {
	t.Run("GetAllAssetsMetadata Error", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		repo.On("GetAllAssetsMetadata", mock.Anything).Return(([]AssetMetadata)(nil), errors.New("db err"))

		worker.Run(context.Background())
	})

	t.Run("Empty Assets", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		repo.On("GetAllAssetsMetadata", mock.Anything).Return([]AssetMetadata{}, nil)

		worker.Run(context.Background())
	})

	t.Run("Timezone Fallback", func(t *testing.T) {
		oldLoad := loadLocation
		defer func() { loadLocation = oldLoad }()
		loadLocation = func(name string) (*time.Location, error) {
			return nil, errors.New("tz error")
		}

		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		assets := []AssetMetadata{{ID: "a1", Ticker: "AAPL", AssetType: "STOCK_US"}}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		worker.Run(ctx)
	})

	t.Run("Success without sector refresher", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		assets := []AssetMetadata{
			{ID: "a1", Ticker: "AAPL", Name: "Apple Inc.", AssetType: "STOCK_US", Currency: "USD"},
		}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)
		mp.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{Price: 150.0}, nil)
		repo.On("SaveDailyPrices", mock.Anything, "a1", mock.Anything).Return(nil)

		worker.Run(context.Background())

		repo.AssertExpectations(t)
		mp.AssertExpectations(t)
	})

	t.Run("Reevaluates category and sector, skips unchanged and special assets", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		sr := new(mockSectorRefresher)
		worker := NewDailyWorker(repo, mp).WithSectorRefresher(sr)

		assets := []AssetMetadata{
			// CURRENCY / =X must be skipped from classification
			{ID: "c1", Ticker: "USDBRL=X", Name: "USD/BRL", AssetType: "CURRENCY", Currency: "BRL"},
			// Updates category (STOCK_BR -> FII using quote.Name) and updates sector
			{ID: "a1", Ticker: "ABCD11.SA", Name: "ABCD", AssetType: "STOCK_BR", Sector: "Financeiro", Currency: "BRL"},
			// UpdateAssetType error keeps old type; RefreshAssetSector error logs warn
			{ID: "a2", Ticker: "WXYZ11.SA", Name: "WXYZ FII Imobiliário", AssetType: "STOCK_BR", Sector: "FII Híbrido", Currency: "BRL"},
			// Unchanged type and sector -> no update; UpdateAssetSector error covered in a4
			{ID: "a3", Ticker: "AAPL", Name: "Apple Inc.", AssetType: "STOCK_US", Sector: "Tecnologia", Currency: "USD"},
			// Same type, new sector, UpdateAssetSector fails (logs warn)
			{ID: "a4", Ticker: "MSFT", Name: "Microsoft Corp.", AssetType: "STOCK_US", Sector: "Indústria", Currency: "USD"},
		}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)

		mp.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Price: 5.5}, nil)
		mp.On("GetQuote", mock.Anything, "ABCD11.SA").Return(&market.Quote{Price: 100.0, Name: "ABCD FII Logística"}, nil)
		// Short abbreviated quote.Name must not overwrite a longer descriptive asset.Name
		mp.On("GetQuote", mock.Anything, "WXYZ11.SA").Return(&market.Quote{Price: 90.0, Name: "WXYZ"}, nil)
		mp.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{Price: 180.0}, nil)
		mp.On("GetQuote", mock.Anything, "MSFT").Return(&market.Quote{Price: 400.0}, nil)

		repo.On("SaveDailyPrices", mock.Anything, mock.Anything, mock.Anything).Return(nil)

		repo.On("UpdateAssetType", mock.Anything, "a1", "FII").Return(nil).Once()
		sr.On("RefreshAssetSector", mock.Anything, "ABCD11.SA", "ABCD FII Logística", "FII").Return("FII Tijolo — Logística", nil).Once()
		repo.On("UpdateAssetSector", mock.Anything, "a1", "FII Tijolo — Logística").Return(nil).Once()

		repo.On("UpdateAssetType", mock.Anything, "a2", "FII").Return(errors.New("type err")).Once()
		sr.On("RefreshAssetSector", mock.Anything, "WXYZ11.SA", "WXYZ FII Imobiliário", "STOCK_BR").Return("", errors.New("sector err")).Once()

		sr.On("RefreshAssetSector", mock.Anything, "AAPL", "Apple Inc.", "STOCK_US").Return("Tecnologia", nil).Once()

		sr.On("RefreshAssetSector", mock.Anything, "MSFT", "Microsoft Corp.", "STOCK_US").Return("Tecnologia", nil).Once()
		repo.On("UpdateAssetSector", mock.Anything, "a4", "Tecnologia").Return(errors.New("sector db err")).Once()

		worker.Run(context.Background())

		repo.AssertExpectations(t)
		sr.AssertExpectations(t)
		repo.AssertNotCalled(t, "UpdateAssetType", mock.Anything, "c1", mock.Anything)
		repo.AssertNotCalled(t, "UpdateAssetType", mock.Anything, "a3", mock.Anything)
		repo.AssertNotCalled(t, "UpdateAssetSector", mock.Anything, "a3", mock.Anything)
	})

	t.Run("Market Provider Error", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		assets := []AssetMetadata{{ID: "a1", Ticker: "AAPL", AssetType: "STOCK_US"}}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)
		mp.On("GetQuote", mock.Anything, "AAPL").Return((*market.Quote)(nil), errors.New("api err"))

		worker.Run(context.Background())
		repo.AssertNotCalled(t, "SaveDailyPrices")
	})

	t.Run("Save Error", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		assets := []AssetMetadata{{ID: "a1", Ticker: "AAPL", AssetType: "STOCK_US", Currency: "USD"}}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)
		mp.On("GetQuote", mock.Anything, "AAPL").Return(&market.Quote{Price: 150.0}, nil)
		repo.On("SaveDailyPrices", mock.Anything, "a1", mock.Anything).Return(errors.New("db err"))

		worker.Run(context.Background())
	})

	t.Run("Context Cancelled during wait", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		assets := []AssetMetadata{{ID: "a1", Ticker: "AAPL", AssetType: "STOCK_US"}}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)

		ctx, cancel := context.WithCancel(context.Background())
		cancel()

		worker.Run(ctx)
		mp.AssertNotCalled(t, "GetQuote")
	})

	t.Run("Nil or Zero Quote Price", func(t *testing.T) {
		repo := new(MockPortfolioRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		assets := []AssetMetadata{
			{ID: "a1", Ticker: "ZERO", AssetType: "STOCK_US"},
			{ID: "a2", Ticker: "NIL", AssetType: "STOCK_US"},
		}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)
		mp.On("GetQuote", mock.Anything, "ZERO").Return(&market.Quote{Price: 0.0}, nil)
		mp.On("GetQuote", mock.Anything, "NIL").Return((*market.Quote)(nil), nil)

		worker.Run(context.Background())
		repo.AssertNotCalled(t, "SaveDailyPrices")
	})
}
