package portfolio

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/mock"
)

type mockAssetClassifier struct {
	mock.Mock
}

func (m *mockAssetClassifier) ClassifyAsset(ctx context.Context, current asset.Asset, quote *market.Quote) (asset.Asset, error) {
	args := m.Called(ctx, current, quote)
	return args.Get(0).(asset.Asset), args.Error(1)
}

type mockAssetMetaRepo struct {
	MockPortfolioRepo
}

func (m *mockAssetMetaRepo) UpdateAssetCurrency(ctx context.Context, assetID, currency string) error {
	args := m.Called(ctx, assetID, currency)
	return args.Error(0)
}

func (m *mockAssetMetaRepo) UpdateAssetName(ctx context.Context, assetID, name string) error {
	args := m.Called(ctx, assetID, name)
	return args.Error(0)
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

	t.Run("Success without asset classifier falls back to pure classification", func(t *testing.T) {
		repo := new(mockAssetMetaRepo)
		mp := new(MockMarketService)
		worker := NewDailyWorker(repo, mp)

		assets := []AssetMetadata{
			{ID: "a1", Ticker: "A3BC3", Name: "A3BC3", AssetType: "STOCK_US", Currency: "USD"},
		}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)
		mp.On("GetQuote", mock.Anything, "A3BC3").Return(&market.Quote{
			Price:          15.0,
			Name:           "Example B3 Corp",
			Currency:       "BRL",
			Exchange:       "SAO",
			InstrumentType: "EQUITY",
		}, nil)
		repo.On("SaveDailyPrices", mock.Anything, "a1", mock.Anything).Return(nil)
		repo.On("UpdateAssetType", mock.Anything, "a1", "STOCK_BR").Return(nil).Once()
		repo.On("UpdateAssetCurrency", mock.Anything, "a1", "BRL").Return(nil).Once()
		repo.On("UpdateAssetName", mock.Anything, "a1", "Example B3 Corp").Return(nil).Once()

		worker.Run(context.Background())

		repo.AssertExpectations(t)
		mp.AssertExpectations(t)
	})

	t.Run("Reevaluates category, sector, currency and name via classifier", func(t *testing.T) {
		repo := new(mockAssetMetaRepo)
		mp := new(MockMarketService)
		ac := new(mockAssetClassifier)
		worker := NewDailyWorker(repo, mp).WithAssetClassifier(ac)

		assets := []AssetMetadata{
			// CURRENCY / =X must be skipped from classification
			{ID: "c1", Ticker: "USDBRL=X", Name: "USD/BRL", AssetType: "CURRENCY", Currency: "BRL"},
			// Updates category, sector, currency and name
			{ID: "a1", Ticker: "ABCD11", Name: "ABCD11", AssetType: "STOCK_BR", Sector: "Financeiro", Currency: "USD"},
			// Classifier returns error -> falls back to pure classification; UpdateAssetType/Currency/Name errors logged
			{ID: "a2", Ticker: "WXYZ11", Name: "WXYZ11", AssetType: "STOCK_BR", Sector: "FII Híbrido", Currency: "USD"},
			// Unchanged type, sector, currency and name -> no updates
			{ID: "a3", Ticker: "AAPL", Name: "Apple Inc.", AssetType: "STOCK_US", Sector: "Tecnologia", Currency: "USD"},
			// Same type, new sector, UpdateAssetSector fails (logs warn)
			{ID: "a4", Ticker: "MSFT", Name: "Microsoft Corp.", AssetType: "STOCK_US", Sector: "Indústria", Currency: "USD"},
		}
		repo.On("GetAllAssetsMetadata", mock.Anything).Return(assets, nil)

		mp.On("GetQuote", mock.Anything, "USDBRL=X").Return(&market.Quote{Price: 5.5}, nil)
		qA1 := &market.Quote{Price: 100.0, Name: "ABCD FII Logística", Currency: "BRL", Exchange: "SAO"}
		mp.On("GetQuote", mock.Anything, "ABCD11").Return(qA1, nil)
		qA2 := &market.Quote{Price: 90.0, Name: "WXYZ FII Imobiliário", Currency: "BRL", Exchange: "SAO"}
		mp.On("GetQuote", mock.Anything, "WXYZ11").Return(qA2, nil)
		qA3 := &market.Quote{Price: 180.0, Currency: "USD"}
		mp.On("GetQuote", mock.Anything, "AAPL").Return(qA3, nil)
		qA4 := &market.Quote{Price: 400.0, Currency: "USD"}
		mp.On("GetQuote", mock.Anything, "MSFT").Return(qA4, nil)

		repo.On("SaveDailyPrices", mock.Anything, mock.Anything, mock.Anything).Return(nil)

		ac.On("ClassifyAsset", mock.Anything, assets[1], qA1).Return(asset.Asset{
			ID: "a1", Ticker: "ABCD11", Name: "ABCD FII Logística", AssetType: "FII", Sector: "FII Tijolo — Logística", Currency: "BRL",
		}, nil).Once()
		repo.On("UpdateAssetType", mock.Anything, "a1", "FII").Return(nil).Once()
		repo.On("UpdateAssetSector", mock.Anything, "a1", "FII Tijolo — Logística").Return(nil).Once()
		repo.On("UpdateAssetCurrency", mock.Anything, "a1", "BRL").Return(nil).Once()
		repo.On("UpdateAssetName", mock.Anything, "a1", "ABCD FII Logística").Return(nil).Once()

		ac.On("ClassifyAsset", mock.Anything, assets[2], qA2).Return(asset.Asset{}, errors.New("classify err")).Once()
		repo.On("UpdateAssetType", mock.Anything, "a2", "FII").Return(errors.New("type err")).Once()
		repo.On("UpdateAssetCurrency", mock.Anything, "a2", "BRL").Return(errors.New("currency err")).Once()
		repo.On("UpdateAssetName", mock.Anything, "a2", "WXYZ FII Imobiliário").Return(errors.New("name err")).Once()

		ac.On("ClassifyAsset", mock.Anything, assets[3], qA3).Return(assets[3], nil).Once()

		ac.On("ClassifyAsset", mock.Anything, assets[4], qA4).Return(asset.Asset{
			ID: "a4", Ticker: "MSFT", Name: "Microsoft Corp.", AssetType: "STOCK_US", Sector: "Tecnologia", Currency: "USD",
		}, nil).Once()
		repo.On("UpdateAssetSector", mock.Anything, "a4", "Tecnologia").Return(errors.New("sector db err")).Once()

		worker.Run(context.Background())

		repo.AssertExpectations(t)
		ac.AssertExpectations(t)
		repo.AssertNotCalled(t, "UpdateAssetType", mock.Anything, "c1", mock.Anything)
		repo.AssertNotCalled(t, "UpdateAssetType", mock.Anything, "a3", mock.Anything)
		repo.AssertNotCalled(t, "UpdateAssetSector", mock.Anything, "a3", mock.Anything)
		repo.AssertNotCalled(t, "UpdateAssetCurrency", mock.Anything, "a3", mock.Anything)
		repo.AssertNotCalled(t, "UpdateAssetName", mock.Anything, "a3", mock.Anything)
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
