package alert

import (
	"context"
	"errors"
	"testing"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

// Mocks

type MockAlertRepo struct {
	mock.Mock
}

func (m *MockAlertRepo) CreateAlert(ctx context.Context, a *Alert) error {
	args := m.Called(ctx, a)
	return args.Error(0)
}

func (m *MockAlertRepo) GetAlertsByUserID(ctx context.Context, userID string) ([]*Alert, error) {
	args := m.Called(ctx, userID)
	if args.Get(0) != nil {
		return args.Get(0).([]*Alert), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockAlertRepo) DeleteAlert(ctx context.Context, id string, userID string) error {
	args := m.Called(ctx, id, userID)
	return args.Error(0)
}

func (m *MockAlertRepo) GetActiveAlerts(ctx context.Context) ([]*Alert, error) {
	args := m.Called(ctx)
	if args.Get(0) != nil {
		return args.Get(0).([]*Alert), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *MockAlertRepo) MarkAlertTriggered(ctx context.Context, id string) error {
	args := m.Called(ctx, id)
	return args.Error(0)
}

func (m *MockAlertRepo) ToggleAlertStatus(ctx context.Context, id string, userID string) (string, error) {
	args := m.Called(ctx, id, userID)
	return args.String(0), args.Error(1)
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

func (m *MockMarketService) SearchAssets(ctx context.Context, query string) ([]market.SearchResult, error) {
	args := m.Called(ctx, query)
	if args.Get(0) != nil {
		return args.Get(0).([]market.SearchResult), args.Error(1)
	}
	return nil, args.Error(1)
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

type MockAssetEnsurer struct {
	mock.Mock
}

func (m *MockAssetEnsurer) EnsureAsset(ctx context.Context, ticker, requestedAssetType string) (*asset.Asset, error) {
	args := m.Called(ctx, ticker, requestedAssetType)
	if args.Get(0) != nil {
		return args.Get(0).(*asset.Asset), args.Error(1)
	}
	return nil, args.Error(1)
}

// Tests

func setupServiceTest() (*Service, *MockAlertRepo, *MockAssetEnsurer) {
	repo := new(MockAlertRepo)
	ae := new(MockAssetEnsurer)
	svc := NewService(repo, ae)
	return svc, repo, ae
}

func TestService_CreateAlert(t *testing.T) {
	t.Run("Invalid Params", func(t *testing.T) {
		svc, _, _ := setupServiceTest()

		_, err := svc.CreateAlert(context.Background(), "u1", "", 100.0, "ABOVE")
		assert.ErrorContains(t, err, "vazio")

		_, err = svc.CreateAlert(context.Background(), "u1", "AAPL", 0, "ABOVE")
		assert.ErrorContains(t, err, "zero")

		_, err = svc.CreateAlert(context.Background(), "u1", "AAPL", 100.0, "EQUAL")
		assert.ErrorContains(t, err, "ABOVE")
	})

	t.Run("Asset Exists Locally", func(t *testing.T) {
		svc, repo, ae := setupServiceTest()

		ae.On("EnsureAsset", mock.Anything, "AAPL", "").Return(&asset.Asset{ID: "a1", Ticker: "AAPL"}, nil)
		repo.On("CreateAlert", mock.Anything, mock.MatchedBy(func(a *Alert) bool {
			return a.AssetID == "a1" && a.TargetPrice == 150.0 && a.Condition == "ABOVE"
		})).Return(nil)

		alert, err := svc.CreateAlert(context.Background(), "u1", "AAPL", 150.0, "ABOVE")
		assert.NoError(t, err)
		assert.Equal(t, "AAPL", alert.Ticker)
		repo.AssertExpectations(t)
		ae.AssertExpectations(t)
	})

	t.Run("EnsureAsset Error", func(t *testing.T) {
		svc, _, ae := setupServiceTest()

		ae.On("EnsureAsset", mock.Anything, "INVALID", "").Return((*asset.Asset)(nil), errors.New("api error"))

		_, err := svc.CreateAlert(context.Background(), "u1", "INVALID", 150.0, "ABOVE")
		assert.ErrorContains(t, err, "api error")
		ae.AssertExpectations(t)
	})

	t.Run("Alert Creation DB Error", func(t *testing.T) {
		svc, repo, ae := setupServiceTest()

		ae.On("EnsureAsset", mock.Anything, "AAPL", "").Return(&asset.Asset{ID: "a1", Ticker: "AAPL"}, nil)
		repo.On("CreateAlert", mock.Anything, mock.Anything).Return(errors.New("db err"))

		_, err := svc.CreateAlert(context.Background(), "u1", "AAPL", 150.0, "ABOVE")
		assert.ErrorContains(t, err, "banco")
	})
}

func TestService_GetAlerts(t *testing.T) {
	t.Run("Invalid User", func(t *testing.T) {
		svc, _, _ := setupServiceTest()
		_, err := svc.GetAlerts(context.Background(), "")
		assert.Error(t, err)
	})

	t.Run("Success", func(t *testing.T) {
		svc, repo, _ := setupServiceTest()
		alerts := []*Alert{{ID: "a1"}}
		repo.On("GetAlertsByUserID", mock.Anything, "u1").Return(alerts, nil)

		res, err := svc.GetAlerts(context.Background(), "u1")
		assert.NoError(t, err)
		assert.Equal(t, alerts, res)
	})
}

func TestService_DeleteAlert(t *testing.T) {
	t.Run("Invalid Params", func(t *testing.T) {
		svc, _, _ := setupServiceTest()
		err := svc.DeleteAlert(context.Background(), "", "u1")
		assert.Error(t, err)
		err = svc.DeleteAlert(context.Background(), "a1", "")
		assert.Error(t, err)
	})

	t.Run("Success", func(t *testing.T) {
		svc, repo, _ := setupServiceTest()
		repo.On("DeleteAlert", mock.Anything, "a1", "u1").Return(nil)

		err := svc.DeleteAlert(context.Background(), "a1", "u1")
		assert.NoError(t, err)
	})
}

func TestService_ToggleAlert(t *testing.T) {
	t.Run("Invalid Params", func(t *testing.T) {
		svc, _, _ := setupServiceTest()
		_, err := svc.ToggleAlert(context.Background(), "", "u1")
		assert.Error(t, err)
		_, err = svc.ToggleAlert(context.Background(), "a1", "")
		assert.Error(t, err)
	})

	t.Run("Success", func(t *testing.T) {
		svc, repo, _ := setupServiceTest()
		repo.On("ToggleAlertStatus", mock.Anything, "a1", "u1").Return("DISABLED", nil)

		status, err := svc.ToggleAlert(context.Background(), "a1", "u1")
		assert.NoError(t, err)
		assert.Equal(t, "DISABLED", status)
	})
}
