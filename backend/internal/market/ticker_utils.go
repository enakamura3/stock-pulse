package market

import (
	"strings"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
)

// CleanTicker normaliza um ticker para o formato canônico interno (maiúsculo, sem espaços e sem sufixo .SA).
func CleanTicker(ticker string) string {
	return asset.CleanTicker(ticker)
}

// IsB3Ticker verifica se uma string possui o formato característico de ticker da B3.
func IsB3Ticker(ticker string) bool {
	return asset.IsB3Ticker(ticker)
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
	return asset.StripB3FractionalSuffix(ticker)
}
