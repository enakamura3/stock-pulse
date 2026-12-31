package fixedincome

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
)

var iofRegressiveRates = [29]float64{
	0.96, 0.93, 0.90, 0.86, 0.83, 0.80, 0.76, 0.73, 0.70, 0.66,
	0.63, 0.60, 0.56, 0.53, 0.50, 0.46, 0.43, 0.40, 0.36, 0.33,
	0.30, 0.26, 0.23, 0.20, 0.16, 0.13, 0.10, 0.06, 0.03,
}

// IOFRate retorna a alíquota regressiva oficial de IOF em fração (0.0..1.0).
func IOFRate(days int) float64 {
	if days <= 0 {
		return 1.0
	}
	if days >= 30 {
		return 0.0
	}
	return iofRegressiveRates[days-1]
}

// IRRate retorna a alíquota regressiva de IR para renda fixa em fração (0.15..0.225).
func IRRate(days int) float64 {
	switch {
	case days <= 180:
		return 0.225
	case days <= 360:
		return 0.20
	case days <= 720:
		return 0.175
	default:
		return 0.15
	}
}

// CalculateTaxes calcula IOF e IR (em R$) sobre o rendimento bruto de renda fixa/tesouro.
func CalculateTaxes(grossYield float64, daysHeld int, isTaxExempt bool) (iofTax, irTax float64) {
	if grossYield <= calculator.FinancialEpsilon || isTaxExempt {
		return 0.0, 0.0
	}
	iofTax = grossYield * IOFRate(daysHeld)
	irTax = (grossYield - iofTax) * IRRate(daysHeld)
	return iofTax, irTax
}

// CalculateNetValue calcula o valor líquido e o total de impostos (IOF + IR).
func CalculateNetValue(grossValue, totalInvested float64, daysHeld int, isTaxExempt bool) (netValue, taxes float64) {
	iofTax, irTax := CalculateTaxes(grossValue-totalInvested, daysHeld, isTaxExempt)
	taxes = iofTax + irTax
	return grossValue - taxes, taxes
}

// IsBusinessDay indica se uma data é dia útil considerando finais de semana e feriados ANBIMA.
func IsBusinessDay(d time.Time, holidays map[string]bool) bool {
	if d.Weekday() == time.Saturday || d.Weekday() == time.Sunday {
		return false
	}
	return !holidays[d.Format("2006-01-02")]
}

// CountBusinessDays conta os dias úteis estritamente no intervalo (start, end], normalizando para UTC.
func CountBusinessDays(start, end time.Time, holidays map[string]bool) int {
	startNorm := time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, time.UTC)
	endNorm := time.Date(end.Year(), end.Month(), end.Day(), 0, 0, 0, 0, time.UTC)
	if !startNorm.Before(endNorm) {
		return 0
	}
	businessDays := 0
	curr := startNorm
	for curr.Before(endNorm) {
		curr = curr.AddDate(0, 0, 1)
		if IsBusinessDay(curr, holidays) {
			businessDays++
		}
	}
	return businessDays
}

// InferTreasuryType identifica a classe canônica do título do Tesouro Direto a partir do ticker.
func InferTreasuryType(ticker string) string {
	upper := strings.ToUpper(ticker)
	switch {
	case strings.Contains(upper, "SELIC") || strings.Contains(upper, "LFT"):
		return "SELIC"
	case strings.Contains(upper, "PREFIXADO") || strings.Contains(upper, "LTN") || strings.Contains(upper, "NTN-F"):
		return "PREFIXADO"
	case strings.Contains(upper, "IPCA") || strings.Contains(upper, "NTN-B") || strings.Contains(upper, "RENDA+") || strings.Contains(upper, "EDUCA+"):
		return "IPCA+"
	default:
		return "SELIC"
	}
}

// ExtractYearFromTicker extrai o ano de vencimento (2000..2100) presente no nome do título.
func ExtractYearFromTicker(ticker string) int {
	for _, word := range strings.Fields(ticker) {
		if len(word) == 4 {
			if y, err := strconv.Atoi(word); err == nil && y >= 2000 && y <= 2100 {
				return y
			}
		}
	}
	return 0
}

// NormalizeTxType converte rótulos comuns de operação em renda fixa para SUBSCRIPTION ou REDEMPTION.
func NormalizeTxType(raw string) string {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "SUBSCRIPTION", "APLICACAO", "APLICAÇÃO", "APORTE", "APORTES", "BUY", "COMPRA":
		return "SUBSCRIPTION"
	case "REDEMPTION", "RESGATE", "SELL", "VENDA":
		return "REDEMPTION"
	default:
		return ""
	}
}

// IsTaxExempt indica se o ativo de renda fixa privada possui isenção de IR/IOF para pessoa física.
func (a Asset) IsTaxExempt() bool {
	switch strings.ToUpper(strings.TrimSpace(a.Type)) {
	case "LCI", "LCA", "CRI", "CRA":
		return true
	default:
		return false
	}
}

// IsFGCCovered indica se o ativo é elegível à cobertura do FGC.
func (a Asset) IsFGCCovered() bool {
	switch strings.ToUpper(strings.TrimSpace(a.Type)) {
	case "CDB", "LCI", "LCA", "RDB", "LC":
		return true
	default:
		return false
	}
}

// DisplayName formata o rótulo descritivo do título de renda fixa privada.
func (a Asset) DisplayName() string {
	debtUpper := strings.ToUpper(strings.TrimSpace(a.DebtType))
	var rateStr string
	switch debtUpper {
	case "PRE", "PREFIXADO":
		rateStr = fmt.Sprintf("%.2f%% a.a.", a.Rate)
	case "HIBRIDO":
		rateStr = fmt.Sprintf("%s + %.2f%%", a.Indexer, a.Rate)
	default:
		rateStr = fmt.Sprintf("%.2f%% %s", a.Rate, a.Indexer)
	}
	return fmt.Sprintf("%s %s - %s", a.Type, rateStr, a.Institution)
}

// DailyAccrualFactor retorna o fator diário de capitalização (base 252 DU) respeitando feriados ANBIMA.
func (a Asset) DailyAccrualFactor(d time.Time, indexRates map[string]float64, holidays map[string]bool) float64 {
	if !IsBusinessDay(d, holidays) {
		return 1.0
	}
	switch strings.ToUpper(strings.TrimSpace(a.DebtType)) {
	case "PRE", "PREFIXADO":
		return math.Pow(1+(a.Rate/100), 1.0/calculator.BusinessDaysPerYear)
	case "POS":
		rate, ok := indexRates[d.Format("2006-01-02")]
		if !ok {
			rate = 0.04
		}
		return 1 + (rate/100)*(a.Rate/100)
	case "HIBRIDO":
		preFactor := math.Pow(1+(a.Rate/100), 1.0/calculator.BusinessDaysPerYear)
		rate, ok := indexRates[d.Format("2006-01-02")]
		if !ok {
			rate = 0.015
		}
		return preFactor * (1 + (rate / 100))
	default:
		return 1.0
	}
}
