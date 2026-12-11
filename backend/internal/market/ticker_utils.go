package market

import "strings"

// IsB3Ticker verifica se uma string possui o formato característico de ticker da B3.
// Exemplos aceitos: PETR4, VALE3, HGLG11, ABCD11, AAPL34, PETR4F, PETR4.SA.
func IsB3Ticker(ticker string) bool {
	t := strings.ToUpper(strings.TrimSpace(ticker))
	if strings.HasSuffix(t, ".SA") {
		t = strings.TrimSuffix(t, ".SA")
	}
	// Padrão B3: 4 letras seguidas de 1 ou 2 dígitos (opcionalmente com F no fracionário)
	if len(t) < 5 || len(t) > 7 {
		return false
	}
	for i := 0; i < 4; i++ {
		if t[i] < 'A' || t[i] > 'Z' {
			return false
		}
	}
	digits := t[4:]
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

// NormalizeB3Ticker retorna o ticker com o sufixo .SA quando segue o padrão B3 e ainda não possui sufixo de bolsa.
func NormalizeB3Ticker(ticker string) string {
	t := strings.ToUpper(strings.TrimSpace(ticker))
	if IsB3Ticker(t) && !strings.HasSuffix(t, ".SA") && !strings.Contains(t, ".") {
		return t + ".SA"
	}
	return t
}

// CanonicalTickerKey retorna a chave canônica de comparação entre tickers (equivalendo PETR4 e PETR4.SA).
func CanonicalTickerKey(ticker string) string {
	return NormalizeB3Ticker(ticker)
}
