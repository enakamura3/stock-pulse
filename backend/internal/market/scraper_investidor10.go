package market

import (
	"context"
	"math"
	"strings"

	"github.com/PuerkitoBio/goquery"
	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/calculator"
)

func investidor10CategoriesForB3Ticker(ticker string) []string {
	suffix, ok := asset.B3NumericSuffix(ticker)
	if !ok {
		return []string{"acoes"}
	}
	switch {
	case suffix >= 31 && suffix <= 39:
		return []string{"bdrs"}
	case suffix == 11:
		return []string{"fiis", "etfs", "acoes"}
	default:
		return []string{"acoes"}
	}
}

func (s *Scraper) parseInvestidor10Fundamentals(html, category string) *Fundamentals {
	doc, _ := goquery.NewDocumentFromReader(strings.NewReader(html))

	var price, pe, pvp, dy, vpCota float64
	doc.Find("div._card").Each(func(_ int, card *goquery.Selection) {
		header := card.Find("._card-header span").First()
		title, _ := header.Attr("title")
		if strings.TrimSpace(title) == "" {
			title = header.Text()
		}
		upperTitle := strings.ToUpper(strings.TrimSpace(title))

		valText := strings.TrimSpace(card.Find("._card-body span.value").First().Text())
		if valText == "" {
			valText = strings.TrimSpace(card.Find("._card-body span").First().Text())
		}

		switch {
		case strings.Contains(upperTitle, "COTAÇÃO") || upperTitle == "VALOR ATUAL":
			price = parseBrFloat(valText)
		case upperTitle == "P/L":
			pe = parseBrFloat(valText)
		case upperTitle == "P/VP":
			pvp = parseBrFloat(valText)
		case upperTitle == "DY" || strings.Contains(upperTitle, "DIVIDEND YIELD"):
			dy = parseBrFloat(valText)
		}
	})

	doc.Find("div.cell").Each(func(_ int, cell *goquery.Selection) {
		name := strings.ToUpper(cell.Find("span.name").First().Text())
		if strings.Contains(name, "PATRIMONIAL P/ COTA") {
			vpCota = parseBrFloat(cell.Find("div.value span").First().Text())
		}
	})

	var bookValue, eps float64
	if vpCota > calculator.FinancialEpsilon {
		bookValue = vpCota
	} else if price > calculator.FinancialEpsilon && pvp > calculator.FinancialEpsilon {
		bookValue = price / pvp
	}
	if price > calculator.FinancialEpsilon && math.Abs(pe) > calculator.FinancialEpsilon {
		eps = price / pe
	}

	var sector string
	if category == "fiis" {
		sector = ExtractInvestidor10FIISector(html)
	} else {
		sector = NormalizeSector(extractRegex(investidor10SetorRe, html))
	}

	return s.calculateFormulas(&Fundamentals{
		EPS:           eps,
		BookValue:     bookValue,
		DividendYield: dy,
		Sector:        sector,
	})
}

// ScrapeInvestidor10Fundamentals consulta indicadores fundamentalistas no Investidor10
// como fallback para BDRs, FI-Infras/FIIs ausentes no Fundamentus e ETFs da B3.
func (s *Scraper) ScrapeInvestidor10Fundamentals(ctx context.Context, ticker string) (*Fundamentals, error) {
	var fallbackFund *Fundamentals
	var lastErr error

	for _, cat := range investidor10CategoriesForB3Ticker(ticker) {
		body, err := s.fetchInvestidor10Page(ctx, cat, ticker)
		if err != nil {
			lastErr = err
			continue
		}
		fund := s.parseInvestidor10Fundamentals(body, cat)
		if hasFundamentalData(fund) {
			return fund, nil
		}
		if fallbackFund == nil {
			fallbackFund = fund
		}
	}

	if fallbackFund != nil {
		return fallbackFund, nil
	}
	return nil, lastErr
}
