package portfolio

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

type mockI10FIService struct {
	mock.Mock
	fixedincome.Service
}

func (m *mockI10FIService) GetAssetsByPortfolio(ctx context.Context, portfolioID string) ([]fixedincome.Asset, error) {
	args := m.Called(ctx, portfolioID)
	if args.Get(0) != nil {
		return args.Get(0).([]fixedincome.Asset), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockI10FIService) GetRawTransactions(ctx context.Context, portfolioID string) ([]fixedincome.Transaction, error) {
	args := m.Called(ctx, portfolioID)
	if args.Get(0) != nil {
		return args.Get(0).([]fixedincome.Transaction), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockI10FIService) CreateAsset(ctx context.Context, asset *fixedincome.Asset) (*fixedincome.Asset, error) {
	args := m.Called(ctx, asset)
	if args.Get(0) != nil {
		return args.Get(0).(*fixedincome.Asset), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockI10FIService) CreateTransaction(ctx context.Context, tx *fixedincome.Transaction) (*fixedincome.Transaction, error) {
	args := m.Called(ctx, tx)
	if args.Get(0) != nil {
		return args.Get(0).(*fixedincome.Transaction), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockI10FIService) TriggerBackfill(ctx context.Context, indexer string, startDate time.Time) {
	m.Called(ctx, indexer, startDate)
}

func (m *mockI10FIService) GetTreasuryTransactions(ctx context.Context, portfolioID string) ([]fixedincome.TreasuryTxRequest, error) {
	args := m.Called(ctx, portfolioID)
	if args.Get(0) != nil {
		return args.Get(0).([]fixedincome.TreasuryTxRequest), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockI10FIService) CreateTreasuryTransaction(ctx context.Context, portfolioID string, req *fixedincome.TreasuryTxRequest) (interface{}, error) {
	args := m.Called(ctx, portfolioID, req)
	return args.Get(0), args.Error(1)
}

func (m *mockI10FIService) ResolveTreasuryBuyRates(ctx context.Context, queries []fixedincome.TreasuryRateQuery) map[string]float64 {
	args := m.Called(ctx, queries)
	if args.Get(0) != nil {
		return args.Get(0).(map[string]float64)
	}
	return map[string]float64{}
}

func (m *mockI10FIService) SyncTreasuryPrices(ctx context.Context) {
	m.Called(ctx)
}

func TestInvestidor10_FIAndTreasuryHelpers(t *testing.T) {
	assert.Equal(t, "RV", classifyInvestidor10Domain("Ações"))
	assert.Equal(t, "FI", classifyInvestidor10Domain("CDB"))
	assert.Equal(t, "FI", classifyInvestidor10Domain("Debêntures"))
	assert.Equal(t, "TREASURY", classifyInvestidor10Domain("Tesouro Direto"))

	assert.Equal(t, "DEBENTURE", normalizeI10FIType("Debêntures"))
	assert.Equal(t, "CDB", normalizeI10FIType("CDB"))

	dt, err := parseI10Date("2025-03-10")
	require.NoError(t, err)
	assert.Equal(t, "2025-03-10", dt.Format("2006-01-02"))
	_, err = parseI10Date("invalid")
	assert.Error(t, err)

	txT, ok := parseI10FITxType("Compra")
	assert.True(t, ok)
	assert.Equal(t, "SUBSCRIPTION", txT)
	txT, ok = parseI10FITxType("Venda")
	assert.True(t, ok)
	assert.Equal(t, "REDEMPTION", txT)
	_, ok = parseI10FITxType("Outro")
	assert.False(t, ok)

	r, ok := parseI10RatePct("110,5% CDI")
	assert.True(t, ok)
	assert.InDelta(t, 110.5, r, 1e-6)
	_, ok = parseI10RatePct("999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999% CDI")
	assert.False(t, ok)

	// Description parsing branches
	inst, debt, idx, rate, ok := parseInvestidor10FIDescription("CDB - BANCO EXEMPLO - Pós-Fixado - 110.5% CDI")
	assert.True(t, ok)
	assert.Equal(t, "BANCO EXEMPLO", inst)
	assert.Equal(t, "POS", debt)
	assert.Equal(t, "CDI", idx)
	assert.InDelta(t, 110.5, rate, 1e-6)

	inst, debt, idx, rate, ok = parseInvestidor10FIDescription("CRA - EMISSOR A - IPCA + 6,5%")
	assert.True(t, ok)
	assert.Equal(t, "HIBRIDO", debt)
	assert.Equal(t, "IPCA", idx)
	assert.InDelta(t, 6.5, rate, 1e-6)

	_, debt, idx, rate, ok = parseInvestidor10FIDescription("LFT - TESOURO - SELIC")
	assert.True(t, ok)
	assert.Equal(t, "POS", debt)
	assert.Equal(t, "SELIC", idx)
	assert.InDelta(t, 100.0, rate, 1e-6)

	_, debt, idx, rate, ok = parseInvestidor10FIDescription("LCI - BANCO B - 102% SELIC")
	assert.True(t, ok)
	assert.Equal(t, "POS", debt)
	assert.Equal(t, "SELIC", idx)
	assert.InDelta(t, 102.0, rate, 1e-6)

	_, debt, idx, rate, ok = parseInvestidor10FIDescription("CDB - BANCO C - Prefixado - 12,0% a.a.")
	assert.True(t, ok)
	assert.Equal(t, "PRE", debt)
	assert.Equal(t, "PRE", idx)
	assert.InDelta(t, 12.0, rate, 1e-6)

	inst, debt, idx, rate, ok = parseInvestidor10FIDescription("CDB SEM PADRAO")
	assert.False(t, ok)
	assert.Equal(t, "CDB SEM PADRAO", inst)
	assert.Equal(t, "POS", debt)
	assert.Equal(t, "CDI", idx)
	assert.InDelta(t, 0.0, rate, 1e-6)

	assert.Equal(t, "SELIC", inferTreasuryType("TESOURO SELIC 2029"))
	assert.Equal(t, "PREFIXADO", inferTreasuryType("TESOURO PREFIXADO 2031"))
	assert.Equal(t, "IPCA+", inferTreasuryType("TESOURO IPCA+ 2045"))
	assert.Equal(t, "SELIC", inferTreasuryType("TITULO GENERICO"))

	assert.Equal(t, 2045, extractYearFromI10Ticker("TESOURO IPCA+ 2045"))
	assert.Equal(t, 0, extractYearFromI10Ticker("TESOURO SEM ANO"))
}

func TestService_Investidor10Import_DynamicGroups_FIAndTreasury(t *testing.T) {
	// Deliberately place RV in group 4, FI in group 2, and Treasury in group 6
	// (NOT the assumed 1/3/5), and return 500 on group 3 to prove dynamic discovery!
	i10Srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/wallet/public/123456/entries" {
			w.WriteHeader(http.StatusOK)
			return
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/entries/123456/4"):
			_, _ = w.Write([]byte(`{"data":[{"id":1,"type_investment":"Ações","ticker":"PETR4","date":"10/01/2025","type":"Compra","qty":"10","qty_adjusted":"10","price_raw":"30","price_adjusted_raw":"30","source":"MANUAL","currency":"R$"}],"total":1}`))
		case strings.HasSuffix(r.URL.Path, "/entries/123456/2"):
			_, _ = w.Write([]byte(`{"data":[
				{"id":1,"type_investment":"CDB","ticker":"CDB - BANCO EXEMPLO - Pós-Fixado - 110% CDI","date":"10/01/2025","due_date":"10/01/2027","type":"Compra","qty":"1","price_raw":"1000","total_raw":1000},
				{"id":2,"type_investment":"CDB","ticker":"CDB - BANCO EXEMPLO - Pós-Fixado - 110% CDI","date":"10/01/2025","due_date":"10/01/2027","type":"Venda","qty":"1","price_raw":"500","total_raw":500},
				{"id":3,"type_investment":"CDB","ticker":"CDB - BANCO NOVO - Pós-Fixado - 100% CDI","date":"15/01/2025","due_date":"15/01/2027","type":"Compra","qty":"1","price_raw":"2000","total_raw":0},
				{"id":4,"type_investment":"CDB","ticker":"CDB SEM TAXA","date":"16/01/2025","due_date":"","type":"Compra","qty":"1","price_raw":"100","total_raw":100},
				{"id":5,"type_investment":"CDB","ticker":"CDB - BANCO FALHA - Pós-Fixado - 105% CDI","date":"17/01/2025","due_date":"17/01/2027","type":"Compra","qty":"1","price_raw":"300","total_raw":300},
				{"id":6,"type_investment":"CDB","ticker":"CDB - BANCO TXERR - Pós-Fixado - 108% CDI","date":"18/01/2025","due_date":"18/01/2027","type":"Compra","qty":"1","price_raw":"400","total_raw":400},
				{"id":7,"type_investment":"CDB","ticker":"","date":"10/01/2025","type":"Compra","total_raw":100},
				{"id":8,"type_investment":"CDB","ticker":"CDB X","date":"10/01/2025","type":"Outro","total_raw":100},
				{"id":9,"type_investment":"CDB","ticker":"CDB X","date":"bad","type":"Compra","total_raw":100},
				{"id":10,"type_investment":"CDB","ticker":"CDB X","date":"10/01/2025","type":"Compra","qty":"0","price_raw":"0","total_raw":0},
				{"id":11,"type_investment":"CDB","ticker":"CDB - BANCO EXEMPLO - Pós-Fixado - 110% CDI","date":"11/01/2025","due_date":"10/01/2027","type":"Compra","qty":"1","price_raw":"100","total_raw":100},
				{"id":12,"type_investment":"CDB","ticker":"CDB - BANCO NOVO - Pós-Fixado - 100% CDI","date":"15/01/2025","due_date":"15/01/2027","type":"Venda","qty":"1","price_raw":"500","total_raw":500}
			],"total":12}`))
		case strings.HasSuffix(r.URL.Path, "/entries/123456/6"):
			_, _ = w.Write([]byte(`{"data":[
				{"id":1,"type_investment":"Tesouro Direto","ticker":"TESOURO IPCA+ 2045","date":"10/01/2025","due_date":"15/05/2045","type":"Compra","qty":"1.5","price_raw":"1000"},
				{"id":2,"type_investment":"Tesouro Direto","ticker":"TESOURO IPCA+ 2045","date":"10/01/2025","due_date":"15/05/2045","type":"Venda","qty":"0.5","price_raw":"1100"},
				{"id":3,"type_investment":"Tesouro Direto","ticker":"TESOURO SELIC 2029","date":"12/01/2025","due_date":"","type":"Compra","qty":"1.0","price_raw":"15000"},
				{"id":4,"type_investment":"Tesouro Direto","ticker":"TESOURO IPCA+ COM JUROS","date":"13/01/2025","due_date":"","type":"Compra","qty":"1.0","price_raw":"4000"},
				{"id":5,"type_investment":"Tesouro Direto","ticker":"TESOURO PREFIXADO 2031","date":"14/01/2025","due_date":"01/01/2031","type":"Compra","qty":"2.0","price_raw":"700"},
				{"id":6,"type_investment":"Tesouro Direto","ticker":"","date":"10/01/2025","type":"Compra","qty":"1","price_raw":"100"},
				{"id":7,"type_investment":"Tesouro Direto","ticker":"TESOURO X","date":"10/01/2025","type":"Outro","qty":"1","price_raw":"100"},
				{"id":8,"type_investment":"Tesouro Direto","ticker":"TESOURO X","date":"bad","type":"Compra","qty":"1","price_raw":"100"},
				{"id":9,"type_investment":"Tesouro Direto","ticker":"TESOURO X","date":"10/01/2025","type":"Compra","qty":"0","price_raw":"100"}
			],"total":9}`))
		case strings.HasSuffix(r.URL.Path, "/entries/123456/3"):
			w.WriteHeader(http.StatusInternalServerError)
		default:
			_, _ = w.Write([]byte(`{"data":[],"total":0}`))
		}
	}))
	defer i10Srv.Close()

	// 1. When fiService is nil, FI & Treasury are skipped with explicit warnings
	sNoFI, repoNoFI, _, _ := setupServiceTest()
	sNoFI.i10Client = &Investidor10Client{i10BaseURL: i10Srv.URL}
	repoNoFI.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil)
	repoNoFI.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{}, nil)
	prevNoFI, err := sNoFI.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	require.NoError(t, err)
	assert.Equal(t, 1, prevNoFI.RVNewCount)
	assert.Len(t, prevNoFI.Warnings, 2)

	// 2. With fiService: test DB read errors on FI/Treasury dedup
	s, repo, ms, _ := setupServiceTest()
	fiMock := new(mockI10FIService)
	s.fiService = fiMock
	s.i10Client = &Investidor10Client{i10BaseURL: i10Srv.URL}
	repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil)
	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{}, nil)

	fiMock.On("GetAssetsByPortfolio", mock.Anything, "p1").Return(nil, errors.New("fi assets err")).Once()
	_, err = s.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	assert.ErrorContains(t, err, "ativos de renda fixa")

	existingAssets := []fixedincome.Asset{
		{ID: "fi-ex", PortfolioID: "p1", Institution: "BANCO EXEMPLO", Type: "CDB", DebtType: "POS", Indexer: "CDI", Rate: 110.0},
	}
	fiMock.On("GetAssetsByPortfolio", mock.Anything, "p1").Return(existingAssets, nil)
	fiMock.On("GetRawTransactions", mock.Anything, "p1").Return(nil, errors.New("fi txs err")).Once()
	_, err = s.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	assert.ErrorContains(t, err, "transações de renda fixa")

	existingFITxs := []fixedincome.Transaction{
		{ID: "ftx-1", AssetID: "fi-ex", Type: "SUBSCRIPTION", Amount: 1000, Date: time.Date(2025, 1, 10, 0, 0, 0, 0, time.UTC)},
	}
	fiMock.On("GetRawTransactions", mock.Anything, "p1").Return(existingFITxs, nil)
	fiMock.On("GetTreasuryTransactions", mock.Anything, "p1").Return(nil, errors.New("tr err")).Once()
	_, err = s.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	assert.ErrorContains(t, err, "Tesouro Direto")

	// 3. Full preview across RV + FI + Treasury (with duplicates & warnings)
	existingTreasury := []fixedincome.TreasuryTxRequest{
		{Ticker: "TESOURO IPCA+ 2045", Type: "SUBSCRIPTION", Quantity: 1.5, UnitPrice: 1000, TransactionDate: "2025-01-10"},
	}
	fiMock.On("GetTreasuryTransactions", mock.Anything, "p1").Return(existingTreasury, nil)
	fiMock.On("ResolveTreasuryBuyRates", mock.Anything, mock.Anything).Return(map[string]float64{
		"1": 6.50, // fills one of the 4 new entries; leaves 3 missing so warning is emitted
	})
	fiMock.On("SyncTreasuryPrices", mock.Anything).Return().Maybe()

	preview, err := s.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	require.NoError(t, err)
	assert.Equal(t, 1, preview.RVNewCount)
	assert.Equal(t, 7, preview.FINewCount)       // 8 valid FI - 1 dup
	assert.Equal(t, 4, preview.TreasuryNewCount) // 5 valid Treasury - 1 dup
	assert.Equal(t, 2, preview.SkippedCount)
	assert.Equal(t, 12, preview.NewCount)
	assert.Equal(t, 8, preview.ErrorCount) // 4 FI invalid + 4 Treasury invalid
	assert.Len(t, preview.Warnings, 2)     // CDB SEM TAXA + 3 Tesouro sem taxa no CSV

	// Cover enrichInvestidor10TreasuryRates with empty queries and with all rates resolved (no warning)
	assert.Nil(t, s.enrichInvestidor10TreasuryRates(context.Background(), []mappedI10TreasuryEntry{{isDuplicate: true}}))
	fiAllMock := new(mockI10FIService)
	sAllRates := &Service{fiService: fiAllMock}
	fiAllMock.On("ResolveTreasuryBuyRates", mock.Anything, mock.MatchedBy(func(qs []fixedincome.TreasuryRateQuery) bool {
		return len(qs) == 1 && qs[0].Ticker == "TESOURO IPCA+ 2050"
	})).Return(map[string]float64{"0": 6.75}).Once()
	allMapped := []mappedI10TreasuryEntry{{req: fixedincome.TreasuryTxRequest{Ticker: "TESOURO IPCA+ 2050", MaturityDate: "2050-08-15", TransactionDate: "2025-01-10"}}}
	assert.Nil(t, sAllRates.enrichInvestidor10TreasuryRates(context.Background(), allMapped))
	assert.InDelta(t, 6.75, allMapped[0].req.ContractedRate, 1e-6)

	// 4. Full import exercising FI asset cache, CreateAsset error, CreateTransaction error, backfill, and Treasury error
	repo.On("GetAssetMetadataByTicker", mock.Anything, "PETR4").Return(&AssetMetadata{ID: "a-petr", Currency: "BRL", AssetType: "STOCK_BR"}, nil)
	repo.On("GetAssetByTicker", mock.Anything, "PETR4").Return("a-petr", nil).Maybe()
	repo.On("GetDailyPrices", mock.Anything, "a-petr", mock.Anything, mock.Anything).Return([]DailyPrice{}, nil).Maybe()
	ms.On("GetHistoricalPrices", mock.Anything, "PETR4", "10y").Return(nil, nil).Maybe()
	repo.On("CreateTransaction", mock.Anything, mock.AnythingOfType("*portfolio.Transaction")).Return(&Transaction{ID: "tx-petr"}, nil).Once()

	fiMock.On("CreateAsset", mock.Anything, mock.MatchedBy(func(a *fixedincome.Asset) bool {
		return a.Institution == "BANCO NOVO"
	})).Return(&fixedincome.Asset{ID: "fi-novo", Institution: "BANCO NOVO", Type: "CDB", DebtType: "POS", Indexer: "CDI", Rate: 100}, nil).Once()
	fiMock.On("CreateAsset", mock.Anything, mock.MatchedBy(func(a *fixedincome.Asset) bool {
		return a.Institution == "CDB SEM TAXA"
	})).Return(&fixedincome.Asset{ID: "fi-notax", Institution: "CDB SEM TAXA", Type: "CDB", DebtType: "POS", Indexer: "CDI", Rate: 0}, nil).Once()
	fiMock.On("CreateAsset", mock.Anything, mock.MatchedBy(func(a *fixedincome.Asset) bool {
		return a.Institution == "BANCO FALHA"
	})).Return(nil, errors.New("create asset fail")).Once()
	fiMock.On("CreateAsset", mock.Anything, mock.MatchedBy(func(a *fixedincome.Asset) bool {
		return a.Institution == "BANCO TXERR"
	})).Return(&fixedincome.Asset{ID: "fi-txerr", Institution: "BANCO TXERR", Type: "CDB", DebtType: "POS", Indexer: "CDI", Rate: 108}, nil).Once()

	fiMock.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *fixedincome.Transaction) bool {
		return tx.AssetID == "fi-txerr"
	})).Return(nil, errors.New("create tx fail")).Once()
	fiMock.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *fixedincome.Transaction) bool {
		return tx.AssetID != "fi-txerr"
	})).Return(&fixedincome.Transaction{ID: "ftx-ok"}, nil)
	fiMock.On("TriggerBackfill", mock.Anything, "CDI", mock.Anything).Return().Maybe()

	fiMock.On("CreateTreasuryTransaction", mock.Anything, "p1", mock.MatchedBy(func(req *fixedincome.TreasuryTxRequest) bool {
		return req.Ticker == "TESOURO PREFIXADO 2031"
	})).Return(nil, errors.New("treasury fail")).Once()
	fiMock.On("CreateTreasuryTransaction", mock.Anything, "p1", mock.MatchedBy(func(req *fixedincome.TreasuryTxRequest) bool {
		return req.Ticker != "TESOURO PREFIXADO 2031"
	})).Return(map[string]string{"id": "tr-ok"}, nil)

	impRes, err := s.ImportInvestidor10Portfolio(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	require.NoError(t, err)
	assert.Equal(t, 2, impRes.Skipped)
	// RV: 1, FI: 5 (7 new - 1 CreateAsset err - 1 CreateTransaction err), Treasury: 3 (4 new - 1 err) => 9
	assert.Equal(t, 9, impRes.Success)
	// Errors: 8 parse errors + 2 FI errors + 1 Treasury error => 11
	assert.Len(t, impRes.Errors, 11)
}

func TestService_FetchInvestidor10Entries_MidPaginationErrors(t *testing.T) {
	// Exercise mid-pagination network drop, non-200 status, and invalid JSON on page 2 (after start=0 succeeded)
	modes := []string{"status500", "badjson", "drop"}
	for _, mode := range modes {
		t.Run(mode, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/wallet/public/123456/entries" {
					w.WriteHeader(http.StatusOK)
					return
				}
				if !strings.HasSuffix(r.URL.Path, "/entries/123456/1") {
					_, _ = w.Write([]byte(`{"data":[],"total":0}`))
					return
				}
				if r.URL.Query().Get("start") == "0" {
					_, _ = w.Write([]byte(`{"data":[{"id":1,"type_investment":"Ações","ticker":"PETR4","date":"10/01/2025","type":"Compra","qty":"1","price_raw":"10","currency":"R$"}],"total":2}`))
					return
				}
				switch mode {
				case "status500":
					w.WriteHeader(http.StatusInternalServerError)
				case "badjson":
					_, _ = w.Write([]byte(`{bad`))
				case "drop":
					if hj, ok := w.(http.Hijacker); ok {
						conn, _, _ := hj.Hijack()
						_ = conn.Close()
					}
				}
			}))
			defer srv.Close()
			client := &Investidor10Client{i10BaseURL: srv.URL}
			_, err := client.FetchEntries(context.Background(), testI10WalletID, testI10Hash)
			assert.Error(t, err)
		})
	}
}
