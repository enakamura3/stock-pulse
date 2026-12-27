package fixedincome

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/pashagolub/pgxmock/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

type mockTesouroClient struct {
	mock.Mock
}

func (m *mockTesouroClient) FetchPricesForAssets(ctx context.Context, assets []TreasuryAssetInfo) ([]TreasuryPriceRecord, error) {
	args := m.Called(ctx, assets)
	if args.Get(0) != nil {
		return args.Get(0).([]TreasuryPriceRecord), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockTesouroClient) ResolveBuyRates(ctx context.Context, queries []TreasuryRateQuery) (map[string]float64, error) {
	args := m.Called(ctx, queries)
	if args.Get(0) != nil {
		return args.Get(0).(map[string]float64), args.Error(1)
	}
	return nil, args.Error(1)
}

type mockTreasuryPriceRepo struct {
	MockFullRepo
}

func (m *mockTreasuryPriceRepo) GetAllTreasuryAssets(ctx context.Context) ([]TreasuryAssetInfo, error) {
	args := m.Called(ctx)
	if args.Get(0) != nil {
		return args.Get(0).([]TreasuryAssetInfo), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockTreasuryPriceRepo) SaveTreasuryPrices(ctx context.Context, prices []TreasuryPriceRecord) error {
	return m.Called(ctx, prices).Error(0)
}

func (m *mockTreasuryPriceRepo) GetTreasuryPricesByPortfolio(ctx context.Context, portfolioID string) ([]TreasuryPriceRecord, error) {
	args := m.Called(ctx, portfolioID)
	if args.Get(0) != nil {
		return args.Get(0).([]TreasuryPriceRecord), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockTreasuryPriceRepo) BackfillZeroTreasuryContractedRates(ctx context.Context) (int64, error) {
	args := m.Called(ctx)
	return args.Get(0).(int64), args.Error(1)
}

func TestTesouroClient_Helpers(t *testing.T) {
	c := NewTesouroClient()
	assert.NotNil(t, c)

	assert.Equal(t, "RENDA", canonicalTreasuryKind("Tesouro Renda+ Aposentadoria Extra", "", false))
	assert.Equal(t, "EDUCA", canonicalTreasuryKind("Tesouro Educa+", "", false))
	assert.Equal(t, "IGPM_JUROS", canonicalTreasuryKind("Tesouro IGPM+ com Juros Semestrais", "", false))
	assert.Equal(t, "SELIC", canonicalTreasuryKind("Tesouro Selic 2029", "SELIC", false))
	assert.Equal(t, "PRE", canonicalTreasuryKind("Tesouro Prefixado 2031", "PREFIXADO", false))
	assert.Equal(t, "PRE_JUROS", canonicalTreasuryKind("Tesouro Prefixado com Juros Semestrais", "PREFIXADO", true))
	assert.Equal(t, "IPCA", canonicalTreasuryKind("Tesouro IPCA+ 2045", "IPCA+", false))
	assert.Equal(t, "IPCA_JUROS", canonicalTreasuryKind("Tesouro IPCA+ com Juros Semestrais", "IPCA+", true))

	v, ok := parseTesouroBRFloat("20.569,72")
	assert.True(t, ok)
	assert.InDelta(t, 20569.72, v, 1e-6)
	_, ok = parseTesouroBRFloat("")
	assert.False(t, ok)
	_, ok = parseTesouroBRFloat("abc")
	assert.False(t, ok)

	dt, ok := parseTesouroDate("15/05/2045")
	assert.True(t, ok)
	assert.Equal(t, "2045-05-15", dt.Format("2006-01-02"))
	dt, ok = parseTesouroDate("2045-05-15")
	assert.True(t, ok)
	assert.Equal(t, "2045-05-15", dt.Format("2006-01-02"))
	_, ok = parseTesouroDate("invalid")
	assert.False(t, ok)
}

func TestTesouroClient_CSVStreamingAndLookups(t *testing.T) {
	ctx := context.Background()

	// Empty inputs return early without HTTP calls
	c := &tesouroClient{httpClient: &http.Client{Timeout: time.Second}, csvURL: "http://[::1]:bad"}
	emptyPrices, err := c.FetchPricesForAssets(ctx, nil)
	require.NoError(t, err)
	assert.Empty(t, emptyPrices)

	emptyRates, err := c.ResolveBuyRates(ctx, nil)
	require.NoError(t, err)
	assert.Empty(t, emptyRates)

	// Invalid URL and network error
	_, err = c.FetchPricesForAssets(ctx, []TreasuryAssetInfo{{ID: "a1", Ticker: "TESOURO IPCA+ 2045", TreasuryType: "IPCA+", MaturityDate: time.Date(2045, 5, 15, 0, 0, 0, 0, time.UTC)}})
	assert.Error(t, err)
	cNet := &tesouroClient{httpClient: &http.Client{Timeout: 50 * time.Millisecond}, csvURL: "http://127.0.0.1:1"}
	_, err = cNet.ResolveBuyRates(ctx, []TreasuryRateQuery{{Key: "0", Ticker: "TESOURO IPCA+ 2045", MaturityDate: "2045-05-15", TransactionDate: "2025-01-10"}})
	assert.Error(t, err)

	// Server modes: 500, empty (header EOF), malformed CSV row, valid CSV
	mode := "status500"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch mode {
		case "status500":
			w.WriteHeader(http.StatusInternalServerError)
		case "empty":
			// triggers header read EOF
		case "badcsv":
			_, _ = w.Write([]byte("H1;H2\n"))
			// Trigger csv.ErrFieldCount / bare quote? LazyQuotes is true; use invalid UTF/escape?
			// Actually write a valid header and an unclosed quote? With LazyQuotes true, simulate body read error via hijack after header.
			if hj, ok := w.(http.Hijacker); ok {
				if f, ok := w.(http.Flusher); ok {
					f.Flush()
				}
				conn, _, _ := hj.Hijack()
				_ = conn.Close()
			}
		default:
			_, _ = w.Write([]byte(
				"Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha\n" +
					"short;row\n" +
					"Tesouro IPCA+;bad-date;10/01/2025;6,50;6,62;1000,00;990,00;990,00\n" +
					"Tesouro IPCA+;15/05/2045;10/01/2025;bad;6,62;1000,00;990,00;990,00\n" +
					"Tesouro IPCA+;15/05/2045;10/01/2025;-1,00;6,62;1000,00;990,00;990,00\n" +
					"Tesouro IPCA+;15/05/2045;10/01/2025;6,50;6,62;1000,00;1050,00;1050,00\n" +
					"Tesouro Selic;01/03/2029;10/01/2025;0,10;0,11;15000,00;14990,00;14990,00\n" +
					"Tesouro Prefixado;01/01/2031;09/01/2025;12,50;12,60;700,00;695,00;695,00\n" +
					"Tesouro Educa+;15/12/2035;10/01/2025;6,00;6,10;2000,00;1980,00;1980,00\n",
			))
		}
	}))
	defer srv.Close()

	client := &tesouroClient{httpClient: srv.Client(), csvURL: srv.URL}
	assets := []TreasuryAssetInfo{
		{ID: "a-ipca", Ticker: "TESOURO IPCA+ 2045", TreasuryType: "IPCA+", MaturityDate: time.Date(2045, 5, 15, 0, 0, 0, 0, time.UTC)},
		{ID: "a-pre", Ticker: "TESOURO PREFIXADO 2031", TreasuryType: "PREFIXADO", MaturityDate: time.Date(2031, 6, 1, 0, 0, 0, 0, time.UTC)}, // year fallback
	}

	_, err = client.FetchPricesForAssets(ctx, assets)
	assert.Error(t, err)

	mode = "empty"
	_, err = client.FetchPricesForAssets(ctx, assets)
	assert.Error(t, err)

	mode = "badcsv"
	_, err = client.FetchPricesForAssets(ctx, assets)
	assert.Error(t, err)

	mode = "ok"
	prices, err := client.FetchPricesForAssets(ctx, assets)
	require.NoError(t, err)
	require.Len(t, prices, 3) // negative rate row IS parsed with buyPU/sellPU valid (okRate true), ipca + pre matched, selic/educa ignored

	queries := []TreasuryRateQuery{
		{Key: "exact", Ticker: "TESOURO IPCA+ 2045", TreasuryType: "IPCA+", MaturityDate: "2045-05-15", TransactionDate: "2025-01-10"},
		{Key: "year_lookback", Ticker: "TESOURO PREFIXADO 2031", TreasuryType: "PREFIXADO", MaturityDate: "2031-06-01", TransactionDate: "2025-01-11"}, // looks back to 09/01/2025
		{Key: "missing_bond", Ticker: "TESOURO RENDA+ 2065", TreasuryType: "IPCA+", MaturityDate: "2065-12-15", TransactionDate: "2025-01-10"},
		{Key: "bad_tx_date", Ticker: "TESOURO SELIC 2029", TreasuryType: "SELIC", MaturityDate: "2029-03-01", TransactionDate: "invalid"},
	}
	rates, err := client.ResolveBuyRates(ctx, queries)
	require.NoError(t, err)
	assert.InDelta(t, 6.50, rates["exact"], 1e-6)
	assert.InDelta(t, 12.50, rates["year_lookback"], 1e-6)
	_, hasMissing := rates["missing_bond"]
	assert.False(t, hasMissing)
	_, hasBad := rates["bad_tx_date"]
	assert.False(t, hasBad)
}

func TestRepository_TreasuryPrices(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2025, 1, 10, 0, 0, 0, 0, time.UTC)

	t.Run("GetAllTreasuryAssets success, query error, scan error", func(t *testing.T) {
		m, r := setupUnitRepoTest(t)
		defer m.Close()
		repo := r.(TreasuryPriceRepository)

		rows := pgxmock.NewRows([]string{"id", "ticker", "treasury_type", "maturity_date", "has_coupons"}).
			AddRow("a1", "TESOURO IPCA+ 2045", "IPCA+", now, false)
		m.ExpectQuery("SELECT ta.id, a.ticker").WillReturnRows(rows)
		got, err := repo.GetAllTreasuryAssets(ctx)
		require.NoError(t, err)
		assert.Len(t, got, 1)

		m.ExpectQuery("SELECT ta.id, a.ticker").WillReturnError(errors.New("qerr"))
		_, err = repo.GetAllTreasuryAssets(ctx)
		assert.Error(t, err)

		badRows := pgxmock.NewRows([]string{"id", "ticker", "treasury_type", "maturity_date", "has_coupons"}).
			AddRow("a1", "TESOURO IPCA+ 2045", "IPCA+", "not-time", false)
		m.ExpectQuery("SELECT ta.id, a.ticker").WillReturnRows(badRows)
		_, err = repo.GetAllTreasuryAssets(ctx)
		assert.Error(t, err)
	})

	t.Run("SaveTreasuryPrices empty, success, begin error, exec error", func(t *testing.T) {
		m, r := setupUnitRepoTest(t)
		defer m.Close()
		repo := r.(TreasuryPriceRepository)

		assert.NoError(t, repo.SaveTreasuryPrices(ctx, nil))

		recs := []TreasuryPriceRecord{
			{AssetID: "a1", PriceDate: now, YieldRate: 6.5, SellingPrice: 1000, RedemptionPrice: 990},
		}
		m.ExpectBegin()
		m.ExpectExec("INSERT INTO treasury_prices").
			WithArgs("a1", now, 6.5, 1000.0, 990.0).
			WillReturnResult(pgxmock.NewResult("INSERT", 1))
		m.ExpectCommit()
		assert.NoError(t, repo.SaveTreasuryPrices(ctx, recs))

		m.ExpectBegin().WillReturnError(errors.New("begin err"))
		assert.Error(t, repo.SaveTreasuryPrices(ctx, recs))

		m.ExpectBegin()
		m.ExpectExec("INSERT INTO treasury_prices").WillReturnError(errors.New("exec err"))
		m.ExpectRollback()
		assert.Error(t, repo.SaveTreasuryPrices(ctx, recs))
	})

	t.Run("GetTreasuryPricesByPortfolio success, query error, scan error", func(t *testing.T) {
		m, r := setupUnitRepoTest(t)
		defer m.Close()
		repo := r.(TreasuryPriceRepository)

		rows := pgxmock.NewRows([]string{"asset_id", "ticker", "price_date", "yield_rate", "selling_price", "redemption_price"}).
			AddRow("a1", "TESOURO IPCA+ 2045", now, 6.5, 1000.0, 1050.0)
		m.ExpectQuery("SELECT p.asset_id, a.ticker").WithArgs("p1").WillReturnRows(rows)
		got, err := repo.GetTreasuryPricesByPortfolio(ctx, "p1")
		require.NoError(t, err)
		assert.Len(t, got, 1)

		m.ExpectQuery("SELECT p.asset_id, a.ticker").WithArgs("p1").WillReturnError(errors.New("qerr"))
		_, err = repo.GetTreasuryPricesByPortfolio(ctx, "p1")
		assert.Error(t, err)

		badRows := pgxmock.NewRows([]string{"asset_id", "ticker", "price_date", "yield_rate", "selling_price", "redemption_price"}).
			AddRow("a1", "TESOURO IPCA+ 2045", "bad", 6.5, 1000.0, 1050.0)
		m.ExpectQuery("SELECT p.asset_id, a.ticker").WithArgs("p1").WillReturnRows(badRows)
		_, err = repo.GetTreasuryPricesByPortfolio(ctx, "p1")
		assert.Error(t, err)
	})

	t.Run("BackfillZeroTreasuryContractedRates success and error", func(t *testing.T) {
		m, r := setupUnitRepoTest(t)
		defer m.Close()
		repo := r.(TreasuryPriceRepository)

		m.ExpectExec("UPDATE treasury_transactions t").WillReturnResult(pgxmock.NewResult("UPDATE", 3))
		n, err := repo.BackfillZeroTreasuryContractedRates(ctx)
		require.NoError(t, err)
		assert.Equal(t, int64(3), n)

		m.ExpectExec("UPDATE treasury_transactions t").WillReturnError(errors.New("upd err"))
		_, err = repo.BackfillZeroTreasuryContractedRates(ctx)
		assert.Error(t, err)
	})
}

func TestTreasuryPricesWorker_AndServiceIntegration(t *testing.T) {
	ctx := context.Background()

	// Worker branches
	wRepo := new(mockTreasuryPriceRepo)
	wClient := new(mockTesouroClient)
	w := NewTreasuryPricesWorker(wRepo, wClient)

	wRepo.On("GetAllTreasuryAssets", ctx).Return(nil, errors.New("list err")).Once()
	w.SyncPrices(ctx)

	wRepo.On("GetAllTreasuryAssets", ctx).Return([]TreasuryAssetInfo{}, nil).Once()
	w.SyncPrices(ctx)

	sampleAssets := []TreasuryAssetInfo{{ID: "a1", Ticker: "TESOURO IPCA+ 2045", TreasuryType: "IPCA+", MaturityDate: time.Date(2045, 5, 15, 0, 0, 0, 0, time.UTC)}}
	sampleRecs := []TreasuryPriceRecord{{AssetID: "a1", Ticker: "TESOURO IPCA+ 2045", PriceDate: time.Now().UTC(), YieldRate: 6.5, SellingPrice: 1000, RedemptionPrice: 1100}}

	wRepo.On("GetAllTreasuryAssets", ctx).Return(sampleAssets, nil).Once()
	wClient.On("FetchPricesForAssets", ctx, sampleAssets).Return(nil, errors.New("fetch err")).Once()
	w.SyncPrices(ctx)

	wRepo.On("GetAllTreasuryAssets", ctx).Return(sampleAssets, nil).Once()
	wClient.On("FetchPricesForAssets", ctx, sampleAssets).Return(sampleRecs, nil).Once()
	wRepo.On("SaveTreasuryPrices", ctx, sampleRecs).Return(errors.New("save err")).Once()
	w.SyncPrices(ctx)

	wRepo.On("GetAllTreasuryAssets", ctx).Return(sampleAssets, nil).Once()
	wClient.On("FetchPricesForAssets", ctx, sampleAssets).Return(sampleRecs, nil).Once()
	wRepo.On("SaveTreasuryPrices", ctx, sampleRecs).Return(nil).Once()
	wRepo.On("BackfillZeroTreasuryContractedRates", ctx).Return(int64(0), errors.New("backfill err")).Once()
	w.SyncPrices(ctx)

	wRepo.On("GetAllTreasuryAssets", ctx).Return(sampleAssets, nil).Once()
	wClient.On("FetchPricesForAssets", ctx, sampleAssets).Return(sampleRecs, nil).Once()
	wRepo.On("SaveTreasuryPrices", ctx, sampleRecs).Return(nil).Once()
	wRepo.On("BackfillZeroTreasuryContractedRates", ctx).Return(int64(2), nil).Once()
	w.SyncPrices(ctx)

	// Service helper methods (nil client, non-price repo, errors, success)
	baseRepo := new(MockFullRepo)
	sBase := NewService(baseRepo, nil).(*service)
	assert.Empty(t, sBase.ResolveTreasuryBuyRates(ctx, []TreasuryRateQuery{{Key: "0"}}))
	sBase.SyncTreasuryPrices(ctx)

	sBase.WithTesouroClient(wClient)
	sBase.SyncTreasuryPrices(ctx) // baseRepo doesn't implement TreasuryPriceRepository

	queries := []TreasuryRateQuery{{Key: "0", Ticker: "TESOURO IPCA+ 2045"}}
	wClient.On("ResolveBuyRates", ctx, queries).Return(nil, errors.New("err")).Once()
	assert.Empty(t, sBase.ResolveTreasuryBuyRates(ctx, queries))

	wClient.On("ResolveBuyRates", ctx, queries).Return(map[string]float64{"0": 6.25}, nil).Once()
	gotRates := sBase.ResolveTreasuryBuyRates(ctx, queries)
	assert.InDelta(t, 6.25, gotRates["0"], 1e-6)

	// Service with price repo: SyncTreasuryPrices, GetTreasuryPositions (PU override & error fallback), GetTreasuryPerformance (PU override)
	pRepo := new(mockTreasuryPriceRepo)
	s := NewService(pRepo, nil).(*service)
	s.WithTesouroClient(wClient)
	pRepo.On("GetAllTreasuryAssets", ctx).Return([]TreasuryAssetInfo{}, nil).Once()
	s.SyncTreasuryPrices(ctx)

	today := time.Now().UTC()
	today = time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)
	buyDate := today.AddDate(0, 0, -5)
	midDate := today.AddDate(0, 0, -2)
	futureDate := today.AddDate(1, 0, 0)

	// latestRedemptionPriceOnOrBefore breaks when record is after target
	_, ok := latestRedemptionPriceOnOrBefore([]TreasuryPriceRecord{
		{PriceDate: today.AddDate(0, 0, 1), RedemptionPrice: 1200},
	}, today)
	assert.False(t, ok)

	// GetTreasuryPositions using real PU (contracted_rate = 0, GrossValue MUST use PU 1200!)
	pRepo.On("GetActiveSubscriptionLots", ctx, "p-pu").Return([]TreasuryTransaction{
		{ID: "l1", PortfolioID: "p-pu", AssetID: "a-ipca", Type: "SUBSCRIPTION", Quantity: 2, UnitPrice: 1000, ContractedRate: 0, RemainingQuantity: 2, TransactionDate: buyDate},
	}, nil).Once()
	pRepo.On("GetAnbimaHolidays", ctx).Return(map[string]bool{}, nil).Once()
	pRepo.On("GetTreasuryPricesByPortfolio", ctx, "p-pu").Return([]TreasuryPriceRecord{
		{AssetID: "a-ipca", Ticker: "TESOURO IPCA+ 2045", PriceDate: midDate, RedemptionPrice: 1150},
		{AssetID: "a-ipca", Ticker: "TESOURO IPCA+ 2045", PriceDate: today, RedemptionPrice: 1200},
	}, nil).Once()
	pRepo.On("GetTreasuryAssetDetails", ctx, "a-ipca").Return("TESOURO IPCA+ 2045", "IPCA+", futureDate, false, nil).Once()

	positions, err := s.GetTreasuryPositions(ctx, "p-pu")
	require.NoError(t, err)
	require.Len(t, positions, 1)
	assert.InDelta(t, 2400.0, positions[0].GrossValue, 1e-6)

	// loadTreasuryPrices returns empty when repo errors
	pRepo.On("GetTreasuryPricesByPortfolio", ctx, "p-err").Return(nil, errors.New("db err")).Once()
	byAsset, byTicker := s.loadTreasuryPrices(ctx, "p-err")
	assert.Empty(t, byAsset)
	assert.Empty(t, byTicker)

	// GetTreasuryPerformance uses real PU (even with contracted_rate = 0, ending value = 2 * 1200 = 2400!)
	pRepo.On("GetTreasuryTransactionsList", ctx, "p-perf").Return([]TreasuryTxRequest{
		{Ticker: "TESOURO IPCA+ 2045", TreasuryType: "IPCA+", MaturityDate: futureDate.Format("2006-01-02"), Type: "SUBSCRIPTION", Quantity: 2, UnitPrice: 1000, ContractedRate: 0, TransactionDate: buyDate.Format("2006-01-02")},
	}, nil).Once()
	pRepo.On("GetAnbimaHolidays", ctx).Return(map[string]bool{}, nil).Once()
	pRepo.On("GetSelicRates", ctx).Return(map[string]float64{}, nil).Once()
	pRepo.On("GetTreasuryPricesByPortfolio", ctx, "p-perf").Return([]TreasuryPriceRecord{
		{AssetID: "a-ipca", Ticker: "TESOURO IPCA+ 2045", PriceDate: midDate, RedemptionPrice: 1150},
		{AssetID: "a-ipca", Ticker: "TESOURO IPCA+ 2045", PriceDate: today, RedemptionPrice: 1200},
	}, nil).Once()
	pRepo.On("GetIndexRates", ctx, mock.Anything, mock.Anything, mock.Anything).Return([]IndexRate{}, nil).Maybe()

	points, err := s.GetTreasuryPerformance(ctx, "p-perf")
	require.NoError(t, err)
	require.NotEmpty(t, points)
	assert.InDelta(t, 2000.0, points[0].Value, 1e-6)
	assert.InDelta(t, 2400.0, points[len(points)-1].Value, 1e-6)
}
