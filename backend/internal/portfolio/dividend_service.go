package portfolio

import (
	"context"
	"log/slog"
	"sort"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"github.com/onigiri/stock-pulse/backend/internal/dividend"
)

func (s *Service) resolveUSDDividendFX(ctx context.Context, paymentDate, now time.Time) float64 {
	if !paymentDate.IsZero() && !paymentDate.After(now) && s.marketService != nil {
		if fx, err := s.marketService.GetHistoricalExchangeRate(ctx, paymentDate); err == nil && fx > calculator.FinancialEpsilon {
			return fx
		}
	}
	return s.getCurrencyRate(ctx, "USD", "BRL")
}

// GetPortfolioDividends calcula todos os dividendos (históricos e futuros) com base na posição da carteira na data com-dividendo (cum-dividend date).
func (s *Service) GetPortfolioDividends(ctx context.Context, portfolioID, userID string) ([]CalculatedDividend, error) {
	// Verifica a existência do portfólio para garantir autorização
	p, err := s.repo.GetPortfolioByID(ctx, portfolioID, userID)
	if err != nil {
		return nil, err
	}
	baseCurrency := "BRL"
	if p != nil && p.BaseCurrency != "" {
		baseCurrency = p.BaseCurrency
	}

	// Busca todas as transações para calcular as posições no tempo
	transactions, err := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	if err != nil {
		return nil, err
	}

	return s.calculateDividendsFromTransactions(ctx, baseCurrency, transactions), nil
}

func (s *Service) calculateDividendsFromTransactions(ctx context.Context, baseCurrency string, transactions []Transaction) []CalculatedDividend {
	// Agrupa transações por ativo (Ticker)
	txsByTicker := make(map[string][]Transaction)
	for _, tx := range transactions {
		txsByTicker[tx.Ticker] = append(txsByTicker[tx.Ticker], tx)
	}

	var results []CalculatedDividend
	now := time.Now().UTC()

	// Itera por cada ativo para buscar os proventos e aplicar os eventos societários
	for ticker, txs := range txsByTicker {
		// Ordena transações cronologicamente (desempate por ordem de criação no mesmo dia)
		SortTransactionsChronological(txs)

		// Moeda base do ativo (default BRL caso vazio)
		currency := "BRL"
		if len(txs) > 0 && txs[0].Currency != "" {
			currency = txs[0].Currency
		}

		divs, err := s.repo.GetAssetEvents(ctx, txs[0].AssetID)
		if err != nil {
			slog.WarnContext(ctx, "falha ao buscar dividendos locais para ativo", slog.String("ticker", ticker), slog.Any("error", err))
			continue
		}

		for _, div := range divs {
			cumDate := div.CumDate
			quantity := QuantityAtDate(txs, cumDate)

			// Se a quantidade resultante é > 0, o usuário tem direito ao dividendo!
			if quantity > calculator.FinancialEpsilon {
				grossAmount := quantity * div.GrossAmount
				divCurrency := currency // cópia local para não afetar as próximas iterações
				netAmount := dividend.NetAmountFor(grossAmount, div.Type, divCurrency, txs[0].AssetType)

				exchangeRate := 1.0
				var originalGross float64
				var originalNet float64

				// Conversão Cambial (Apenas para USD -> BRL quando carteira base for BRL)
				if divCurrency == "USD" && baseCurrency == "BRL" {
					originalGross = grossAmount
					originalNet = netAmount
					exchangeRate = s.resolveUSDDividendFX(ctx, div.PaymentDate, now)

					// Converte Gross e Net para a moeda base do Portfolio (assumindo BRL)
					grossAmount = grossAmount * exchangeRate
					netAmount = netAmount * exchangeRate
					divCurrency = "BRL"
				}

				results = append(results, CalculatedDividend{
					AssetID:        txs[0].AssetID,
					Ticker:         ticker,
					CumDate:        cumDate,
					PaymentDate:    div.PaymentDate,
					GrossAmount:    grossAmount,
					NetAmount:      netAmount,
					Currency:       divCurrency,
					OriginalGross:  originalGross,
					OriginalNet:    originalNet,
					Type:           div.Type,
					Quantity:       quantity,
					PerShareAmount: div.GrossAmount * exchangeRate,
					AssetType:      txs[0].AssetType,
					AssetName:      txs[0].AssetName,
				})
			}
		}
	}

	// Ordena do mais recente para o mais antigo
	sort.Slice(results, func(i, j int) bool {
		return results[i].PaymentDate.After(results[j].PaymentDate)
	})

	return results
}
