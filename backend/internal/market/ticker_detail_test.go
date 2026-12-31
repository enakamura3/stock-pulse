package market

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

func TestTickerUtils(t *testing.T) {
	t.Run("IsB3Ticker", func(t *testing.T) {
		assert.True(t, IsB3Ticker("PETR4"))
		assert.True(t, IsB3Ticker("petr4.sa"))
		assert.True(t, IsB3Ticker("ABCD11"))
		assert.True(t, IsB3Ticker("VALE3F"))
		assert.True(t, IsB3Ticker("A3BC3"))
		assert.True(t, IsB3Ticker("G2XY33"))
		assert.True(t, IsB3Ticker("AAPL34"))

		assert.False(t, IsB3Ticker("AAPL"))
		assert.False(t, IsB3Ticker("ABCDE"))
		assert.False(t, IsB3Ticker("ABCD1X"))
		assert.False(t, IsB3Ticker("ABCD123"))
		assert.False(t, IsB3Ticker("INVALID"))
		assert.False(t, IsB3Ticker("BTC-USD"))
		assert.False(t, IsB3Ticker("^BVSP"))
		assert.False(t, IsB3Ticker("BRL=X"))
		assert.False(t, IsB3Ticker(""))
	})

	t.Run("CleanTicker", func(t *testing.T) {
		assert.Equal(t, "PETR4", CleanTicker("petr4"))
		assert.Equal(t, "PETR4", CleanTicker("PETR4.SA"))
		assert.Equal(t, "ABCD11", CleanTicker("abcd11.sa"))
		assert.Equal(t, "AAPL", CleanTicker("aapl"))
		assert.Equal(t, "BTC-USD", CleanTicker("btc-usd"))
		assert.Equal(t, "IFIX", CleanTicker("ifix.sa"))
	})

	t.Run("ToYahooSymbol", func(t *testing.T) {
		assert.Equal(t, "PETR4.SA", ToYahooSymbol("petr4"))
		assert.Equal(t, "PETR4.SA", ToYahooSymbol("PETR4.SA"))
		assert.Equal(t, "ABCD11.SA", ToYahooSymbol("abcd11"))
		assert.Equal(t, "IFIX.SA", ToYahooSymbol("IFIX"))
		assert.Equal(t, "IFIX.SA", ToYahooSymbol("ifix.sa"))
		assert.Equal(t, "AAPL", ToYahooSymbol("aapl"))
		assert.Equal(t, "BTC-USD", ToYahooSymbol("btc-usd"))
		assert.Equal(t, "^BVSP", ToYahooSymbol("^BVSP"))
		assert.Equal(t, "BRL=X", ToYahooSymbol("BRL=X"))
	})

	t.Run("CanonicalTickerKey", func(t *testing.T) {
		assert.Equal(t, CanonicalTickerKey("PETR4"), CanonicalTickerKey("PETR4.SA"))
		assert.Equal(t, "AAPL", CanonicalTickerKey("aapl"))
	})

	t.Run("StripB3FractionalSuffix", func(t *testing.T) {
		assert.Equal(t, "PETR4", StripB3FractionalSuffix("PETR4F"))
		assert.Equal(t, "VALE3", StripB3FractionalSuffix("VALE3F.SA"))
		assert.Equal(t, "KLBN11", StripB3FractionalSuffix("KLBN11F"))
		assert.Equal(t, "PETR4", StripB3FractionalSuffix("PETR4"))
		assert.Equal(t, "AAPL", StripB3FractionalSuffix("AAPL"))
		assert.Equal(t, "", StripB3FractionalSuffix(""))
	})
}

func TestService_GetTickerHistory(t *testing.T) {
	t.Run("Invalid empty ticker", func(t *testing.T) {
		s, _, _, _ := setupServiceTest()
		_, err := s.GetTickerHistory(context.Background(), "   ", "1Y")
		assert.Error(t, err)
	})

	t.Run("Cache hit", func(t *testing.T) {
		s, _, _, rmock := setupServiceTest()
		expected := []HistoricalPrice{
			{Timestamp: 1700000000, Date: time.Unix(1700000000, 0).UTC(), Close: 36.5},
		}
		b, _ := json.Marshal(expected)
		rmock.ExpectGet("history:v1:AAPL:1y").SetVal(string(b))

		res, err := s.GetTickerHistory(context.Background(), "AAPL", "1Y")
		assert.NoError(t, err)
		assert.Len(t, res, 1)
		assert.InDelta(t, 36.5, res[0].Close, 1e-6)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Cache miss cleans .SA suffix and caches under canonical key", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		rmock.ExpectGet("history:v1:PETR4:3mo").RedisNil()

		expected := []HistoricalPrice{
			{Timestamp: 1700000000, Date: time.Unix(1700000000, 0).UTC(), Close: 40.0},
		}
		mp.On("GetHistoricalPrices", mock.Anything, "PETR4", "3mo").Return(expected, nil).Once()

		b, _ := json.Marshal(expected)
		rmock.ExpectSet("history:v1:PETR4:3mo", b, 15*time.Minute).SetVal("OK")

		res, err := s.GetTickerHistory(context.Background(), "PETR4.SA", "3M")
		assert.NoError(t, err)
		assert.Len(t, res, 1)
		assert.InDelta(t, 40.0, res[0].Close, 1e-6)
		mp.AssertExpectations(t)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Provider error returns error", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		rmock.ExpectGet("history:v1:AAPL:5y").RedisNil()
		mp.On("GetHistoricalPrices", mock.Anything, "AAPL", "5y").Return(([]HistoricalPrice)(nil), errors.New("provider failure")).Once()

		_, err := s.GetTickerHistory(context.Background(), "AAPL", "5Y")
		assert.Error(t, err)
		mp.AssertExpectations(t)
	})

	t.Run("Covers all period mappings, null cache, nil slice and redis set error", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()

		// Null JSON array cached in Redis returns empty non-nil slice
		rmock.ExpectGet("history:v1:AAPL:1mo").SetVal("null")
		resNull, err := s.GetTickerHistory(context.Background(), "AAPL", "1M")
		assert.NoError(t, err)
		assert.Empty(t, resNull)

		// 6M returns nil slice from provider -> normalized to empty slice
		rmock.ExpectGet("history:v1:AAPL:6mo").RedisNil()
		mp.On("GetHistoricalPrices", mock.Anything, "AAPL", "6mo").Return(([]HistoricalPrice)(nil), nil).Once()
		resNil, err := s.GetTickerHistory(context.Background(), "AAPL", "6M")
		assert.NoError(t, err)
		assert.Empty(t, resNil)

		// MAX -> 10y, Redis Set error is logged and ignored
		rmock.ExpectGet("history:v1:AAPL:10y").RedisNil()
		expected := []HistoricalPrice{{Timestamp: 1700000000, Close: 150.0}}
		mp.On("GetHistoricalPrices", mock.Anything, "AAPL", "10y").Return(expected, nil).Once()
		b, _ := json.Marshal(expected)
		rmock.ExpectSet("history:v1:AAPL:10y", b, 15*time.Minute).SetErr(errors.New("redis write fail"))
		resMax, err := s.GetTickerHistory(context.Background(), "AAPL", "MAX")
		assert.NoError(t, err)
		assert.Len(t, resMax, 1)

		// Unknown period falls back to 1y
		rmock.ExpectGet("history:v1:AAPL:1y").SetVal(string(b))
		resDef, err := s.GetTickerHistory(context.Background(), "AAPL", "WEIRD")
		assert.NoError(t, err)
		assert.Len(t, resDef, 1)
	})
}

func TestService_GetTickerFundamentals(t *testing.T) {
	t.Run("Invalid empty ticker", func(t *testing.T) {
		s, _, _, _ := setupServiceTest()
		_, err := s.GetTickerFundamentals(context.Background(), "")
		assert.Error(t, err)
	})

	t.Run("Normalizes B3 ticker and computes P/L and P/VP", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()

		cachedFund := Fundamentals{
			Ticker:        "PETR4",
			EPS:           10.0,
			BookValue:     20.0,
			DividendYield: 12.0,
			GrahamValue:   67.08,
			BazinValue:    80.0,
			Sector:        "Energia Elétrica",
		}
		fb, _ := json.Marshal(cachedFund)
		rmock.ExpectGet("fundamentals:v4:PETR4").SetVal(string(fb))

		cachedQuote := Quote{
			Ticker:   "PETR4",
			Price:    40.0,
			Currency: "BRL",
		}
		qb, _ := json.Marshal(cachedQuote)
		rmock.ExpectGet("quote:PETR4").SetVal(string(qb))

		dto, err := s.GetTickerFundamentals(context.Background(), "petr4.sa")
		assert.NoError(t, err)
		assert.NotNil(t, dto)
		assert.Equal(t, "PETR4", dto.Ticker)
		assert.Equal(t, "BRL", dto.Currency)
		assert.Equal(t, "Utilidades Públicas", dto.Sector)
		assert.InDelta(t, 40.0, dto.CurrentPrice, 1e-6)
		assert.InDelta(t, 4.0, dto.PE, 1e-6)
		assert.InDelta(t, 2.0, dto.PVP, 1e-6)
		assert.InDelta(t, 12.0, dto.DividendYield, 1e-6)
		mp.AssertNotCalled(t, "GetQuote", mock.Anything, mock.Anything)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Returns error when GetFundamentals fails", func(t *testing.T) {
		s, _, _, rmock := setupServiceTest()
		mockScraper := new(MockFundamentalsScraper)
		mockScraper.On("GetFundamentals", mock.Anything, "INVALID").Return((*Fundamentals)(nil), errors.New("scrape fail")).Once()
		s.scraper = mockScraper
		rmock.ExpectGet("fundamentals:v4:INVALID").RedisNil()

		_, err := s.GetTickerFundamentals(context.Background(), "INVALID")
		assert.Error(t, err)
	})

	t.Run("Falls back to target ticker when cached fundamentals Ticker is empty and quote fails", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		cachedFund := Fundamentals{
			Ticker:    "",
			EPS:       2.0,
			BookValue: 10.0,
		}
		fb, _ := json.Marshal(cachedFund)
		rmock.ExpectGet("fundamentals:v4:AAPL").SetVal(string(fb))
		rmock.ExpectGet("quote:AAPL").RedisNil()
		mp.On("GetQuote", mock.Anything, "AAPL").Return((*Quote)(nil), errors.New("no quote")).Once()

		dto, err := s.GetTickerFundamentals(context.Background(), "AAPL")
		assert.NoError(t, err)
		assert.Equal(t, "AAPL", dto.Ticker)
		assert.Equal(t, "USD", dto.Currency)
		assert.InDelta(t, 0.0, dto.CurrentPrice, 1e-6)
		assert.InDelta(t, 0.0, dto.PE, 1e-6)
		assert.InDelta(t, 0.0, dto.PVP, 1e-6)
		mp.AssertExpectations(t)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Recalculates BazinValue dynamically when cached value is zero", func(t *testing.T) {
		s, _, _, rmock := setupServiceTest()
		cachedFund := Fundamentals{
			Ticker:        "PETR4",
			DividendYield: 12.0,
			BazinValue:    0.0,
		}
		fb, _ := json.Marshal(cachedFund)
		rmock.ExpectGet("fundamentals:v4:PETR4").SetVal(string(fb))

		cachedQuote := Quote{
			Ticker:   "PETR4",
			Price:    40.0,
			Currency: "BRL",
		}
		qb, _ := json.Marshal(cachedQuote)
		rmock.ExpectGet("quote:PETR4").SetVal(string(qb))

		dto, err := s.GetTickerFundamentals(context.Background(), "PETR4")
		assert.NoError(t, err)
		assert.InDelta(t, 80.0, dto.BazinValue, 1e-6)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})
}

func TestHandler_TickerDetailEndpoints(t *testing.T) {
	t.Run("GetQuote returns quote with cache status header", func(t *testing.T) {
		h, s := setupHandlerTest()
		s.On("GetQuoteWithCacheStatus", mock.Anything, "PETR4").Return(&Quote{Ticker: "PETR4", Price: 38.0, Currency: "BRL"}, true, nil).Once()

		req := reqWithParams(httptest.NewRequest("GET", "/quotes/PETR4", nil), map[string]string{"ticker": "PETR4"})
		rec := httptest.NewRecorder()
		h.GetQuote(rec, req)

		assert.Equal(t, http.StatusOK, rec.Code)
		assert.Contains(t, rec.Body.String(), "PETR4")
		assert.Equal(t, "HIT", rec.Header().Get("X-Cache"))
	})

	t.Run("GetQuoteHistory missing ticker returns 400", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := httptest.NewRequest("GET", "/quotes//history", nil)
		rec := httptest.NewRecorder()
		h.GetQuoteHistory(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("GetQuoteHistory success", func(t *testing.T) {
		h, s := setupHandlerTest()
		s.On("GetTickerHistory", mock.Anything, "AAPL", "6M").Return([]HistoricalPrice{{Timestamp: 1700000000, Close: 180.0}}, nil).Once()

		req := reqWithParams(httptest.NewRequest("GET", "/quotes/AAPL/history?range=6M", nil), map[string]string{"ticker": "AAPL"})
		rec := httptest.NewRecorder()
		h.GetQuoteHistory(rec, req)

		assert.Equal(t, http.StatusOK, rec.Code)
		assert.Contains(t, rec.Body.String(), "180")
	})

	t.Run("GetQuoteHistory period fallback, default 1Y and not found", func(t *testing.T) {
		h, s := setupHandlerTest()
		s.On("GetTickerHistory", mock.Anything, "AAPL", "3M").Return([]HistoricalPrice{{Timestamp: 1700000000, Close: 185.0}}, nil).Once()
		reqPeriod := reqWithParams(httptest.NewRequest("GET", "/quotes/AAPL/history?period=3M", nil), map[string]string{"ticker": "AAPL"})
		recPeriod := httptest.NewRecorder()
		h.GetQuoteHistory(recPeriod, reqPeriod)
		assert.Equal(t, http.StatusOK, recPeriod.Code)

		s.On("GetTickerHistory", mock.Anything, "AAPL", "1Y").Return(([]HistoricalPrice)(nil), errors.New("not found")).Once()
		reqDef := reqWithParams(httptest.NewRequest("GET", "/quotes/AAPL/history", nil), map[string]string{"ticker": "AAPL"})
		recDef := httptest.NewRecorder()
		h.GetQuoteHistory(recDef, reqDef)
		assert.Equal(t, http.StatusNotFound, recDef.Code)
	})

	t.Run("GetQuoteFundamentals missing ticker, success and not found", func(t *testing.T) {
		h, s := setupHandlerTest()
		reqBad := httptest.NewRequest("GET", "/quotes//fundamentals", nil)
		recBad := httptest.NewRecorder()
		h.GetQuoteFundamentals(recBad, reqBad)
		assert.Equal(t, http.StatusBadRequest, recBad.Code)

		s.On("GetTickerFundamentals", mock.Anything, "PETR4").Return(&FundamentalsDTO{Ticker: "PETR4", PE: 4.5, PVP: 1.1}, nil).Once()
		s.On("GetTickerFundamentals", mock.Anything, "INVALID").Return((*FundamentalsDTO)(nil), errors.New("not found")).Once()

		reqOk := reqWithParams(httptest.NewRequest("GET", "/quotes/PETR4/fundamentals", nil), map[string]string{"ticker": "PETR4"})
		recOk := httptest.NewRecorder()
		h.GetQuoteFundamentals(recOk, reqOk)
		assert.Equal(t, http.StatusOK, recOk.Code)
		assert.Contains(t, recOk.Body.String(), "PETR4")

		reqErr := reqWithParams(httptest.NewRequest("GET", "/quotes/INVALID/fundamentals", nil), map[string]string{"ticker": "INVALID"})
		recErr := httptest.NewRecorder()
		h.GetQuoteFundamentals(recErr, reqErr)
		assert.Equal(t, http.StatusNotFound, recErr.Code)
	})
}
