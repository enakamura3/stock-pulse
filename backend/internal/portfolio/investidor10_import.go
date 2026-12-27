package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/bits"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

const (
	defaultI10BaseURL   = "https://investidor10.com.br"
	defaultYahooBaseURL = "https://query1.finance.yahoo.com"
	i10PageSize         = 500
	i10MaxPages         = 50
	i10MaxEntryGroups   = 6
	i10SampleMaxItems   = 50
	i10MaxResponseBytes = 10 << 20 // 10 MB
	i10MaxSplitEvents   = 10
	i10DefaultUserAgent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

var (
	i10PathRegex = regexp.MustCompile(`^/wallet/(?:[a-z]{2}/)?public/([0-9]+)(?:/[a-z-]+)?/?$`)
	i10HashRegex = regexp.MustCompile(`^[a-fA-F0-9]{16,128}$`)
)

// Investidor10ImportRequest define o payload para pré-visualização e importação via link restrito.
type Investidor10ImportRequest struct {
	URL         string `json:"url"`
	UseAdjusted *bool  `json:"use_adjusted,omitempty"`
}

// Investidor10PreviewItem representa um lançamento normalizado na pré-visualização.
type Investidor10PreviewItem struct {
	Date        string  `json:"date"`
	Ticker      string  `json:"ticker"`
	AssetType   string  `json:"asset_type,omitempty"`
	Type        string  `json:"type"`
	Source      string  `json:"source,omitempty"`
	Quantity    float64 `json:"quantity"`
	UnitPrice   float64 `json:"unit_price"`
	Currency    string  `json:"currency"`
	IsDuplicate bool    `json:"is_duplicate"`
}

// Investidor10PreviewResult resume o que será importado antes da confirmação do usuário.
type Investidor10PreviewResult struct {
	TotalFetched        int                       `json:"total_fetched"`
	NewCount            int                       `json:"new_count"`
	RVNewCount          int                       `json:"rv_new_count,omitempty"`
	FINewCount          int                       `json:"fi_new_count,omitempty"`
	TreasuryNewCount    int                       `json:"treasury_new_count,omitempty"`
	SkippedCount        int                       `json:"skipped_count"`
	ErrorCount          int                       `json:"error_count"`
	ReconstructedSplits int                       `json:"reconstructed_splits,omitempty"`
	ByCategory          map[string]int            `json:"by_category"`
	ByCurrency          map[string]int            `json:"by_currency"`
	Errors              []string                  `json:"errors"`
	Warnings            []string                  `json:"warnings,omitempty"`
	Sample              []Investidor10PreviewItem `json:"sample"`
}

type flexFloat float64

func (f *flexFloat) UnmarshalJSON(data []byte) error {
	s := strings.TrimSpace(string(data))
	if s == "" || s == "null" {
		*f = 0
		return nil
	}
	if strings.HasPrefix(s, `"`) {
		var str string
		_ = json.Unmarshal(data, &str)
		s = strings.TrimSpace(strings.ReplaceAll(str, ",", "."))
		if s == "" {
			*f = 0
			return nil
		}
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return err
	}
	*f = flexFloat(v)
	return nil
}

type i10QtyEvent struct {
	From flexFloat `json:"from"`
	To   flexFloat `json:"to"`
}

type i10QtyField float64

func (q *i10QtyField) UnmarshalJSON(data []byte) error {
	s := strings.TrimSpace(string(data))
	if strings.HasPrefix(s, `"`) {
		var str string
		if err := json.Unmarshal(data, &str); err == nil {
			if strings.HasPrefix(strings.ToLower(strings.TrimSpace(str)), "de ") {
				*q = 0
				return nil
			}
		}
	}
	var f flexFloat
	if err := f.UnmarshalJSON(data); err != nil {
		return err
	}
	*q = i10QtyField(f)
	return nil
}

type i10Entry struct {
	ID               int64        `json:"id"`
	TypeInvestment   string       `json:"type_investment"`
	Ticker           string       `json:"ticker"`
	Date             string       `json:"date"`
	DueDate          string       `json:"due_date,omitempty"`
	Type             string       `json:"type"`
	Source           string       `json:"source"`
	Currency         string       `json:"currency"`
	Qty              i10QtyField  `json:"qty"`
	QtyEvent         *i10QtyEvent `json:"qty_event,omitempty"`
	QtyAdjusted      flexFloat    `json:"qty_adjusted"`
	PriceRaw         flexFloat    `json:"price_raw"`
	PriceAdjustedRaw flexFloat    `json:"price_adjusted_raw"`
	TotalRaw         flexFloat    `json:"total_raw,omitempty"`
}

type i10EntriesPage struct {
	Data  []i10Entry `json:"data"`
	Total int        `json:"total"`
}

type parsedI10Entry struct {
	ticker      string
	assetType   string
	currency    string
	hasCurrency bool
	txType      string
	source      string
	execTime    time.Time
	rawQty      float64
	rawPrice    float64
	adjQty      float64
	adjPrice    float64
}

type yahooSplitEvent struct {
	Date        time.Time
	Numerator   float64
	Denominator float64
}

type yahooSplitsChartResp struct {
	Chart struct {
		Result []struct {
			Events struct {
				Splits map[string]struct {
					Date        int64   `json:"date"`
					Numerator   float64 `json:"numerator"`
					Denominator float64 `json:"denominator"`
				} `json:"splits"`
			} `json:"events"`
		} `json:"result"`
	} `json:"chart"`
}

type mappedI10Entry struct {
	tx          *Transaction
	source      string
	isDuplicate bool
}

func (s *Service) getInvestidor10BaseURL() string {
	if s.i10BaseURL != "" {
		return strings.TrimRight(s.i10BaseURL, "/")
	}
	return defaultI10BaseURL
}

func (s *Service) getYahooBaseURL() string {
	if s.yahooBaseURL != "" {
		return strings.TrimRight(s.yahooBaseURL, "/")
	}
	return defaultYahooBaseURL
}

func (s *Service) newExternalHTTPClient(jar http.CookieJar, baseURL string) *http.Client {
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
	if s.i10HTTPClient != nil {
		client.Transport = s.i10HTTPClient.Transport
		if s.i10HTTPClient.Timeout > 0 {
			client.Timeout = s.i10HTTPClient.Timeout
		}
	}
	return client
}

// parseInvestidor10PublicURL valida estritamente a URL (anti-SSRF) e extrai ID e hash da carteira.
func parseInvestidor10PublicURL(rawURL string) (string, string, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return "", "", fmt.Errorf("informe o link restrito da carteira do Investidor10")
	}

	u, err := url.Parse(trimmed)
	if err != nil || u.Scheme != "https" || !strings.EqualFold(u.Host, "investidor10.com.br") || u.User != nil {
		return "", "", fmt.Errorf("URL inválida: utilize um link https://investidor10.com.br/wallet/public/...")
	}

	matches := i10PathRegex.FindStringSubmatch(u.Path)
	if len(matches) < 2 {
		return "", "", fmt.Errorf("caminho inválido: utilize o link público da carteira no Investidor10")
	}

	hash := strings.TrimSpace(u.Query().Get("h"))
	if !i10HashRegex.MatchString(hash) {
		return "", "", fmt.Errorf("link incompleto: o parâmetro de acesso 'h' é obrigatório")
	}

	return matches[1], hash, nil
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

func (s *Service) fetchInvestidor10Entries(ctx context.Context, walletID, hash string) ([]i10Entry, error) {
	baseURL := s.getInvestidor10BaseURL()
	jar, _ := cookiejar.New(nil)
	client := s.newExternalHTTPClient(jar, baseURL)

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

func (s *Service) fetchYahooSplits(ctx context.Context, ticker string, period1, period2 int64) ([]yahooSplitEvent, error) {
	baseURL := s.getYahooBaseURL()
	client := s.newExternalHTTPClient(nil, baseURL)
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

func matchesSplitSubset(entries []parsedI10Entry, subset []yahooSplitEvent) bool {
	for _, e := range entries {
		factor := 1.0
		for _, sp := range subset {
			if sp.Date.After(e.execTime) {
				factor *= sp.Numerator / sp.Denominator
			}
		}
		expectedAdj := e.rawQty * factor
		tol := 1e-3 * math.Max(1.0, e.adjQty)
		matchesLinear := math.Abs(expectedAdj-e.adjQty) <= tol
		matchesFloored := factor < 1.0 && math.Abs(math.Floor(expectedAdj+1e-6)-e.adjQty) < 1e-4
		if !matchesLinear && !matchesFloored {
			return false
		}
	}
	return true
}

func matchYahooSplitsToEntries(entries []parsedI10Entry, splits []yahooSplitEvent) ([]yahooSplitEvent, bool) {
	minDate := entries[0].execTime
	for _, e := range entries[1:] {
		if e.execTime.Before(minDate) {
			minDate = e.execTime
		}
	}

	var candidates []yahooSplitEvent
	for _, sp := range splits {
		if sp.Date.After(minDate) {
			candidates = append(candidates, sp)
		}
	}
	if len(candidates) > i10MaxSplitEvents {
		candidates = candidates[len(candidates)-i10MaxSplitEvents:]
	}
	if len(candidates) == 0 {
		return nil, false
	}

	bestMask := 0
	bestCount := len(candidates) + 1
	totalMasks := 1 << len(candidates)

	for mask := 1; mask < totalMasks; mask++ {
		count := bits.OnesCount(uint(mask))
		if count >= bestCount {
			continue
		}
		subset := make([]yahooSplitEvent, 0, count)
		for idx, c := range candidates {
			if (mask & (1 << idx)) != 0 {
				subset = append(subset, c)
			}
		}
		if matchesSplitSubset(entries, subset) {
			bestMask = mask
			bestCount = count
		}
	}

	if bestMask == 0 {
		return nil, false
	}

	matched := make([]yahooSplitEvent, 0, bestCount)
	for idx, c := range candidates {
		if (bestMask & (1 << idx)) != 0 {
			matched = append(matched, c)
		}
	}
	return matched, true
}

func mapInvestidor10AssetType(typeInv string) string {
	switch strings.ToLower(strings.TrimSpace(typeInv)) {
	case "ações", "acoes":
		return "STOCK_BR"
	case "fiis":
		return "FII"
	case "fiagros":
		return "FIAGRO"
	case "etfs":
		return "ETF_BR"
	case "etfs intern.":
		return "ETF_US"
	case "stocks", "reits":
		return "STOCK_US"
	case "bdrs":
		return "BDR"
	case "criptos", "criptomoedas":
		return "CRYPTO"
	default:
		return ""
	}
}

func mapInvestidor10TxType(rawType, rawSource string) (string, bool) {
	t := strings.ToLower(strings.TrimSpace(rawType))
	src := strings.ToUpper(strings.TrimSpace(rawSource))

	if t == "desdobramento" {
		return "SPLIT", true
	}
	if t == "grupamento" {
		return "REVERSE_SPLIT", true
	}
	if strings.Contains(src, "BÔNUS") || strings.Contains(src, "BONUS") {
		return "BONUS", true
	}
	if strings.Contains(src, "CONVERS") {
		if t == "venda" {
			return "CONVERSION_OUT", true
		}
		return "CONVERSION_IN", true
	}
	if t == "compra" {
		return "BUY", true
	}
	if t == "venda" {
		return "SELL", true
	}
	return "", false
}

func i10TxSortRank(txType string) int {
	switch txType {
	case "SPLIT", "REVERSE_SPLIT":
		return 0
	case "SELL", "CONVERSION_OUT":
		return 2
	default:
		return 1
	}
}

func parseInvestidor10Entries(entries []i10Entry) ([]parsedI10Entry, []string) {
	var parsed []parsedI10Entry
	errs := []string{}

	for idx, entry := range entries {
		rowNum := idx + 1
		ticker := market.CleanTicker(entry.Ticker)
		if ticker == "" {
			errs = append(errs, fmt.Sprintf("Lançamento %d: ticker ausente", rowNum))
			continue
		}

		txType, ok := mapInvestidor10TxType(entry.Type, entry.Source)
		if !ok {
			errs = append(errs, fmt.Sprintf("Lançamento %d (%s): tipo '%s' não suportado", rowNum, ticker, entry.Type))
			continue
		}

		dateStr := strings.TrimSpace(entry.Date)
		execTime, err := time.Parse("02/01/2006", dateStr)
		if err != nil {
			execTime, err = time.Parse("2006-01-02", dateStr)
			if err != nil {
				errs = append(errs, fmt.Sprintf("Lançamento %d (%s): data '%s' inválida", rowNum, ticker, dateStr))
				continue
			}
		}

		rawQty := float64(entry.Qty)
		rawPrice := float64(entry.PriceRaw)
		isExplicitSplit := txType == "SPLIT" || txType == "REVERSE_SPLIT"
		if isExplicitSplit {
			if entry.QtyEvent != nil && float64(entry.QtyEvent.From) > 1e-6 && float64(entry.QtyEvent.To) > 1e-6 {
				if txType == "SPLIT" {
					rawQty = float64(entry.QtyEvent.To) / float64(entry.QtyEvent.From)
				} else {
					rawQty = float64(entry.QtyEvent.From) / float64(entry.QtyEvent.To)
				}
			}
			rawPrice = 0
		}
		adjQty := rawQty
		adjPrice := rawPrice
		if !isExplicitSplit {
			if float64(entry.QtyAdjusted) > 1e-6 {
				adjQty = float64(entry.QtyAdjusted)
			}
			if float64(entry.PriceAdjustedRaw) > 1e-6 {
				adjPrice = float64(entry.PriceAdjustedRaw)
			}
		}

		if rawQty <= 1e-6 {
			errs = append(errs, fmt.Sprintf("Lançamento %d (%s): quantidade inválida", rowNum, ticker))
			continue
		}
		if rawPrice < -1e-6 || (rawPrice <= 1e-6 && txType != "BONUS" && txType != "CONVERSION_OUT" && !isExplicitSplit) {
			errs = append(errs, fmt.Sprintf("Lançamento %d (%s): preço inválido", rowNum, ticker))
			continue
		}

		hasCurrency := strings.TrimSpace(entry.Currency) != ""
		currency := "BRL"
		if strings.Contains(strings.ToUpper(entry.Currency), "US") {
			currency = "USD"
		}

		parsed = append(parsed, parsedI10Entry{
			ticker:      ticker,
			assetType:   mapInvestidor10AssetType(entry.TypeInvestment),
			currency:    currency,
			hasCurrency: hasCurrency,
			txType:      txType,
			source:      strings.TrimSpace(entry.Source),
			execTime:    execTime.UTC(),
			rawQty:      rawQty,
			rawPrice:    rawPrice,
			adjQty:      adjQty,
			adjPrice:    adjPrice,
		})
	}

	return parsed, errs
}

func hasAdjustedEntriesWithoutSplit(ticker string, tEntries []parsedI10Entry, existingTxs []Transaction) bool {
	for _, existing := range existingTxs {
		if market.CleanTicker(existing.Ticker) == ticker && (existing.Type == "SPLIT" || existing.Type == "REVERSE_SPLIT") {
			return false
		}
	}
	for _, e := range tEntries {
		if math.Abs(e.adjQty-e.rawQty) <= 1e-4 {
			continue
		}
		dateKey := e.execTime.Format("2006-01-02")
		for _, existing := range existingTxs {
			if market.CleanTicker(existing.Ticker) == ticker &&
				existing.Type == e.txType &&
				existing.ExecutedAt.Format("2006-01-02") == dateKey &&
				math.Abs(existing.Quantity-e.adjQty) < 1e-6 &&
				math.Abs(existing.UnitPrice-e.adjPrice) < 1e-6 {
				return true
			}
		}
	}
	return false
}

func (s *Service) mapAndClassifyInvestidor10Entries(
	ctx context.Context,
	portfolioID string,
	entries []i10Entry,
	existingTxs []Transaction,
	useAdjusted bool,
) ([]mappedI10Entry, int, []string, []string) {
	parsed, errs := parseInvestidor10Entries(entries)

	var tickerOrder []string
	byTicker := make(map[string][]parsedI10Entry)
	for _, p := range parsed {
		if _, seen := byTicker[p.ticker]; !seen {
			tickerOrder = append(tickerOrder, p.ticker)
		}
		byTicker[p.ticker] = append(byTicker[p.ticker], p)
	}

	var mapped []mappedI10Entry
	var warnings []string
	reconstructedSplits := 0

	for _, ticker := range tickerOrder {
		tEntries := byTicker[ticker]
		var tTrades []parsedI10Entry
		var tExplicitSplits []parsedI10Entry
		for _, e := range tEntries {
			if e.txType == "SPLIT" || e.txType == "REVERSE_SPLIT" {
				tExplicitSplits = append(tExplicitSplits, e)
			} else {
				tTrades = append(tTrades, e)
			}
		}

		useRawWithSplits := !useAdjusted
		var synthSplits []yahooSplitEvent

		if useAdjusted {
			if len(tExplicitSplits) > 0 {
				// Investidor10 já enviou os eventos explícitos de desdobramento/grupamento:
				// usa os lançamentos originais e os eventos do próprio Investidor10 sem chamar o Yahoo Finance.
				useRawWithSplits = true
			} else {
				hasSplitDiff := false
				minDate := tTrades[0].execTime
				for _, e := range tTrades {
					if math.Abs(e.adjQty-e.rawQty) > 1e-4 {
						hasSplitDiff = true
					}
					if e.execTime.Before(minDate) {
						minDate = e.execTime
					}
				}

				if !hasSplitDiff {
					useRawWithSplits = true
				} else if hasAdjustedEntriesWithoutSplit(ticker, tTrades, existingTxs) {
					warnings = append(warnings, fmt.Sprintf("Aviso (%s): lançamentos ajustados já existentes detectados; mantendo modo ajustado para evitar duplicidade", ticker))
				} else {
					p1 := minDate.AddDate(0, 0, -5).Unix()
					p2 := time.Now().UTC().AddDate(0, 0, 2).Unix()
					if yahooSplits, err := s.fetchYahooSplits(ctx, ticker, p1, p2); err == nil {
						if matched, ok := matchYahooSplitsToEntries(tTrades, yahooSplits); ok {
							useRawWithSplits = true
							synthSplits = matched
						}
					}
					if !useRawWithSplits {
						warnings = append(warnings, fmt.Sprintf("Aviso (%s): não foi possível reconstruir desdobramentos via Yahoo Finance; usando quantidades/preços ajustados", ticker))
					}
				}
			}
		}

		for _, e := range tTrades {
			qty := e.adjQty
			price := e.adjPrice
			if useRawWithSplits {
				qty = e.rawQty
				price = e.rawPrice
			}
			mapped = append(mapped, mappedI10Entry{
				tx: &Transaction{
					PortfolioID: portfolioID,
					Ticker:      e.ticker,
					AssetType:   e.assetType,
					Currency:    e.currency,
					Type:        e.txType,
					Quantity:    qty,
					UnitPrice:   price,
					ExecutedAt:  e.execTime,
				},
				source: e.source,
			})
		}

		if useAdjusted {
			for _, sp := range tExplicitSplits {
				currency := sp.currency
				if !sp.hasCurrency && len(tTrades) > 0 {
					currency = tTrades[0].currency
				}
				mapped = append(mapped, mappedI10Entry{
					tx: &Transaction{
						PortfolioID: portfolioID,
						Ticker:      sp.ticker,
						AssetType:   sp.assetType,
						Currency:    currency,
						Type:        sp.txType,
						Quantity:    sp.rawQty,
						UnitPrice:   0,
						ExecutedAt:  sp.execTime,
					},
					source: sp.source,
				})
			}
		}

		for _, sp := range synthSplits {
			splitType := "SPLIT"
			splitFactor := sp.Numerator / sp.Denominator
			if splitFactor < 1.0 {
				splitType = "REVERSE_SPLIT"
				splitFactor = sp.Denominator / sp.Numerator
			}
			mapped = append(mapped, mappedI10Entry{
				tx: &Transaction{
					PortfolioID: portfolioID,
					Ticker:      ticker,
					AssetType:   tEntries[0].assetType,
					Currency:    tEntries[0].currency,
					Type:        splitType,
					Quantity:    splitFactor,
					UnitPrice:   0,
					ExecutedAt:  sp.Date,
				},
				source: "AUTO_SPLIT",
			})
			reconstructedSplits++
		}
	}

	sort.SliceStable(mapped, func(i, j int) bool {
		if mapped[i].tx.ExecutedAt.Equal(mapped[j].tx.ExecutedAt) {
			return i10TxSortRank(mapped[i].tx.Type) < i10TxSortRank(mapped[j].tx.Type)
		}
		return mapped[i].tx.ExecutedAt.Before(mapped[j].tx.ExecutedAt)
	})

	usedExisting := make([]bool, len(existingTxs))
	for i := range mapped {
		tx := mapped[i].tx
		txDateKey := tx.ExecutedAt.Format("2006-01-02")
		for j, existing := range existingTxs {
			if usedExisting[j] {
				continue
			}
			if market.CleanTicker(existing.Ticker) == tx.Ticker &&
				existing.Type == tx.Type &&
				existing.ExecutedAt.Format("2006-01-02") == txDateKey &&
				math.Abs(existing.Quantity-tx.Quantity) < 1e-6 &&
				math.Abs(existing.UnitPrice-tx.UnitPrice) < 1e-6 {
				usedExisting[j] = true
				mapped[i].isDuplicate = true
				break
			}
		}
	}

	return mapped, reconstructedSplits, errs, warnings
}

type resolvedInvestidor10Import struct {
	portfolio           *Portfolio
	rvMapped            []mappedI10Entry
	fiMapped            []mappedI10FIEntry
	treasuryMapped      []mappedI10TreasuryEntry
	existingTxs         []Transaction
	existingFIAssets    []fixedincome.Asset
	totalFetched        int
	reconstructedSplits int
	errs                []string
	warnings            []string
}

func (s *Service) resolveInvestidor10Import(
	ctx context.Context,
	userID, portfolioID string,
	req Investidor10ImportRequest,
) (*resolvedInvestidor10Import, error) {
	p, err := s.repo.GetPortfolioByID(ctx, portfolioID, userID)
	if err != nil {
		return nil, fmt.Errorf("carteira não encontrada ou acesso não autorizado")
	}

	walletID, hash, err := parseInvestidor10PublicURL(req.URL)
	if err != nil {
		return nil, err
	}

	entries, err := s.fetchInvestidor10Entries(ctx, walletID, hash)
	if err != nil {
		return nil, err
	}

	useAdjusted := true
	if req.UseAdjusted != nil {
		useAdjusted = *req.UseAdjusted
	}

	var rvEntries, fiEntries, treasuryEntries []i10Entry
	for _, entry := range entries {
		switch classifyInvestidor10Domain(entry.TypeInvestment) {
		case "FI":
			fiEntries = append(fiEntries, entry)
		case "TREASURY":
			treasuryEntries = append(treasuryEntries, entry)
		default:
			rvEntries = append(rvEntries, entry)
		}
	}

	existingTxs, err := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	if err != nil {
		return nil, fmt.Errorf("erro ao carregar transações existentes da carteira: %w", err)
	}
	rvMapped, reconstructedSplits, errs, warnings := s.mapAndClassifyInvestidor10Entries(ctx, portfolioID, rvEntries, existingTxs, useAdjusted)

	resolved := &resolvedInvestidor10Import{
		portfolio:           p,
		rvMapped:            rvMapped,
		existingTxs:         existingTxs,
		totalFetched:        len(entries),
		reconstructedSplits: reconstructedSplits,
		errs:                errs,
		warnings:            warnings,
	}

	if len(fiEntries) > 0 {
		if s.fiService == nil {
			resolved.warnings = append(resolved.warnings, fmt.Sprintf("Aviso: %d lançamentos de Renda Fixa ignorados (serviço de Renda Fixa indisponível)", len(fiEntries)))
		} else {
			existingAssets, err := s.fiService.GetAssetsByPortfolio(ctx, portfolioID)
			if err != nil {
				return nil, fmt.Errorf("erro ao carregar ativos de renda fixa existentes: %w", err)
			}
			existingFITxs, err := s.fiService.GetRawTransactions(ctx, portfolioID)
			if err != nil {
				return nil, fmt.Errorf("erro ao carregar transações de renda fixa existentes: %w", err)
			}
			fiMapped, fiErrs, fiWarnings := s.mapAndClassifyInvestidor10FIEntries(portfolioID, fiEntries, existingAssets, existingFITxs)
			resolved.fiMapped = fiMapped
			resolved.existingFIAssets = existingAssets
			resolved.errs = append(resolved.errs, fiErrs...)
			resolved.warnings = append(resolved.warnings, fiWarnings...)
		}
	}

	if len(treasuryEntries) > 0 {
		if s.fiService == nil {
			resolved.warnings = append(resolved.warnings, fmt.Sprintf("Aviso: %d lançamentos de Tesouro Direto ignorados (serviço de Tesouro indisponível)", len(treasuryEntries)))
		} else {
			existingTreasuryTxs, err := s.fiService.GetTreasuryTransactions(ctx, portfolioID)
			if err != nil {
				return nil, fmt.Errorf("erro ao carregar transações de Tesouro Direto existentes: %w", err)
			}
			trMapped, trErrs, trWarnings := s.mapAndClassifyInvestidor10TreasuryEntries(treasuryEntries, existingTreasuryTxs)
			rateWarnings := s.enrichInvestidor10TreasuryRates(ctx, trMapped)
			resolved.treasuryMapped = trMapped
			resolved.errs = append(resolved.errs, trErrs...)
			resolved.warnings = append(resolved.warnings, trWarnings...)
			resolved.warnings = append(resolved.warnings, rateWarnings...)
		}
	}

	return resolved, nil
}

// PreviewInvestidor10Import busca os lançamentos do link restrito sem gravá-los e retorna o resumo para confirmação.
func (s *Service) PreviewInvestidor10Import(
	ctx context.Context,
	userID, portfolioID string,
	req Investidor10ImportRequest,
) (*Investidor10PreviewResult, error) {
	resolved, err := s.resolveInvestidor10Import(ctx, userID, portfolioID, req)
	if err != nil {
		return nil, err
	}

	res := &Investidor10PreviewResult{
		TotalFetched:        resolved.totalFetched,
		ErrorCount:          len(resolved.errs),
		ReconstructedSplits: resolved.reconstructedSplits,
		ByCategory:          make(map[string]int),
		ByCurrency:          make(map[string]int),
		Errors:              resolved.errs,
		Warnings:            resolved.warnings,
		Sample:              make([]Investidor10PreviewItem, 0),
	}

	for _, item := range resolved.rvMapped {
		if item.isDuplicate {
			res.SkippedCount++
		} else {
			res.NewCount++
			res.RVNewCount++
		}
		cat := item.tx.AssetType
		if cat == "" {
			cat = "OUTROS"
		}
		res.ByCategory[cat]++
		res.ByCurrency[item.tx.Currency]++

		if len(res.Sample) < i10SampleMaxItems {
			res.Sample = append(res.Sample, Investidor10PreviewItem{
				Date:        item.tx.ExecutedAt.Format("2006-01-02"),
				Ticker:      item.tx.Ticker,
				AssetType:   item.tx.AssetType,
				Type:        item.tx.Type,
				Source:      item.source,
				Quantity:    item.tx.Quantity,
				UnitPrice:   item.tx.UnitPrice,
				Currency:    item.tx.Currency,
				IsDuplicate: item.isDuplicate,
			})
		}
	}

	for _, item := range resolved.fiMapped {
		if item.isDuplicate {
			res.SkippedCount++
		} else {
			res.NewCount++
			res.FINewCount++
		}
		res.ByCategory[item.asset.Type]++
		res.ByCurrency["BRL"]++
		if len(res.Sample) < i10SampleMaxItems {
			res.Sample = append(res.Sample, Investidor10PreviewItem{
				Date:        item.tx.Date.Format("2006-01-02"),
				Ticker:      item.asset.Institution,
				AssetType:   item.asset.Type,
				Type:        item.tx.Type,
				Quantity:    1,
				UnitPrice:   item.tx.Amount,
				Currency:    "BRL",
				IsDuplicate: item.isDuplicate,
			})
		}
	}

	for _, item := range resolved.treasuryMapped {
		if item.isDuplicate {
			res.SkippedCount++
		} else {
			res.NewCount++
			res.TreasuryNewCount++
		}
		res.ByCategory["TESOURO_DIRETO"]++
		res.ByCurrency["BRL"]++
		if len(res.Sample) < i10SampleMaxItems {
			res.Sample = append(res.Sample, Investidor10PreviewItem{
				Date:        item.req.TransactionDate,
				Ticker:      item.req.Ticker,
				AssetType:   "TESOURO_DIRETO",
				Type:        item.req.Type,
				Quantity:    item.req.Quantity,
				UnitPrice:   item.req.UnitPrice,
				Currency:    "BRL",
				IsDuplicate: item.isDuplicate,
			})
		}
	}

	return res, nil
}

func (s *Service) resolveOrCreateAssetForImport(
	ctx context.Context,
	ticker, requestedAssetType, fallbackCurrency string,
) (string, string, bool, string, error) {
	assetID, currency, err := s.resolveOrCreateAsset(ctx, ticker, requestedAssetType)
	if err == nil {
		return assetID, currency, false, "", nil
	}
	if !strings.Contains(err.Error(), "não encontrado no mercado") || !strings.Contains(err.Error(), "404") {
		return "", "", false, "", err
	}

	assetType := strings.ToUpper(strings.TrimSpace(requestedAssetType))
	if assetType == "" {
		assetType = determineAssetType(ticker, ticker, fallbackCurrency)
	}
	currency = strings.ToUpper(strings.TrimSpace(fallbackCurrency))
	if currency == "" {
		currency = "BRL"
	}

	assetID, createErr := s.repo.CreateAsset(ctx, ticker, ticker, assetType, currency)
	if createErr != nil {
		return "", "", false, "", fmt.Errorf("erro ao registrar ativo histórico localmente: %w", createErr)
	}

	warning := fmt.Sprintf("Aviso (%s): ativo não encontrado no Yahoo Finance (status 404); cadastrado localmente para preservar o histórico", ticker)
	return assetID, currency, true, warning, nil
}

// ImportInvestidor10Portfolio importa os lançamentos não duplicados do link restrito para a carteira.
func (s *Service) ImportInvestidor10Portfolio(
	ctx context.Context,
	userID, portfolioID string,
	req Investidor10ImportRequest,
) (*BulkImportResult, error) {
	resolved, err := s.resolveInvestidor10Import(ctx, userID, portfolioID, req)
	if err != nil {
		return nil, err
	}
	p := resolved.portfolio
	mapped := resolved.rvMapped
	existingTxs := resolved.existingTxs

	res := &BulkImportResult{
		Errors:   resolved.errs,
		Warnings: resolved.warnings,
	}

	type cachedAsset struct {
		id              string
		currency        string
		isLocalFallback bool
	}
	type backfillTarget struct {
		ticker       string
		currency     string
		earliestDate time.Time
	}

	assetCache := make(map[string]cachedAsset)
	failedAssets := make(map[string]error)
	fxCache := make(map[string]float64)
	backfillTargets := make(map[string]backfillTarget)
	allTxs := append([]Transaction(nil), existingTxs...)
	seqTime := time.Now().Add(-time.Hour)

	for _, item := range mapped {
		if item.isDuplicate {
			res.Skipped++
			continue
		}

		tx := item.tx
		cached, ok := assetCache[tx.Ticker]
		if !ok {
			if prevErr, failed := failedAssets[tx.Ticker]; failed {
				res.Errors = append(res.Errors, fmt.Sprintf("%s (%s): %s", tx.Ticker, tx.ExecutedAt.Format("2006-01-02"), prevErr.Error()))
				continue
			}
			assetID, currency, isLocalFallback, warnMsg, err := s.resolveOrCreateAssetForImport(ctx, tx.Ticker, tx.AssetType, tx.Currency)
			if err != nil {
				failedAssets[tx.Ticker] = err
				res.Errors = append(res.Errors, fmt.Sprintf("%s (%s): %s", tx.Ticker, tx.ExecutedAt.Format("2006-01-02"), err.Error()))
				continue
			}
			if warnMsg != "" {
				res.Warnings = append(res.Warnings, warnMsg)
			}
			cached = cachedAsset{id: assetID, currency: currency, isLocalFallback: isLocalFallback}
			assetCache[tx.Ticker] = cached
		}

		tx.AssetID = cached.id

		if tx.Type == "SPLIT" || tx.Type == "REVERSE_SPLIT" {
			tx.ExchangeRate = 1.0
		} else {
			fxKey := cached.currency + "|" + tx.ExecutedAt.Format("2006-01-02")
			rate, hasRate := fxCache[fxKey]
			if !hasRate {
				rate = s.resolveTransactionExchangeRate(ctx, cached.currency, p.BaseCurrency, tx.ExecutedAt, tx.ExchangeRate)
				fxCache[fxKey] = rate
			}
			tx.ExchangeRate = rate
		}

		if tx.Type == "SELL" || tx.Type == "CONVERSION_OUT" {
			if err := validateSellQuantityFromTxs(allTxs, tx.AssetID, tx.Ticker, "", tx.Quantity, tx.ExecutedAt); err != nil {
				res.Errors = append(res.Errors, fmt.Sprintf("%s (%s): %s", tx.Ticker, tx.ExecutedAt.Format("2006-01-02"), err.Error()))
				continue
			}
			tx.TotalCost = (tx.Quantity * tx.UnitPrice) - tx.Fee
		} else {
			tx.TotalCost = (tx.Quantity * tx.UnitPrice) + tx.Fee
		}

		if _, err := s.repo.CreateTransaction(ctx, tx); err != nil {
			res.Errors = append(res.Errors, fmt.Sprintf("%s (%s): %s", tx.Ticker, tx.ExecutedAt.Format("2006-01-02"), err.Error()))
			continue
		}

		seqTime = seqTime.Add(time.Millisecond)
		appended := *tx
		appended.CreatedAt = seqTime
		allTxs = append(allTxs, appended)

		if !cached.isLocalFallback {
			if _, exists := backfillTargets[tx.AssetID]; !exists {
				backfillTargets[tx.AssetID] = backfillTarget{
					ticker:       tx.Ticker,
					currency:     cached.currency,
					earliestDate: tx.ExecutedAt,
				}
			}
		}

		res.Success++
	}

	for assetID, target := range backfillTargets {
		s.triggerAssetBackfillAsync(assetID, target.ticker, target.currency, p.BaseCurrency, target.earliestDate)
	}

	if len(resolved.fiMapped) > 0 && s.fiService != nil {
		s.importInvestidor10FIEntries(ctx, portfolioID, resolved.fiMapped, resolved.existingFIAssets, res)
	}
	if len(resolved.treasuryMapped) > 0 && s.fiService != nil {
		s.importInvestidor10TreasuryEntries(ctx, portfolioID, resolved.treasuryMapped, res)
	}

	return res, nil
}
