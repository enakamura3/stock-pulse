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
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
)

// GetPortfolioPerformance gera a rentabilidade diária agregada e comparações contra benchmarks para a carteira.
func (s *Service) GetPortfolioPerformance(ctx context.Context, portfolioID string, userID string, period string, filterTickers []string) ([]PerformancePoint, error) {
	// Valida se a carteira pertence ao usuário
	p, err := s.repo.GetPortfolioByID(ctx, portfolioID, userID)
	if err != nil {
		return nil, errors.New("carteira não encontrada ou acesso não autorizado")
	}

	// Carrega todas as transações
	txs, err := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	if err != nil {
		return nil, fmt.Errorf("erro ao carregar transações: %w", err)
	}
	if len(txs) == 0 {
		return []PerformancePoint{}, nil
	}

	// Filtra as transações caso o usuário tenha selecionado uma categoria específica
	if len(filterTickers) > 0 {
		tickerMap := make(map[string]bool)
		for _, t := range filterTickers {
			tickerMap[t] = true
		}
		filteredTxs := make([]Transaction, 0)
		for _, tx := range txs {
			if tickerMap[tx.Ticker] {
				filteredTxs = append(filteredTxs, tx)
			}
		}
		txs = filteredTxs
	}

	if len(txs) == 0 {
		return []PerformancePoint{}, nil
	}

	// Ordena cronologicamente do mais antigo para o mais novo (desempate por ordem de criação no mesmo dia)
	sort.Slice(txs, func(i, j int) bool {
		if txs[i].ExecutedAt.Equal(txs[j].ExecutedAt) {
			return txs[i].CreatedAt.Before(txs[j].CreatedAt)
		}
		return txs[i].ExecutedAt.Before(txs[j].ExecutedAt)
	})

	// Determina janela temporal da consulta
	endDate := time.Now()
	var startDate time.Time
	switch strings.ToUpper(period) {
	case "1M":
		startDate = endDate.AddDate(0, -1, 0)
	case "3M":
		startDate = endDate.AddDate(0, -3, 0)
	case "6M":
		startDate = endDate.AddDate(0, -6, 0)
	case "1Y":
		startDate = endDate.AddDate(-1, 0, 0)
	default: // "ALL" ou padrão
		startDate = txs[0].ExecutedAt
	}

	// Cobre o caso de a data inicial ser posterior à primeira transação
	if startDate.After(txs[0].ExecutedAt) {
		startDate = txs[0].ExecutedAt
	}

	// Busca histórico de cotações diárias para cada ativo envolvido na carteira
	assetIDsMap := make(map[string]bool)
	hasUSDAsset := false
	for _, tx := range txs {
		assetIDsMap[tx.AssetID] = true
		if tx.Currency == "USD" {
			hasUSDAsset = true
		}
	}

	// Injeta USDBRL=X se houver ativos em USD e carteira BRL
	var usdBrlID string
	if hasUSDAsset && p.BaseCurrency == "BRL" {
		id, err := s.repo.GetAssetByTicker(ctx, "USDBRL=X")
		if err == nil {
			usdBrlID = id
			assetIDsMap[id] = true
		}
	}

	// Mapeia preços históricos no formato: pricesMap[asset_id][date_string] = close_price
	pricesMap := make(map[string]map[string]float64)

	// Prepara a lista de IDs para buscar em batch
	var assetIDsToFetch []string
	for assetID := range assetIDsMap {
		pricesMap[assetID] = make(map[string]float64)
		assetIDsToFetch = append(assetIDsToFetch, assetID)
	}

	// Faz uma única query (batch) buscando todos os preços históricos da carteira
	histBatch, err := s.repo.GetDailyPricesBatch(ctx, assetIDsToFetch, txs[0].ExecutedAt, endDate)
	if err == nil {
		for _, dp := range histBatch {
			if pricesMap[dp.AssetID] == nil {
				pricesMap[dp.AssetID] = make(map[string]float64)
			}
			pricesMap[dp.AssetID][dp.PriceDate.Format("2006-01-02")] = dp.ClosePrice
		}
	}

	// Reconstrói a linha do tempo dia a dia aplicando LOCF
	var points []PerformancePoint
	currDate := startDate

	// LOCF helper
	getPriceLOCF := func(assetID string, d time.Time) float64 {
		chk := d
		for i := 0; i < 100; i++ {
			dateStr := chk.Format("2006-01-02")
			if val, ok := pricesMap[assetID][dateStr]; ok && val > 0 {
				return val
			}
			chk = chk.AddDate(0, 0, -1)
		}
		return 0.0
	}

	// Precomputa fatores acumulados de split/reverse-split futuros: O(T)
	futureSplitFactors := make(map[string]float64)
	for _, tx := range txs {
		if (tx.Type == "SPLIT" || tx.Type == "REVERSE_SPLIT") && tx.Quantity > 0 {
			if futureSplitFactors[tx.AssetID] == 0 {
				futureSplitFactors[tx.AssetID] = 1.0
			}
			if tx.Type == "SPLIT" {
				futureSplitFactors[tx.AssetID] *= tx.Quantity
			} else {
				futureSplitFactors[tx.AssetID] /= tx.Quantity
			}
		}
	}

	// Estruturas de controle de posição acumulada
	runningQuantities := make(map[string]float64)
	runningCosts := make(map[string]float64)
	dailyCurrencies := make(map[string]string)
	dailyTickers := make(map[string]string)

	txIdx := 0

	for !currDate.After(endDate) {
		dayStr := currDate.Format("2006-01-02")

		// Avança o ponteiro de transações consumindo todas as transações até currDate: O(T) amortizado
		for txIdx < len(txs) && !txs[txIdx].ExecutedAt.After(currDate) {
			tx := txs[txIdx]

			dailyCurrencies[tx.AssetID] = tx.Currency
			dailyTickers[tx.AssetID] = tx.Ticker

			rate := tx.ExchangeRate
			if rate <= calculator.FinancialEpsilon {
				rate = 1.0
			}

			if tx.Type == "BUY" || tx.Type == "BONUS" || tx.Type == "CONVERSION_IN" {
				runningQuantities[tx.AssetID] += tx.Quantity
				runningCosts[tx.AssetID] += ((tx.Quantity * tx.UnitPrice) + tx.Fee) * rate
			} else if tx.Type == "SELL" || tx.Type == "CONVERSION_OUT" {
				if runningQuantities[tx.AssetID] >= tx.Quantity {
					runningQuantities[tx.AssetID] -= tx.Quantity
					// Reduz o custo proporcionalmente
					runningCosts[tx.AssetID] = runningQuantities[tx.AssetID] * (runningCosts[tx.AssetID] / (runningQuantities[tx.AssetID] + tx.Quantity))
				} else {
					runningQuantities[tx.AssetID] = 0
					runningCosts[tx.AssetID] = 0
				}
			} else if tx.Type == "SPLIT" {
				if runningQuantities[tx.AssetID] > 0 && tx.Quantity > 0 {
					runningQuantities[tx.AssetID] = runningQuantities[tx.AssetID] * tx.Quantity
				}
				// O split agora ocorreu no passado, remove do multiplicador futuro
				if tx.Quantity > 0 && futureSplitFactors[tx.AssetID] > 0 {
					futureSplitFactors[tx.AssetID] /= tx.Quantity
				}
			} else if tx.Type == "REVERSE_SPLIT" {
				if runningQuantities[tx.AssetID] > 0 && tx.Quantity > 0 {
					runningQuantities[tx.AssetID] = math.Floor(runningQuantities[tx.AssetID] / tx.Quantity)
				}
				// O grupamento agora ocorreu no passado, remove do multiplicador futuro
				if tx.Quantity > 0 && futureSplitFactors[tx.AssetID] > 0 {
					futureSplitFactors[tx.AssetID] *= tx.Quantity
				}
			}

			txIdx++
		}

		// Calcula valor total de mercado e custo investido para a data analisada
		var totalMarketValue float64
		var totalInvested float64

		for assetID, qty := range runningQuantities {
			if qty > 0 {
				price := getPriceLOCF(assetID, currDate)
				cost := runningCosts[assetID]

				// Se o preço não for encontrado, usa o custo médio de aquisição como fallback temporário
				if math.Abs(price) < calculator.FinancialEpsilon && qty > 0 {
					price = cost / qty
				}

				// Taxa cambial do dia
				rate := 1.0
				if dailyCurrencies[assetID] != p.BaseCurrency && p.BaseCurrency == "BRL" && usdBrlID != "" {
					rate = getPriceLOCF(usdBrlID, currDate)
					if math.Abs(rate) < calculator.FinancialEpsilon {
						rate = 5.0 // Fallback seguro
					}
				}

				adjFactor := futureSplitFactors[assetID]
				if math.Abs(adjFactor) < calculator.FinancialEpsilon {
					adjFactor = 1.0
				}
				adjustedQty := qty * adjFactor

				totalMarketValue += adjustedQty * price * rate
				totalInvested += cost
			}
		}

		points = append(points, PerformancePoint{
			Date:          dayStr,
			Value:         totalMarketValue,
			TotalInvested: totalInvested,
		})

		currDate = currDate.AddDate(0, 0, 1)
	}

	// Filtra a janela final de exibição com base no período solicitado pelo usuário
	var finalPoints []PerformancePoint
	limitDate := time.Now()
	switch strings.ToUpper(period) {
	case "1M":
		limitDate = time.Now().AddDate(0, -1, 0)
	case "3M":
		limitDate = time.Now().AddDate(0, -3, 0)
	case "6M":
		limitDate = time.Now().AddDate(0, -6, 0)
	case "1Y":
		limitDate = time.Now().AddDate(-1, 0, 0)
	default:
		limitDate = startDate
	}

	for _, pt := range points {
		ptDate, err := time.Parse("2006-01-02", pt.Date)
		if err == nil && !ptDate.Before(limitDate) {
			finalPoints = append(finalPoints, pt)
		}
	}

	if len(finalPoints) == 0 {
		return finalPoints, nil
	}

	// Precomputa o fluxo de caixa diário das transações: O(T)
	// Em carteira completa, conversões são trocas internas sem fluxo externo.
	// Em séries filtradas (ex: único ticker), uma ponta isolada conta como fluxo apenas daquele recorte.
	hasConvInOnDate := make(map[string]bool)
	hasConvOutOnDate := make(map[string]bool)
	if len(filterTickers) > 0 {
		for _, tx := range txs {
			dateKey := tx.ExecutedAt.Format("2006-01-02")
			if tx.Type == "CONVERSION_IN" {
				hasConvInOnDate[dateKey] = true
			} else if tx.Type == "CONVERSION_OUT" {
				hasConvOutOnDate[dateKey] = true
			}
		}
	}

	dailyCashFlowMap := make(map[string]float64)
	for _, tx := range txs {
		rate := tx.ExchangeRate
		if rate <= calculator.FinancialEpsilon {
			rate = 1.0
		}
		dateKey := tx.ExecutedAt.Format("2006-01-02")
		switch tx.Type {
		case "BUY":
			dailyCashFlowMap[dateKey] += tx.TotalCost * rate
		case "SELL":
			dailyCashFlowMap[dateKey] -= tx.TotalCost * rate
		case "CONVERSION_IN":
			if len(filterTickers) > 0 && !hasConvOutOnDate[dateKey] {
				dailyCashFlowMap[dateKey] += tx.TotalCost * rate
			}
		case "CONVERSION_OUT":
			if len(filterTickers) > 0 && !hasConvInOnDate[dateKey] {
				dailyCashFlowMap[dateKey] -= tx.TotalCost * rate
			}
		}
	}

	// 1. TWRR da Carteira dentro da janela finalPoints: O(D)
	var cumulativeTWRR float64 = 0.0
	var prevValue float64 = 0.0

	for idx := range finalPoints {
		pt := &finalPoints[idx]
		dailyCashFlow := dailyCashFlowMap[pt.Date]

		var dailyReturn float64 = 0.0
		if idx > 0 && prevValue > calculator.FinancialEpsilon {
			// Retorno diário isolando fluxos de caixa externos (TWRR)
			dailyReturn = (pt.Value - dailyCashFlow - prevValue) / prevValue
		}

		cumulativeTWRR = (1+cumulativeTWRR)*(1+dailyReturn) - 1
		pt.ReturnPct = cumulativeTWRR * 100.0
		prevValue = pt.Value
	}

	// 2. Cálculo dos Benchmarks Reais
	startT, err := time.Parse("2006-01-02", finalPoints[0].Date)
	if err == nil {
		endT, err := time.Parse("2006-01-02", finalPoints[len(finalPoints)-1].Date)
		if err == nil {
			// Folga retroativa de 2 meses garante LOCF de feriados/fins de semana e IPCA do mês inicial.
			lookbackStartT := startT.AddDate(0, -2, 0)
			ratesByIndexer := make(map[string][]fixedincome.IndexRate)

			if s.fiService != nil {
				for _, idxName := range []string{"CDI", "IPCA", "IFIX", "IBOV", "SP500", "SP500TR", "IDIV"} {
					rates, errIdx := s.fiService.GetIndexRates(ctx, idxName, lookbackStartT, endT)
					if errIdx != nil {
						slog.WarnContext(ctx, "portfolio performance: benchmark indisponível — execute o sync de índices",
							slog.String("indexer", idxName),
							slog.Any("error", errIdx),
						)
						continue
					}
					ratesByIndexer[idxName] = rates
				}
			}

			// Carrega câmbio USD/BRL se a carteira for BRL (prioriza USDBRL=X e faz fallback para index_rates USDBRL)
			usdBrlMap := make(map[string]float64)
			if p.BaseCurrency == "BRL" {
				usdBrlID, errUsd := s.repo.GetAssetByTicker(ctx, "USDBRL=X")
				if errUsd == nil {
					if histPrices, errHist := s.repo.GetDailyPrices(ctx, usdBrlID, lookbackStartT, endT); errHist == nil {
						for _, dp := range histPrices {
							usdBrlMap[dp.PriceDate.Format("2006-01-02")] = dp.ClosePrice
						}
					}
				}
				if len(usdBrlMap) == 0 && s.fiService != nil {
					if usdRates, errIdx := s.fiService.GetIndexRates(ctx, "USDBRL", lookbackStartT, endT); errIdx == nil {
						ratesByIndexer["USDBRL"] = usdRates
					}
				}
			}

			dates := make([]string, len(finalPoints))
			for idx, pt := range finalPoints {
				dates[idx] = pt.Date
			}
			benchSeries := fixedincome.ComputeBenchmarkSeries(dates, p.BaseCurrency, ratesByIndexer, usdBrlMap)
			for idx, b := range benchSeries {
				finalPoints[idx].CdiReturnPct = b.CdiReturnPct
				finalPoints[idx].IpcaReturnPct = b.IpcaReturnPct
				finalPoints[idx].IfixReturnPct = b.IfixReturnPct
				finalPoints[idx].IbovReturnPct = b.IbovReturnPct
				finalPoints[idx].Sp500ReturnPct = b.Sp500ReturnPct
				finalPoints[idx].Sp500TrReturnPct = b.Sp500TrReturnPct
				finalPoints[idx].IdivReturnPct = b.IdivReturnPct
				finalPoints[idx].UsdReturnPct = b.UsdReturnPct
			}
		}
	}

	return finalPoints, nil
}
