package portfolio

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

const (
	stockMonthlyExemptionLimit = 20000.0

	taxClassActionsB3 = "Ações B3"
	taxClassFIIFiagro = "FIIs / FIAGRO"
	taxClassExterior  = "Exterior / BDR / ETF"
)

var (
	allTaxClasses = []string{taxClassActionsB3, taxClassFIIFiagro, taxClassExterior}
	brtFixedZone  = time.FixedZone("BRT", -3*3600)
)

// IrpfClassYearSummary agrega vendas, lucro/prejuízo realizado e prejuízo compensável por classe fiscal em um ano.
type IrpfClassYearSummary struct {
	TaxClass                 string  `json:"tax_class"`
	SalesVolume              float64 `json:"sales_volume"`
	RealizedGain             float64 `json:"realized_gain"`
	RealizedLoss             float64 `json:"realized_loss"`
	NetRealized              float64 `json:"net_realized"`
	AccumulatedLossEndOfYear float64 `json:"accumulated_loss_end_of_year"`
}

// IrpfYearSummary representa o consolidado anual de proventos e resultados realizados para apoio ao IRPF.
type IrpfYearSummary struct {
	Year            int                    `json:"year"`
	ExemptDividends float64                `json:"exempt_dividends"`
	FIIYields       float64                `json:"fii_yields"`
	JCPNet          float64                `json:"jcp_net"`
	JCPIRWithheld   float64                `json:"jcp_ir_withheld"`
	RFAccruedYields float64                `json:"rf_accrued_yields"`
	Classes         []IrpfClassYearSummary `json:"classes"`
}

// IrpfAssetCostBasisItem representa um ativo com custo de aquisição para a ficha de Bens e Direitos.
type IrpfAssetCostBasisItem struct {
	ID           string  `json:"id"`
	Category     string  `json:"category"`
	Ticker       string  `json:"ticker"`
	Label        string  `json:"label"`
	Quantity     float64 `json:"quantity"`
	AvgPrice     float64 `json:"avg_price"`
	TotalCost    float64 `json:"total_cost"`
	CurrentValue float64 `json:"current_value"`
}

// TaxPreviewResponse consolida a prévia anual de IRPF calculada no servidor a partir do PositionCalculator.
type TaxPreviewResponse struct {
	Years          []int                    `json:"years"`
	ByYear         map[int]IrpfYearSummary  `json:"by_year"`
	BensEDireitos  []IrpfAssetCostBasisItem `json:"bens_e_direitos"`
	TotalCostBasis float64                  `json:"total_cost_basis"`
	HasAnyData     bool                     `json:"has_any_data"`
}

// ClassifyTaxAssetClass classifica um ativo nas três classes fiscais utilizadas na apuração de ganho de capital.
func ClassifyTaxAssetClass(assetType, currency string) string {
	t := strings.ToUpper(strings.TrimSpace(assetType))
	if t == "FII" || t == "FIAGRO" {
		return taxClassFIIFiagro
	}
	isBrStock := t == "STOCK_BR" || t == "STOCK" || t == "EQUITY_BR"
	if isBrStock && strings.ToUpper(strings.TrimSpace(currency)) != "USD" {
		return taxClassActionsB3
	}
	return taxClassExterior
}

func irpfTxSortRank(txType string) int {
	if txType == "SPLIT" || txType == "REVERSE_SPLIT" {
		return 0
	}
	if txType == "SELL" || txType == "CONVERSION_OUT" {
		return 2
	}
	return 1
}

func taxAssetKey(tx Transaction) string {
	if tx.AssetID != "" {
		return tx.AssetID
	}
	return market.CleanTicker(tx.Ticker)
}

type monthlyClassStat struct {
	year     int
	month    int
	taxClass string
	sales    float64
	gain     float64
	loss     float64
}

type divYearBucket struct {
	exemptDividends float64
	fiiYields       float64
	jcpNet          float64
	jcpIRWithheld   float64
}

type taxAssetEntry struct {
	assetID   string
	ticker    string
	name      string
	assetType string
	currency  string
	calc      PositionCalculator
}

// GetPortfolioTaxPreview calcula a prévia anual de IRPF da carteira reutilizando o PositionCalculator
// em uma única leitura de carteira/transações e sem efeitos colaterais de enriquecimento de setor/fundamentos.
func (s *Service) GetPortfolioTaxPreview(ctx context.Context, userID, portfolioID string) (*TaxPreviewResponse, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(portfolioID) == "" {
		return nil, fmt.Errorf("usuário e carteira são obrigatórios")
	}

	p, err := s.repo.GetPortfolioByID(ctx, portfolioID, userID)
	if err != nil {
		return nil, errors.New("carteira não encontrada ou acesso não autorizado")
	}
	baseCurrency := "BRL"
	if p != nil && p.BaseCurrency != "" {
		baseCurrency = p.BaseCurrency
	}

	txs, err := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	if err != nil {
		return nil, fmt.Errorf("erro ao carregar transações da carteira: %w", err)
	}

	divs := s.calculateDividendsFromTransactions(ctx, baseCurrency, txs)

	yearsSet := make(map[int]bool)
	divByYear := make(map[int]*divYearBucket)

	for _, d := range divs {
		refDate := d.PaymentDate
		if refDate.IsZero() || refDate.Year() <= 1 {
			refDate = d.CumDate
		}
		if refDate.IsZero() || refDate.Year() <= 1 || d.NetAmount <= calculator.FinancialEpsilon {
			continue
		}
		year := refDate.Year()
		yearsSet[year] = true
		bucket, ok := divByYear[year]
		if !ok {
			bucket = &divYearBucket{}
			divByYear[year] = bucket
		}
		assetType := strings.ToUpper(strings.TrimSpace(d.AssetType))
		if strings.Contains(strings.ToLower(d.Type), "jcp") {
			bucket.jcpNet += d.NetAmount
			withheld := (d.NetAmount / 0.85) * 0.15
			if d.GrossAmount > d.NetAmount+calculator.FinancialEpsilon {
				withheld = d.GrossAmount - d.NetAmount
			}
			bucket.jcpIRWithheld += withheld
		} else if assetType == "FII" || assetType == "FIAGRO" {
			bucket.fiiYields += d.NetAmount
		} else {
			bucket.exemptDividends += d.NetAmount
		}
	}

	validTxs := make([]Transaction, 0, len(txs))
	for _, tx := range txs {
		if tx.ExecutedAt.IsZero() || tx.ExecutedAt.Year() <= 1 || tx.Quantity <= calculator.FinancialEpsilon {
			continue
		}
		validTxs = append(validTxs, tx)
	}

	sort.SliceStable(validTxs, func(i, j int) bool {
		di := normalizeDateUTC(validTxs[i].ExecutedAt)
		dj := normalizeDateUTC(validTxs[j].ExecutedAt)
		if !di.Equal(dj) {
			return di.Before(dj)
		}
		ri := irpfTxSortRank(validTxs[i].Type)
		rj := irpfTxSortRank(validTxs[j].Type)
		if ri != rj {
			return ri < rj
		}
		return validTxs[i].CreatedAt.Before(validTxs[j].CreatedAt)
	})

	assets := make(map[string]*taxAssetEntry)
	monthlyStats := make(map[string]*monthlyClassStat)

	for _, tx := range validTxs {
		year := tx.ExecutedAt.Year()
		month := int(tx.ExecutedAt.Month())
		yearsSet[year] = true

		key := taxAssetKey(tx)
		entry, ok := assets[key]
		if !ok {
			entry = &taxAssetEntry{
				assetID:   tx.AssetID,
				ticker:    tx.Ticker,
				name:      tx.AssetName,
				assetType: tx.AssetType,
				currency:  tx.Currency,
			}
			assets[key] = entry
		}

		prevQty := entry.calc.Quantity
		prevPnL := entry.calc.RealizedPnL
		entry.calc.Apply(tx)

		if tx.Type != "SELL" {
			continue
		}

		fx := tx.ExchangeRate
		if calculator.FloatIsZero(fx) {
			fx = 1.0
		}
		saleProceeds := math.Max(0, ((tx.Quantity*tx.UnitPrice)-tx.Fee)*fx)
		// Para vendas órfãs (sem histórico prévio de compra), assume custo zero para manter consistência com sales_volume.
		pnl := saleProceeds
		if prevQty > calculator.FinancialEpsilon {
			pnl = entry.calc.RealizedPnL - prevPnL
		}

		taxClass := ClassifyTaxAssetClass(tx.AssetType, tx.Currency)
		statKey := fmt.Sprintf("%s|%04d-%02d", taxClass, year, month)
		stat, ok := monthlyStats[statKey]
		if !ok {
			stat = &monthlyClassStat{
				year:     year,
				month:    month,
				taxClass: taxClass,
			}
			monthlyStats[statKey] = stat
		}
		stat.sales += saleProceeds
		if pnl >= -calculator.FinancialEpsilon {
			stat.gain += math.Max(0, pnl)
		} else {
			stat.loss += math.Abs(pnl)
		}
	}

	years := make([]int, 0, len(yearsSet))
	if len(yearsSet) == 0 {
		years = append(years, time.Now().In(brtFixedZone).Year())
	} else {
		for y := range yearsSet {
			years = append(years, y)
		}
		sort.Sort(sort.Reverse(sort.IntSlice(years)))
	}

	yearsAsc := make([]int, len(years))
	copy(yearsAsc, years)
	sort.Ints(yearsAsc)

	byYear := make(map[int]IrpfYearSummary, len(yearsAsc))
	for _, y := range yearsAsc {
		summary := IrpfYearSummary{
			Year:    y,
			Classes: make([]IrpfClassYearSummary, len(allTaxClasses)),
		}
		if b, ok := divByYear[y]; ok {
			summary.ExemptDividends = b.exemptDividends
			summary.FIIYields = b.fiiYields
			summary.JCPNet = b.jcpNet
			summary.JCPIRWithheld = b.jcpIRWithheld
		}
		for i, tc := range allTaxClasses {
			summary.Classes[i] = IrpfClassYearSummary{TaxClass: tc}
		}
		byYear[y] = summary
	}

	for classIdx, taxClass := range allTaxClasses {
		classMonths := make([]*monthlyClassStat, 0)
		for _, stat := range monthlyStats {
			if stat.taxClass == taxClass {
				classMonths = append(classMonths, stat)
			}
		}
		sort.Slice(classMonths, func(i, j int) bool {
			if classMonths[i].year != classMonths[j].year {
				return classMonths[i].year < classMonths[j].year
			}
			return classMonths[i].month < classMonths[j].month
		})

		lossPool := 0.0
		cursor := 0
		for _, y := range yearsAsc {
			summary := byYear[y]
			target := &summary.Classes[classIdx]
			for cursor < len(classMonths) && classMonths[cursor].year == y {
				cm := classMonths[cursor]
				target.SalesVolume += cm.sales
				target.RealizedGain += cm.gain
				target.RealizedLoss += cm.loss
				netPnL := cm.gain - cm.loss
				target.NetRealized += netPnL

				if netPnL < -calculator.FinancialEpsilon {
					lossPool += math.Abs(netPnL)
				} else if netPnL > calculator.FinancialEpsilon {
					isExemptBrStockMonth := taxClass == taxClassActionsB3 && cm.sales <= stockMonthlyExemptionLimit+calculator.FinancialEpsilon
					if !isExemptBrStockMonth {
						lossPool = math.Max(0, lossPool-netPnL)
					}
				}
				cursor++
			}
			target.AccumulatedLossEndOfYear = lossPool
			byYear[y] = summary
		}
	}

	bensEDireitos := make([]IrpfAssetCostBasisItem, 0, len(assets))
	for _, entry := range assets {
		if !entry.calc.IsActive() || entry.calc.TotalCost <= calculator.FinancialEpsilon {
			continue
		}
		idKey := entry.assetID
		if idKey == "" {
			idKey = entry.ticker
		}
		label := entry.name
		if label == "" {
			label = entry.ticker
		}
		currentVal := entry.calc.TotalCost
		if quote, errQ := s.marketService.GetQuote(ctx, entry.ticker); errQ == nil && quote != nil && quote.Price > calculator.FinancialEpsilon {
			rate := 1.0
			if entry.currency != "" && entry.currency != baseCurrency {
				rate = s.getCurrencyRate(ctx, entry.currency, baseCurrency)
			}
			val, _, _ := calculator.CalculatePositionMetrics(entry.calc.Quantity, quote.Price, entry.calc.TotalCost, rate)
			currentVal = val
		}
		bensEDireitos = append(bensEDireitos, IrpfAssetCostBasisItem{
			ID:           "rv-" + idKey,
			Category:     entry.assetType,
			Ticker:       entry.ticker,
			Label:        label,
			Quantity:     entry.calc.Quantity,
			AvgPrice:     entry.calc.AvgPrice,
			TotalCost:    entry.calc.TotalCost,
			CurrentValue: currentVal,
		})
	}

	if s.fiService != nil {
		if fiPos, errFI := s.fiService.GetPortfolioPositions(ctx, portfolioID); errFI != nil {
			slog.WarnContext(ctx, "falha ao buscar posições de renda fixa para prévia de IRPF", slog.String("portfolio_id", portfolioID), slog.Any("error", errFI))
		} else {
			for _, fp := range fiPos {
				if fp.TotalInvested <= calculator.FinancialEpsilon {
					continue
				}
				inst := fp.Asset.Institution
				if inst == "" {
					inst = "Renda Fixa"
				}
				fiType := fp.Asset.Type
				if fiType == "" {
					fiType = "RF"
				}
				label := fmt.Sprintf("%s (%s)", inst, fiType)
				idKey := fp.Asset.ID
				if idKey == "" {
					idKey = label
				}
				bensEDireitos = append(bensEDireitos, IrpfAssetCostBasisItem{
					ID:           "fi-" + idKey,
					Category:     fiType,
					Ticker:       label,
					Label:        label,
					Quantity:     1,
					AvgPrice:     fp.TotalInvested,
					TotalCost:    fp.TotalInvested,
					CurrentValue: fp.NetValue,
				})
			}
		}
		if tdPos, errTD := s.fiService.GetTreasuryPositions(ctx, portfolioID); errTD != nil {
			slog.WarnContext(ctx, "falha ao buscar posições do tesouro para prévia de IRPF", slog.String("portfolio_id", portfolioID), slog.Any("error", errTD))
		} else {
			for _, tp := range tdPos {
				if tp.TotalInvested <= calculator.FinancialEpsilon {
					continue
				}
				bensEDireitos = append(bensEDireitos, IrpfAssetCostBasisItem{
					ID:           "td-" + tp.TransactionID,
					Category:     "TESOURO",
					Ticker:       tp.Ticker,
					Label:        tp.Ticker,
					Quantity:     tp.Quantity,
					AvgPrice:     tp.UnitPrice,
					TotalCost:    tp.TotalInvested,
					CurrentValue: tp.NetValue,
				})
			}
		}
	}

	sort.Slice(bensEDireitos, func(i, j int) bool {
		return bensEDireitos[i].TotalCost > bensEDireitos[j].TotalCost
	})

	totalCostBasis := 0.0
	for _, item := range bensEDireitos {
		totalCostBasis += item.TotalCost
	}

	return &TaxPreviewResponse{
		Years:          years,
		ByYear:         byYear,
		BensEDireitos:  bensEDireitos,
		TotalCostBasis: totalCostBasis,
		HasAnyData:     len(yearsSet) > 0 || len(bensEDireitos) > 0,
	}, nil
}
