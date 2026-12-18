package market

import (
	"context"
	"errors"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestScrapeFundamentus(t *testing.T) {
	mockServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		html := `
		<td class="label w2"><span class="txt">LPA</span></td>
		<td class="data w2"><span class="txt">8,35</span></td>
		<td class="label w2"><span class="txt">VPA</span></td>
		<td class="data w2"><span class="txt">34,54</span></td>
		<td class="label"><span class="txt">Div. Yield</span></td>
		<td class="data"><span class="txt">7,1%</span></td>
		`
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(html))
	}))
	defer mockServer.Close()

	s := NewScraper()
	s.fundamentusBaseURL = mockServer.URL

	fund, err := s.ScrapeFundamentus(context.Background(), "PETR4")
	if err != nil {
		t.Fatalf("Scrape error: %v", err)
	}

	if math.Abs(fund.EPS-8.35) > 1e-6 {
		t.Errorf("Expected EPS 8.35, got %f", fund.EPS)
	}
	if math.Abs(fund.BookValue-34.54) > 1e-6 {
		t.Errorf("Expected BookValue 34.54, got %f", fund.BookValue)
	}
	if math.Abs(fund.DividendYield-7.1) > 1e-6 {
		t.Errorf("Expected DivYield 7.1, got %f", fund.DividendYield)
	}
}

func TestScrapeFundamentus_Sector(t *testing.T) {
	serve := func(body string) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Write([]byte(body))
		}))
	}

	// Ação: Setor em ISO-8859-1 (byte 0xF3 = "ó")
	stock := serve("<td class=\"label\"><span class=\"txt\">Setor</span></td>\n<td class=\"data\"><span class=\"txt\"><a href=\"resultado.php?setor=30\">Petr\xf3leo, G\xe1s</a></span></td>")
	defer stock.Close()
	s := NewScraper()
	s.fundamentusBaseURL = stock.URL
	fund, err := s.ScrapeFundamentus(context.Background(), "ABCD3")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if fund.Sector != "Petróleo, Gás" {
		t.Errorf("expected Petróleo, Gás, got %q", fund.Sector)
	}

	// FII: sem Setor, usa Segmento
	fii := serve("<td class=\"label\"><span class=\"txt\">Segmento</span></td>\n<td class=\"data\"><span class=\"txt\"><a href=\"fii_resultado.php?segmento=11\">Log\xedstica</a></span></td>")
	defer fii.Close()
	s.fundamentusBaseURL = fii.URL
	fund, err = s.ScrapeFundamentus(context.Background(), "ABCD11")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if fund.Sector != "Logística" {
		t.Errorf("expected Logística, got %q", fund.Sector)
	}

	// Finviz
	fz := serve(`<a href="screener.ashx?v=111&f=sec_technology" class="tab-link">Technology</a>`)
	defer fz.Close()
	s.finvizBaseURL = fz.URL
	fund, err = s.ScrapeFinviz(context.Background(), "AAPL")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if fund.Sector != "Technology" {
		t.Errorf("expected Technology, got %q", fund.Sector)
	}
}

func TestScrapeFinviz(t *testing.T) {
	mockServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		html := `
		<td class="snapshot-td2"><div class="snapshot-td-label">EPS (ttm)</div></td>
		<td class="snapshot-td2"><div><b>8.27</b></div></td>
		<td class="snapshot-td2"><div class="snapshot-td-label">Book/sh</div></td>
		<td class="snapshot-td2"><div><b>7.26</b></div></td>
		<td class="snapshot-td2"><div class="snapshot-td-label">Dividend %</div></td>
		<td class="snapshot-td2"><div><b>0.45%</b></div></td>
		`
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(html))
	}))
	defer mockServer.Close()

	s := NewScraper()
	s.finvizBaseURL = mockServer.URL

	fund, err := s.ScrapeFinviz(context.Background(), "AAPL")
	if err != nil {
		t.Fatalf("Scrape error: %v", err)
	}

	if math.Abs(fund.EPS-8.27) > 1e-6 {
		t.Errorf("Expected EPS 8.27, got %f", fund.EPS)
	}
	if math.Abs(fund.BookValue-7.26) > 1e-6 {
		t.Errorf("Expected BookValue 7.26, got %f", fund.BookValue)
	}
	if math.Abs(fund.DividendYield-0.45) > 1e-6 {
		t.Errorf("Expected DivYield 0.45, got %f", fund.DividendYield)
	}
}

func TestScrape_URLEscape(t *testing.T) {
	var requestedRawQuery string
	mockServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedRawQuery = r.URL.RawQuery
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("<html></html>"))
	}))
	defer mockServer.Close()

	s := NewScraper()
	s.fundamentusBaseURL = mockServer.URL
	s.finvizBaseURL = mockServer.URL

	_, _ = s.ScrapeFundamentus(context.Background(), "TEST&INJECT=1")
	if requestedRawQuery != "papel=TEST%26INJECT%3D1" {
		t.Errorf("Expected escaped query, got %s", requestedRawQuery)
	}

	_, _ = s.ScrapeFinviz(context.Background(), "BRK/B")
	if requestedRawQuery != "t=BRK%2FB" {
		t.Errorf("Expected escaped query, got %s", requestedRawQuery)
	}
}

func TestGetFundamentals(t *testing.T) {
	mockServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("papel") == "PETR4" {
			html := `
			<td class="label w2"><span class="txt">LPA</span></td>
			<td class="data w2"><span class="txt">8,35</span></td>
			<td class="label w2"><span class="txt">VPA</span></td>
			<td class="data w2"><span class="txt">34,54</span></td>
			<td class="label"><span class="txt">Div. Yield</span></td>
			<td class="data"><span class="txt">7,1%</span></td>
			`
			w.WriteHeader(http.StatusOK)
			w.Write([]byte(html))
			return
		}
		if r.URL.Query().Get("t") == "AAPL" {
			html := `
			<td class="snapshot-td2"><div class="snapshot-td-label">EPS (ttm)</div></td>
			<td class="snapshot-td2"><div><b>8.27</b></div></td>
			<td class="snapshot-td2"><div class="snapshot-td-label">Book/sh</div></td>
			<td class="snapshot-td2"><div><b>7.26</b></div></td>
			<td class="snapshot-td2"><div class="snapshot-td-label">Dividend %</div></td>
			<td class="snapshot-td2"><div><b>-</b></div></td>
			`
			w.WriteHeader(http.StatusOK)
			w.Write([]byte(html))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer mockServer.Close()

	s := NewScraper()
	s.fundamentusBaseURL = mockServer.URL
	s.finvizBaseURL = mockServer.URL

	// 1. Success with .SA
	fundSA, err := s.GetFundamentals(context.Background(), "PETR4.SA")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if fundSA.Ticker != "PETR4.SA" {
		t.Errorf("expected PETR4.SA, got %s", fundSA.Ticker)
	}
	if math.Abs(fundSA.GrahamValue-0) < 1e-6 {
		t.Errorf("expected GrahamValue > 0, got %f", fundSA.GrahamValue)
	}

	// 2. Error with .SA
	_, err = s.GetFundamentals(context.Background(), "FAIL.SA")
	if err == nil {
		t.Errorf("expected error, got nil")
	}

	// 3. Success without .SA
	fundUS, err := s.GetFundamentals(context.Background(), "AAPL")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if fundUS.Ticker != "AAPL" {
		t.Errorf("expected AAPL, got %s", fundUS.Ticker)
	}
	if math.Abs(fundUS.DividendYield-0.0) > 1e-6 {
		t.Errorf("expected 0 for '-' yield, got %f", fundUS.DividendYield)
	}

	// 4. Error without .SA
	_, err = s.GetFundamentals(context.Background(), "FAIL")
	if err == nil {
		t.Errorf("expected error, got nil")
	}

	// 5. Negative EPS Graham value = 0
	fNeg := s.calculateFormulas(&Fundamentals{EPS: -1, BookValue: 10})
	if math.Abs(fNeg.GrahamValue-0) > 1e-6 {
		t.Errorf("expected GrahamValue 0 for negative EPS, got %f", fNeg.GrahamValue)
	}
}

type errorTransport struct {
	err error
}

func (t *errorTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return nil, t.err
}

type errReader struct {
	err error
}

func (r *errReader) Read(p []byte) (int, error) {
	return 0, r.err
}

func TestScraper_Errors(t *testing.T) {
	s := NewScraper()

	// 1. Network Do Error for Fundamentus
	s.client.Transport = &errorTransport{err: errors.New("network error")}
	_, err := s.ScrapeFundamentus(context.Background(), "PETR4")
	if err == nil {
		t.Errorf("expected network error, got nil")
	}

	// 2. Network Do Error for Finviz
	_, err = s.ScrapeFinviz(context.Background(), "AAPL")
	if err == nil {
		t.Errorf("expected network error, got nil")
	}

	// 3. Body Read Error for Fundamentus
	s.client.Transport = RoundTripFunc(func(req *http.Request) *http.Response {
		return &http.Response{
			StatusCode: 200,
			Body:       io.NopCloser(&errReader{err: errors.New("read error")}),
		}
	})
	_, err = s.ScrapeFundamentus(context.Background(), "PETR4")
	if err == nil {
		t.Errorf("expected read error, got nil")
	}

	// 4. Body Read Error for Finviz
	_, err = s.ScrapeFinviz(context.Background(), "AAPL")
	if err == nil {
		t.Errorf("expected read error, got nil")
	}
}
