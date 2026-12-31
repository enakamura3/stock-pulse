package dividend

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/PuerkitoBio/goquery"
	"github.com/onigiri/stock-pulse/backend/internal/asset"
)

// StockAnalysisRawDividend contém os dados crus da tabela HTML do StockAnalysis.
type StockAnalysisRawDividend struct {
	ExDivDate  string // "Jan 2, 2006" (formato US)
	Amount     string // "$1.25" ou "1.25 BRL"
	RecordDate string // "Jan 5, 2006", "-", "n/a", ou ""
	PayDate    string // "Feb 1, 2006"
}

type StockAnalysisClient struct {
	httpClient *http.Client
}

func NewStockAnalysisClient() *StockAnalysisClient {
	return &StockAnalysisClient{
		httpClient: &http.Client{Timeout: 15 * time.Second},
	}
}

// FetchDividends busca a tabela de dividendos do StockAnalysis para ativos americanos (STOCK_US e ETF_US).
func (c *StockAnalysisClient) FetchDividends(ctx context.Context, ticker string, assetType string) ([]StockAnalysisRawDividend, error) {
	cleanTicker := strings.ToLower(asset.CleanTicker(ticker))
	basePath := "stocks"
	if strings.HasPrefix(strings.ToUpper(assetType), "ETF") {
		basePath = "etf"
	}

	urlStr := fmt.Sprintf("https://stockanalysis.com/%s/%s/dividend/", basePath, url.PathEscape(cleanTicker))
	raw, status, err := c.fetchDividendsFromURL(ctx, urlStr, ticker)
	if err != nil && status == http.StatusNotFound && strings.Contains(cleanTicker, "-") {
		dotTicker := strings.ReplaceAll(cleanTicker, "-", ".")
		fallbackURL := fmt.Sprintf("https://stockanalysis.com/%s/%s/dividend/", basePath, url.PathEscape(dotTicker))
		raw, _, err = c.fetchDividendsFromURL(ctx, fallbackURL, ticker)
	}
	return raw, err
}

func (c *StockAnalysisClient) fetchDividendsFromURL(ctx context.Context, urlStr, ticker string) ([]StockAnalysisRawDividend, int, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", urlStr, nil)
	if err != nil {
		return nil, 0, err
	}

	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
	req.Header.Set("Accept", "text/html")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, resp.StatusCode, fmt.Errorf("stockanalysis retornou status %d para o ativo %s", resp.StatusCode, ticker)
	}

	doc, err := goquery.NewDocumentFromReader(resp.Body)
	if err != nil {
		return nil, resp.StatusCode, err
	}

	var rawDividends []StockAnalysisRawDividend

	doc.Find("table tbody tr").Each(func(i int, sel *goquery.Selection) {
		tds := sel.Find("td")
		if tds.Length() < 4 {
			return
		}

		exDivDate := strings.TrimSpace(tds.Eq(0).Text())
		amount := strings.TrimSpace(tds.Eq(1).Text())
		recordDate := strings.TrimSpace(tds.Eq(2).Text())
		payDate := strings.TrimSpace(tds.Eq(3).Text())

		rawDividends = append(rawDividends, StockAnalysisRawDividend{
			ExDivDate:  exDivDate,
			Amount:     amount,
			RecordDate: recordDate,
			PayDate:    payDate,
		})
	})

	return rawDividends, resp.StatusCode, nil
}
