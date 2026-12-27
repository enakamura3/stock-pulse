package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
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

	_, ok = mapInvestidor10TxType("Outro", "MANUAL")
	assert.False(t, ok)
}

func TestService_Investidor10Import_FlowAndErrors(t *testing.T) {
	t.Run("Default base URL", func(t *testing.T) {
		s := &Service{}
		assert.Equal(t, defaultI10BaseURL, s.getInvestidor10BaseURL())
	})

	t.Run("Unauthorized portfolio and invalid URL", func(t *testing.T) {
		s, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p-err", "u1").Return((*Portfolio)(nil), errors.New("not found")).Once()
		_, err := s.PreviewInvestidor10Import(context.Background(), "u1", "p-err", Investidor10ImportRequest{URL: testI10URL})
		assert.Error(t, err)

		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, nil).Once()
		_, err = s.ImportInvestidor10Portfolio(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: "https://example.com"})
		assert.Error(t, err)
	})

	t.Run("Fetch error branches", func(t *testing.T) {
		sBadURL, repo, _, _ := setupServiceTest()
		repo.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, nil)
		sBadURL.i10BaseURL = "http://[::1]:badport"
		_, err := sBadURL.fetchInvestidor10Entries(context.Background(), testI10WalletID, testI10Hash)
		assert.Error(t, err)

		// Network error on init
		sNet, repoNet, _, _ := setupServiceTest()
		repoNet.On("GetPortfolioByID", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, nil)
		sNet.i10BaseURL = "http://127.0.0.1:1"
		sNet.i10HTTPClient = &http.Client{Timeout: 50 * time.Millisecond}
		_, err = sNet.PreviewInvestidor10Import(context.Background(), "u1", "p1", Investidor10ImportRequest{URL: testI10URL})
		assert.Error(t, err)

		// Non-200 on init
		srvInitErr := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusForbidden)
		}))
		defer srvInitErr.Close()
		sInit, _, _, _ := setupServiceTest()
		sInit.i10BaseURL = srvInitErr.URL
		_, err = sInit.fetchInvestidor10Entries(context.Background(), testI10WalletID, testI10Hash)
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
		sPageErr, _, _, _ := setupServiceTest()
		sPageErr.i10BaseURL = srvPageErr.URL
		_, err = sPageErr.fetchInvestidor10Entries(context.Background(), testI10WalletID, testI10Hash)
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
		sBadJSON, _, _, _ := setupServiceTest()
		sBadJSON.i10BaseURL = srvBadJSON.URL
		_, err = sBadJSON.fetchInvestidor10Entries(context.Background(), testI10WalletID, testI10Hash)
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
		sDrop, _, _, _ := setupServiceTest()
		sDrop.i10BaseURL = srvPageDrop.URL
		_, err = sDrop.fetchInvestidor10Entries(context.Background(), testI10WalletID, testI10Hash)
		assert.Error(t, err)
	})

	t.Run("Preview and import with pagination, dedup, sample cap and validation errors", func(t *testing.T) {
		entries := []i10Entry{
			// Valid duplicate (matches existing PETR4)
			{ID: 1, TypeInvestment: "Ações", Ticker: "PETR4", Date: "10/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 10, QtyAdjusted: 10, PriceRaw: 30, PriceAdjustedRaw: 30},
			// Duplicate entry ID across page boundary (skipped by fetch)
			{ID: 1, TypeInvestment: "Ações", Ticker: "PETR4", Date: "10/01/2025", Type: "Compra", Source: "MANUAL", Currency: "R$", Qty: 10, QtyAdjusted: 10, PriceRaw: 30, PriceAdjustedRaw: 30},
			// Valid new USD ETF (falls back to ISO date)
			{ID: 2, TypeInvestment: "ETFs Intern.", Ticker: "IVVB11", Date: "2025-02-15", Type: "Compra", Source: "MANUAL", Currency: "US$", Qty: 5, QtyAdjusted: 10, PriceRaw: 100, PriceAdjustedRaw: 50},
			// Valid unknown category + BONUS zero price
			{ID: 3, TypeInvestment: "Outros", Ticker: "VALE3", Date: "20/03/2025", Type: "Compra", Source: "BÔNUS", Currency: "R$", Qty: 2, QtyAdjusted: 2, PriceRaw: 0, PriceAdjustedRaw: 0},
			// Invalid rows
			{ID: 4, TypeInvestment: "Ações", Ticker: "", Date: "10/01/2025", Type: "Compra"},
			{ID: 5, TypeInvestment: "Ações", Ticker: "BAD1", Date: "10/01/2025", Type: "Desconhecido"},
			{ID: 6, TypeInvestment: "Ações", Ticker: "BAD2", Date: "invalid", Type: "Compra", Qty: 1, PriceRaw: 10},
			{ID: 7, TypeInvestment: "Ações", Ticker: "BAD3", Date: "10/01/2025", Type: "Compra", Qty: 0, PriceRaw: 10},
			{ID: 8, TypeInvestment: "Ações", Ticker: "BAD4", Date: "10/01/2025", Type: "Compra", Qty: 1, PriceRaw: 0},
		}
		// Add 52 valid FII entries to exercise sample cap (50) and empty-page stop
		for i := 0; i < 52; i++ {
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
			if r.URL.Path == "/wallet/public/123456/entries" {
				w.WriteHeader(http.StatusOK)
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
		s.i10BaseURL = srv.URL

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
		assert.NoError(t, err)
		assert.Equal(t, 1, preview.SkippedCount)
		assert.Equal(t, 54, preview.NewCount)
		assert.Equal(t, 5, preview.ErrorCount)
		assert.Len(t, preview.Sample, i10SampleMaxItems)
		assert.Equal(t, 1, preview.ByCategory["OUTROS"])
		assert.Equal(t, 1, preview.ByCurrency["USD"])

		// Now test ImportInvestidor10Portfolio with use_adjusted = false:
		// covers same-day SELL after BUY ordering, zero-price CONVERSION_OUT,
		// asset/FX cache hits, insufficient sell balance, resolveOrCreateAsset error, and CreateTransaction error.
		smallSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/wallet/public/123456/entries" {
				w.WriteHeader(http.StatusOK)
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
		s.i10BaseURL = smallSrv.URL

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
