package portfolio

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

// AssetDividendItem representa um evento de provento pago pelo ativo no mercado.
type AssetDividendItem struct {
	Type        string    `json:"type"`
	GrossAmount float64   `json:"gross_amount"`
	NetAmount   float64   `json:"net_amount"`
	CumDate     time.Time `json:"cum_date"`
	PaymentDate time.Time `json:"payment_date"`
	Currency    string    `json:"currency"`
}

// TickerTransactionItem representa uma operação do usuário em um ticker específico, enriquecida com o nome da carteira.
type TickerTransactionItem struct {
	Transaction
	PortfolioName string `json:"portfolio_name"`
}

// TickerDividendItem representa um provento recebido ou provisionado pelo usuário em um ticker e carteira específicos.
type TickerDividendItem struct {
	CalculatedDividend
	PortfolioID   string `json:"portfolio_id"`
	PortfolioName string `json:"portfolio_name"`
}

// TickerPortfolioPosition representa a custódia completa de um ticker dentro de uma carteira ou na visão consolidada.
type TickerPortfolioPosition struct {
	PortfolioID          string                  `json:"portfolio_id"`
	PortfolioName        string                  `json:"portfolio_name"`
	IsDefault            bool                    `json:"is_default"`
	Status               string                  `json:"status"` // "ACTIVE", "CLOSED" ou "NONE"
	Currency             string                  `json:"currency"`
	BaseCurrency         string                  `json:"base_currency"`
	Quantity             float64                 `json:"quantity"`
	AveragePrice         float64                 `json:"average_price"`
	TotalCost            float64                 `json:"total_cost"`
	CurrentPrice         float64                 `json:"current_price"`
	CurrentValue         float64                 `json:"current_value"`
	ProfitLoss           float64                 `json:"profit_loss"`
	ReturnPercent        float64                 `json:"return_percent"`
	RealizedPnL          float64                 `json:"realized_pnl"`
	DividendsReceived    float64                 `json:"dividends_received"`
	DividendsProvisioned float64                 `json:"dividends_provisioned"`
	TotalReturn          float64                 `json:"total_return"`
	TotalReturnPercent   float64                 `json:"total_return_percent"`
	YieldOnCost          float64                 `json:"yield_on_cost"`
	PortfolioWeightPct   float64                 `json:"portfolio_weight_pct"`
	BuyCount             int                     `json:"buy_count"`
	SellCount            int                     `json:"sell_count"`
	TotalBoughtQty       float64                 `json:"total_bought_qty"`
	TotalSoldQty         float64                 `json:"total_sold_qty"`
	FirstTransactionAt   *time.Time              `json:"first_transaction_at,omitempty"`
	LastTransactionAt    *time.Time              `json:"last_transaction_at,omitempty"`
	Transactions         []TickerTransactionItem `json:"transactions"`
	Dividends            []TickerDividendItem    `json:"dividends"`
}

// TickerCustodyResponse agrega a posição e histórico do usuário por carteira e na visão consolidada.
type TickerCustodyResponse struct {
	ResolvedTicker string                    `json:"resolved_ticker"`
	AssetName      string                    `json:"asset_name,omitempty"`
	AssetType      string                    `json:"asset_type"`
	Currency       string                    `json:"currency"`
	Consolidated   TickerPortfolioPosition   `json:"consolidated"`
	Portfolios     []TickerPortfolioPosition `json:"portfolios"`
}

func (s *Service) resolveAssetMetadataFlexible(ctx context.Context, ticker string) (*AssetMetadata, error) {
	clean := strings.ToUpper(strings.TrimSpace(ticker))
	if clean == "" {
		return nil, errors.New("ticker inválido")
	}

	meta, err := s.repo.GetAssetMetadataByTicker(ctx, clean)
	if err == nil && meta != nil {
		return meta, nil
	}

	if market.IsB3Ticker(clean) {
		alt := market.NormalizeB3Ticker(clean)
		if strings.HasSuffix(clean, ".SA") {
			alt = strings.TrimSuffix(clean, ".SA")
		}
		if alt != clean {
			if metaAlt, errAlt := s.repo.GetAssetMetadataByTicker(ctx, alt); errAlt == nil && metaAlt != nil {
				return metaAlt, nil
			}
		}
	}

	return nil, err
}

func estimateNetDividendPerShare(gross float64, divType, currency, assetType string) float64 {
	if strings.EqualFold(currency, "USD") {
		return gross * calculator.USWithholdingNetFactor
	}
	if strings.EqualFold(currency, "BRL") {
		if strings.EqualFold(divType, "JCP") || strings.HasPrefix(strings.ToUpper(assetType), "ETF") {
			return gross * calculator.B3WithholdingNetFactor
		}
	}
	return gross
}

func sortAssetDividendsDesc(items []AssetDividendItem) {
	sort.SliceStable(items, func(i, j int) bool {
		di := items[i].PaymentDate
		if di.IsZero() {
			di = items[i].CumDate
		}
		dj := items[j].PaymentDate
		if dj.IsZero() {
			dj = items[j].CumDate
		}
		if di.Equal(dj) {
			return items[i].CumDate.After(items[j].CumDate)
		}
		return di.After(dj)
	})
}

// GetAssetDividends retorna o histórico de proventos de mercado de um ticker.
// Prioriza asset_event no banco e, caso ausente, consulta o pipeline único de dividendos (com cache Redis).
func (s *Service) GetAssetDividends(ctx context.Context, ticker string) ([]AssetDividendItem, error) {
	clean := strings.ToUpper(strings.TrimSpace(ticker))
	if clean == "" {
		return nil, errors.New("ticker inválido")
	}

	meta, _ := s.resolveAssetMetadataFlexible(ctx, clean)
	resolvedTicker := market.NormalizeB3Ticker(clean)
	assetType := ""
	currency := "USD"
	if strings.HasSuffix(resolvedTicker, ".SA") {
		currency = "BRL"
	}

	if meta != nil {
		resolvedTicker = meta.Ticker
		assetType = strings.ToUpper(strings.TrimSpace(meta.AssetType))
		if meta.Currency != "" {
			currency = meta.Currency
		}
		if assetType == "CRYPTO" {
			return []AssetDividendItem{}, nil
		}

		events, err := s.repo.GetAssetEvents(ctx, meta.ID)
		if err == nil && len(events) > 0 {
			items := make([]AssetDividendItem, 0, len(events))
			for _, ev := range events {
				items = append(items, AssetDividendItem{
					Type:        ev.Type,
					GrossAmount: ev.GrossAmount,
					NetAmount:   estimateNetDividendPerShare(ev.GrossAmount, ev.Type, currency, assetType),
					CumDate:     ev.CumDate,
					PaymentDate: ev.PaymentDate,
					Currency:    currency,
				})
			}
			sortAssetDividendsDesc(items)
			return items, nil
		}
	}

	if s.dividendProvider == nil {
		return []AssetDividendItem{}, nil
	}

	if assetType == "" && s.marketService != nil {
		if q, errQ := s.marketService.GetQuote(ctx, resolvedTicker); errQ == nil && q != nil {
			if q.Currency != "" {
				currency = q.Currency
			}
			assetType = determineAssetType(resolvedTicker, q.Name, currency)
		}
	}
	if assetType == "" {
		assetType = determineAssetType(resolvedTicker, "", currency)
	}
	if assetType == "CRYPTO" {
		return []AssetDividendItem{}, nil
	}

	events, err := s.dividendProvider.GetDividends(ctx, resolvedTicker, assetType)
	if err != nil {
		slog.WarnContext(ctx, "falha ao buscar proventos externos para ativo", slog.String("ticker", resolvedTicker), slog.Any("error", err))
		return []AssetDividendItem{}, nil
	}

	items := make([]AssetDividendItem, 0, len(events))
	for _, ev := range events {
		items = append(items, AssetDividendItem{
			Type:        ev.Type,
			GrossAmount: ev.Amount,
			NetAmount:   estimateNetDividendPerShare(ev.Amount, ev.Type, currency, assetType),
			CumDate:     ev.Date,
			PaymentDate: ev.PaymentDate,
			Currency:    currency,
		})
	}
	sortAssetDividendsDesc(items)
	return items, nil
}

func sortChronologicalTxs(txs []Transaction) {
	sort.SliceStable(txs, func(i, j int) bool {
		if txs[i].ExecutedAt.Equal(txs[j].ExecutedAt) {
			return txs[i].CreatedAt.Before(txs[j].CreatedAt)
		}
		return txs[i].ExecutedAt.Before(txs[j].ExecutedAt)
	})
}

func (s *Service) fetchLiveQuoteForTicker(ctx context.Context, rawTicker string) *market.Quote {
	if s.marketService == nil {
		return nil
	}
	clean := strings.ToUpper(strings.TrimSpace(rawTicker))
	if q, err := s.marketService.GetQuote(ctx, clean); err == nil && q != nil {
		return q
	}
	normalized := market.NormalizeB3Ticker(clean)
	if normalized != clean {
		if qSA, errSA := s.marketService.GetQuote(ctx, normalized); errSA == nil && qSA != nil {
			return qSA
		}
	}
	return nil
}

func (s *Service) computeTickerDividendsForPortfolio(
	ctx context.Context,
	p Portfolio,
	relevantTxs []Transaction,
	assetEvents []AssetEvent,
	resolvedTicker, assetName, assetType, assetCurrency string,
) (items []TickerDividendItem, received, provisioned, received12m float64) {
	if len(relevantTxs) == 0 || len(assetEvents) == 0 {
		return []TickerDividendItem{}, 0, 0, 0
	}

	now := time.Now().UTC()
	twelveMonthsAgo := now.AddDate(-1, 0, 0)
	baseCurrency := p.BaseCurrency
	if baseCurrency == "" {
		baseCurrency = "BRL"
	}

	items = make([]TickerDividendItem, 0)
	for _, div := range assetEvents {
		cumDateNorm := time.Date(div.CumDate.Year(), div.CumDate.Month(), div.CumDate.Day(), 0, 0, 0, 0, time.UTC)
		var qty float64
		for _, tx := range relevantTxs {
			txDate := time.Date(tx.ExecutedAt.Year(), tx.ExecutedAt.Month(), tx.ExecutedAt.Day(), 0, 0, 0, 0, time.UTC)
			if txDate.After(cumDateNorm) {
				break
			}
			switch tx.Type {
			case "BUY", "CONVERSION_IN", "BONUS":
				qty += tx.Quantity
			case "SELL", "CONVERSION_OUT":
				qty -= tx.Quantity
			case "SPLIT":
				qty *= tx.Quantity
			case "REVERSE_SPLIT":
				if tx.Quantity > calculator.FinancialEpsilon {
					qty = math.Floor(qty / tx.Quantity)
				}
			}
		}

		if qty <= calculator.FinancialEpsilon {
			continue
		}

		gross := qty * div.GrossAmount
		net := estimateNetDividendPerShare(gross, div.Type, assetCurrency, assetType)
		divCurrency := assetCurrency

		exchangeRate := 1.0
		var originalGross, originalNet float64
		if divCurrency != baseCurrency && divCurrency == "USD" && baseCurrency == "BRL" {
			originalGross = gross
			originalNet = net
			if !div.PaymentDate.IsZero() && !div.PaymentDate.After(now) && s.marketService != nil {
				if fx, err := s.marketService.GetHistoricalExchangeRate(ctx, div.PaymentDate); err == nil && fx > calculator.FinancialEpsilon {
					exchangeRate = fx
				} else {
					exchangeRate = s.getCurrencyRate(ctx, "USD", "BRL")
				}
			} else {
				exchangeRate = s.getCurrencyRate(ctx, "USD", "BRL")
			}
			gross *= exchangeRate
			net *= exchangeRate
			divCurrency = baseCurrency
		}

		assetID := relevantTxs[0].AssetID
		items = append(items, TickerDividendItem{
			CalculatedDividend: CalculatedDividend{
				AssetID:        assetID,
				Ticker:         resolvedTicker,
				CumDate:        div.CumDate,
				PaymentDate:    div.PaymentDate,
				GrossAmount:    gross,
				NetAmount:      net,
				Currency:       divCurrency,
				OriginalGross:  originalGross,
				OriginalNet:    originalNet,
				Type:           div.Type,
				Quantity:       qty,
				PerShareAmount: div.GrossAmount * exchangeRate,
				AssetType:      assetType,
				AssetName:      assetName,
			},
			PortfolioID:   p.ID,
			PortfolioName: p.Name,
		})

		if !div.PaymentDate.IsZero() && !div.PaymentDate.After(now) {
			received += net
			if !div.PaymentDate.Before(twelveMonthsAgo) {
				received12m += net
			}
		} else {
			provisioned += net
		}
	}

	sort.SliceStable(items, func(i, j int) bool {
		di := items[i].PaymentDate
		if di.IsZero() {
			di = items[i].CumDate
		}
		dj := items[j].PaymentDate
		if dj.IsZero() {
			dj = items[j].CumDate
		}
		return di.After(dj)
	})

	return items, received, provisioned, received12m
}

// GetTickerCustody retorna a posição detalhada do usuário em um ativo por carteira e na visão consolidada.
func (s *Service) GetTickerCustody(ctx context.Context, userID, ticker string) (*TickerCustodyResponse, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, errors.New("usuário não autenticado")
	}
	cleanTicker := strings.ToUpper(strings.TrimSpace(ticker))
	if cleanTicker == "" {
		return nil, errors.New("ticker inválido")
	}

	portfolios, err := s.GetPortfolios(ctx, userID)
	if err != nil {
		return nil, err
	}

	meta, _ := s.resolveAssetMetadataFlexible(ctx, cleanTicker)
	quote := s.fetchLiveQuoteForTicker(ctx, cleanTicker)

	resolvedTicker := market.NormalizeB3Ticker(cleanTicker)
	assetName := ""
	assetType := ""
	assetCurrency := "USD"
	if strings.HasSuffix(resolvedTicker, ".SA") {
		assetCurrency = "BRL"
	}

	var assetEvents []AssetEvent
	if meta != nil {
		resolvedTicker = meta.Ticker
		assetName = meta.Name
		assetType = meta.AssetType
		if meta.Currency != "" {
			assetCurrency = meta.Currency
		}
		if events, errEv := s.repo.GetAssetEvents(ctx, meta.ID); errEv == nil {
			assetEvents = events
		}
	}

	var currentPrice float64
	if quote != nil {
		if meta == nil && quote.Ticker != "" {
			resolvedTicker = quote.Ticker
		}
		if assetName == "" {
			assetName = quote.Name
		}
		if quote.Currency != "" && meta == nil {
			assetCurrency = quote.Currency
		}
		currentPrice = quote.Price
	}

	if assetType == "" {
		assetType = determineAssetType(resolvedTicker, assetName, assetCurrency)
	}

	targetKey := market.CanonicalTickerKey(resolvedTicker)

	type portfolioResult struct {
		pos              TickerPortfolioPosition
		totalInvestedEv  float64
		totalEquityValue float64
		divs12m          float64
	}

	results := make([]portfolioResult, len(portfolios))
	quoteCache := make(map[string]*market.Quote)
	if quote != nil {
		quoteCache[targetKey] = quote
	}
	var quoteMu sync.Mutex

	getCachedQuote := func(tkr string) *market.Quote {
		if s.marketService == nil {
			return nil
		}
		k := market.CanonicalTickerKey(tkr)
		quoteMu.Lock()
		if q, ok := quoteCache[k]; ok {
			quoteMu.Unlock()
			return q
		}
		quoteMu.Unlock()

		q, errQ := s.marketService.GetQuote(ctx, tkr)
		if errQ != nil {
			q = nil
		}
		quoteMu.Lock()
		quoteCache[k] = q
		quoteMu.Unlock()
		return q
	}

	for idx, p := range portfolios {
		baseCurr := p.BaseCurrency
		if baseCurr == "" {
			baseCurr = "BRL"
		}

		txs, err := s.repo.GetTransactionsByPortfolioID(ctx, p.ID, userID)
		if err != nil {
			results[idx] = portfolioResult{
				pos: TickerPortfolioPosition{
					PortfolioID:   p.ID,
					PortfolioName: p.Name,
					IsDefault:     p.IsDefault,
					Status:        "NONE",
					Currency:      assetCurrency,
					BaseCurrency:  baseCurr,
					CurrentPrice:  currentPrice,
					Transactions:  []TickerTransactionItem{},
					Dividends:     []TickerDividendItem{},
				},
			}
			continue
		}

		sortChronologicalTxs(txs)

		// Calcula posições de todos os ativos da carteira para derivar o peso percentual da RV
		type miniPos struct {
			ticker    string
			currency  string
			qty       float64
			totalCost float64
			avgPrice  float64
		}
		allPosMap := make(map[string]*miniPos)
		var relevantTxs []Transaction

		for _, tx := range txs {
			key := tx.AssetID
			if key == "" {
				key = market.CanonicalTickerKey(tx.Ticker)
			}
			mp, ok := allPosMap[key]
			if !ok {
				mp = &miniPos{ticker: tx.Ticker, currency: tx.Currency}
				allPosMap[key] = mp
			}
			mp.qty, mp.totalCost, mp.avgPrice = calculator.UpdatePositionOnTransaction(
				mp.qty, mp.totalCost, mp.avgPrice,
				tx.Type, tx.Quantity, tx.UnitPrice, tx.ExchangeRate, tx.Fee,
			)

			if market.CanonicalTickerKey(tx.Ticker) == targetKey {
				relevantTxs = append(relevantTxs, tx)
			}
		}

		var totalPortfolioEquity float64
		var wg sync.WaitGroup
		var eqMu sync.Mutex
		for _, mp := range allPosMap {
			if mp.qty <= calculator.FinancialEpsilon {
				continue
			}
			wg.Add(1)
			go func(pos *miniPos) {
				defer wg.Done()
				q := getCachedQuote(pos.ticker)
				val := pos.totalCost
				if q != nil && q.Price > calculator.FinancialEpsilon {
					rate := 1.0
					if pos.currency != "" && pos.currency != baseCurr {
						rate = s.getCurrencyRate(ctx, pos.currency, baseCurr)
					}
					val = pos.qty * q.Price * rate
				}
				eqMu.Lock()
				totalPortfolioEquity += val
				eqMu.Unlock()
			}(mp)
		}
		wg.Wait()

		// Replay detalhado das transações do ticker alvo na carteira p
		var qty, totalCost, avgPrice, realizedPnL, totalInvestedEver, totalBoughtQty, totalSoldQty float64
		var buyCount, sellCount int
		var firstTxAt, lastTxAt *time.Time
		txItems := make([]TickerTransactionItem, 0, len(relevantTxs))

		for _, tx := range relevantTxs {
			txTime := tx.ExecutedAt
			if firstTxAt == nil || txTime.Before(*firstTxAt) {
				tCopy := txTime
				firstTxAt = &tCopy
			}
			if lastTxAt == nil || txTime.After(*lastTxAt) {
				tCopy := txTime
				lastTxAt = &tCopy
			}

			fx := tx.ExchangeRate
			if calculator.FloatIsZero(fx) {
				fx = 1.0
			}

			switch tx.Type {
			case "BUY", "CONVERSION_IN":
				buyCount++
				totalBoughtQty += tx.Quantity
				totalInvestedEver += ((tx.Quantity * tx.UnitPrice) + tx.Fee) * fx
			case "BONUS":
				totalBoughtQty += tx.Quantity
				totalInvestedEver += (tx.Quantity * tx.UnitPrice) * fx
			case "SELL":
				sellCount++
				totalSoldQty += tx.Quantity
				if qty > calculator.FinancialEpsilon {
					soldPortion := math.Min(tx.Quantity, qty)
					costBasisSold := totalCost * (soldPortion / qty)
					netProceeds := ((tx.Quantity * tx.UnitPrice) - tx.Fee) * fx
					realizedPnL += netProceeds - costBasisSold
				}
			case "CONVERSION_OUT":
				sellCount++
				totalSoldQty += tx.Quantity
			}

			qty, totalCost, avgPrice = calculator.UpdatePositionOnTransaction(
				qty, totalCost, avgPrice,
				tx.Type, tx.Quantity, tx.UnitPrice, tx.ExchangeRate, tx.Fee,
			)

			txItems = append(txItems, TickerTransactionItem{
				Transaction:   tx,
				PortfolioName: p.Name,
			})
		}

		// Ordena transações mais recentes primeiro para exibição
		sort.SliceStable(txItems, func(i, j int) bool {
			if txItems[i].ExecutedAt.Equal(txItems[j].ExecutedAt) {
				return txItems[i].CreatedAt.After(txItems[j].CreatedAt)
			}
			return txItems[i].ExecutedAt.After(txItems[j].ExecutedAt)
		})

		status := "NONE"
		if len(relevantTxs) > 0 {
			if qty > calculator.FinancialEpsilon {
				status = "ACTIVE"
			} else {
				status = "CLOSED"
			}
		}

		var currentValue, profitLoss, returnPercent, weightPct, yieldOnCost, totalReturn, totalReturnPct float64
		if status == "ACTIVE" {
			fxRate := 1.0
			if assetCurrency != baseCurr {
				fxRate = s.getCurrencyRate(ctx, assetCurrency, baseCurr)
			}
			if currentPrice > calculator.FinancialEpsilon {
				currentValue, profitLoss, returnPercent = calculator.CalculatePositionMetrics(qty, currentPrice, totalCost, fxRate)
			}
			if totalPortfolioEquity > calculator.FinancialEpsilon && currentValue > calculator.FinancialEpsilon {
				weightPct = (currentValue / totalPortfolioEquity) * 100.0
			}
		}

		divItems, divReceived, divProvisioned, divs12m := s.computeTickerDividendsForPortfolio(
			ctx, p, relevantTxs, assetEvents, resolvedTicker, assetName, assetType, assetCurrency,
		)

		if status == "ACTIVE" && totalCost > calculator.FinancialEpsilon && divs12m > calculator.FinancialEpsilon {
			yieldOnCost = (divs12m / totalCost) * 100.0
		}

		totalReturn = profitLoss + realizedPnL + divReceived
		if status == "ACTIVE" && totalCost > calculator.FinancialEpsilon {
			totalReturnPct = (totalReturn / totalCost) * 100.0
		} else if status == "CLOSED" && totalInvestedEver > calculator.FinancialEpsilon {
			totalReturnPct = (totalReturn / totalInvestedEver) * 100.0
		}

		results[idx] = portfolioResult{
			totalInvestedEv:  totalInvestedEver,
			totalEquityValue: totalPortfolioEquity,
			divs12m:          divs12m,
			pos: TickerPortfolioPosition{
				PortfolioID:          p.ID,
				PortfolioName:        p.Name,
				IsDefault:            p.IsDefault,
				Status:               status,
				Currency:             assetCurrency,
				BaseCurrency:         baseCurr,
				Quantity:             qty,
				AveragePrice:         avgPrice,
				TotalCost:            totalCost,
				CurrentPrice:         currentPrice,
				CurrentValue:         currentValue,
				ProfitLoss:           profitLoss,
				ReturnPercent:        returnPercent,
				RealizedPnL:          realizedPnL,
				DividendsReceived:    divReceived,
				DividendsProvisioned: divProvisioned,
				TotalReturn:          totalReturn,
				TotalReturnPercent:   totalReturnPct,
				YieldOnCost:          yieldOnCost,
				PortfolioWeightPct:   weightPct,
				BuyCount:             buyCount,
				SellCount:            sellCount,
				TotalBoughtQty:       totalBoughtQty,
				TotalSoldQty:         totalSoldQty,
				FirstTransactionAt:   firstTxAt,
				LastTransactionAt:    lastTxAt,
				Transactions:         txItems,
				Dividends:            divItems,
			},
		}
	}

	// Constrói a visão consolidada agregando todas as carteiras
	defaultBaseCurrency := "BRL"
	for _, p := range portfolios {
		if p.IsDefault && p.BaseCurrency != "" {
			defaultBaseCurrency = p.BaseCurrency
			break
		}
	}

	consolidated := TickerPortfolioPosition{
		PortfolioID:   "CONSOLIDATED",
		PortfolioName: "Consolidado (Todas as Carteiras)",
		Status:        "NONE",
		Currency:      assetCurrency,
		BaseCurrency:  defaultBaseCurrency,
		CurrentPrice:  currentPrice,
		Transactions:  []TickerTransactionItem{},
		Dividends:     []TickerDividendItem{},
	}

	var weightedAvgPriceNum, consolidatedInvestedEver, consolidatedTotalEquity, consolidatedDivs12m float64
	hasActive := false
	hasClosed := false
	portfolioPositions := make([]TickerPortfolioPosition, 0, len(results))

	for _, r := range results {
		pos := r.pos
		portfolioPositions = append(portfolioPositions, pos)
		convRate := 1.0
		if pos.BaseCurrency != "" && pos.BaseCurrency != defaultBaseCurrency && s.marketService != nil {
			convRate = s.getCurrencyRate(ctx, pos.BaseCurrency, defaultBaseCurrency)
		}

		consolidatedTotalEquity += r.totalEquityValue * convRate
		consolidatedInvestedEver += r.totalInvestedEv * convRate
		consolidatedDivs12m += r.divs12m * convRate

		if pos.Status == "ACTIVE" {
			hasActive = true
			consolidated.Quantity += pos.Quantity
			weightedAvgPriceNum += pos.Quantity * pos.AveragePrice
			consolidated.TotalCost += pos.TotalCost * convRate
			consolidated.CurrentValue += pos.CurrentValue * convRate
			consolidated.ProfitLoss += pos.ProfitLoss * convRate
		} else if pos.Status == "CLOSED" {
			hasClosed = true
		}

		consolidated.RealizedPnL += pos.RealizedPnL * convRate
		consolidated.DividendsReceived += pos.DividendsReceived * convRate
		consolidated.DividendsProvisioned += pos.DividendsProvisioned * convRate
		consolidated.BuyCount += pos.BuyCount
		consolidated.SellCount += pos.SellCount
		consolidated.TotalBoughtQty += pos.TotalBoughtQty
		consolidated.TotalSoldQty += pos.TotalSoldQty

		if pos.FirstTransactionAt != nil && (consolidated.FirstTransactionAt == nil || pos.FirstTransactionAt.Before(*consolidated.FirstTransactionAt)) {
			tCopy := *pos.FirstTransactionAt
			consolidated.FirstTransactionAt = &tCopy
		}
		if pos.LastTransactionAt != nil && (consolidated.LastTransactionAt == nil || pos.LastTransactionAt.After(*consolidated.LastTransactionAt)) {
			tCopy := *pos.LastTransactionAt
			consolidated.LastTransactionAt = &tCopy
		}

		consolidated.Transactions = append(consolidated.Transactions, pos.Transactions...)
		consolidated.Dividends = append(consolidated.Dividends, pos.Dividends...)
	}

	if hasActive {
		consolidated.Status = "ACTIVE"
		if consolidated.Quantity > calculator.FinancialEpsilon {
			consolidated.AveragePrice = weightedAvgPriceNum / consolidated.Quantity
		}
		if consolidated.TotalCost > calculator.FinancialEpsilon {
			consolidated.ReturnPercent = (consolidated.ProfitLoss / consolidated.TotalCost) * 100.0
			if consolidatedDivs12m > calculator.FinancialEpsilon {
				consolidated.YieldOnCost = (consolidatedDivs12m / consolidated.TotalCost) * 100.0
			}
		}
		if consolidatedTotalEquity > calculator.FinancialEpsilon && consolidated.CurrentValue > calculator.FinancialEpsilon {
			consolidated.PortfolioWeightPct = (consolidated.CurrentValue / consolidatedTotalEquity) * 100.0
		}
	} else if hasClosed {
		consolidated.Status = "CLOSED"
	}

	consolidated.TotalReturn = consolidated.ProfitLoss + consolidated.RealizedPnL + consolidated.DividendsReceived
	if consolidated.Status == "ACTIVE" && consolidated.TotalCost > calculator.FinancialEpsilon {
		consolidated.TotalReturnPercent = (consolidated.TotalReturn / consolidated.TotalCost) * 100.0
	} else if consolidated.Status == "CLOSED" && consolidatedInvestedEver > calculator.FinancialEpsilon {
		consolidated.TotalReturnPercent = (consolidated.TotalReturn / consolidatedInvestedEver) * 100.0
	}

	sort.SliceStable(consolidated.Transactions, func(i, j int) bool {
		if consolidated.Transactions[i].ExecutedAt.Equal(consolidated.Transactions[j].ExecutedAt) {
			return consolidated.Transactions[i].CreatedAt.After(consolidated.Transactions[j].CreatedAt)
		}
		return consolidated.Transactions[i].ExecutedAt.After(consolidated.Transactions[j].ExecutedAt)
	})
	sort.SliceStable(consolidated.Dividends, func(i, j int) bool {
		di := consolidated.Dividends[i].PaymentDate
		if di.IsZero() {
			di = consolidated.Dividends[i].CumDate
		}
		dj := consolidated.Dividends[j].PaymentDate
		if dj.IsZero() {
			dj = consolidated.Dividends[j].CumDate
		}
		return di.After(dj)
	})

	return &TickerCustodyResponse{
		ResolvedTicker: resolvedTicker,
		AssetName:      assetName,
		AssetType:      assetType,
		Currency:       assetCurrency,
		Consolidated:   consolidated,
		Portfolios:     portfolioPositions,
	}, nil
}
