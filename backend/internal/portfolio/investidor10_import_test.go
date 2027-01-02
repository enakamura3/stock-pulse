package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

const (
	testI10WalletID = "123456"
	testI10Hash     = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	testI10URL      = "https://investidor10.com.br/wallet/public/123456/entries?h=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
)

func TestFlexFloat_UnmarshalJSON(t *testing.T) {
	var f flexFloat
	assert.NoError(t, f.UnmarshalJSON([]byte(`12.5`)))
	assert.InDelta(t, 12.5, float64(f), 1e-6)

	assert.NoError(t, f.UnmarshalJSON([]byte(`"15,75"`)))
	assert.InDelta(t, 15.75, float64(f), 1e-6)

	assert.NoError(t, f.UnmarshalJSON([]byte(`""`)))
	assert.InDelta(t, 0, float64(f), 1e-6)

	assert.NoError(t, f.UnmarshalJSON([]byte(`null`)))
	assert.InDelta(t, 0, float64(f), 1e-6)

	assert.Error(t, f.UnmarshalJSON([]byte(`"abc"`)))

	var q i10QtyField
	assert.NoError(t, q.UnmarshalJSON([]byte(`"De 1 para 10"`)))
	assert.InDelta(t, 0, float64(q), 1e-6)
	assert.NoError(t, q.UnmarshalJSON([]byte(`"12.5"`)))
	assert.InDelta(t, 12.5, float64(q), 1e-6)
	assert.Error(t, q.UnmarshalJSON([]byte(`"xyz"`)))
}

func TestParseInvestidor10PublicURL(t *testing.T) {
	id, hash, err := parseInvestidor10PublicURL(testI10URL)
	assert.NoError(t, err)
	assert.Equal(t, testI10WalletID, id)
	assert.Equal(t, testI10Hash, hash)

	id2, hash2, err := parseInvestidor10PublicURL("https://investidor10.com.br/wallet/br/public/987654?h=" + testI10Hash)
	assert.NoError(t, err)
	assert.Equal(t, "987654", id2)
	assert.Equal(t, testI10Hash, hash2)

	invalidCases := []string{
		"",
		"http://investidor10.com.br/wallet/public/123456/entries?h=" + testI10Hash,
		"https://evil.example.com/wallet/public/123456/entries?h=" + testI10Hash,
		"https://investidor10.com.br/other/path?h=" + testI10Hash,
		"https://investidor10.com.br/wallet/public/123456/entries",
		"https://investidor10.com.br/wallet/public/123456/entries?h=short",
	}
	for _, tc := range invalidCases {
		_, _, err := parseInvestidor10PublicURL(tc)
		assert.Error(t, err, tc)
	}
}

func TestMapInvestidor10Types(t *testing.T) {
	assert.Equal(t, "STOCK_BR", mapInvestidor10AssetType("Ações"))
	assert.Equal(t, "STOCK_BR", mapInvestidor10AssetType("acoes"))
	assert.Equal(t, "FII", mapInvestidor10AssetType("FIIs"))
	assert.Equal(t, "FIAGRO", mapInvestidor10AssetType("FIAGROs"))
	assert.Equal(t, "ETF_BR", mapInvestidor10AssetType("ETFs"))
	assert.Equal(t, "ETF_US", mapInvestidor10AssetType("ETFs Intern."))
	assert.Equal(t, "STOCK_US", mapInvestidor10AssetType("Stocks"))
	assert.Equal(t, "STOCK_US", mapInvestidor10AssetType("REITs"))
	assert.Equal(t, "BDR", mapInvestidor10AssetType("BDRs"))
	assert.Equal(t, "CRYPTO", mapInvestidor10AssetType("Criptomoedas"))
	assert.Equal(t, "", mapInvestidor10AssetType("Desconhecido"))

	tx, ok := mapInvestidor10TxType("Compra", "BÔNUS")
	assert.True(t, ok)
	assert.Equal(t, "BONUS", tx)

	tx, ok = mapInvestidor10TxType("Compra", "CONVERSÃO")
	assert.True(t, ok)
	assert.Equal(t, "CONVERSION_IN", tx)

	tx, ok = mapInvestidor10TxType("Venda", "CONVERSÃO")
	assert.True(t, ok)
	assert.Equal(t, "CONVERSION_OUT", tx)

	tx, ok = mapInvestidor10TxType("Compra", "MANUAL")
	assert.True(t, ok)
	assert.Equal(t, "BUY", tx)

	tx, ok = mapInvestidor10TxType("Venda", "MANUAL")
	assert.True(t, ok)
	assert.Equal(t, "SELL", tx)

	tx, ok = mapInvestidor10TxType("Desdobramento", "EVENTO")
	assert.True(t, ok)
	assert.Equal(t, "SPLIT", tx)

	tx, ok = mapInvestidor10TxType("Grupamento", "EVENTO")
	assert.True(t, ok)
	assert.Equal(t, "REVERSE_SPLIT", tx)

	_, ok = mapInvestidor10TxType("Outro", "MANUAL")
	assert.False(t, ok)
}

func TestService_YahooSplitsAndMatching_EdgeCases(t *testing.T) {
	cDefault := NewInvestidor10Client()
	assert.Equal(t, defaultI10BaseURL, cDefault.getInvestidor10BaseURL())
	assert.Equal(t, defaultYahooBaseURL, cDefault.getYahooBaseURL())

	// Bad URL
	cBad := &Investidor10Client{yahooBaseURL: "http://[::1]:badport"}
	_, err := cBad.FetchYahooSplits(context.Background(), "ABCD11", 0, 100)
	assert.Error(t, err)

	// Network failure
	cNet := &Investidor10Client{
		yahooBaseURL: "http://127.0.0.1:1",
		httpClient:   &http.Client{Timeout: 50 * time.Millisecond},
	}
	_, err = cNet.FetchYahooSplits(context.Background(), "ABCD11", 0, 100)
	assert.Error(t, err)

	// Non-200 and invalid JSON
	mode := "status500"
	yahooSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch mode {
		case "status500":
			w.WriteHeader(http.StatusInternalServerError)
		case "badjson":
			_, _ = w.Write([]byte(`{invalid`))
		default:
			// Includes invalid (denom 0), trivial (1:1), and 2 out-of-order valid splits
			_, _ = w.Write([]byte(`{
				"chart": {
					"result": [{
						"events": {
							"splits": {
								"bad": {"date": 1700000000, "numerator": 2, "denominator": 0},
								"noop": {"date": 1700100000, "numerator": 1, "denominator": 1},
								"s2": {"date": 1716814800, "numerator": 1, "denominator": 10},
								"s1": {"date": 1695733200, "numerator": 10, "denominator": 1}
							}
						}
					}]
				}
			}`))
		}
	}))
	defer yahooSrv.Close()

	cYahoo := &Investidor10Client{yahooBaseURL: yahooSrv.URL}
	_, err = cYahoo.FetchYahooSplits(context.Background(), "ABCD11", 0, 2000000000)
	assert.Error(t, err)

	mode = "badjson"
	_, err = cYahoo.FetchYahooSplits(context.Background(), "ABCD11", 0, 2000000000)
	assert.Error(t, err)

	mode = "ok"
	splits, err := cYahoo.FetchYahooSplits(context.Background(), "ABCD11", 0, 2000000000)
	require.NoError(t, err)
	require.Len(t, splits, 2)
	assert.True(t, splits[0].Date.Before(splits[1].Date))

	// matchYahooSplitsToEntries edge cases:
	// 1. Out-of-order entries + no candidates after minDate
	entriesLate := []parsedI10Entry{
		{execTime: time.Date(2025, 5, 1, 0, 0, 0, 0, time.UTC), rawQty: 10, adjQty: 20},
		{execTime: time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC), rawQty: 10, adjQty: 20},
	}
	_, ok := matchYahooSplitsToEntries(entriesLate, []yahooSplitEvent{
		{Date: time.Date(2024, 6, 1, 0, 0, 0, 0, time.UTC), Numerator: 2, Denominator: 1},
	})
	assert.False(t, ok)

	// 2. > i10MaxSplitEvents truncation + non-matching ratio -> bestMask == 0
	var manySplits []yahooSplitEvent
	baseDate := time.Date(2025, 2, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 12; i++ {
		manySplits = append(manySplits, yahooSplitEvent{
			Date:        baseDate.AddDate(0, 0, i+1),
			Numerator:   3,
			Denominator: 1,
		})
	}
	_, ok = matchYahooSplitsToEntries(entriesLate, manySplits)
	assert.False(t, ok)

	// 3. Disambiguates bonus (13:10) vs true split (2:1) and exercises count >= bestCount skip
	matched, ok := matchYahooSplitsToEntries(
		[]parsedI10Entry{
			{execTime: time.Date(2020, 1, 10, 0, 0, 0, 0, time.UTC), rawQty: 10, adjQty: 20},
			{execTime: time.Date(2022, 1, 10, 0, 0, 0, 0, time.UTC), rawQty: 5, adjQty: 5},
		},
		[]yahooSplitEvent{
			{Date: time.Date(2020, 6, 1, 0, 0, 0, 0, time.UTC), Numerator: 13, Denominator: 10},
			{Date: time.Date(2021, 4, 28, 0, 0, 0, 0, time.UTC), Numerator: 2, Denominator: 1},
		},
	)
	require.True(t, ok)
	require.Len(t, matched, 1)
	assert.InDelta(t, 2.0, matched[0].Numerator/matched[0].Denominator, 1e-6)
}

func TestService_Investidor10Import_FlowAndErrors(t *testing.T) {
	t.Run("Unauthorized portfolio, invalid URL and existing transactions DB error", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p-err", "u1").Return((*Portfolio)(nil), errors.New("not found")).Once()
		_, err := s.PreviewInvestidor10Import(context.Background(), "u1", "p-err", Investidor10ImportRequest{URL: testI10URL})
		assert.Error(t, err)

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, nil).Once()
		_, err = s.ImportInvestidor10Portfolio(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: "https://example.com"})
		assert.Error(t, err)

		srvOk := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/wallet/public/123456/entries" {
				w.WriteHeader(http.StatusOK)
				return
			}
			_ = json.NewEncoder(w).Encode(i10EntriesPage{Data: []i10Entry{}, Total: 0})
		}))
		defer srvOk.Close()
		s.i10Client = &Investidor10Client{i10BaseURL: srvOk.URL}
		repo.On("GetPortfolioByID", mock.Anything, "p-txerr", "u1").Return(&Portfolio{ID: "p-txerr"}, nil).Once()
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p-txerr", "u1").Return(nil, errors.New("db down")).Once()
		_, err = s.PreviewInvestidor10Import(context.Background(), "u1", "p-txerr", Investidor10ImportRequest{URL: testI10URL})
		assert.ErrorContains(t, err, "erro ao carregar transações existentes")
	})

	t.Run("Fetch error branches and SSRF redirect protection", func(t *testing.T) {
		cBadURL := &Investidor10Client{i10BaseURL: "http://[::1]:badport"}
		_, err := cBadURL.FetchEntries(context.Background(), testI10WalletID, testI10Hash)
		assert.Error(t, err)

		// Cross-host redirect blocked (anti-SSRF)
		srvCrossRedirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "https://evil.example.com/steal", http.StatusFound)
		}))
		defer srvCrossRedirect.Close()
		cCross := &Investidor10Client{i10BaseURL: srvCrossRedirect.URL}
		_, err = cCross.FetchEntries(context.Background(), testI10WalletID, testI10Hash)
		assert.Error(t, err)

		// HTTPS -> HTTP scheme downgrade blocked on same host
		client := cCross.newExternalHTTPClient(nil, defaultI10BaseURL)
		origReq, _ := http.NewRequest(http.MethodGet, defaultI10BaseURL+"/wallet/public/123456/entries", nil)
		downgradeReq, _ := http.NewRequest(http.MethodGet, "http://investidor10.com.br/wallet/public/123456/entries", nil)
		assert.Error(t, client.CheckRedirect(downgradeReq, []*http.Request{origReq}))

		// Network error on init
		sNet, repoNet, _, _ := setupServiceTest()
		repoNet.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, nil)
		sNet.i10Client = &Investidor10Client{
			i10BaseURL: "http://127.0.0.1:1",
			httpClient: &http.Client{Timeout: 50 * time.Millisecond},
		}
		_, err = sNet.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
		assert.Error(t, err)

		// Non-200 on init
		srvInitErr := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusForbidden)
		}))
		defer srvInitErr.Close()
		cInit := &Investidor10Client{i10BaseURL: srvInitErr.URL}
		_, err = cInit.FetchEntries(context.Background(), testI10WalletID, testI10Hash)
		assert.Error(t, err)

		// Non-200 on page
		srvPageErr := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/wallet/public/123456/entries" {
				w.WriteHeader(http.StatusOK)
				return
			}
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srvPageErr.Close()
		cPageErr := &Investidor10Client{i10BaseURL: srvPageErr.URL}
		_, err = cPageErr.FetchEntries(context.Background(), testI10WalletID, testI10Hash)
		assert.Error(t, err)

		// Invalid JSON on page
		srvBadJSON := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/wallet/public/123456/entries" {
				w.WriteHeader(http.StatusOK)
				return
			}
			_, _ = w.Write([]byte(`{invalid`))
		}))
		defer srvBadJSON.Close()
		cBadJSON := &Investidor10Client{i10BaseURL: srvBadJSON.URL}
		_, err = cBadJSON.FetchEntries(context.Background(), testI10WalletID, testI10Hash)
		assert.Error(t, err)

		// Network error on page (close connection during page call)
		srvPageDrop := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/wallet/public/123456/entries" {
				w.WriteHeader(http.StatusOK)
				return
			}
			if hj, ok := w.(http.Hijacker); ok {
				conn, _, _ := hj.Hijack()
				_ = conn.Close()
			}
		}))
		defer srvPageDrop.Close()
		cDrop := &Investidor10Client{i10BaseURL: srvPageDrop.URL}
		_, err = cDrop.FetchEntries(context.Background(), testI10WalletID, testI10Hash)
		assert.Error(t, err)
	})

	t.Run("Preview and import with same-host redirect, fallback adjusted, reverse split, pagination and errors", func(t *testing.T) {
		// Mock Yahoo server: returns empty splits for IVVB11 (triggers adjusted fallback),
		// and returns 1:10 reverse split for GRUP3 (triggers floored REVERSE_SPLIT reconstruction).
		yahooSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.Contains(r.URL.Path, "GRUP3") {
				// Reverse split 1:10 on 2025-03-01 (1740826800)
				_, _ = w.Write([]byte(`{"chart":{"result":[{"events":{"splits":{"1":{"date":1740826800,"numerator":1,"denominator":10}}}}]}}`))
				return
			}
			_, _ = w.Write([]byte(`{"chart":{"result":[{"events":{"splits":{}}}]}}`))
		}))
		defer yahooSrv.Close()

		entries := []i10Entry{
			// Valid duplicate (matches existing PETR4)
			{ID: 1, TypeInvestment: "Ações", Ticker: "PETR4", Date: "10/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 10, QtyAdjusted: 10, PriceRaw: 30, PriceAdjustedRaw: 30},
			// Duplicate entry ID across page boundary (skipped by fetch)
			{ID: 1, TypeInvestment: "Ações", Ticker: "PETR4", Date: "10/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 10, QtyAdjusted: 10, PriceRaw: 30, PriceAdjustedRaw: 30},
			// Valid new USD ETF where Yahoo returns no splits -> falls back safely to QtyAdjusted (10) & PriceAdjustedRaw (50)
			{ID: 2, TypeInvestment: "ETFs Intern.", Ticker: "IVVB11", Date: "2025-02-15", Type: "Compra", Source: "MANUAL", Currency: "US$", Qty: 5, QtyAdjusted: 10, PriceRaw: 100, PriceAdjustedRaw: 50},
			// Reverse split asset (out-of-order dates to cover minDate update): 155 shares -> 15 floored after 1:10 grupamento on 2025-03-01
			{ID: 9, TypeInvestment: "Ações", Ticker: "GRUP3", Date: "10/03/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 5, QtyAdjusted: 5, PriceRaw: 20, PriceAdjustedRaw: 20},
			{ID: 10, TypeInvestment: "Ações", Ticker: "GRUP3", Date: "10/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 155, QtyAdjusted: 15, PriceRaw: 2, PriceAdjustedRaw: 20},
			// Valid unknown category + BONUS zero price
			{ID: 3, TypeInvestment: "Outros", Ticker: "VALE3", Date: "20/03/2025", Type: "Compra", Source: "BÔNUS", Currency: "R$", Qty: 2, QtyAdjusted: 2, PriceRaw: 0, PriceAdjustedRaw: 0},
			// Invalid rows
			{ID: 4, TypeInvestment: "Ações", Ticker: "", Date: "10/01/2025", Type: "Compra"},
			{ID: 5, TypeInvestment: "Ações", Ticker: "BAD1", Date: "10/01/2025", Type: "Desconhecido"},
			{ID: 6, TypeInvestment: "Ações", Ticker: "BAD2", Date: "invalid", Type: "Compra", Qty: 1, PriceRaw: 10},
			{ID: 7, TypeInvestment: "Ações", Ticker: "BAD3", Date: "10/01/2025", Type: "Compra", Qty: 0, PriceRaw: 10},
			{ID: 8, TypeInvestment: "Ações", Ticker: "BAD4", Date: "10/01/2025", Type: "Compra", Qty: 1, PriceRaw: 0},
		}
		// Add 50 valid FII entries to exercise sample cap (50) and empty-page stop
		for i := 0; i < 50; i++ {
			entries = append(entries, i10Entry{
				ID:               int64(100 + i),
				TypeInvestment:   "FIIs",
				Ticker:           fmt.Sprintf("HGLG%d", i+1),
				Date:             "01/04/2025",
				Type:             "Compra",
				Source:           "MANUAL",
				Currency:         "R$",
				Qty:              1,
				QtyAdjusted:      1,
				PriceRaw:         100,
				PriceAdjustedRaw: 100,
			})
		}

		callCount := 0
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// Exercise valid same-host redirect on initial public link
			if r.URL.Path == "/wallet/public/123456/entries" {
				http.Redirect(w, r, "/wallet/br/public/123456/entries", http.StatusFound)
				return
			}
			if r.URL.Path == "/wallet/br/public/123456/entries" {
				w.WriteHeader(http.StatusOK)
				return
			}
			if !strings.HasSuffix(r.URL.Path, "/entries/123456/1") {
				_ = json.NewEncoder(w).Encode(i10EntriesPage{Data: []i10Entry{}, Total: 0})
				return
			}
			callCount++
			if callCount == 1 {
				_ = json.NewEncoder(w).Encode(i10EntriesPage{Data: entries[:2], Total: 0})
				return
			}
			if callCount == 2 {
				_ = json.NewEncoder(w).Encode(i10EntriesPage{Data: entries[2:], Total: 0})
				return
			}
			_ = json.NewEncoder(w).Encode(i10EntriesPage{Data: []i10Entry{}, Total: len(entries)})
		}))
		defer srv.Close()

		s, repo, ms, _ := setupServiceTest()
		s.i10Client = &Investidor10Client{i10BaseURL: srv.URL, yahooBaseURL: yahooSrv.URL}

		existing := []Transaction{
			{
				ID:         "ex-1",
				Ticker:     "PETR4",
				Type:       "BUY",
				Quantity:   10,
				UnitPrice:  30,
				ExecutedAt: time.Date(2025, 1, 10, 0, 0, 0, 0, time.UTC),
			},
		}
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil)
		repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return(existing, nil)

		preview, err := s.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
		require.NoError(t, err)
		assert.Equal(t, 1, preview.SkippedCount)
		assert.Equal(t, 1, preview.ReconstructedSplits)
		// 2 (IVVB11, VALE3) + 2 (GRUP3 buys) + 1 (GRUP3 REVERSE_SPLIT) + 50 (FIIs) = 55 new
		assert.Equal(t, 55, preview.NewCount)
		assert.Equal(t, 5, preview.ErrorCount)
		assert.Len(t, preview.Sample, i10SampleMaxItems)
		assert.Equal(t, 1, preview.ByCategory["OUTROS"])
		assert.Equal(t, 1, preview.ByCurrency["USD"])
		// IVVB11 fell back to adjusted quantities because Yahoo had no split events -> explicit warning emitted
		assert.NotEmpty(t, preview.Warnings)
		assert.Contains(t, preview.Warnings[0], "IVVB11")

		// Verify hasAdjustedEntriesWithoutSplit branches:
		// 1) existing SPLIT present -> returns false
		assert.False(t, hasAdjustedEntriesWithoutSplit(
			"ABCD11",
			[]parsedI10Entry{{ticker: "ABCD11", txType: "BUY", execTime: time.Date(2025, 1, 10, 0, 0, 0, 0, time.UTC), rawQty: 10, adjQty: 100, rawPrice: 100, adjPrice: 10}},
			[]Transaction{{Ticker: "ABCD11", Type: "SPLIT", Quantity: 10}},
		))
		// 2) existing adjusted entry without SPLIT -> returns true (skips non-split entry first) and emits warning keeping adjusted mode
		existingAdj := []Transaction{
			{ID: "adj-1", Ticker: "ABCD11", Type: "BUY", Quantity: 100, UnitPrice: 10, ExecutedAt: time.Date(2025, 1, 10, 0, 0, 0, 0, time.UTC)},
		}
		adjEntries := []i10Entry{
			{ID: 20, TypeInvestment: "FIIs", Ticker: "ABCD11", Date: "20/02/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 5, QtyAdjusted: 5, PriceRaw: 10, PriceAdjustedRaw: 10},
			{ID: 21, TypeInvestment: "FIIs", Ticker: "ABCD11", Date: "10/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 10, QtyAdjusted: 100, PriceRaw: 100, PriceAdjustedRaw: 10},
		}
		adjMapped, adjSplits, adjErrs, adjWarnings := s.mapAndClassifyInvestidor10Entries(context.Background(), "p1", adjEntries, existingAdj, true)
		assert.Empty(t, adjErrs)
		assert.Equal(t, 0, adjSplits)
		assert.Len(t, adjWarnings, 1)
		assert.Contains(t, adjWarnings[0], "evitar duplicidade")
		dupCount := 0
		for _, m := range adjMapped {
			if m.isDuplicate {
				dupCount++
			}
		}
		assert.Equal(t, 1, dupCount)

		// Verify IVVB11 fell back to adjusted quantity (10) while GRUP3 reconstructed REVERSE_SPLIT (10) with raw buy (155)
		foundIVVB := false
		foundRevSplit := false
		for _, item := range preview.Sample {
			if item.Ticker == "IVVB11" {
				foundIVVB = true
				assert.InDelta(t, 10.0, item.Quantity, 1e-6)
				assert.InDelta(t, 50.0, item.UnitPrice, 1e-6)
			}
			if item.Ticker == "GRUP3" && item.Type == "REVERSE_SPLIT" {
				foundRevSplit = true
				assert.InDelta(t, 10.0, item.Quantity, 1e-6)
				assert.InDelta(t, 0.0, item.UnitPrice, 1e-6)
			}
		}
		assert.True(t, foundIVVB)
		assert.True(t, foundRevSplit)

		// Now test ImportInvestidor10Portfolio with use_adjusted = false:
		// covers same-day SELL after BUY ordering, zero-price CONVERSION_OUT,
		// asset/FX cache hits, insufficient sell balance, resolveOrCreateAsset error, and CreateTransaction error.
		smallSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/wallet/public/123456/entries" {
				w.WriteHeader(http.StatusOK)
				return
			}
			if !strings.HasSuffix(r.URL.Path, "/entries/123456/1") {
				_ = json.NewEncoder(w).Encode(i10EntriesPage{Data: []i10Entry{}, Total: 0})
				return
			}
			_ = json.NewEncoder(w).Encode(i10EntriesPage{
				Data: []i10Entry{
					{ID: 1, TypeInvestment: "Ações", Ticker: "PETR4", Date: "10/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 10, PriceRaw: 30},
					// Reverse-ordered same-day SELL + BUY for VALE3 (must sort BUY before SELL)
					{ID: 2, TypeInvestment: "Ações", Ticker: "VALE3", Date: "11/01/2025", Type: "Venda", Source: "MANUAL", Currency: "R$", Qty: 3, PriceRaw: 55},
					{ID: 3, TypeInvestment: "Ações", Ticker: "VALE3", Date: "11/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 5, PriceRaw: 50},
					// Zero-price CONVERSION_OUT for remaining VALE3 (2 shares)
					{ID: 4, TypeInvestment: "Ações", Ticker: "VALE3", Date: "12/01/2025", Type: "Venda", Source: "CONVERSÃO", Currency: "R$", Qty: 2, PriceRaw: 0},
					// Insufficient sell balance (no remaining VALE3)
					{ID: 5, TypeInvestment: "Ações", Ticker: "VALE3", Date: "13/01/2025", Type: "Venda", Source: "MANUAL", Currency: "R$", Qty: 5, PriceRaw: 60},
					// CreateTransaction DB failure
					{ID: 6, TypeInvestment: "Ações", Ticker: "FAIL3", Date: "14/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 5, PriceRaw: 20},
					// resolveOrCreateAsset failure
					{ID: 7, TypeInvestment: "Ações", Ticker: "NOASSET3", Date: "15/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 1, PriceRaw: 10},
				},
				Total: 7,
			})
		}))
		defer smallSrv.Close()
		s.i10Client = &Investidor10Client{i10BaseURL: smallSrv.URL}

		repo.On("GetAssetMetadataByTicker", mock.Anything, "VALE3").Return(&AssetMetadata{ID: "a-vale", Currency: "BRL", AssetType: "STOCK_BR"}, nil)
		repo.On("GetAssetByTicker", mock.Anything, "VALE3").Return("a-vale", nil)
		repo.On("GetDailyPrices", mock.Anything, "a-vale", mock.Anything, mock.Anything).Return([]DailyPrice{}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "FAIL3").Return(&AssetMetadata{ID: "a-fail", Currency: "BRL", AssetType: "STOCK_BR"}, nil)
		repo.On("GetAssetByTicker", mock.Anything, "FAIL3").Return("a-fail", nil)
		repo.On("GetDailyPrices", mock.Anything, "a-fail", mock.Anything, mock.Anything).Return([]DailyPrice{}, nil)
		repo.On("GetAssetMetadataByTicker", mock.Anything, "NOASSET3").Return((*AssetMetadata)(nil), errors.New("db error"))
		ms.On("GetHistoricalPrices", mock.Anything, "VALE3", "10y").Return([]market.HistoricalPrice{}, nil).Maybe()
		ms.On("GetHistoricalPrices", mock.Anything, "FAIL3", "10y").Return([]market.HistoricalPrice{}, nil).Maybe()
		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Ticker == "VALE3"
		})).Return(&Transaction{ID: "new-vale"}, nil)
		repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
			return tx.Ticker == "FAIL3"
		})).Return((*Transaction)(nil), errors.New("db fail")).Once()

		useAdj := false
		impRes, err := s.ImportInvestidor10Portfolio(context.Background(), "u1", "p1", Investidor10ImportRequest{
			URL:         testI10URL,
			UseAdjusted: &useAdj,
		})
		assert.NoError(t, err)
		assert.Equal(t, 1, impRes.Skipped)
		assert.Equal(t, 3, impRes.Success)
		assert.Len(t, impRes.Errors, 3)
	})
}

func TestService_Investidor10Import_SplitReconstructionEndToEnd(t *testing.T) {
	now := time.Now().UTC()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	dBuy1 := today.AddDate(0, 0, -50)
	dDivPre := today.AddDate(0, 0, -35)
	dSplit := today.AddDate(0, 0, -20)
	dDivPost := today.AddDate(0, 0, -5)

	// Scenario:
	// - dBuy1: Bought 10 shares of ABCD11 @ R$ 100.00 (Investidor10 reports qty=10, qty_adjusted=100, price_raw=100, price_adjusted_raw=10)
	// - dDivPre: Dividend paid BEFORE split: R$ 1.00 original per share -> yields R$ 10.00 (10 * 1.00), NOT R$ 100.00
	// - dSplit: 10:1 SPLIT on ABCD11 (10 shares become 100 shares @ PM R$ 10.00)
	// - dSplit (same day as split!): Bought 25 more post-split shares @ R$ 10.00 -> total 125 shares @ PM R$ 10.00
	// - dDivPost: Dividend paid AFTER split: R$ 0.10 per share -> yields R$ 12.50 (125 * 0.10)
	splitUnix := dSplit.Add(13 * time.Hour).Unix()
	yahooSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `{"chart":{"result":[{"events":{"splits":{"1":{"date":%d,"numerator":10,"denominator":1}}}}]}}`, splitUnix)
	}))
	defer yahooSrv.Close()

	i10Srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/wallet/public/123456/entries" {
			w.WriteHeader(http.StatusOK)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/entries/123456/1") {
			_ = json.NewEncoder(w).Encode(i10EntriesPage{Data: []i10Entry{}, Total: 0})
			return
		}
		_ = json.NewEncoder(w).Encode(i10EntriesPage{
			Data: []i10Entry{
				{ID: 1, TypeInvestment: "FIIs", Ticker: "ABCD11", Date: dBuy1.Format("02/01/2006"), Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 10, QtyAdjusted: 100, PriceRaw: 100, PriceAdjustedRaw: 10},
				{ID: 2, TypeInvestment: "FIIs", Ticker: "ABCD11", Date: dSplit.Format("02/01/2006"), Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 25, QtyAdjusted: 25, PriceRaw: 10, PriceAdjustedRaw: 10},
			},
			Total: 2,
		})
	}))
	defer i10Srv.Close()

	// Dedicated service/mocks for import (so async backfill goroutine never races with later mock setup)
	sImport, repoImport, msImport, _ := setupServiceTest()
	sImport.i10Client = &Investidor10Client{i10BaseURL: i10Srv.URL, yahooBaseURL: yahooSrv.URL}

	var persisted []Transaction
	seq := today.Add(12 * time.Hour)

	repoImport.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil)
	repoImport.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{}, nil)
	repoImport.On("GetAssetMetadataByTicker", mock.Anything, "ABCD11").Return(&AssetMetadata{ID: "a-abcd", Currency: "BRL", AssetType: "FII"}, nil)
	repoImport.On("GetAssetByTicker", mock.Anything, "ABCD11").Return("a-abcd", nil).Maybe()
	repoImport.On("GetDailyPrices", mock.Anything, "a-abcd", mock.Anything, mock.Anything).Return([]DailyPrice{}, nil).Maybe()
	msImport.On("GetHistoricalPrices", mock.Anything, "ABCD11", "10y").Return([]market.HistoricalPrice{}, nil).Maybe()

	repoImport.On("CreateTransaction", mock.Anything, mock.AnythingOfType("*portfolio.Transaction")).Run(func(args mock.Arguments) {
		tx := args.Get(1).(*Transaction)
		seq = seq.Add(time.Second)
		saved := *tx
		saved.ID = fmt.Sprintf("tx-%d", len(persisted)+1)
		saved.CreatedAt = seq
		persisted = append(persisted, saved)
	}).Return(&Transaction{ID: "ok"}, nil)

	impRes, err := sImport.ImportInvestidor10Portfolio(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	require.NoError(t, err)
	assert.Equal(t, 3, impRes.Success)
	assert.Empty(t, impRes.Errors)
	require.Len(t, persisted, 3)
	assert.Equal(t, "BUY", persisted[0].Type)
	assert.InDelta(t, 10.0, persisted[0].Quantity, 1e-6)
	assert.Equal(t, "SPLIT", persisted[1].Type)
	assert.InDelta(t, 10.0, persisted[1].Quantity, 1e-6)
	assert.Equal(t, "BUY", persisted[2].Type)
	assert.InDelta(t, 25.0, persisted[2].Quantity, 1e-6)

	// Dedicated service/mocks for verifying positions, dividends, performance and re-import dedup
	sVerify, repoVerify, msVerify, _ := setupServiceTest()
	sVerify.i10Client = &Investidor10Client{i10BaseURL: i10Srv.URL, yahooBaseURL: yahooSrv.URL}

	repoVerify.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil)
	// Simulate PostgreSQL GetTransactionsByPortfolioID returning ORDER BY executed_at DESC, created_at DESC (fresh slice per call)
	repoVerify.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{persisted[2], persisted[1], persisted[0]}, nil).Once()
	repoVerify.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{persisted[2], persisted[1], persisted[0]}, nil).Once()
	repoVerify.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{persisted[2], persisted[1], persisted[0]}, nil).Once()
	repoVerify.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{persisted[2], persisted[1], persisted[0]}, nil).Once()
	repoVerify.On("GetAssetByTicker", mock.Anything, "USDBRL=X").Return("", errors.New("none")).Maybe()
	repoVerify.On("GetDailyPrices", mock.Anything, "a-abcd", mock.Anything, mock.Anything).Return([]DailyPrice{
		{AssetID: "a-abcd", PriceDate: dBuy1, ClosePrice: 10.0},
		{AssetID: "a-abcd", PriceDate: dSplit, ClosePrice: 10.0},
	}, nil)
	msVerify.On("GetQuote", mock.Anything, "ABCD11").Return(&market.Quote{Ticker: "ABCD11", Price: 11.0, Currency: "BRL"}, nil).Once()
	msVerify.On("GetFundamentals", mock.Anything, "ABCD11").Return((*market.Fundamentals)(nil), errors.New("none")).Maybe()
	repoVerify.On("GetAssetEvents", mock.Anything, "a-abcd").Return([]AssetEvent{
		{
			ID:          "div-pre",
			AssetID:     "a-abcd",
			Type:        "Rendimento",
			GrossAmount: 1.00, // original pre-split dividend per share
			NetAmount:   1.00,
			CumDate:     dDivPre,
			PaymentDate: dDivPre.AddDate(0, 0, 10),
		},
		{
			ID:          "div-post",
			AssetID:     "a-abcd",
			Type:        "Rendimento",
			GrossAmount: 0.10, // post-split dividend per share
			NetAmount:   0.10,
			CumDate:     dDivPost,
			PaymentDate: dDivPost.AddDate(0, 0, 10),
		},
	}, nil).Once()

	// 1. Verify current position & average price (125 shares @ R$ 10.00)
	_, positions, err := sVerify.GetPortfolioDetails(context.Background(), "p1", "u1")
	require.NoError(t, err)
	require.Len(t, positions, 1)
	assert.InDelta(t, 125.0, positions[0].Quantity, 1e-6)
	assert.InDelta(t, 10.0, positions[0].AveragePrice, 1e-6)
	assert.InDelta(t, 1250.0, positions[0].TotalCost, 1e-6)

	// 2. Verify historical dividends BEFORE and AFTER the split!
	divs, err := sVerify.GetPortfolioDividends(context.Background(), "p1", "u1")
	require.NoError(t, err)
	require.Len(t, divs, 2)
	for _, d := range divs {
		if d.CumDate.Equal(dDivPre) {
			assert.InDelta(t, 10.0, d.Quantity, 1e-6)
			assert.InDelta(t, 10.0, d.GrossAmount, 1e-6)
		} else {
			assert.InDelta(t, 125.0, d.Quantity, 1e-6)
			assert.InDelta(t, 12.50, d.GrossAmount, 1e-6)
		}
	}

	// 3. Verify performance series handles reconstructed SPLIT + same-day BUY cleanly
	perf, err := sVerify.GetPortfolioPerformance(context.Background(), "p1", "u1", "ALL", nil)
	require.NoError(t, err)
	require.NotEmpty(t, perf)
	assert.InDelta(t, 1000.0, perf[0].Value, 1e-6)
	assert.InDelta(t, 1250.0, perf[len(perf)-1].Value, 1e-6)

	// 4. Verify re-import idempotency (all 3 rows skipped, 0 new)
	rePreview, err := sVerify.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	require.NoError(t, err)
	assert.Equal(t, 3, rePreview.SkippedCount)
	assert.Equal(t, 0, rePreview.NewCount)
}

func TestService_Investidor10Import_ExplicitSplitAndReverseSplitEventRows(t *testing.T) {
	// Simulates Investidor10 JSON containing explicit Desdobramento / Grupamento rows
	// with descriptive qty ("De N para N"), qty_event ({from, to}), source="EVENTO" and currency="".
	// No calls to Yahoo Finance should happen for these tickers.
	i10Srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/wallet/public/123456/entries" {
			w.WriteHeader(http.StatusOK)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/entries/123456/1") {
			_, _ = w.Write([]byte(`{"data":[],"total":0}`))
			return
		}
		_, _ = w.Write([]byte(`{
			"data": [
				{"id":1,"type_investment":"Stocks","ticker":"AAPL","date":"10/01/2025","type":"Compra","qty":"10.00000000","qty_adjusted":"40.00000000","price_raw":"200.00","price_adjusted_raw":"50.00","source":"MANUAL","currency":"US$"},
				{"id":2,"type_investment":"Stocks","ticker":"AAPL","date":"15/03/2025","type":"Desdobramento","qty":"De 1 para 4","qty_event":{"from":1,"to":4},"qty_adjusted":"0","price_raw":"0","price_adjusted_raw":"0","source":"EVENTO","currency":""},
				{"id":3,"type_investment":"Ações","ticker":"GRUP3","date":"10/01/2025","type":"Compra","qty":"100.00000000","qty_adjusted":"10.00000000","price_raw":"2.00","price_adjusted_raw":"20.00","source":"MANUAL","currency":"R$"},
				{"id":4,"type_investment":"Ações","ticker":"GRUP3","date":"20/04/2025","type":"Grupamento","qty":"De 10 para 1","qty_event":{"from":10,"to":1},"qty_adjusted":"0","price_raw":"0","price_adjusted_raw":"0","source":"EVENTO","currency":""}
			],
			"total": 4
		}`))
	}))
	defer i10Srv.Close()

	s, repo, _, _ := setupServiceTest()
	s.i10Client = &Investidor10Client{
		i10BaseURL:   i10Srv.URL,
		yahooBaseURL: "http://127.0.0.1:1", // must never be called when explicit events exist
	}

	repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil)
	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{}, nil)

	preview, err := s.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	require.NoError(t, err)
	assert.Equal(t, 4, preview.TotalFetched)
	assert.Equal(t, 4, preview.NewCount)
	assert.Equal(t, 0, preview.ErrorCount)
	assert.NotNil(t, preview.Errors)
	assert.Empty(t, preview.Warnings)
	assert.Equal(t, 0, preview.ReconstructedSplits)
	// AAPL explicit split inherits USD from AAPL trade
	assert.Equal(t, 2, preview.ByCurrency["USD"])
	assert.Equal(t, 2, preview.ByCurrency["BRL"])

	require.Len(t, preview.Sample, 4)
	var gotAAPLBuy, gotAAPLSplit, gotGRUPBuy, gotGRUPRevSplit *Investidor10PreviewItem
	for i := range preview.Sample {
		item := &preview.Sample[i]
		switch item.Ticker + ":" + item.Type {
		case "AAPL:BUY":
			gotAAPLBuy = item
		case "AAPL:SPLIT":
			gotAAPLSplit = item
		case "GRUP3:BUY":
			gotGRUPBuy = item
		case "GRUP3:REVERSE_SPLIT":
			gotGRUPRevSplit = item
		}
	}
	require.NotNil(t, gotAAPLBuy)
	require.NotNil(t, gotAAPLSplit)
	require.NotNil(t, gotGRUPBuy)
	require.NotNil(t, gotGRUPRevSplit)
	assert.InDelta(t, 10.0, gotAAPLBuy.Quantity, 1e-6)
	assert.InDelta(t, 200.0, gotAAPLBuy.UnitPrice, 1e-6)
	assert.InDelta(t, 4.0, gotAAPLSplit.Quantity, 1e-6)
	assert.Equal(t, "USD", gotAAPLSplit.Currency)
	assert.InDelta(t, 100.0, gotGRUPBuy.Quantity, 1e-6)
	assert.InDelta(t, 2.0, gotGRUPBuy.UnitPrice, 1e-6)
	assert.InDelta(t, 10.0, gotGRUPRevSplit.Quantity, 1e-6)
	assert.Equal(t, "BRL", gotGRUPRevSplit.Currency)
}

func TestService_Investidor10Import_Delisted404FallbackAndNegativeCache(t *testing.T) {
	i10Srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/wallet/public/123456/entries" {
			w.WriteHeader(http.StatusOK)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/entries/123456/1") {
			_, _ = w.Write([]byte(`{"data":[],"total":0}`))
			return
		}
		_, _ = w.Write([]byte(`{
			"data": [
				{"id":1,"type_investment":"FIIs","ticker":"OLD11","date":"10/01/2025","type":"Compra","qty":"10","qty_adjusted":"10","price_raw":"100","price_adjusted_raw":"100","source":"MANUAL","currency":"R$"},
				{"id":2,"type_investment":"FIIs","ticker":"OLD11","date":"15/01/2025","type":"Compra","qty":"5","qty_adjusted":"5","price_raw":"102","price_adjusted_raw":"102","source":"MANUAL","currency":"R$"},
				{"id":3,"type_investment":"Ações","ticker":"FAIL3","date":"20/01/2025","type":"Compra","qty":"1","qty_adjusted":"1","price_raw":"10","price_adjusted_raw":"10","source":"MANUAL","currency":"R$"},
				{"id":4,"type_investment":"Ações","ticker":"FAIL3","date":"21/01/2025","type":"Compra","qty":"1","qty_adjusted":"1","price_raw":"10","price_adjusted_raw":"10","source":"MANUAL","currency":"R$"}
			],
			"total": 4
		}`))
	}))
	defer i10Srv.Close()

	s, repo, _, mp := setupServiceTest()
	s.i10Client = &Investidor10Client{i10BaseURL: i10Srv.URL}

	repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1", BaseCurrency: "BRL"}, nil)
	repo.On("GetTransactionsByPortfolioID", mock.Anything, "p1", "u1").Return([]Transaction{}, nil)

	// OLD11: missing in DB, Yahoo returns 404 -> created locally once, warning emitted once, both rows imported, no backfill call
	repo.On("GetAssetMetadataByTicker", mock.Anything, "OLD11").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
	mp.On("GetQuote", mock.Anything, "OLD11").Return((*market.Quote)(nil), errors.New("api do yahoo finance retornou status 404")).Once()
	repo.On("CreateAsset", mock.Anything, "OLD11", "OLD11", "FII", "BRL").Return("a-old", nil).Once()
	repo.On("CreateTransaction", mock.Anything, mock.MatchedBy(func(tx *Transaction) bool {
		return tx.Ticker == "OLD11" && tx.AssetID == "a-old"
	})).Return(&Transaction{ID: "tx-old"}, nil).Twice()

	// FAIL3: non-404 DB error -> cached negatively after 1 call, both rows report error
	repo.On("GetAssetMetadataByTicker", mock.Anything, "FAIL3").Return((*AssetMetadata)(nil), errors.New("db down")).Once()

	res, err := s.ImportInvestidor10Portfolio(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
	require.NoError(t, err)
	assert.Equal(t, 2, res.Success)
	assert.Len(t, res.Errors, 2)
	require.Len(t, res.Warnings, 1)
	assert.Contains(t, res.Warnings[0], "OLD11")
	mp.AssertNumberOfCalls(t, "GetQuote", 1)
	repo.AssertNumberOfCalls(t, "GetAssetMetadataByTicker", 2)

	// Cover fallback defaults (empty assetType and empty currency) and CreateAsset failure
	s2, repo2, _, mp2 := setupServiceTest()
	repo2.On("GetAssetMetadataByTicker", mock.Anything, "HIST3").Return((*AssetMetadata)(nil), pgx.ErrNoRows).Once()
	mp2.On("GetQuote", mock.Anything, "HIST3").Return((*market.Quote)(nil), errors.New("api do yahoo finance retornou status 404")).Once()
	repo2.On("CreateAsset", mock.Anything, "HIST3", "HIST3", "STOCK_BR", "BRL").Return("", errors.New("insert error")).Once()
	_, _, _, _, err = s2.resolveOrCreateAssetForImport(context.Background(), "HIST3", "", "")
	assert.ErrorContains(t, err, "erro ao registrar ativo histórico localmente")
}
