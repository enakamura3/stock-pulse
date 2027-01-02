package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/market"
)

// investidor10Fetcher define a porta de comunicação externa usada pelo fluxo de importação do Investidor10.
type investidor10Fetcher interface {
	FetchEntries(ctx context.Context, walletID, hash string) ([]i10Entry, error)
	FetchYahooSplits(ctx context.Context, ticker string, period1, period2 int64) ([]yahooSplitEvent, error)
}

// Investidor10Client encapsula as chamadas HTTP externas (Investidor10 e eventos de split do Yahoo Finance)
// com proteção anti-SSRF de redirecionamento e limites de leitura.
type Investidor10Client struct {
	i10BaseURL   string
	yahooBaseURL string
	httpClient   *http.Client
}

// NewInvestidor10Client cria um cliente HTTP padrão para importação do Investidor10.
func NewInvestidor10Client() *Investidor10Client {
	return &Investidor10Client{}
}

func (c *Investidor10Client) getInvestidor10BaseURL() string {
	if c.i10BaseURL != "" {
		return strings.TrimRight(c.i10BaseURL, "/")
	}
	return defaultI10BaseURL
}

func (c *Investidor10Client) getYahooBaseURL() string {
	if c.yahooBaseURL != "" {
		return strings.TrimRight(c.yahooBaseURL, "/")
	}
	return defaultYahooBaseURL
}

func (c *Investidor10Client) newExternalHTTPClient(jar http.CookieJar, baseURL string) *http.Client {
	allowedScheme := ""
	allowedHost := ""
	if parsed, err := url.Parse(baseURL); err == nil {
		allowedScheme = parsed.Scheme
		allowedHost = parsed.Host
	}

	client := &http.Client{
		Jar:     jar,
		Timeout: 20 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 || !strings.EqualFold(req.URL.Scheme, allowedScheme) || !strings.EqualFold(req.URL.Host, allowedHost) {
				return errors.New("redirecionamento externo bloqueado")
			}
			return nil
		},
	}
	if c.httpClient != nil {
		client.Transport = c.httpClient.Transport
		if c.httpClient.Timeout > 0 {
			client.Timeout = c.httpClient.Timeout
		}
	}
	return client
}

func newI10Request(ctx context.Context, targetURL, referer string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", i10DefaultUserAgent)
	if referer != "" {
		req.Header.Set("Referer", referer)
		req.Header.Set("Accept", "application/json")
	}
	return req, nil
}

// FetchEntries carrega os lançamentos paginados de todos os grupos da carteira pública do Investidor10.
func (c *Investidor10Client) FetchEntries(ctx context.Context, walletID, hash string) ([]i10Entry, error) {
	baseURL := c.getInvestidor10BaseURL()
	jar, _ := cookiejar.New(nil)
	client := c.newExternalHTTPClient(jar, baseURL)

	initURL := fmt.Sprintf("%s/wallet/public/%s/entries?h=%s", baseURL, walletID, url.QueryEscape(hash))
	initReq, err := newI10Request(ctx, initURL, "")
	if err != nil {
		return nil, fmt.Errorf("erro ao preparar consulta ao Investidor10: %w", err)
	}

	initResp, err := client.Do(initReq)
	if err != nil {
		return nil, fmt.Errorf("erro ao acessar o link do Investidor10")
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(initResp.Body, i10MaxResponseBytes))
	initResp.Body.Close()
	if initResp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("não foi possível acessar o link do Investidor10 (status %d)", initResp.StatusCode)
	}

	var allEntries []i10Entry
	succeededGroups := 0
	var firstErr error

	// Descobre dinamicamente os grupos disponíveis (1..6) sem depender de IDs fixos por categoria.
	// Cada lançamento é classificado posteriormente pelo seu próprio campo type_investment.
	for group := 1; group <= i10MaxEntryGroups; group++ {
		seenIDs := make(map[int64]bool)
		start := 0
		groupSucceeded := false

		for pageIdx := 0; pageIdx < i10MaxPages; pageIdx++ {
			pageURL := fmt.Sprintf(
				"%s/wallet/api/proxy/wallet-app/entries/%s/%d?length=%d&start=%d&orderBy=date&raw=1",
				baseURL, walletID, group, i10PageSize, start,
			)
			pageReq, _ := newI10Request(ctx, pageURL, initURL)
			pageResp, err := client.Do(pageReq)
			if err != nil {
				errMsg := fmt.Errorf("erro ao buscar página de lançamentos no Investidor10")
				if start == 0 && !groupSucceeded {
					if firstErr == nil {
						firstErr = errMsg
					}
					break
				}
				return nil, errMsg
			}
			if pageResp.StatusCode != http.StatusOK {
				pageResp.Body.Close()
				errMsg := fmt.Errorf("falha ao consultar lançamentos do Investidor10 (status %d)", pageResp.StatusCode)
				if start == 0 && !groupSucceeded {
					if firstErr == nil {
						firstErr = errMsg
					}
					break
				}
				return nil, errMsg
			}

			var page i10EntriesPage
			decodeErr := json.NewDecoder(io.LimitReader(pageResp.Body, i10MaxResponseBytes)).Decode(&page)
			pageResp.Body.Close()
			if decodeErr != nil {
				errMsg := fmt.Errorf("resposta inesperada ao ler lançamentos do Investidor10 (%T)", decodeErr)
				if start == 0 && !groupSucceeded {
					if firstErr == nil {
						firstErr = errMsg
					}
					break
				}
				return nil, errMsg
			}

			groupSucceeded = true
			if len(page.Data) == 0 {
				break
			}

			for _, entry := range page.Data {
				if entry.ID > 0 {
					if seenIDs[entry.ID] {
						continue
					}
					seenIDs[entry.ID] = true
				}
				allEntries = append(allEntries, entry)
			}

			start += len(page.Data)
			if page.Total > 0 && start >= page.Total {
				break
			}
		}

		if groupSucceeded {
			succeededGroups++
		}
	}

	if succeededGroups == 0 && firstErr != nil {
		return nil, firstErr
	}

	return allEntries, nil
}

// FetchYahooSplits consulta eventos de desdobramento/grupamento no Yahoo Finance para reconstrução de histórico.
func (c *Investidor10Client) FetchYahooSplits(ctx context.Context, ticker string, period1, period2 int64) ([]yahooSplitEvent, error) {
	baseURL := c.getYahooBaseURL()
	client := c.newExternalHTTPClient(nil, baseURL)
	apiURL := fmt.Sprintf(
		"%s/v8/finance/chart/%s?interval=1d&period1=%d&period2=%d&events=splits",
		baseURL, url.PathEscape(market.ToYahooSymbol(ticker)), period1, period2,
	)

	req, err := newI10Request(ctx, apiURL, "")
	if err != nil {
		return nil, err
	}

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("yahoo splits retornou status %d", resp.StatusCode)
	}

	var parsed yahooSplitsChartResp
	if err := json.NewDecoder(io.LimitReader(resp.Body, i10MaxResponseBytes)).Decode(&parsed); err != nil {
		return nil, err
	}

	var events []yahooSplitEvent
	for _, res := range parsed.Chart.Result {
		for _, sp := range res.Events.Splits {
			if sp.Numerator <= 1e-6 || sp.Denominator <= 1e-6 {
				continue
			}
			ratio := sp.Numerator / sp.Denominator
			if math.Abs(ratio-1.0) <= 1e-4 {
				continue
			}
			t := time.Unix(sp.Date, 0).UTC()
			events = append(events, yahooSplitEvent{
				Date:        time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC),
				Numerator:   sp.Numerator,
				Denominator: sp.Denominator,
			})
		}
	}

	sort.Slice(events, func(i, j int) bool {
		return events[i].Date.Before(events[j].Date)
	})

	return events, nil
}
