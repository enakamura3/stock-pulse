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

	// Ação: Setor em ISO-8859-1 (byte 0xF3 = "ó", 0xE1 = "á") normalizado para PT-BR
	stock := serve("<td class=\"label\"><span class=\"txt\">Setor</span></td>\n<td class=\"data\"><span class=\"txt\"><a href=\"resultado.php?setor=30\">Petr\xf3leo, G\xe1s e Biocombust\xedveis</a></span></td>")
	defer stock.Close()
	s := NewScraper()
	s.fundamentusBaseURL = stock.URL
	fund, err := s.ScrapeFundamentus(context.Background(), "ABCD3")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if fund.Sector != "Petróleo e Gás" {
		t.Errorf("expected Petróleo e Gás, got %q", fund.Sector)
	}

	// Finviz: headers completos e setor normalizado para PT-BR
	fz := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept") == "" {
			t.Errorf("expected Accept header to be set")
		}
		w.Write([]byte(`<a href="screener.ashx?v=111&f=sec_technology" class="tab-link">Technology</a>`))
	}))
	defer fz.Close()
	s.finvizBaseURL = fz.URL
	fund, err = s.ScrapeFinviz(context.Background(), "AAPL")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if fund.Sector != "Tecnologia" {
		t.Errorf("expected Tecnologia, got %q", fund.Sector)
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
	s.investidor10BaseURL = mockServer.URL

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
	s.investidor10BaseURL = mockServer.URL

	// 1. Success B3 ticker (with or without .SA)
	fundSA, err := s.GetFundamentals(context.Background(), "PETR4")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if fundSA.Ticker != "PETR4" {
		t.Errorf("expected PETR4, got %s", fundSA.Ticker)
	}
	if math.Abs(fundSA.GrahamValue-0) < 1e-6 {
		t.Errorf("expected GrahamValue > 0, got %f", fundSA.GrahamValue)
	}

	// 2. Error B3 ticker
	_, err = s.GetFundamentals(context.Background(), "XXXX9")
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

func TestScrapeFinviz_NewHTMLFormat(t *testing.T) {
	pages := map[string]string{
		"TTM": `
			<div class="snapshot-td-label">EPS (ttm)</div></td><td><b><span class="color-text is-negative">-0.09</span></b></td>
			<div class="snapshot-td-label">Book/sh</div></td><td><b>10.50</b></td>
			<div class="snapshot-td-label"><a href="x">Dividend Est.</a></div></td><td><a href="x"><b>1.11 (0.32%)</b></a></td>
			<div class="snapshot-td-label"><a href="x">Dividend TTM</a></div></td><td><a href="x"><b>1.07 (0.31%)</b></a></td>
		`,
		"COLORED": `
			<div class="snapshot-td-label">EPS (ttm)</div></td><td><b>1.50</b></td>
			<div class="snapshot-td-label">Book/sh</div></td><td><b>40.00</b></td>
			<div class="snapshot-td-label"><a href="x">Dividend TTM</a></div></td><td><a href="x"><b>3.25 (<span class="color-text is-positive">5.42%</span>)</b></a></td>
		`,
		"EST": `
			<div class="snapshot-td-label">EPS (ttm)</div></td><td><b>2.00</b></td>
			<div class="snapshot-td-label">Book/sh</div></td><td><b>20.00</b></td>
			<div class="snapshot-td-label"><a href="x">Dividend TTM</a></div></td><td><a href="x"><b>-</b></a></td>
			<div class="snapshot-td-label"><a href="x">Dividend Est.</a></div></td><td><a href="x"><b>1.20 (4.00%)</b></a></td>
		`,
		"NONE": `
			<div class="snapshot-td-label">EPS (ttm)</div></td><td><b>-</b></td>
			<div class="snapshot-td-label">Book/sh</div></td><td><b>-</b></td>
			<div class="snapshot-td-label">Dividend TTM</div></td><td><b>-</b></td>
		`,
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(pages[r.URL.Query().Get("t")]))
	}))
	defer srv.Close()

	s := NewScraper()
	s.finvizBaseURL = srv.URL

	fTTM, err := s.ScrapeFinviz(context.Background(), "TTM")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if math.Abs(fTTM.EPS-(-0.09)) > 1e-6 || math.Abs(fTTM.BookValue-10.50) > 1e-6 || math.Abs(fTTM.DividendYield-0.31) > 1e-6 {
		t.Errorf("unexpected TTM parse: %+v", fTTM)
	}

	fColored, err := s.ScrapeFinviz(context.Background(), "COLORED")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if math.Abs(fColored.DividendYield-5.42) > 1e-6 {
		t.Errorf("expected DY 5.42, got %+v", fColored)
	}

	fEst, err := s.ScrapeFinviz(context.Background(), "EST")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if math.Abs(fEst.DividendYield-4.00) > 1e-6 {
		t.Errorf("expected DY 4.00 from Dividend Est., got %+v", fEst)
	}

	fNone, err := s.ScrapeFinviz(context.Background(), "NONE")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if math.Abs(fNone.DividendYield) > 1e-6 {
		t.Errorf("expected DY 0, got %+v", fNone)
	}
}

func TestGetFundamentals_FractionalAndInvestidor10Fallback(t *testing.T) {
	var lastFundamentusPaper string
	fundSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lastFundamentusPaper = r.URL.Query().Get("papel")
		switch lastFundamentusPaper {
		case "PETR4":
			_, _ = w.Write([]byte(`
				<td class="label w2"><span class="txt">LPA</span></td><td class="data w2"><span class="txt">8,00</span></td>
				<td class="label w2"><span class="txt">VPA</span></td><td class="data w2"><span class="txt">32,00</span></td>
				<td class="label"><span class="txt">Div. Yield</span></td><td class="data"><span class="txt">10,0%</span></td>
			`))
		case "XXXX3":
			_, _ = w.Write([]byte(`
				<td class="label"><span class="txt">Setor</span></td>
				<td class="data"><span class="txt"><a href="resultado.php?setor=1">Financeiro</a></span></td>
			`))
		case "NOI10":
			_, _ = w.Write([]byte(`<html><body>Nenhum papel encontrado</body></html>`))
		default:
			_, _ = w.Write([]byte(`<html><body>Nenhum papel encontrado</body></html>`))
		}
	}))
	defer fundSrv.Close()

	i10Mode := "ok"
	i10Srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/bdrs/abcd34/":
			_, _ = w.Write([]byte(`
				<div class="_card cotacao"><div class="_card-header"><div><span title="Cotação">Cotação</span></div></div><div class="_card-body"><div class="stockCurrentQuotation"><span class="value">R$ 100,00</span></div></div></div>
				<div class="_card val"><div class="_card-header"><div><span title="P/L">P/L</span></div></div><div class="_card-body"><span>20,00</span></div></div>
				<div class="_card vp"><div class="_card-header"><div><span title="P/VP">P/VP</span></div></div><div class="_card-body"><span>2,00</span></div></div>
				<div class="_card dy"><div class="_card-header"><div><span title="DY">DY</span></div></div><div class="_card-body"><span>4,00%</span></div></div>
				<span class="title">Setor</span><span class="value">Tecnologia</span>
			`))
		case "/fiis/abcd11/":
			_, _ = w.Write([]byte(`
				<p>tipo Fundo de Papel e do segmento Títulos e Valores Mobiliários.</p>
				<div class="_card cotacao"><div class="_card-header"><div><span title="Cotação">ABCD11 Cotação</span></div></div><div class="_card-body"><span class="value">R$ 90,00</span></div></div>
				<div class="_card dy"><div class="_card-header"><div><span title="Dividend Yield">ABCD11 DY (12M)</span></div></div><div class="_card-body"><span>9,50%</span></div></div>
				<div class="_card vp"><div class="_card-header"><div><span title="P/VP">P/VP</span></div></div><div class="_card-body"><span>0,90</span></div></div>
				<div class="cell"><div class="desc"><span class="name">VAL. PATRIMONIAL P/ COTA</span><div class="value"><span>R$ 100,00</span></div></div></div>
			`))
		case "/fiis/etfd11/":
			w.WriteHeader(http.StatusGone)
		case "/etfs/etfd11/":
			_, _ = w.Write([]byte(`
				<div class="_card cotacao"><div class="_card-header"><div><span>Valor atual</span></div></div><div class="_card-body"><div class="etfCurrentQuotation"><span class="value">R$ 110,00</span></div></div></div>
				<div class="_card dy"><div class="_card-header"><div><span title="DY">DY</span></div></div><div class="_card-body"><span>8,50%</span></div></div>
			`))
		case "/fiis/acum11/":
			_, _ = w.Write([]byte(`
				<div class="_card dy"><div class="_card-header"><div><span title="DY">DY</span></div></div><div class="_card-body"><span>0,00%</span></div></div>
			`))
		case "/etfs/acum11/":
			_, _ = w.Write([]byte(`
				<div class="_card dy"><div class="_card-header"><div><span title="DY">DY</span></div></div><div class="_card-body"><span>0,00%</span></div></div>
			`))
		case "/acoes/xxxx3/":
			if i10Mode == "fail" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			_, _ = w.Write([]byte(`
				<div class="_card cotacao"><div class="_card-header"><div><span title="Cotação">Cotação</span></div></div><div class="_card-body"><span class="value">R$ 40,00</span></div></div>
				<div class="_card val"><div class="_card-header"><div><span title="P/L">P/L</span></div></div><div class="_card-body"><span>8,00</span></div></div>
				<div class="_card vp"><div class="_card-header"><div><span title="P/VP">P/VP</span></div></div><div class="_card-body"><span>1,00</span></div></div>
				<div class="_card dy"><div class="_card-header"><div><span title="DY">DY</span></div></div><div class="_card-body"><span>6,00%</span></div></div>
			`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer i10Srv.Close()

	s := NewScraper()
	s.fundamentusBaseURL = fundSrv.URL
	s.investidor10BaseURL = i10Srv.URL

	// Fractional B3 ticker strips 'F' for Fundamentus lookup and preserves original ticker
	fFrac, err := s.GetFundamentals(context.Background(), "PETR4F")
	if err != nil {
		t.Fatalf("unexpected fractional error: %v", err)
	}
	if lastFundamentusPaper != "PETR4" || fFrac.Ticker != "PETR4F" {
		t.Errorf("expected lookup PETR4 and ticker PETR4F, got lookup=%s ticker=%s", lastFundamentusPaper, fFrac.Ticker)
	}

	// BDR fallback to Investidor10 computes EPS, BookValue, Graham, DY and Sector
	fBDR, err := s.GetFundamentals(context.Background(), "ABCD34")
	if err != nil {
		t.Fatalf("unexpected BDR error: %v", err)
	}
	if fBDR.Ticker != "ABCD34" || math.Abs(fBDR.EPS-5.0) > 1e-6 || math.Abs(fBDR.BookValue-50.0) > 1e-6 || math.Abs(fBDR.DividendYield-4.0) > 1e-6 || fBDR.Sector != "Tecnologia" {
		t.Errorf("unexpected BDR fundamentals: %+v", fBDR)
	}
	if fBDR.GrahamValue <= 1e-6 {
		t.Errorf("expected Graham > 0 for BDR, got %f", fBDR.GrahamValue)
	}

	// FII/FI-Infra fallback prefers VAL. PATRIMONIAL P/ COTA and extracts FII sector
	fFII, err := s.GetFundamentals(context.Background(), "ABCD11")
	if err != nil {
		t.Fatalf("unexpected FII error: %v", err)
	}
	if math.Abs(fFII.BookValue-100.0) > 1e-6 || math.Abs(fFII.DividendYield-9.5) > 1e-6 || fFII.Sector != "FII Papel — Recebíveis" {
		t.Errorf("unexpected FII fundamentals: %+v", fFII)
	}

	// ETF BR skips 410 /fiis/ and resolves on /etfs/ (header without title attr)
	fETF, err := s.GetFundamentals(context.Background(), "ETFD11")
	if err != nil {
		t.Fatalf("unexpected ETF error: %v", err)
	}
	if math.Abs(fETF.DividendYield-8.5) > 1e-6 {
		t.Errorf("expected ETF DY 8.5, got %+v", fETF)
	}

	// Accumulation ETF returns fallbackFund when all matching routes lack numeric indicators
	fAcum, err := s.GetFundamentals(context.Background(), "ACUM11")
	if err != nil {
		t.Fatalf("unexpected ACUM11 error: %v", err)
	}
	if math.Abs(fAcum.DividendYield) > 1e-6 {
		t.Errorf("expected ACUM11 DY 0, got %+v", fAcum)
	}

	// Stock BR preserves Fundamentus sector when Investidor10 lacks sector
	fStock, err := s.GetFundamentals(context.Background(), "XXXX3")
	if err != nil {
		t.Fatalf("unexpected XXXX3 error: %v", err)
	}
	if fStock.Sector != "Financeiro" || math.Abs(fStock.EPS-5.0) > 1e-6 || math.Abs(fStock.BookValue-40.0) > 1e-6 {
		t.Errorf("unexpected XXXX3 merged fundamentals: %+v", fStock)
	}

	// When Investidor10 fails but Fundamentus returned HTTP 200, returns Fundamentus result
	i10Mode = "fail"
	fFallback, err := s.GetFundamentals(context.Background(), "XXXX3")
	if err != nil {
		t.Fatalf("unexpected XXXX3 fallback error: %v", err)
	}
	if fFallback.Sector != "Financeiro" || fFallback.Ticker != "XXXX3" {
		t.Errorf("unexpected XXXX3 fallback: %+v", fFallback)
	}

	// Short ticker helper branch
	cats := investidor10CategoriesForB3Ticker("AB")
	if len(cats) != 1 || cats[0] != "acoes" {
		t.Errorf("unexpected categories for short ticker: %v", cats)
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
