package market

import (
	"context"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"golang.org/x/text/encoding/charmap"
)

var (
	fundamentusLpaRe    = regexp.MustCompile(`(?is)<span[^>]*>LPA</span>.*?<td[^>]*><span[^>]*>([^<]+)</span>`)
	fundamentusVpaRe    = regexp.MustCompile(`(?is)<span[^>]*>VPA</span>.*?<td[^>]*><span[^>]*>([^<]+)</span>`)
	fundamentusVpCotaRe = regexp.MustCompile(`(?is)<span[^>]*>VP/Cota</span>.*?<td[^>]*><span[^>]*>([^<]+)</span>`)
	fundamentusDivRe    = regexp.MustCompile(`(?is)<span[^>]*>Div\. Yield</span>.*?<td[^>]*><span[^>]*>([^<]+)</span>`)
	fundamentusSetorRe  = regexp.MustCompile(`(?is)<span[^>]*>Setor</span>.*?<td[^>]*><span[^>]*><a[^>]*>([^<]+)</a>`)
	finvizSectorRe      = regexp.MustCompile(`(?is)f=sec_[^"]*"[^>]*>([^<]+)</a>`)

	finvizEpsRe    = regexp.MustCompile(`(?is)EPS \(ttm\)(?:</a>)?</div></td>.*?<b>(.*?)</b>`)
	finvizBvRe     = regexp.MustCompile(`(?is)Book/sh(?:</a>)?</div></td>.*?<b>(.*?)</b>`)
	finvizDivTtmRe = regexp.MustCompile(`(?is)Dividend TTM(?:</a>)?</div></td>.*?<b>(.*?)</b>`)
	finvizDivEstRe = regexp.MustCompile(`(?is)Dividend Est\.(?:</a>)?</div></td>.*?<b>(.*?)</b>`)
	finvizDivRe    = regexp.MustCompile(`(?is)Dividend %(?:</a>)?</div></td>.*?<b>(.*?)</b>`)
	finvizPctRe    = regexp.MustCompile(`([0-9]+(?:\.[0-9]+)?)\s*%`)
	htmlTagRe      = regexp.MustCompile(`<[^>]+>`)
)

type Fundamentals struct {
	Ticker        string
	EPS           float64
	BookValue     float64
	DividendYield float64
	GrahamValue   float64
	BazinValue    float64
	Sector        string
}

type FundamentalsScraper interface {
	GetFundamentals(ctx context.Context, ticker string) (*Fundamentals, error)
}

type Scraper struct {
	client              *http.Client
	fundamentusBaseURL  string
	finvizBaseURL       string
	investidor10BaseURL string
}

func NewScraper() *Scraper {
	return &Scraper{
		client: &http.Client{
			Timeout: 15 * time.Second,
		},
		fundamentusBaseURL:  "https://www.fundamentus.com.br",
		finvizBaseURL:       "https://finviz.com",
		investidor10BaseURL: "https://investidor10.com.br",
	}
}

func (s *Scraper) GetFundamentals(ctx context.Context, ticker string) (*Fundamentals, error) {
	cleanTicker := CleanTicker(ticker)
	if IsB3Ticker(cleanTicker) {
		lookupTicker := StripB3FractionalSuffix(cleanTicker)
		fund, err := s.ScrapeFundamentus(ctx, lookupTicker)
		if err == nil && hasFundamentalData(fund) {
			fund.Ticker = cleanTicker
			return fund, nil
		}

		i10Fund, i10Err := s.ScrapeInvestidor10Fundamentals(ctx, lookupTicker)
		if i10Err == nil && i10Fund != nil {
			if i10Fund.Sector == "" && fund != nil && fund.Sector != "" {
				i10Fund.Sector = fund.Sector
			}
			i10Fund.Ticker = cleanTicker
			return i10Fund, nil
		}

		if err == nil && fund != nil {
			fund.Ticker = cleanTicker
			return fund, nil
		}
		return nil, err
	}

	fund, err := s.ScrapeFinviz(ctx, cleanTicker)
	if err != nil {
		return nil, err
	}
	fund.Ticker = cleanTicker
	return fund, nil
}

func (s *Scraper) ScrapeFundamentus(ctx context.Context, ticker string) (*Fundamentals, error) {
	url := fmt.Sprintf("%s/detalhes.php?papel=%s", s.fundamentusBaseURL, url.QueryEscape(ticker))
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(charmap.ISO8859_1.NewDecoder().Reader(resp.Body))
	if err != nil {
		return nil, err
	}
	html := string(body)

	eps := parseBrFloat(extractRegex(fundamentusLpaRe, html))
	bv := parseBrFloat(extractRegex(fundamentusVpaRe, html))
	if calculator.FloatIsZero(bv) {
		bv = parseBrFloat(extractRegex(fundamentusVpCotaRe, html))
	}
	dy := parseBrFloat(extractRegex(fundamentusDivRe, html))
	sector := NormalizeSector(extractRegex(fundamentusSetorRe, html))

	return s.calculateFormulas(&Fundamentals{
		EPS:           eps,
		BookValue:     bv,
		DividendYield: dy,
		Sector:        sector,
	}), nil
}

func (s *Scraper) ScrapeFinviz(ctx context.Context, ticker string) (*Fundamentals, error) {
	url := fmt.Sprintf("%s/quote.ashx?t=%s", s.finvizBaseURL, url.QueryEscape(ticker))
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	html := string(body)

	eps := parseUsFloat(stripHTMLTags(extractRegex(finvizEpsRe, html)))
	bv := parseUsFloat(stripHTMLTags(extractRegex(finvizBvRe, html)))
	dy := extractFinvizDividendYield(html)

	return s.calculateFormulas(&Fundamentals{
		EPS:           eps,
		BookValue:     bv,
		DividendYield: dy,
		Sector:        NormalizeSector(extractRegex(finvizSectorRe, html)),
	}), nil
}

func extractRegex(re *regexp.Regexp, text string) string {
	matches := re.FindStringSubmatch(text)
	if len(matches) > 1 {
		return strings.TrimSpace(matches[1])
	}
	return ""
}

func stripHTMLTags(s string) string {
	return strings.TrimSpace(htmlTagRe.ReplaceAllString(s, ""))
}

func extractFinvizDividendYield(html string) float64 {
	patterns := []*regexp.Regexp{finvizDivTtmRe, finvizDivEstRe, finvizDivRe}
	for _, re := range patterns {
		raw := stripHTMLTags(extractRegex(re, html))
		if raw == "" || raw == "-" {
			continue
		}
		if pctMatch := finvizPctRe.FindStringSubmatch(raw); len(pctMatch) > 1 {
			if dy := parseUsFloat(pctMatch[1]); dy > calculator.FinancialEpsilon {
				return dy
			}
		}
	}
	return 0
}

func hasFundamentalData(f *Fundamentals) bool {
	return f != nil && (math.Abs(f.EPS) > calculator.FinancialEpsilon || f.BookValue > calculator.FinancialEpsilon || f.DividendYield > calculator.FinancialEpsilon)
}

func parseBrFloat(val string) float64 {
	val = strings.ReplaceAll(val, "R$", "")
	val = strings.ReplaceAll(val, "$", "")
	val = strings.ReplaceAll(val, "\u00a0", "")
	val = strings.ReplaceAll(val, " ", "")
	val = strings.ReplaceAll(val, "%", "")
	val = strings.ReplaceAll(val, ".", "")
	val = strings.ReplaceAll(val, ",", ".")
	f, _ := strconv.ParseFloat(val, 64)
	return f
}

func parseUsFloat(val string) float64 {
	val = strings.ReplaceAll(val, "%", "")
	val = strings.ReplaceAll(val, ",", "")
	if val == "-" {
		return 0
	}
	f, _ := strconv.ParseFloat(val, 64)
	return f
}

// calculateFormulas applies Graham and Bazin formulas
func (s *Scraper) calculateFormulas(fund *Fundamentals) *Fundamentals {
	// Graham: sqrt(22.5 * EPS * VPA)
	if fund.EPS > 0 && fund.BookValue > 0 {
		fund.GrahamValue = math.Sqrt(22.5 * fund.EPS * fund.BookValue)
	} else {
		fund.GrahamValue = 0 // Invalid for negative earnings
	}

	// Bazin: Average Dividend / 0.06
	// The DivYield scraped is in %, e.g., 7.1 meaning 7.1%
	// If we have DivYield and we can estimate the absolute dividend paid:
	// Wait, Fundamentus and Finviz give Dividend Yield (%).
	// Yield = (Div / Price). We don't have Price here immediately unless we fetch it.
	// Actually, Bazin's Ceiling Price is usually calculated based on the historical absolute dividend.
	// We can leave BazinValue as 0 or calculate it in the service if we know the price.
	return fund
}
