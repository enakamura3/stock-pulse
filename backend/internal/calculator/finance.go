package calculator

import (
	"math"
)

// FloatEquals compara dois floats com margem de tolerância financeira (FinancialEpsilon).
func FloatEquals(a, b float64) bool {
	return math.Abs(a-b) < FinancialEpsilon
}

// FloatIsZero verifica se um float é matematicamente zero (dentro da tolerância).
func FloatIsZero(v float64) bool {
	return math.Abs(v) < FinancialEpsilon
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
			if newQty > FinancialEpsilon {
				newTotalCost = currentTotalCost
				newAvgPrice = currentAvgPrice * txQty
			} else {
				newQty = 0
				newTotalCost = 0
				newAvgPrice = 0
			}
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
