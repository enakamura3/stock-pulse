package portfolio

import (
	"errors"
	"math"
	"sort"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

// PositionCalculator acumula o estado cronológico de um único ativo a partir de suas transações.
type PositionCalculator struct {
	Quantity           float64
	TotalCost          float64
	AvgPrice           float64
	RealizedPnL        float64
	TotalInvestedEver  float64
	TotalBoughtQty     float64
	TotalSoldQty       float64
	BuyCount           int
	SellCount          int
	FirstTransactionAt *time.Time
	LastTransactionAt  *time.Time
}

// Apply processa uma única transação atualizando quantidade, custo, preço médio, P&L realizado e contadores.
func (c *PositionCalculator) Apply(tx Transaction) {
	if c == nil {
		return
	}

	if !tx.ExecutedAt.IsZero() {
		txTime := tx.ExecutedAt
		if c.FirstTransactionAt == nil || txTime.Before(*c.FirstTransactionAt) {
			tCopy := txTime
			c.FirstTransactionAt = &tCopy
		}
		if c.LastTransactionAt == nil || txTime.After(*c.LastTransactionAt) {
			tCopy := txTime
			c.LastTransactionAt = &tCopy
		}
	}

	fx := tx.ExchangeRate
	if calculator.FloatIsZero(fx) {
		fx = 1.0
	}

	switch tx.Type {
	case "BUY", "CONVERSION_IN":
		c.BuyCount++
		c.TotalBoughtQty += tx.Quantity
		c.TotalInvestedEver += ((tx.Quantity * tx.UnitPrice) + tx.Fee) * fx
	case "BONUS":
		c.TotalBoughtQty += tx.Quantity
		c.TotalInvestedEver += (tx.Quantity * tx.UnitPrice) * fx
	case "SELL":
		c.SellCount++
		c.TotalSoldQty += tx.Quantity
		if c.Quantity > calculator.FinancialEpsilon {
			soldPortion := math.Min(tx.Quantity, c.Quantity)
			costBasisSold := c.TotalCost * (soldPortion / c.Quantity)
			netProceeds := ((tx.Quantity * tx.UnitPrice) - tx.Fee) * fx
			c.RealizedPnL += netProceeds - costBasisSold
		}
	case "CONVERSION_OUT":
		c.SellCount++
		c.TotalSoldQty += tx.Quantity
	}

	c.Quantity, c.TotalCost, c.AvgPrice = calculator.UpdatePositionOnTransaction(
		c.Quantity, c.TotalCost, c.AvgPrice,
		tx.Type, tx.Quantity, tx.UnitPrice, tx.ExchangeRate, tx.Fee,
	)
}

// ApplyAll processa um slice de transações em ordem.
func (c *PositionCalculator) ApplyAll(txs []Transaction) {
	if c == nil {
		return
	}
	for _, tx := range txs {
		c.Apply(tx)
	}
}

// IsActive indica se a posição possui saldo positivo acima da tolerância financeira.
func (c *PositionCalculator) IsActive() bool {
	return c != nil && c.Quantity > calculator.FinancialEpsilon
}

// SortTransactionsChronological ordena transações por data de execução crescente (desempate estável por criação).
func SortTransactionsChronological(txs []Transaction) {
	sort.SliceStable(txs, func(i, j int) bool {
		if txs[i].ExecutedAt.Equal(txs[j].ExecutedAt) {
			return txs[i].CreatedAt.Before(txs[j].CreatedAt)
		}
		return txs[i].ExecutedAt.Before(txs[j].ExecutedAt)
	})
}

// FilterAssetTransactions filtra transações por assetID ou ticker canônico (excluindo excludeTxID se informado)
// e retorna o resultado ordenado cronologicamente.
func FilterAssetTransactions(txs []Transaction, assetID, ticker, excludeTxID string) []Transaction {
	var relevant []Transaction
	upperTicker := market.CleanTicker(ticker)
	for _, t := range txs {
		match := (assetID != "" && t.AssetID == assetID) || (upperTicker != "" && market.CleanTicker(t.Ticker) == upperTicker)
		if match {
			if excludeTxID != "" && t.ID == excludeTxID {
				continue
			}
			relevant = append(relevant, t)
		}
	}
	SortTransactionsChronological(relevant)
	return relevant
}

func normalizeDateUTC(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
}

// QuantityAtDate calcula a quantidade em custódia até a data alvo inclusive (truncada para 00:00:00 UTC).
func QuantityAtDate(sortedTxs []Transaction, targetDate time.Time) float64 {
	targetNorm := normalizeDateUTC(targetDate)
	var calc PositionCalculator
	for _, tx := range sortedTxs {
		txNorm := normalizeDateUTC(tx.ExecutedAt)
		if txNorm.After(targetNorm) {
			break
		}
		calc.Apply(tx)
	}
	return calc.Quantity
}

// ValidateSellFromTransactions simula cronologicamente a venda garantindo que o saldo nunca fique negativo.
func ValidateSellFromTransactions(txs []Transaction, assetID, ticker, excludeTxID string, sellQty float64, executedAt time.Time) error {
	if sellQty <= calculator.FinancialEpsilon {
		return errors.New("quantidade de venda deve ser maior que zero")
	}

	relevant := FilterAssetTransactions(txs, assetID, ticker, excludeTxID)
	sellEndOfDay := time.Date(executedAt.Year(), executedAt.Month(), executedAt.Day(), 23, 59, 59, 999999999, time.UTC)
	relevant = append(relevant, Transaction{
		Type:       "SELL",
		Quantity:   sellQty,
		ExecutedAt: sellEndOfDay,
		CreatedAt:  time.Now(),
	})
	SortTransactionsChronological(relevant)

	var runningQty float64
	for _, t := range relevant {
		switch t.Type {
		case "BUY", "BONUS", "CONVERSION_IN":
			runningQty += t.Quantity
		case "SPLIT":
			if t.Quantity > calculator.FinancialEpsilon {
				runningQty *= t.Quantity
			}
		case "REVERSE_SPLIT":
			if t.Quantity > calculator.FinancialEpsilon {
				runningQty = math.Floor(runningQty / t.Quantity)
			}
		case "SELL", "CONVERSION_OUT":
			runningQty -= t.Quantity
		}

		if runningQty < -calculator.FinancialEpsilon {
			return errors.New("saldo insuficiente do ativo para realizar a venda")
		}
	}

	return nil
}

// AveragePriceFromTransactions calcula o preço médio na moeda nativa até upToDate inclusive.
func AveragePriceFromTransactions(txs []Transaction, assetID, ticker string, upToDate time.Time) float64 {
	relevant := FilterAssetTransactions(txs, assetID, ticker, "")
	upToNorm := normalizeDateUTC(upToDate)
	var calc PositionCalculator
	for _, t := range relevant {
		if normalizeDateUTC(t.ExecutedAt).After(upToNorm) {
			break
		}
		calc.Apply(t)
	}
	if calc.AvgPrice <= calculator.FinancialEpsilon {
		return 0
	}
	return calc.AvgPrice
}
