package telegram

import (
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strings"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/onigiri/stock-pulse/backend/internal/portfolio"
	"golang.org/x/text/language"
	"golang.org/x/text/message"
	"gopkg.in/telebot.v3"
)

func (h *Handlers) HandlePortfolioSummary(c telebot.Context) error {
	defer c.Respond()
	userIDStr, err := h.getUserID(c)
	if err != nil {
		return err
	}

	ctx, cancel := h.getContext(c)
	defer cancel()

	var chatID int64
	if c.Chat() != nil {
		chatID = c.Chat().ID
		_ = h.svc.ClearConversationState(ctx, chatID)
	}

	portfolios, err := h.portfolioSvc.GetPortfolios(ctx, userIDStr)
	if err != nil || len(portfolios) == 0 {
		return h.sendOrEdit(c, "⚠️ Nenhuma carteira encontrada na sua conta.")
	}

	portfolioID, portfolioName := h.resolveActivePortfolio(ctx, chatID, portfolios)
	port, positions, err := h.portfolioSvc.GetPortfolioDetails(ctx, portfolioID, userIDStr)
	if err != nil {
		slog.Error("Failed to fetch portfolio for telegram bot", "error", err, "user_id", userIDStr)
		return h.sendOrEdit(c, "❌ Ocorreu um erro ao buscar sua carteira.")
	}

	baseCurr := "R$"
	if port != nil && port.BaseCurrency != "" {
		baseCurr = getCurrencySymbol(port.BaseCurrency)
	}

	var totalValue, totalCost, totalDailyChange float64
	for _, pos := range positions {
		totalValue += pos.CurrentValue
		totalCost += pos.TotalCost
		rate := 1.0
		if pos.CurrentPrice > 1e-6 && pos.Quantity > 1e-6 {
			rate = pos.CurrentValue / (pos.CurrentPrice * pos.Quantity)
		}
		totalDailyChange += pos.DailyChange * pos.Quantity * rate
	}

	var totalFIValue float64
	var nearMaturity []fixedincome.Position
	if h.fiSvc != nil {
		fiPos, err := h.fiSvc.GetPortfolioPositions(ctx, portfolioID)
		if err == nil {
			for _, pos := range fiPos {
				totalFIValue += pos.NetValue
				totalValue += pos.NetValue
				totalCost += pos.TotalInvested

				if pos.DaysToMaturity <= 30 && !pos.IsMatured {
					nearMaturity = append(nearMaturity, pos)
				}
			}
		}

		trPos, err := h.fiSvc.GetTreasuryPositions(ctx, portfolioID)
		if err == nil {
			for _, pos := range trPos {
				totalFIValue += pos.NetValue
				totalValue += pos.NetValue
				totalCost += pos.TotalInvested

				if pos.DaysToMaturity <= 30 && !pos.IsMatured {
					nearMaturity = append(nearMaturity, fixedincome.Position{
						Asset: fixedincome.Asset{
							Institution: "Tesouro Direto",
							Type:        pos.TreasuryType,
						},
						DaysToMaturity: pos.DaysToMaturity,
					})
				}
			}
		}
	}

	totalProfitLoss := totalValue - totalCost
	totalReturnPercent := 0.0
	if totalCost > 1e-6 {
		totalReturnPercent = (totalProfitLoss / totalCost) * 100
	}

	p := message.NewPrinter(language.BrazilianPortuguese)
	msg := p.Sprintf("📊 *Resumo: %s*\n\n", escapeMarkdown(portfolioName))
	msg += p.Sprintf("💰 Valor Total: *%s %.2f*\n", baseCurr, totalValue)

	var variacaoDiaria string
	if totalDailyChange < -1e-6 {
		variacaoDiaria = p.Sprintf("🔴 %s %.2f", baseCurr, totalDailyChange)
	} else {
		variacaoDiaria = p.Sprintf("🟢 +%s %.2f", baseCurr, math.Max(0, totalDailyChange))
	}
	msg += p.Sprintf("📈 Variação Diária: *%s*\n", variacaoDiaria)

	var lucroPrejuizo string
	if totalProfitLoss < -1e-6 {
		lucroPrejuizo = p.Sprintf("🔴 %s %.2f (%.2f%%)", baseCurr, totalProfitLoss, totalReturnPercent)
	} else {
		lucroPrejuizo = p.Sprintf("🟢 +%s %.2f (%.2f%%)", baseCurr, math.Max(0, totalProfitLoss), totalReturnPercent)
	}
	msg += p.Sprintf("⚖️ Lucro/Prejuízo Total: %s\n", lucroPrejuizo)

	// Consolidação de Alocação Patrimonial por Classe de Ativo
	catTotals := make(map[string]float64)
	catNames := map[string]string{
		"STOCK":  "Ações",
		"FII":    "FIIs",
		"ETF":    "ETFs",
		"RF":     "Renda Fixa & Tesouro",
		"CRYPTO": "Cripto",
		"BDR":    "BDRs",
		"OTHER":  "Outros",
	}
	catEmojis := map[string]string{
		"STOCK":  "📈",
		"FII":    "🏢",
		"ETF":    "🌐",
		"RF":     "💵",
		"CRYPTO": "₿",
		"BDR":    "📦",
		"OTHER":  "🎯",
	}

	for _, pos := range positions {
		catID := getMacroCategoryKey(pos.Type, pos.Ticker)
		catTotals[catID] += pos.CurrentValue
	}
	if totalFIValue > 1e-6 {
		catTotals["RF"] += totalFIValue
	}

	if totalValue > 1e-6 && len(catTotals) > 0 {
		msg += "\n🧱 *Alocação Patrimonial*\n"
		type catItem struct {
			key   string
			total float64
			pct   float64
		}
		var catList []catItem
		for k, val := range catTotals {
			if val > 1e-6 {
				catList = append(catList, catItem{
					key:   k,
					total: val,
					pct:   (val / totalValue) * 100,
				})
			}
		}
		sort.Slice(catList, func(i, j int) bool {
			return catList[i].total > catList[j].total
		})

		for _, item := range catList {
			name := catNames[item.key]
			emoji := catEmojis[item.key]
			msg += p.Sprintf("• %s %s: *%s %.2f* (%.2f%%)\n", emoji, name, baseCurr, item.total, item.pct)
		}
	}

	if len(nearMaturity) > 0 {
		msg += "\n⚠️ *Vencimentos Próximos (Renda Fixa)*\n"
		for _, pos := range nearMaturity {
			msg += p.Sprintf("• `%s` (%s): Vence em %d dias\n", pos.Asset.Institution, pos.Asset.Type, pos.DaysToMaturity)
		}
	}

	sortedPos := make([]portfolio.Position, len(positions))
	copy(sortedPos, positions)
	sort.Slice(sortedPos, func(i, j int) bool {
		return sortedPos[i].DailyChangePercent > sortedPos[j].DailyChangePercent
	})

	var risers []portfolio.Position
	var fallers []portfolio.Position

	for _, pos := range sortedPos {
		if pos.DailyChangePercent > 1e-6 {
			risers = append(risers, pos)
		} else if pos.DailyChangePercent < -1e-6 {
			fallers = append(fallers, pos)
		}
	}

	if len(risers) > 0 {
		msg += p.Sprintf("\n🚀 *Maiores Altas do Dia*\n")
		limit := 5
		if len(risers) < 5 {
			limit = len(risers)
		}
		for i := 0; i < limit; i++ {
			msg += formatPositionMover(p, risers[i], true)
		}
	}

	if len(fallers) > 0 {
		msg += p.Sprintf("\n📉 *Maiores Baixas do Dia*\n")
		limit := 5
		if len(fallers) < 5 {
			limit = len(fallers)
		}
		for i := len(fallers) - 1; i >= len(fallers)-limit; i-- {
			msg += formatPositionMover(p, fallers[i], false)
		}
	}

	if h.marketSvc != nil {
		if benchmarks, err := h.marketSvc.GetBenchmarks(ctx); err == nil && benchmarks != nil {
			var bmItems []struct {
				name          string
				changePercent float64
			}
			if benchmarks.IBOV != nil {
				bmItems = append(bmItems, struct {
					name          string
					changePercent float64
				}{name: "IBOV", changePercent: benchmarks.IBOV.ChangePercent})
			}
			if benchmarks.IFIX != nil {
				bmItems = append(bmItems, struct {
					name          string
					changePercent float64
				}{name: "IFIX", changePercent: benchmarks.IFIX.ChangePercent})
			}
			if benchmarks.SP500 != nil {
				bmItems = append(bmItems, struct {
					name          string
					changePercent float64
				}{name: "S&P 500", changePercent: benchmarks.SP500.ChangePercent})
			}
			if benchmarks.USDBRL != nil {
				bmItems = append(bmItems, struct {
					name          string
					changePercent float64
				}{name: "Dólar", changePercent: benchmarks.USDBRL.ChangePercent})
			}

			if len(bmItems) > 0 {
				msg += "\n📊 *Benchmarks do Dia*\n"
				for _, item := range bmItems {
					var emoji string
					if item.changePercent > 1e-6 {
						emoji = "🟢"
					} else if item.changePercent < -1e-6 {
						emoji = "🔴"
					} else {
						emoji = "⚪"
					}
					msg += p.Sprintf("• %s *%s:* %+.2f%%\n", emoji, item.name, item.changePercent)
				}
			}
		}
	}

	menu := &telebot.ReplyMarkup{}
	btnRefresh := menu.Data("🔄 Atualizar", "btn_resumo")
	btnAtivos := menu.Data("📋 Todos os Ativos", "btn_ativos")
	btnBack := menu.Data("⬅️ Voltar ao Menu", "btn_menu")
	menu.Inline(menu.Row(btnRefresh, btnAtivos), menu.Row(btnBack))

	return h.sendOrEdit(c, msg, telebot.ModeMarkdown, menu)
}

func getMacroCategoryDisplay(catKey string) (string, string) {
	switch catKey {
	case "STOCK":
		return "📈", "Ações"
	case "FII":
		return "🏢", "FIIs"
	case "ETF":
		return "🌐", "ETFs"
	case "BDR":
		return "📦", "BDRs"
	case "CRYPTO":
		return "₿", "Cripto"
	default:
		return "📋", "Todos"
	}
}

func (h *Handlers) HandleAssetList(c telebot.Context) error {
	defer c.Respond()
	rawData := c.Data()
	page := 0
	sortBy := "VAL"
	catFilter := "ALL"
	if rawData != "" {
		parts := strings.SplitN(rawData, ":", 3)
		if len(parts) >= 2 {
			fmt.Sscanf(parts[0], "%d", &page)
			sortBy = strings.ToUpper(parts[1])
			if len(parts) == 3 {
				catFilter = strings.ToUpper(strings.TrimSpace(parts[2]))
			}
		} else {
			fmt.Sscanf(rawData, "%d", &page)
		}
	}
	if sortBy != "VAL" && sortBy != "RET" && sortBy != "AZ" {
		sortBy = "VAL"
	}
	if catFilter != "ALL" && catFilter != "STOCK" && catFilter != "FII" && catFilter != "ETF" && catFilter != "BDR" && catFilter != "CRYPTO" {
		catFilter = "ALL"
	}

	userIDStr, err := h.getUserID(c)
	if err != nil {
		return err
	}

	ctx, cancel := h.getContext(c)
	defer cancel()

	var chatID int64
	if c.Chat() != nil {
		chatID = c.Chat().ID
		_ = h.svc.ClearConversationState(ctx, chatID)
	}

	portfolios, err := h.portfolioSvc.GetPortfolios(ctx, userIDStr)
	if err != nil || len(portfolios) == 0 {
		return h.sendOrEdit(c, "⚠️ Nenhuma carteira encontrada na sua conta.")
	}

	portfolioID, portfolioName := h.resolveActivePortfolio(ctx, chatID, portfolios)
	port, positions, err := h.portfolioSvc.GetPortfolioDetails(ctx, portfolioID, userIDStr)
	if err != nil {
		slog.Error("Failed to fetch portfolio for telegram bot", "error", err, "user_id", userIDStr)
		return h.sendOrEdit(c, "❌ Ocorreu um erro ao buscar sua carteira.")
	}

	baseCurr := "R$"
	if port != nil && port.BaseCurrency != "" {
		baseCurr = getCurrencySymbol(port.BaseCurrency)
	}

	if len(positions) == 0 {
		menu := &telebot.ReplyMarkup{}
		btnBack := menu.Data("⬅️ Voltar ao Resumo", "btn_resumo")
		btnMenu := menu.Data("🏠 Menu", "btn_menu")
		menu.Inline(menu.Row(btnBack, btnMenu))
		return h.sendOrEdit(c, fmt.Sprintf("📋 *Ativos: %s*\n\nNenhum ativo encontrado nesta carteira.", escapeMarkdown(portfolioName)), telebot.ModeMarkdown, menu)
	}

	totalPortValue := 0.0
	totalPortCost := 0.0
	presentCats := make(map[string]bool)
	for _, pos := range positions {
		totalPortValue += pos.CurrentValue
		totalPortCost += pos.TotalCost
		presentCats[getMacroCategoryKey(pos.Type, pos.Ticker)] = true
	}

	if catFilter != "ALL" && !presentCats[catFilter] {
		catFilter = "ALL"
	}

	var posByValue []portfolio.Position
	catValue := 0.0
	catCost := 0.0
	for _, pos := range positions {
		if catFilter == "ALL" || getMacroCategoryKey(pos.Type, pos.Ticker) == catFilter {
			posByValue = append(posByValue, pos)
			catValue += pos.CurrentValue
			catCost += pos.TotalCost
		}
	}

	sort.Slice(posByValue, func(i, j int) bool {
		switch sortBy {
		case "RET":
			retI, retJ := 0.0, 0.0
			if posByValue[i].TotalCost > 1e-6 {
				retI = ((posByValue[i].CurrentValue - posByValue[i].TotalCost) / posByValue[i].TotalCost) * 100
			}
			if posByValue[j].TotalCost > 1e-6 {
				retJ = ((posByValue[j].CurrentValue - posByValue[j].TotalCost) / posByValue[j].TotalCost) * 100
			}
			return retI > retJ
		case "AZ":
			return cleanTickerForDisplay(posByValue[i].Ticker) < cleanTickerForDisplay(posByValue[j].Ticker)
		default:
			return posByValue[i].CurrentValue > posByValue[j].CurrentValue
		}
	})

	pageSize := 10
	totalPages := (len(posByValue) + pageSize - 1) / pageSize
	if page < 0 {
		page = 0
	}
	start := page * pageSize
	if start >= len(posByValue) {
		start = 0
		page = 0
	}
	end := start + pageSize
	if end > len(posByValue) {
		end = len(posByValue)
	}

	p := message.NewPrinter(language.BrazilianPortuguese)
	msg := p.Sprintf("📋 *Ativos: %s*\n", escapeMarkdown(portfolioName))
	if catFilter != "ALL" {
		catEmoji, catName := getMacroCategoryDisplay(catFilter)
		catPct := 0.0
		if totalPortValue > 1e-6 {
			catPct = (catValue / totalPortValue) * 100
		}
		msg += p.Sprintf("%s *%s:* *%s %s* (%.1f%% da carteira | Custo: %s %s)\n",
			catEmoji, catName, baseCurr, formatFinancialPrice(p, catValue), catPct, baseCurr, formatFinancialPrice(p, catCost))
	} else if totalPortValue > 1e-6 {
		msg += p.Sprintf("💰 Patrimônio em Ativos: *%s %s* (Custo: %s %s)\n", baseCurr, formatFinancialPrice(p, totalPortValue), baseCurr, formatFinancialPrice(p, totalPortCost))
	}
	msg += p.Sprintf("_Página %d de %d_\n\n", page+1, totalPages)

	for _, pos := range posByValue[start:end] {
		var emoji string
		if pos.DailyChangePercent > 1e-6 {
			emoji = "🟢"
		} else if pos.DailyChangePercent < -1e-6 {
			emoji = "🔴"
		} else {
			emoji = "⚪"
		}

		curr := getCurrencySymbol(pos.Currency)
		tickerClean := cleanTickerForDisplay(pos.Ticker)

		avgPrice := pos.AveragePrice
		if avgPrice <= 1e-6 && pos.Quantity > 1e-6 && pos.TotalCost > 1e-6 {
			avgPrice = pos.TotalCost / pos.Quantity
		}

		totalReturn := 0.0
		profitLoss := pos.CurrentValue - pos.TotalCost
		if pos.TotalCost > 1e-6 {
			totalReturn = (profitLoss / pos.TotalCost) * 100
		}

		if pos.Quantity > 1e-6 && pos.CurrentValue > 1e-6 {
			weightStr := ""
			if totalPortValue > 1e-6 {
				weightStr = p.Sprintf(" (%.1f%%)", (pos.CurrentValue/totalPortValue)*100)
			}
			msg += p.Sprintf("%s `%s` • %s cotas • %s %s%s\n",
				emoji, tickerClean, formatQuantity(pos.Quantity), curr, formatFinancialPrice(p, pos.CurrentValue), weightStr)
		} else {
			msg += p.Sprintf("%s `%s`\n", emoji, tickerClean)
		}

		if avgPrice > 1e-6 && pos.CurrentPrice > 1e-6 {
			msg += p.Sprintf("   PM: %s %s → Atual: %s %s\n",
				curr, formatUnitPrice(p, avgPrice), curr, formatFinancialPrice(p, pos.CurrentPrice))
		} else if avgPrice > 1e-6 {
			msg += p.Sprintf("   PM: %s %s\n", curr, formatUnitPrice(p, avgPrice))
		} else if pos.CurrentPrice > 1e-6 {
			msg += p.Sprintf("   Atual: %s %s\n", curr, formatFinancialPrice(p, pos.CurrentPrice))
		}

		if pos.TotalCost > 1e-6 && pos.CurrentValue > 1e-6 {
			plSign := ""
			if profitLoss > 1e-6 {
				plSign = "+"
			}
			msg += p.Sprintf("   Dia: %+.2f%% | L/P: %+.2f%% (%s%s %s)\n",
				pos.DailyChangePercent, totalReturn, plSign, curr, formatFinancialPrice(p, profitLoss))
		} else {
			msg += p.Sprintf("   Dia: %+.2f%% | L/P: %+.2f%%\n",
				pos.DailyChangePercent, totalReturn)
		}
	}

	buildAssetsData := func(pg int, s, cat string) string {
		if cat == "ALL" {
			return fmt.Sprintf("%d:%s", pg, s)
		}
		return fmt.Sprintf("%d:%s:%s", pg, s, cat)
	}

	menu := &telebot.ReplyMarkup{}
	var rows []telebot.Row

	if len(presentCats) >= 2 {
		var catBtns []telebot.Btn
		allPrefix := "📋"
		if catFilter == "ALL" {
			allPrefix = "▪️"
		}
		catBtns = append(catBtns, menu.Data(allPrefix+" Todos", "btn_ativos", buildAssetsData(0, sortBy, "ALL")))
		for _, ck := range []string{"STOCK", "FII", "ETF", "BDR", "CRYPTO"} {
			if !presentCats[ck] {
				continue
			}
			cEmoji, cName := getMacroCategoryDisplay(ck)
			if catFilter == ck {
				cEmoji = "▪️"
			}
			catBtns = append(catBtns, menu.Data(cEmoji+" "+cName, "btn_ativos", buildAssetsData(0, sortBy, ck)))
		}
		for i := 0; i < len(catBtns); i += 3 {
			endIdx := i + 3
			if endIdx > len(catBtns) {
				endIdx = len(catBtns)
			}
			rows = append(rows, menu.Row(catBtns[i:endIdx]...))
		}
	}

	btnSortVal := menu.Data(fmt.Sprintf("%s Valor", map[bool]string{true: "▪️", false: "💰"}[sortBy == "VAL"]), "btn_ativos", buildAssetsData(0, "VAL", catFilter))
	btnSortRet := menu.Data(fmt.Sprintf("%s Lucro%%", map[bool]string{true: "▪️", false: "📈"}[sortBy == "RET"]), "btn_ativos", buildAssetsData(0, "RET", catFilter))
	btnSortAZ := menu.Data(fmt.Sprintf("%s A-Z", map[bool]string{true: "▪️", false: "🔤"}[sortBy == "AZ"]), "btn_ativos", buildAssetsData(0, "AZ", catFilter))
	rows = append(rows, menu.Row(btnSortVal, btnSortRet, btnSortAZ))

	var navBtns []telebot.Btn
	if start > 0 {
		navBtns = append(navBtns, menu.Data("⬅️ Anterior", "btn_ativos", buildAssetsData(page-1, sortBy, catFilter)))
	}
	if end < len(posByValue) {
		navBtns = append(navBtns, menu.Data("Próxima ➡️", "btn_ativos", buildAssetsData(page+1, sortBy, catFilter)))
	}
	if len(navBtns) > 0 {
		rows = append(rows, menu.Row(navBtns...))
	}

	btnRefresh := menu.Data("🔄 Atualizar", "btn_ativos", buildAssetsData(page, sortBy, catFilter))
	btnOp := menu.Data("💵 Lançar Operação", "btn_operacao")
	btnCotacao := menu.Data("📈 Cotação", "btn_cotacao")
	rows = append(rows, menu.Row(btnRefresh, btnOp, btnCotacao))

	btnBack := menu.Data("⬅️ Voltar ao Resumo", "btn_resumo")
	btnMenu := menu.Data("🏠 Menu", "btn_menu")
	rows = append(rows, menu.Row(btnBack, btnMenu))
	menu.Inline(rows...)

	return h.sendOrEdit(c, msg, telebot.ModeMarkdown, menu)
}

func getMacroCategoryKey(assetType, ticker string) string {
	tUpper := strings.ToUpper(strings.TrimSpace(ticker))
	typeUpper := strings.ToUpper(strings.TrimSpace(assetType))

	if strings.Contains(typeUpper, "ETF") {
		return "ETF"
	}
	if strings.Contains(typeUpper, "CRYPTO") {
		return "CRYPTO"
	}
	if strings.Contains(typeUpper, "BDR") {
		return "BDR"
	}
	if strings.Contains(typeUpper, "RF") || strings.Contains(typeUpper, "FIXED") {
		return "RF"
	}
	if typeUpper == asset.TypeFII || typeUpper == asset.TypeFIAGRO {
		return "FII"
	}
	if strings.Contains(typeUpper, "STOCK") {
		return "STOCK"
	}
	switch asset.DetermineType(tUpper, asset.ClassificationInput{}) {
	case asset.TypeCrypto:
		return "CRYPTO"
	case asset.TypeBDR:
		return "BDR"
	default:
		return "STOCK"
	}
}

func (h *Handlers) HandleChangePortfolio(c telebot.Context) error {
	defer c.Respond()
	userIDStr, err := h.getUserID(c)
	if err != nil {
		return err
	}

	ctx, cancel := h.getContext(c)
	defer cancel()

	var chatID int64
	if c.Chat() != nil {
		chatID = c.Chat().ID
		_ = h.svc.ClearConversationState(ctx, chatID)
	}

	portfolios, err := h.portfolioSvc.GetPortfolios(ctx, userIDStr)
	if err != nil || len(portfolios) == 0 {
		return c.Edit("⚠️ Nenhuma carteira encontrada na sua conta.")
	}

	activeID, _ := h.resolveActivePortfolio(ctx, chatID, portfolios)

	menu := &telebot.ReplyMarkup{}
	var rows []telebot.Row

	for _, p := range portfolios {
		label := fmt.Sprintf("📂 %s", p.Name)
		if p.ID == activeID {
			label = fmt.Sprintf("✅ %s (Ativa)", p.Name)
		}
		btn := menu.Data(label, "btn_sel_port_"+p.ID)
		rows = append(rows, menu.Row(btn))
	}
	btnBack := menu.Data("⬅️ Voltar ao Menu", "btn_menu")
	rows = append(rows, menu.Row(btnBack))

	menu.Inline(rows...)
	return c.Edit("Qual carteira você deseja definir como Ativa?", menu)
}

func (h *Handlers) handleSelectedPortfolio(c telebot.Context, portfolioID string) error {
	defer c.Respond()
	userIDStr, err := h.getUserID(c)
	if err != nil {
		return err
	}

	ctx, cancel := h.getContext(c)
	defer cancel()

	if c.Chat() != nil {
		_ = h.svc.ClearConversationState(ctx, c.Chat().ID)
	}

	portfolios, err := h.portfolioSvc.GetPortfolios(ctx, userIDStr)
	if err != nil {
		return c.Edit("❌ Erro ao buscar carteiras.")
	}

	var pName string
	for _, p := range portfolios {
		if p.ID == portfolioID {
			pName = p.Name
			break
		}
	}

	if pName == "" {
		return c.Edit("❌ Carteira inválida.")
	}

	err = h.svc.SetActivePortfolio(ctx, c.Chat().ID, portfolioID)
	if err != nil {
		slog.Error("Failed to set active portfolio", "error", err)
		return c.Edit("❌ Erro interno ao salvar carteira ativa.")
	}

	// Após trocar com sucesso, voltar ao menu
	return h.sendOrEditMenu(c)
}

func formatPositionMover(p *message.Printer, pos portfolio.Position, isRiser bool) string {
	if p == nil {
		p = message.NewPrinter(language.BrazilianPortuguese)
	}
	sign := ""
	if isRiser {
		sign = "+"
	}
	line := p.Sprintf("• `%s`: "+sign+"%.2f%%\n", cleanTickerForDisplay(pos.Ticker), pos.DailyChangePercent)
	if pos.CurrentPrice > 1e-6 {
		curr := getCurrencySymbol(pos.Currency)
		if pos.OpenPrice > 1e-6 {
			line += p.Sprintf("  Abert. %s %s → Atual %s %s\n", curr, formatFinancialPrice(p, pos.OpenPrice), curr, formatFinancialPrice(p, pos.CurrentPrice))
		} else {
			line += p.Sprintf("  Atual %s %s\n", curr, formatFinancialPrice(p, pos.CurrentPrice))
		}
	}
	return line
}
