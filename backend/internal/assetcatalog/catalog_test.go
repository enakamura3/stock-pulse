package assetcatalog

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

type mockRepo struct {
	mock.Mock
}

func (m *mockRepo) GetAssetMetadataByTicker(ctx context.Context, ticker string) (*asset.Asset, error) {
	args := m.Called(ctx, ticker)
	if args.Get(0) != nil {
		return args.Get(0).(*asset.Asset), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockRepo) CreateAsset(ctx context.Context, ticker, name, assetType, currency string) (string, error) {
	args := m.Called(ctx, ticker, name, assetType, currency)
	return args.String(0), args.Error(1)
}

func (m *mockRepo) UpdateAssetSector(ctx context.Context, assetID, sector string) error {
	return m.Called(ctx, assetID, sector).Error(0)
}

type mockQuoteProvider struct {
	mock.Mock
}

func (m *mockQuoteProvider) GetQuote(ctx context.Context, ticker string) (*market.Quote, error) {
	args := m.Called(ctx, ticker)
	if args.Get(0) != nil {
		return args.Get(0).(*market.Quote), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockQuoteProvider) SearchAssets(ctx context.Context, query string) ([]market.SearchResult, error) {
	return nil, nil
}

func (m *mockQuoteProvider) GetHistoricalPrices(ctx context.Context, ticker, rangePeriod string) ([]market.HistoricalPrice, error) {
	return nil, nil
}

func (m *mockQuoteProvider) GetHistoricalPricesBetween(ctx context.Context, ticker string, period1, period2 int64) ([]market.HistoricalPrice, error) {
	return nil, nil
}

type mockClassifier struct {
	mock.Mock
}

func (m *mockClassifier) ClassifyAsset(ctx context.Context, current asset.Asset, quote *market.Quote) (asset.Asset, error) {
	args := m.Called(ctx, current, quote)
	return args.Get(0).(asset.Asset), args.Error(1)
}

func TestService_EnsureAsset(t *testing.T) {
	ctx := context.Background()

	t.Run("Invalid ticker", func(t *testing.T) {
		svc := NewService(new(mockRepo), nil, nil)
		_, err := svc.EnsureAsset(ctx, "   ", "")
		assert.ErrorContains(t, err, "ticker inválido")
	})

	t.Run("Existing asset", func(t *testing.T) {
		repo := new(mockRepo)
		existing := &asset.Asset{ID: "a1", Ticker: "AAPL", Currency: "USD", AssetType: "STOCK_US"}
		repo.On("GetAssetMetadataByTicker", ctx, "AAPL").Return(existing, nil).Once()

		svc := NewService(repo, nil, nil)
		got, err := svc.EnsureAsset(ctx, "aapl", "")
		assert.NoError(t, err)
		assert.Equal(t, existing, got)
		repo.AssertExpectations(t)
	})

	t.Run("DB error other than ErrNoRows", func(t *testing.T) {
		repo := new(mockRepo)
		repo.On("GetAssetMetadataByTicker", ctx, "AAPL").Return((*asset.Asset)(nil), errors.New("conn down")).Once()

		svc := NewService(repo, nil, nil)
		_, err := svc.EnsureAsset(ctx, "AAPL", "")
		assert.ErrorContains(t, err, "erro ao consultar ativo no banco")
	})

	t.Run("Nil quote provider", func(t *testing.T) {
		repo := new(mockRepo)
		repo.On("GetAssetMetadataByTicker", ctx, "AAPL").Return((*asset.Asset)(nil), pgx.ErrNoRows).Once()

		svc := NewService(repo, nil, nil)
		_, err := svc.EnsureAsset(ctx, "AAPL", "")
		assert.ErrorContains(t, err, "provedor de mercado indisponível")
	})

	t.Run("Quote provider error", func(t *testing.T) {
		repo := new(mockRepo)
		qp := new(mockQuoteProvider)
		repo.On("GetAssetMetadataByTicker", ctx, "MISS").Return((*asset.Asset)(nil), pgx.ErrNoRows).Once()
		qp.On("GetQuote", ctx, "MISS").Return((*market.Quote)(nil), errors.New("404")).Once()

		svc := NewService(repo, qp, nil)
		_, err := svc.EnsureAsset(ctx, "MISS", "")
		assert.ErrorContains(t, err, "não encontrado no mercado")
	})

	t.Run("Onboard without classifier", func(t *testing.T) {
		repo := new(mockRepo)
		qp := new(mockQuoteProvider)
		repo.On("GetAssetMetadataByTicker", ctx, "AAPL").Return((*asset.Asset)(nil), pgx.ErrNoRows).Once()
		qp.On("GetQuote", ctx, "AAPL").Return(&market.Quote{Name: "Apple", Currency: "USD"}, nil).Once()
		repo.On("CreateAsset", ctx, "AAPL", "Apple", "STOCK_US", "USD").Return("a1", nil).Once()

		svc := NewService(repo, qp, nil)
		got, err := svc.EnsureAsset(ctx, "AAPL", "")
		assert.NoError(t, err)
		assert.Equal(t, "a1", got.ID)
		assert.Equal(t, "STOCK_US", got.AssetType)
	})

	t.Run("Onboard with requestedAssetType", func(t *testing.T) {
		repo := new(mockRepo)
		qp := new(mockQuoteProvider)
		repo.On("GetAssetMetadataByTicker", ctx, "ABCD11").Return((*asset.Asset)(nil), pgx.ErrNoRows).Once()
		qp.On("GetQuote", ctx, "ABCD11").Return(&market.Quote{Name: "Fundo ABCD", Currency: "BRL"}, nil).Once()
		repo.On("CreateAsset", ctx, "ABCD11", "Fundo ABCD", "FII", "BRL").Return("a2", nil).Once()

		svc := NewService(repo, qp, nil)
		got, err := svc.EnsureAsset(ctx, "ABCD11.SA", " fii ")
		assert.NoError(t, err)
		assert.Equal(t, "FII", got.AssetType)
	})

	t.Run("Onboard with classifier and sector update", func(t *testing.T) {
		repo := new(mockRepo)
		qp := new(mockQuoteProvider)
		cl := new(mockClassifier)
		quote := &market.Quote{Name: "Global Index ETF", Currency: "BRL", InstrumentType: "ETF"}

		repo.On("GetAssetMetadataByTicker", ctx, "ABCD11").Return((*asset.Asset)(nil), pgx.ErrNoRows).Once()
		qp.On("GetQuote", ctx, "ABCD11").Return(quote, nil).Once()
		cl.On("ClassifyAsset", ctx, asset.Asset{Ticker: "ABCD11", Name: "Global Index ETF", Currency: "BRL"}, quote).
			Return(asset.Asset{Ticker: "ABCD11", Name: "Global Index ETF", Currency: "BRL", AssetType: "ETF_BR", Sector: "ETF — Internacional"}, nil).Once()
		repo.On("CreateAsset", ctx, "ABCD11", "Global Index ETF", "ETF_BR", "BRL").Return("a3", nil).Once()
		repo.On("UpdateAssetSector", ctx, "a3", "ETF — Internacional").Return(nil).Once()

		svc := NewService(repo, qp, cl)
		got, err := svc.EnsureAsset(ctx, "ABCD11", "")
		assert.NoError(t, err)
		assert.Equal(t, "ETF_BR", got.AssetType)
		assert.Equal(t, "ETF — Internacional", got.Sector)
		repo.AssertExpectations(t)
		cl.AssertExpectations(t)
	})

	t.Run("CreateAsset DB error", func(t *testing.T) {
		repo := new(mockRepo)
		qp := new(mockQuoteProvider)
		repo.On("GetAssetMetadataByTicker", ctx, "PETR4").Return((*asset.Asset)(nil), pgx.ErrNoRows).Once()
		qp.On("GetQuote", ctx, "PETR4").Return(&market.Quote{Name: "Petro", Currency: "BRL"}, nil).Once()
		repo.On("CreateAsset", ctx, "PETR4", "Petro", "STOCK_BR", "BRL").Return("", errors.New("insert fail")).Once()

		svc := NewService(repo, qp, nil)
		_, err := svc.EnsureAsset(ctx, "PETR4", "")
		assert.ErrorContains(t, err, "erro ao registrar ativo localmente")
	})
}
