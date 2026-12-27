package market

import "strings"

// CleanTicker normaliza um ticker para o formato canônico interno (maiúsculo, sem espaços e sem sufixo .SA).
func CleanTicker(ticker string) string {
	t := strings.ToUpper(strings.TrimSpace(ticker))
	return strings.TrimSuffix(t, ".SA")
}

// IsB3Ticker verifica se uma string possui o formato característico de ticker da B3.
// Exemplos aceitos: PETR4, VALE3, HGLG11, ABCD11, AAPL34, PETR4F, PETR4.SA.
func IsB3Ticker(ticker string) bool {
	t := CleanTicker(ticker)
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

// ToYahooSymbol converte o ticker canônico interno para o símbolo esperado pelo Yahoo Finance
// (adicionando .SA para ativos B3 e para o índice IFIX).
func ToYahooSymbol(ticker string) string {
	t := CleanTicker(ticker)
	if t == "IFIX" {
		return "IFIX.SA"
	}
	if IsB3Ticker(t) && !strings.Contains(t, ".") {
		return t + ".SA"
	}
	return t
}

// CanonicalTickerKey retorna a chave canônica de comparação entre tickers (equivalendo PETR4 e PETR4.SA).
func CanonicalTickerKey(ticker string) string {
	return CleanTicker(ticker)
}

// StripB3FractionalSuffix remove o sufixo 'F' de lote fracionário de tickers B3 (ex: PETR4F -> PETR4).
func StripB3FractionalSuffix(ticker string) string {
	t := CleanTicker(ticker)
	if IsB3Ticker(t) && strings.HasSuffix(t, "F") {
		return strings.TrimSuffix(t, "F")
	}
	return t
}
