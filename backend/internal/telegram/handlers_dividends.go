package telegram

import (
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/portfolio"
	"golang.org/x/text/language"
	"golang.org/x/text/message"
	"gopkg.in/telebot.v3"
)

func getCurrencySymbol(code string) string {
	switch strings.ToUpper(strings.TrimSpace(code)) {
	case "USD", "US$":
		return "US$"
	case "EUR", "€":
		return "€"
	case "BRL", "R$":
		return "R$"
	default:
		return "R$"
	}
}

func abbreviateDividendType(t string) string {
	switch strings.ToUpper(t) {
	case "DIVIDENDO", "DIVIDENDOS", "DIV":
		return "DIV"
	case "JUROS SOBRE CAPITAL PRÓPRIO", "JUROS SOBRE CAPITAL PROPRIO", "JCP":
		return "JCP"
	case "RENDIMENTO", "RENDIMENTOS", "REND":
		return "REND"
	case "AMORTIZAÇÃO", "AMORTIZACAO":
		return "AMORT"
	default:
		if len(t) > 4 {
			return strings.ToUpper(t[:4])
		}
		return strings.ToUpper(t)
	}
}

func getMonthNamePT(m time.Month) string {
	months := map[time.Month]string{
		time.January:   "Janeiro",
		time.February:  "Fevereiro",
		time.March:     "Março",
		time.April:     "Abril",
		time.May:       "Maio",
		time.June:      "Junho",
		time.July:      "Julho",
		time.August:    "Agosto",
		time.September: "Setembro",
		time.October:   "Outubro",
		time.November:  "Novembro",
		time.December:  "Dezembro",
	}
	return months[m]
}

func getAssetTypeEmoji(assetType, ticker string) string {
	tickerUpper := strings.ToUpper(strings.TrimSpace(ticker))
	typeUpper := strings.ToUpper(strings.TrimSpace(assetType))

	switch typeUpper {
	case asset.TypeFII, asset.TypeFIAGRO:
		return "🏢"
	case asset.TypeETFBR, "ETF", asset.TypeETFUS:
		return "📊"
	case asset.TypeBDR:
		return "🌐"
	case asset.TypeCrypto:
		return "🪙"
	case asset.TypeStockBR:
		return "📈"
	case asset.TypeStockUS:
		return "🇺🇸"
	}

	switch asset.DetermineType(tickerUpper, asset.ClassificationInput{}) {
	case asset.TypeCrypto:
		return "🪙"
	case asset.TypeBDR:
		return "🌐"
	case asset.TypeStockBR:
		return "📈"
	default:
		return "🇺🇸"
	}
}

func filterDividendsByTicker(divs []portfolio.CalculatedDividend, tickerFilter string) []portfolio.CalculatedDividend {
	if tickerFilter == "" {
		return divs
	}
	var filtered []portfolio.CalculatedDividend
	for _, d := range divs {
		if cleanTickerForDisplay(d.Ticker) == tickerFilter {
			filtered = append(filtered, d)
		}
	}
	return filtered
}

func formatCumDateSuffix(cumDate time.Time) string {
	if !cumDate.IsZero() && cumDate.Year() > 1 {
		return " • Com: " + cumDate.Format("2006-01-02")
	}
	return ""
}

func cleanTickerForDisplay(ticker string) string {
	return strings.TrimSuffix(strings.ToUpper(ticker), ".SA")
}

func formatQuantity(q float64) string {
	if math.Abs(q-float64(int64(q))) < 1e-6 {
		return fmt.Sprintf("%.0f", q)
	}
	return fmt.Sprintf("%.2f", q)
}

func formatPerShareAmount(p *message.Printer, amount float64) string {
	s := p.Sprintf("%.4f", amount)
	if strings.HasSuffix(s, "00") {
		return s[:len(s)-2]
	}
	if strings.HasSuffix(s, "0") {
		return s[:len(s)-1]
	}
	return s
}

func (h *Handlers) fetchDividends(c telebot.Context) ([]portfolio.CalculatedDividend, string, error) {
	userIDStr, err := h.getUserID(c)
	if err != nil {
		return nil, "", err
	}

	ctx, cancel := h.getContext(c)
	defer cancel()

	portfolios, err := h.portfolioSvc.GetPortfolios(ctx, userIDStr)
	if err != nil || len(portfolios) == 0 {
		return nil, "", fmt.Errorf("nenhuma carteira")
	}

	portfolioID, portfolioName := h.resolveActivePortfolio(ctx, c.Chat().ID, portfolios)
	divs, err := h.portfolioSvc.GetPortfolioDividends(ctx, portfolioID, userIDStr)
	if err != nil {
		return nil, "", fmt.Errorf("erro ao buscar")
	}
	return divs, portfolioName, nil
}

func sortCurrencies(currencies []string) {
	sort.Slice(currencies, func(i, j int) bool {
		if currencies[i] == "BRL" {
			return true
		}
		if currencies[j] == "BRL" {
			return false
		}
		if currencies[i] == "USD" {
			return true
		}
		if currencies[j] == "USD" {
			return false
		}
		return currencies[i] < currencies[j]
	})
}

func (h *Handlers) HandleDividends(c telebot.Context) error {
	defer c.Respond()
	if c.Chat() != nil {
		ctx, cancel := h.getContext(c)
		defer cancel()
		_ = h.svc.ClearConversationState(ctx, c.Chat().ID)
	}

	divs, portfolioName, err := h.fetchDividends(c)
	if err != nil {
		slog.Error("Failed to fetch dividends for telegram bot", "error", err)
		return h.sendOrEdit(c, "❌ Ocorreu um erro ao buscar os proventos da sua carteira.")
	}

	tickerFilter := ""
	if args := c.Args(); len(args) > 0 && strings.TrimSpace(args[0]) != "" {
		tickerFilter = cleanTickerForDisplay(strings.TrimSpace(args[0]))
	} else if rawData := strings.TrimSpace(c.Data()); rawData != "" {
		tickerFilter = cleanTickerForDisplay(rawData)
	}
	divs = filterDividendsByTicker(divs, tickerFilter)

	totalPaidMonth := make(map[string]float64)
	totalFutureMonth := make(map[string]float64)
	totalAccumulated := make(map[string]float64)
	now := time.Now()
	currentMonth := now.Month()
	currentYear := now.Year()

	for _, d := range divs {
		currency := d.Currency
		if currency == "" {
			currency = "BRL"
		}

		if !d.PaymentDate.After(now) {
			totalAccumulated[currency] += d.NetAmount
		}

		if d.PaymentDate.Year() == currentYear && d.PaymentDate.Month() == currentMonth {
			if d.PaymentDate.After(now) {
				totalFutureMonth[currency] += d.NetAmount
			} else {
				totalPaidMonth[currency] += d.NetAmount
			}
		}
	}

	p := message.NewPrinter(language.BrazilianPortuguese)

	var accumulatedStrings []string
	var accumulatedCurrencies []string
	for curr := range totalAccumulated {
		accumulatedCurrencies = append(accumulatedCurrencies, curr)
	}
	sortCurrencies(accumulatedCurrencies)
	for _, curr := range accumulatedCurrencies {
		accumulatedStrings = append(accumulatedStrings, p.Sprintf("%s %.2f", getCurrencySymbol(curr), totalAccumulated[curr]))
	}

	totalAccumulatedStr := "R$ 0,00"
	if len(accumulatedStrings) > 0 {
		totalAccumulatedStr = strings.Join(accumulatedStrings, " | ")
	}

	refMonthName := getMonthNamePT(currentMonth)
	msg := p.Sprintf("💸 *Proventos: %s*\n", escapeMarkdown(portfolioName))
	if tickerFilter != "" {
		msg += p.Sprintf("🔎 Ativo filtrado: *`%s`*\n", escapeMarkdown(tickerFilter))
	}
	msg += p.Sprintf("💰 *Total Acumulado:* %s\n", totalAccumulatedStr)
	msg += p.Sprintf("📅 *Mês de Referência:* %s/%s\n\n", refMonthName, fmt.Sprintf("%d", currentYear))

	var paidStrings []string
	var paidCurrencies []string
	for curr := range totalPaidMonth {
		paidCurrencies = append(paidCurrencies, curr)
	}
	sortCurrencies(paidCurrencies)
	for _, curr := range paidCurrencies {
		paidStrings = append(paidStrings, p.Sprintf("%s %.2f", getCurrencySymbol(curr), totalPaidMonth[curr]))
	}

	if len(paidStrings) > 0 {
		msg += p.Sprintf("✅ *Recebidos no Mês:* %s\n", strings.Join(paidStrings, " | "))
	} else {
		msg += p.Sprintf("✅ *Recebidos no Mês:* R$ 0,00\n")
	}

	var futureStrings []string
	var futureCurrencies []string
	for curr := range totalFutureMonth {
		futureCurrencies = append(futureCurrencies, curr)
	}
	sortCurrencies(futureCurrencies)
	for _, curr := range futureCurrencies {
		futureStrings = append(futureStrings, p.Sprintf("%s %.2f", getCurrencySymbol(curr), totalFutureMonth[curr]))
	}

	if len(futureStrings) > 0 {
		msg += p.Sprintf("⏳ *A Receber no Mês:* %s\n", strings.Join(futureStrings, " | "))
	} else {
		msg += p.Sprintf("⏳ *A Receber no Mês:* R$ 0,00\n")
	}

	if len(divs) > 0 {
		var pastDivs []portfolio.CalculatedDividend
		var futureDivs []portfolio.CalculatedDividend
		for _, d := range divs {
			if !d.PaymentDate.After(now) {
				pastDivs = append(pastDivs, d)
			} else {
				futureDivs = append(futureDivs, d)
			}
		}

		if len(pastDivs) > 0 {
			msg += "\n📋 *Últimos Pagamentos*\n"
			sort.Slice(pastDivs, func(i, j int) bool {
				return pastDivs[i].PaymentDate.After(pastDivs[j].PaymentDate)
			})
			limit := 5
			if tickerFilter != "" {
				limit = 10
			}
			if len(pastDivs) < limit {
				limit = len(pastDivs)
			}
			for i := 0; i < limit; i++ {
				d := pastDivs[i]
				tipoStr := "Div"
				if d.Type != "" {
					tipoStr = d.Type
				}
				curr := d.Currency
				if curr == "" {
					curr = "BRL"
				}
				emoji := getAssetTypeEmoji(d.AssetType, d.Ticker)
				tickerClean := cleanTickerForDisplay(d.Ticker)
				tipoAbbr := abbreviateDividendType(tipoStr)
				cumSuffix := formatCumDateSuffix(d.CumDate)

				msg += p.Sprintf("✅ %s `%s` • %s %.2f • %s\n", emoji, tickerClean, getCurrencySymbol(curr), d.NetAmount, d.PaymentDate.Format("2006-01-02"))
				if d.Quantity > 1e-6 && d.PerShareAmount > 1e-6 {
					msg += p.Sprintf("   ↳ _%s • %s un x %s %s%s_\n", tipoAbbr, formatQuantity(d.Quantity), getCurrencySymbol(curr), formatPerShareAmount(p, d.PerShareAmount), cumSuffix)
				} else {
					msg += p.Sprintf("   ↳ _%s%s_\n", tipoAbbr, cumSuffix)
				}
			}
		}

		if len(futureDivs) > 0 {
			msg += "\n📅 *Próximos Pagamentos*\n"
			sort.Slice(futureDivs, func(i, j int) bool {
				return futureDivs[i].PaymentDate.Before(futureDivs[j].PaymentDate)
			})
			limit := 5
			if tickerFilter != "" {
				limit = 10
			}
			if len(futureDivs) < limit {
				limit = len(futureDivs)
			}
			for i := 0; i < limit; i++ {
				d := futureDivs[i]
				tipoStr := "Div"
				if d.Type != "" {
					tipoStr = d.Type
				}
				curr := d.Currency
				if curr == "" {
					curr = "BRL"
				}
				emoji := getAssetTypeEmoji(d.AssetType, d.Ticker)
				tickerClean := cleanTickerForDisplay(d.Ticker)
				tipoAbbr := abbreviateDividendType(tipoStr)
				cumSuffix := formatCumDateSuffix(d.CumDate)

				msg += p.Sprintf("⏳ %s `%s` • %s %.2f • %s\n", emoji, tickerClean, getCurrencySymbol(curr), d.NetAmount, d.PaymentDate.Format("2006-01-02"))
				if d.Quantity > 1e-6 && d.PerShareAmount > 1e-6 {
					msg += p.Sprintf("   ↳ _%s • %s un x %s %s%s_\n", tipoAbbr, formatQuantity(d.Quantity), getCurrencySymbol(curr), formatPerShareAmount(p, d.PerShareAmount), cumSuffix)
				} else {
					msg += p.Sprintf("   ↳ _%s%s_\n", tipoAbbr, cumSuffix)
				}
			}
		}
	} else if tickerFilter != "" {
		msg += p.Sprintf("\nNenhum provento registrado para `%s` nesta carteira.", escapeMarkdown(tickerFilter))
	} else {
		msg += "\nNenhum provento registrado na sua carteira ainda."
	}

	menu := &telebot.ReplyMarkup{}
	var filterExtra []string
	monthPayload := "0"
	if tickerFilter != "" {
		filterExtra = []string{tickerFilter}
		monthPayload = "0:" + tickerFilter
	}
	btnRefresh := menu.Data("🔄 Atualizar", "btn_proventos", filterExtra...)
	btnAgenda := menu.Data("📋 Agenda (30 dias)", "btn_agenda")
	btnAno := menu.Data("📅 Agrupar por Ano", "btn_divs_year", filterExtra...)
	btnMes := menu.Data("📆 Agrupar por Mês", "btn_divs_month", monthPayload)
	btnBack := menu.Data("⬅️ Voltar ao Menu", "btn_menu")

	var rows []telebot.Row
	if len(divs) > 0 {
		rows = append(rows, menu.Row(btnRefresh, btnAgenda), menu.Row(btnAno, btnMes))
	} else {
		rows = append(rows, menu.Row(btnRefresh))
	}
	if tickerFilter != "" {
		btnAll := menu.Data("🔄 Ver Todos", "btn_proventos")
		rows = append(rows, menu.Row(btnAll, btnBack))
	} else {
		rows = append(rows, menu.Row(btnBack))
	}
	menu.Inline(rows...)

	return h.sendOrEdit(c, msg, telebot.ModeMarkdown, menu)
}

func (h *Handlers) HandleAgenda(c telebot.Context) error {
	if c.Callback() != nil {
		defer c.Respond()
	}
	if c.Chat() != nil {
		ctx, cancel := h.getContext(c)
		defer cancel()
		_ = h.svc.ClearConversationState(ctx, c.Chat().ID)
	}

	divs, portfolioName, err := h.fetchDividends(c)
	if err != nil {
		slog.Error("Failed to fetch dividends for agenda", "error", err)
		msgErr := "❌ Ocorreu um erro ao buscar os proventos da sua carteira."
		if c.Callback() != nil {
			return c.Edit(msgErr)
		}
		return c.Send(msgErr)
	}

	now := time.Now()
	todayStr := now.Format("2006-01-02")
	limitDateStr := now.AddDate(0, 0, 30).Format("2006-01-02")

	var upcoming []portfolio.CalculatedDividend
	totals := make(map[string]float64)

	for _, d := range divs {
		if d.PaymentDate.IsZero() {
			continue
		}
		pDateStr := d.PaymentDate.Format("2006-01-02")
		if pDateStr >= todayStr && pDateStr <= limitDateStr {
			upcoming = append(upcoming, d)
			curr := d.Currency
			if curr == "" {
				curr = "BRL"
			}
			totals[curr] += d.NetAmount
		}
	}

	sort.Slice(upcoming, func(i, j int) bool {
		if upcoming[i].PaymentDate.Equal(upcoming[j].PaymentDate) {
			return upcoming[i].Ticker < upcoming[j].Ticker
		}
		return upcoming[i].PaymentDate.Before(upcoming[j].PaymentDate)
	})

	p := message.NewPrinter(language.BrazilianPortuguese)
	msg := p.Sprintf("📋 *Agenda de Proventos — Próximos 30 Dias*\n🏢 Carteira: *%s*\n\n", escapeMarkdown(portfolioName))

	if len(upcoming) == 0 {
		msg += "Nenhum provento com pagamento previsto para os próximos 30 dias na sua carteira."
	} else {
		var currList []string
		for curr := range totals {
			currList = append(currList, curr)
		}
		sortCurrencies(currList)

		msg += "💰 *Total Previsto a Receber:*\n"
		for _, curr := range currList {
			msg += p.Sprintf("• %s: *%s %.2f*\n", curr, getCurrencySymbol(curr), totals[curr])
		}
		msg += "\n"

		for i, d := range upcoming {
			curr := d.Currency
			if curr == "" {
				curr = "BRL"
			}
			emoji := getAssetTypeEmoji(d.AssetType, d.Ticker)
			tickerClean := cleanTickerForDisplay(d.Ticker)
			tipoAbbr := abbreviateDividendType(d.Type)

			cumSuffix := formatCumDateSuffix(d.CumDate)
			entry := p.Sprintf("📅 *%s* — %s `%s` (%s)\n", d.PaymentDate.Format("02/01/2006"), emoji, tickerClean, tipoAbbr)
			if d.Quantity > 1e-6 && d.PerShareAmount > 1e-6 {
				entry += p.Sprintf("   ↳ *%s %.2f* _(%s un x %s %s%s)_\n",
					getCurrencySymbol(curr), d.NetAmount, formatQuantity(d.Quantity), getCurrencySymbol(curr), formatPerShareAmount(p, d.PerShareAmount), cumSuffix)
			} else if cumSuffix != "" {
				entry += p.Sprintf("   ↳ *%s %.2f* _%s_\n", getCurrencySymbol(curr), d.NetAmount, strings.TrimPrefix(cumSuffix, " • "))
			} else {
				entry += p.Sprintf("   ↳ *%s %.2f*\n", getCurrencySymbol(curr), d.NetAmount)
			}

			// Previne estouro do limite de 4096 caracteres do Telegram
			if len(msg)+len(entry)+150 > 3800 {
				remaining := len(upcoming) - i
				msg += p.Sprintf("\n_... e mais %d provento(s) no período._\n", remaining)
				break
			}

			msg += entry
		}
		msg += p.Sprintf("\n_Total de eventos no período: %d_", len(upcoming))
	}

	menu := &telebot.ReplyMarkup{}
	btnRefresh := menu.Data("🔄 Atualizar", "btn_agenda")
	btnVoltarProventos := menu.Data("💸 Ver Proventos", "btn_proventos")
	btnMenu := menu.Data("🏠 Menu", "btn_menu")
	menu.Inline(menu.Row(btnRefresh, btnVoltarProventos), menu.Row(btnMenu))

	if c.Callback() != nil {
		err = c.Edit(msg, telebot.ModeMarkdown, menu)
		if err != nil && strings.Contains(err.Error(), "message is not modified") {
			return nil
		}
		return err
	}
	return c.Send(msg, telebot.ModeMarkdown, menu)
}

func (h *Handlers) HandleDividendsByYear(c telebot.Context) error {
	defer c.Respond()
	divs, portfolioName, err := h.fetchDividends(c)
	if err != nil {
		return c.Edit("❌ Erro ao buscar proventos.")
	}

	tickerFilter := ""
	if rawData := strings.TrimSpace(c.Data()); rawData != "" {
		tickerFilter = cleanTickerForDisplay(rawData)
	}
	divs = filterDividendsByTicker(divs, tickerFilter)

	// 1. Calcular totais gerais por moeda (Acumulado Geral)
	grandTotals := make(map[string]float64)
	for _, d := range divs {
		curr := d.Currency
		if curr == "" {
			curr = "BRL"
		}
		grandTotals[curr] += d.NetAmount
	}

	// 2. Agrupar dados por ano
	grouped := make(map[int]map[string]float64)
	byType := make(map[int]map[string]map[string]float64)   // year -> currency -> type -> total
	byTicker := make(map[int]map[string]map[string]float64) // year -> currency -> ticker -> total

	for _, d := range divs {
		y := d.PaymentDate.Year()
		curr := d.Currency
		if curr == "" {
			curr = "BRL"
		}

		if _, exists := grouped[y]; !exists {
			grouped[y] = make(map[string]float64)
			byType[y] = make(map[string]map[string]float64)
			byTicker[y] = make(map[string]map[string]float64)
		}
		if _, exists := byType[y][curr]; !exists {
			byType[y][curr] = make(map[string]float64)
			byTicker[y][curr] = make(map[string]float64)
		}

		grouped[y][curr] += d.NetAmount

		tType := abbreviateDividendType(d.Type)
		byType[y][curr][tType] += d.NetAmount

		tickerClean := cleanTickerForDisplay(d.Ticker)
		byTicker[y][curr][tickerClean] += d.NetAmount
	}

	years := make([]int, 0, len(grouped))
	for y := range grouped {
		years = append(years, y)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(years)))

	p := message.NewPrinter(language.BrazilianPortuguese)

	// Formatar acumulado geral histórico
	var grandStrings []string
	grandCurrencies := make([]string, 0, len(grandTotals))
	for c := range grandTotals {
		grandCurrencies = append(grandCurrencies, c)
	}
	sortCurrencies(grandCurrencies)
	for _, curr := range grandCurrencies {
		grandStrings = append(grandStrings, p.Sprintf("%s %.2f", getCurrencySymbol(curr), grandTotals[curr]))
	}
	grandTotalStr := "R$ 0,00"
	if len(grandStrings) > 0 {
		grandTotalStr = strings.Join(grandStrings, " | ")
	}

	msg := p.Sprintf("📅 *Proventos por Ano: %s*\n", escapeMarkdown(portfolioName))
	if tickerFilter != "" {
		msg += p.Sprintf("🔎 Ativo filtrado: *`%s`*\n", escapeMarkdown(tickerFilter))
	}
	msg += p.Sprintf("💰 *Acumulado Geral:* %s\n", grandTotalStr)
	msg += "----------------------------------\n\n"

	type assetShare struct {
		ticker string
		amount float64
	}

	now := time.Now()
	currentYear := now.Year()
	currentMonth := int(now.Month())

	for i, y := range years {
		currencies := make([]string, 0, len(grouped[y]))
		for c := range grouped[y] {
			currencies = append(currencies, c)
		}
		sortCurrencies(currencies)

		// A) Formatar Totais e Crescimento (YoY)
		var totalStrings []string
		for _, curr := range currencies {
			val := grouped[y][curr]
			growthStr := ""
			if y > 1 {
				if prevMap, ok := grouped[y-1]; ok {
					if prevVal, exists := prevMap[curr]; exists && prevVal > 1e-6 {
						growth := ((val - prevVal) / prevVal) * 100
						if growth < -1e-6 {
							growthStr = p.Sprintf(" (%.1f%% YoY)", growth)
						} else {
							growthStr = p.Sprintf(" (+%.1f%% YoY)", math.Max(0, growth))
						}
					}
				}
			}
			totalStrings = append(totalStrings, p.Sprintf("%s %.2f%s", getCurrencySymbol(curr), val, growthStr))
		}
		totalLine := strings.Join(totalStrings, " | ")

		// B) Média Mensal
		var avgLine string
		if y > 1 {
			var monthsDivisor int
			if y < currentYear {
				monthsDivisor = 12
			} else if y == currentYear {
				monthsDivisor = currentMonth
			} else {
				monthsDivisor = 12
			}

			var avgStrings []string
			for _, curr := range currencies {
				val := grouped[y][curr]
				avgVal := val / float64(monthsDivisor)
				avgStrings = append(avgStrings, p.Sprintf("%s %.2f/mês", getCurrencySymbol(curr), avgVal))
			}
			if y == currentYear {
				avgLine = p.Sprintf("%s (%dm)", strings.Join(avgStrings, " | "), monthsDivisor)
			} else {
				avgLine = strings.Join(avgStrings, " | ")
			}
		}

		// C) Distribuição por Tipo
		var typeStrings []string
		for _, curr := range currencies {
			var tStrings []string
			types := make([]string, 0, len(byType[y][curr]))
			for t := range byType[y][curr] {
				types = append(types, t)
			}
			sort.Strings(types)
			for _, t := range types {
				tStrings = append(tStrings, p.Sprintf("%s: %s %.2f", t, getCurrencySymbol(curr), byType[y][curr][t]))
			}
			typeStrings = append(typeStrings, strings.Join(tStrings, " • "))
		}
		typeLine := strings.Join(typeStrings, " | ")

		// D) Top 3 Ativos Pagadores
		var topStrings []string
		for _, curr := range currencies {
			var shares []assetShare
			for ticker, amt := range byTicker[y][curr] {
				shares = append(shares, assetShare{ticker: ticker, amount: amt})
			}
			sort.Slice(shares, func(i, j int) bool {
				return shares[i].amount > shares[j].amount
			})

			limit := 3
			if len(shares) < 3 {
				limit = len(shares)
			}

			var tShares []string
			for i := 0; i < limit; i++ {
				tShares = append(tShares, p.Sprintf("%s (%s %.2f)", shares[i].ticker, getCurrencySymbol(curr), shares[i].amount))
			}
			topStrings = append(topStrings, strings.Join(tShares, ", "))
		}
		topLine := strings.Join(topStrings, " | ")

		var yearBlock string
		if y <= 1 {
			yearBlock = "📅 *A Definir*\n"
			yearBlock += p.Sprintf("• *Total:* %s\n", totalLine)
			yearBlock += p.Sprintf("• *Tipos:* %s\n", typeLine)
			yearBlock += p.Sprintf("• *Top Ativos:* %s\n\n", topLine)
		} else {
			yearBlock = fmt.Sprintf("📅 *Ano %d*\n", y)
			yearBlock += p.Sprintf("• *Total:* %s\n", totalLine)
			yearBlock += p.Sprintf("• *Média Mensal:* %s\n", avgLine)
			yearBlock += p.Sprintf("• *Tipos:* %s\n", typeLine)
			yearBlock += p.Sprintf("• *Top Ativos:* %s\n\n", topLine)
		}

		// Previne estouro do limite de 4096 caracteres do Telegram
		if len(msg)+len(yearBlock)+100 > 3800 {
			remainingYears := len(years) - i
			msg += p.Sprintf("_... e mais %d ano(s) com histórico no Stock Pulse._\n\n", remainingYears)
			break
		}
		msg += yearBlock
	}

	menu := &telebot.ReplyMarkup{}
	var filterExtra []string
	if tickerFilter != "" {
		filterExtra = []string{tickerFilter}
	}
	btnBack := menu.Data("⬅️ Voltar", "btn_proventos", filterExtra...)
	btnMenu := menu.Data("🏠 Menu", "btn_menu")
	menu.Inline(menu.Row(btnBack, btnMenu))

	return c.Edit(msg, telebot.ModeMarkdown, menu)
}

func (h *Handlers) HandleDividendsByMonth(c telebot.Context) error {
	defer c.Respond()
	divs, portfolioName, err := h.fetchDividends(c)
	if err != nil {
		return c.Edit("❌ Erro ao buscar proventos.")
	}

	page := 0
	tickerFilter := ""
	if rawData := strings.TrimSpace(c.Data()); rawData != "" {
		parts := strings.SplitN(rawData, ":", 2)
		fmt.Sscanf(parts[0], "%d", &page)
		if len(parts) == 2 && strings.TrimSpace(parts[1]) != "" {
			tickerFilter = cleanTickerForDisplay(strings.TrimSpace(parts[1]))
		}
	}
	divs = filterDividendsByTicker(divs, tickerFilter)

	grouped := make(map[string][]portfolio.CalculatedDividend)
	for _, d := range divs {
		key := d.PaymentDate.Format("2006-01") // Sortable key YYYY-MM
		if d.PaymentDate.IsZero() || d.PaymentDate.Year() <= 1 {
			key = "0000-00"
		}
		grouped[key] = append(grouped[key], d)
	}

	keys := make([]string, 0, len(grouped))
	for k := range grouped {
		keys = append(keys, k)
	}
	sort.Sort(sort.Reverse(sort.StringSlice(keys)))

	if len(keys) == 0 {
		return c.Edit("📆 Nenhum provento encontrado.")
	}

	pageSize := 3
	totalPages := (len(keys) + pageSize - 1) / pageSize
	if page < 0 {
		page = 0
	}
	if page >= totalPages {
		page = totalPages - 1
	}
	start := page * pageSize
	end := start + pageSize
	if end > len(keys) {
		end = len(keys)
	}

	pageKeys := keys[start:end]

	p := message.NewPrinter(language.BrazilianPortuguese)
	msg := p.Sprintf("📆 *Proventos por Mês: %s*\n", escapeMarkdown(portfolioName))
	if tickerFilter != "" {
		msg += p.Sprintf("🔎 Ativo filtrado: *`%s`*\n", escapeMarkdown(tickerFilter))
	}
	msg += p.Sprintf("_Página %d de %d_\n\n", page+1, totalPages)

	for _, k := range pageKeys {
		display := ""
		if k == "0000-00" {
			display = "A Definir"
		} else {
			display = k
		}

		totalMonthCurr := make(map[string]float64)

		type monthItem struct {
			day      int
			dateStr  string
			ticker   string
			dType    string
			currency string
			amount   float64
		}

		type itemKey struct {
			day      int
			ticker   string
			dType    string
			currency string
		}

		summaryMap := make(map[itemKey]float64)

		for _, d := range grouped[k] {
			curr := d.Currency
			if curr == "" {
				curr = "BRL"
			}
			totalMonthCurr[curr] += d.NetAmount

			dType := "Div"
			if d.Type != "" {
				dType = d.Type
			}

			day := 0
			if !d.PaymentDate.IsZero() && d.PaymentDate.Year() > 1 {
				day = d.PaymentDate.Day()
			}

			key := itemKey{
				day:      day,
				ticker:   cleanTickerForDisplay(d.Ticker),
				dType:    dType,
				currency: curr,
			}
			summaryMap[key] += d.NetAmount
		}

		var monthTotalStrings []string
		monthCurrencies := make([]string, 0, len(totalMonthCurr))
		for c := range totalMonthCurr {
			monthCurrencies = append(monthCurrencies, c)
		}
		sortCurrencies(monthCurrencies)
		for _, curr := range monthCurrencies {
			monthTotalStrings = append(monthTotalStrings, p.Sprintf("%s %.2f", getCurrencySymbol(curr), totalMonthCurr[curr]))
		}

		msg += p.Sprintf("• *%s*: %s\n", display, strings.Join(monthTotalStrings, " | "))

		var items []monthItem
		for key, amt := range summaryMap {
			dateStr := "-"
			if key.day > 0 {
				dateStr = fmt.Sprintf("%02d", key.day)
			}
			items = append(items, monthItem{
				day:      key.day,
				dateStr:  dateStr,
				ticker:   key.ticker,
				dType:    key.dType,
				currency: key.currency,
				amount:   amt,
			})
		}

		sort.Slice(items, func(i, j int) bool {
			if items[i].day != items[j].day {
				return items[i].day < items[j].day
			}
			if items[i].ticker != items[j].ticker {
				return items[i].ticker < items[j].ticker
			}
			if items[i].dType != items[j].dType {
				return items[i].dType < items[j].dType
			}
			return items[i].currency < items[j].currency
		})

		for _, item := range items {
			formattedDates := item.dateStr
			if item.dateStr != "-" {
				formattedDates = "Dia " + item.dateStr
			}
			msg += p.Sprintf("   ↳ `%s` (%s) • %s %.2f • %s\n", item.ticker, abbreviateDividendType(item.dType), getCurrencySymbol(item.currency), item.amount, formattedDates)
		}
		msg += "\n"
	}

	menu := &telebot.ReplyMarkup{}
	buildMonthData := func(p int) string {
		if tickerFilter != "" {
			return fmt.Sprintf("%d:%s", p, tickerFilter)
		}
		return fmt.Sprintf("%d", p)
	}
	var btns []telebot.Btn

	if start > 0 {
		btns = append(btns, menu.Data("⬅️ Anterior", "btn_divs_month", buildMonthData(page-1)))
	}
	if end < len(keys) {
		btns = append(btns, menu.Data("Próxima ➡️", "btn_divs_month", buildMonthData(page+1)))
	}

	var rows []telebot.Row
	if len(btns) > 0 {
		rows = append(rows, menu.Row(btns...))
	}
	var backExtra []string
	if tickerFilter != "" {
		backExtra = []string{tickerFilter}
	}
	btnBack := menu.Data("⬅️ Voltar", "btn_proventos", backExtra...)
	btnMenu := menu.Data("🏠 Menu", "btn_menu")
	rows = append(rows, menu.Row(btnBack, btnMenu))
	menu.Inline(rows...)

	return c.Edit(msg, telebot.ModeMarkdown, menu)
}
