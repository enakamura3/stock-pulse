package calculator

import (
	"math"
	"strings"
)

// FloatEquals compara dois floats com margem de tolerância financeira (FinancialEpsilon).
func FloatEquals(a, b float64) bool {
	return math.Abs(a-b) < FinancialEpsilon
}

// FloatIsZero verifica se um float é matematicamente zero (dentro da tolerância).
func FloatIsZero(v float64) bool {
	return math.Abs(v) < FinancialEpsilon
}

func isB3Pattern(clean string) bool {
	if len(clean) < 5 || len(clean) > 7 {
		return false
	}
	for i := 0; i < 4; i++ {
		if clean[i] < 'A' || clean[i] > 'Z' {
			return false
		}
	}
	digits := clean[4:]
	if strings.HasSuffix(digits, "F") && len(digits) > 1 {
		digits = digits[:len(digits)-1]
	}
	if len(digits) > 2 {
		return false
	}
	for _, r := range digits {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// DetermineAssetType define a categoria oficial do ativo (STOCK_BR, FII, FIAGRO, ETF_BR, BDR, STOCK_US, ETF_US, CRYPTO).
func DetermineAssetType(ticker, name, currency string) string {
	clean := strings.ToUpper(strings.TrimSpace(ticker))
	if len(clean) > 3 && strings.HasSuffix(clean, ".SA") {
		clean = strings.TrimSuffix(clean, ".SA")
	}
	upperCurrency := strings.ToUpper(strings.TrimSpace(currency))

	if strings.Contains(clean, "-") || upperCurrency == "CRYPTO" {
		return "CRYPTO"
	}

	isBR := upperCurrency == "BRL" || isB3Pattern(clean)
	if !isBR {
		lowerName := strings.ToLower(name)
		if strings.Contains(lowerName, "etf") || strings.Contains(lowerName, "trust") || strings.Contains(lowerName, "fund") {
			return "ETF_US"
		}
		return "STOCK_US"
	}

	// É do Brasil (B3)
	if strings.HasSuffix(clean, "34") || strings.HasSuffix(clean, "35") || strings.HasSuffix(clean, "39") {
		return "BDR"
	}

	if strings.HasSuffix(clean, "11") {
		lowerName := strings.ToLower(name)

		// 1. Fiagros (ex: VGIA11, KNCA11, RURA11)
		if strings.Contains(lowerName, "fiagro") || strings.Contains(lowerName, "agro") {
			return "FIAGRO"
		}

		// 2. ETFs da B3 (ex: BOVA11, SMAL11, IVVB11, HASH11, SPYI11, QQQI11)
		isEtf := strings.Contains(lowerName, "etf") || strings.Contains(lowerName, "ishares") ||
			strings.Contains(lowerName, "índice") || strings.Contains(lowerName, "indice") ||
			strings.Contains(lowerName, "sp500") || strings.Contains(lowerName, "nasdaq") ||
			strings.Contains(lowerName, "bovespa") || strings.Contains(lowerName, "hashdex") ||
			strings.Contains(lowerName, "trend") || strings.Contains(lowerName, "investo")
		if isEtf {
			return "ETF_BR"
		}

		// 3. Fundos Imobiliários (FIIs) - identificados por termos explícitos imobiliários/fundo
		isFii := strings.Contains(lowerName, "fii") ||
			strings.Contains(lowerName, "fundo") ||
			strings.Contains(lowerName, "fdo") ||
			strings.Contains(lowerName, "imob") ||
			strings.Contains(lowerName, "lajes") ||
			strings.Contains(lowerName, "shopping") ||
			strings.Contains(lowerName, "logística") ||
			strings.Contains(lowerName, "logistica") ||
			strings.Contains(lowerName, "tijolo") ||
			strings.Contains(lowerName, "recebíveis") ||
			strings.Contains(lowerName, "recebiveis")
		if isFii {
			return "FII"
		}

		// 4. Se não for FII, ETF ou Fiagro, trata como Unit de Ação Brasileira (ex: TAEE11, SANB11, SAPR11, KLBN11)
		return "STOCK_BR"
	}

	return "STOCK_BR"
}

// UpdatePositionOnTransaction calcula a nova quantidade, custo total e preço médio da posição após uma operação.
func UpdatePositionOnTransaction(
	currentQty, currentTotalCost, currentAvgPrice float64,
	txType string,
	txQty, txUnitPrice, fxRate float64,
	txFee float64,
) (newQty, newTotalCost, newAvgPrice float64) {
	if FloatIsZero(fxRate) {
		fxRate = 1.0
	}

	switch txType {
	case "BUY", "CONVERSION_IN":
		nativeCost := (txQty * txUnitPrice) + txFee
		txCostInBase := nativeCost * fxRate
		newQty = currentQty + txQty
		newTotalCost = currentTotalCost + txCostInBase
		if newQty > FinancialEpsilon {
			newAvgPrice = ((currentQty * currentAvgPrice) + nativeCost) / newQty
		} else {
			newAvgPrice = txUnitPrice
		}

	case "SELL", "CONVERSION_OUT":
		remainingQty := currentQty - txQty
		if remainingQty > FinancialEpsilon && currentQty > FinancialEpsilon {
			newQty = remainingQty
			newTotalCost = currentTotalCost * (remainingQty / currentQty)
			newAvgPrice = currentAvgPrice
		} else {
			// Venda total ou acima do saldo zera a posição
			newQty = 0
			newTotalCost = 0
			newAvgPrice = 0
		}

	case "SPLIT":
		if currentQty > FinancialEpsilon && txQty > FinancialEpsilon {
			newQty = currentQty * txQty
			newTotalCost = currentTotalCost
			newAvgPrice = currentAvgPrice / txQty
		} else {
			newQty = currentQty
			newTotalCost = currentTotalCost
			newAvgPrice = currentAvgPrice
		}

	case "REVERSE_SPLIT":
		if currentQty > FinancialEpsilon && txQty > FinancialEpsilon {
			newQty = math.Floor(currentQty / txQty)
			newTotalCost = currentTotalCost
			newAvgPrice = currentAvgPrice * txQty
		} else {
			newQty = currentQty
			newTotalCost = currentTotalCost
			newAvgPrice = currentAvgPrice
		}

	case "BONUS":
		nativeCost := txQty * txUnitPrice
		txCostInBase := nativeCost * fxRate
		newQty = currentQty + txQty
		newTotalCost = currentTotalCost + txCostInBase
		if newQty > FinancialEpsilon {
			newAvgPrice = ((currentQty * currentAvgPrice) + nativeCost) / newQty
		} else {
			newAvgPrice = currentAvgPrice
		}

	default:
		newQty = currentQty
		newTotalCost = currentTotalCost
		newAvgPrice = currentAvgPrice
	}

	return newQty, newTotalCost, newAvgPrice
}

// CalculatePositionMetrics calcula o valor atual, lucro/prejuízo e percentual de retorno de uma posição.
func CalculatePositionMetrics(quantity, currentPrice, totalCost, fxRate float64) (currentValue, profitLoss, returnPercent float64) {
	if FloatIsZero(fxRate) {
		fxRate = 1.0
	}

	currentValue = quantity * currentPrice * fxRate
	profitLoss = currentValue - totalCost

	if totalCost > FinancialEpsilon {
		returnPercent = (profitLoss / totalCost) * 100.0
	} else {
		returnPercent = 0.0
	}

	return currentValue, profitLoss, returnPercent
}

// CalculateValuationRatios calcula os múltiplos fundamentalistas P/VP e P/L (P/E).
func CalculateValuationRatios(currentPrice, bookValue, eps float64) (pvp, pe float64) {
	if bookValue > FinancialEpsilon {
		pvp = currentPrice / bookValue
	}
	if eps > FinancialEpsilon {
		pe = currentPrice / eps
	}
	return pvp, pe
}

// CalculateBazinValue calcula o preço teto de Décio Bazin (taxa mínima de 6% a.a.)
// a partir da cotação atual e do Dividend Yield (%).
func CalculateBazinValue(currentPrice, dividendYield float64) float64 {
	if currentPrice <= FinancialEpsilon || dividendYield <= FinancialEpsilon {
		return 0
	}
	annualDividend := currentPrice * (dividendYield / 100.0)
	return annualDividend / 0.06
}

// CalculateTWRR calcula o Time-Weighted Rate of Return para uma série de retornos periódicos.
func CalculateTWRR(periodReturns []float64) float64 {
	if len(periodReturns) == 0 {
		return 0.0
	}
	twrr := 1.0
	for _, r := range periodReturns {
		twrr *= (1.0 + r)
	}
	return (twrr - 1.0) * 100.0
}

// CalculateDailyFixedIncomeRate calcula a taxa diária equivalente (base 252 dias úteis) para um título de renda fixa.
func CalculateDailyFixedIncomeRate(indexer string, rate float64, benchmarkAnnualRate float64) float64 {
	indexerUpper := strings.ToUpper(indexer)
	var effectiveAnnualRate float64

	switch {
	case indexerUpper == "PREFIXADO" || indexerUpper == "PRE":
		effectiveAnnualRate = rate / 100.0
	case indexerUpper == "CDI" || indexerUpper == "POS":
		effectiveAnnualRate = (benchmarkAnnualRate / 100.0) * (rate / 100.0)
	case indexerUpper == "SELIC":
		if benchmarkAnnualRate > FinancialEpsilon {
			effectiveAnnualRate = benchmarkAnnualRate / 100.0
		} else {
			effectiveAnnualRate = rate / 100.0
		}
	case indexerUpper == "IPCA" || indexerUpper == "HIBRIDO":
		effectiveAnnualRate = rate / 100.0
	default:
		effectiveAnnualRate = rate / 100.0
	}

	if effectiveAnnualRate <= -1.0 {
		return 0.0
	}

	// r_dia = (1 + r_anual)^(1/252) - 1
	dailyRate := math.Pow(1.0+effectiveAnnualRate, 1.0/BusinessDaysPerYear) - 1.0
	return dailyRate
}

// CalculateEstimatedDailyGain calcula o ganho financeiro estimado em 1 dia útil para a posição de renda fixa.
func CalculateEstimatedDailyGain(netValue float64, dailyRate float64) float64 {
	if netValue < FinancialEpsilon || dailyRate < FinancialEpsilon {
		return 0.0
	}
	return netValue * dailyRate
}
