package portfolio

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestPositionCalculator_ApplyAndHelpers(t *testing.T) {
	var nilCalc *PositionCalculator
	nilCalc.Apply(Transaction{Type: "BUY", Quantity: 10})
	nilCalc.ApplyAll([]Transaction{{Type: "BUY", Quantity: 10}})
	assert.False(t, nilCalc.IsActive())

	d1 := time.Date(2026, 1, 10, 0, 0, 0, 0, time.UTC)
	d2 := time.Date(2026, 1, 15, 0, 0, 0, 0, time.UTC)
	d3 := time.Date(2026, 1, 20, 0, 0, 0, 0, time.UTC)
	d4 := time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)

	txs := []Transaction{
		{ID: "t3", AssetID: "a1", Ticker: "PETR4", Type: "SELL", Quantity: 50, UnitPrice: 40, Fee: 5, ExchangeRate: 1, ExecutedAt: d3, CreatedAt: d3},
		{ID: "t1", AssetID: "a1", Ticker: "PETR4", Type: "BUY", Quantity: 100, UnitPrice: 30, Fee: 10, ExchangeRate: 0, ExecutedAt: d1, CreatedAt: d1},
		{ID: "t2", AssetID: "a1", Ticker: "PETR4", Type: "BONUS", Quantity: 10, UnitPrice: 0, Fee: 0, ExchangeRate: 1, ExecutedAt: d2, CreatedAt: d2},
		{ID: "t4", AssetID: "a1", Ticker: "PETR4", Type: "SPLIT", Quantity: 2, ExecutedAt: d4, CreatedAt: d4},
		{ID: "t5", AssetID: "a1", Ticker: "PETR4", Type: "CONVERSION_OUT", Quantity: 20, ExecutedAt: d4, CreatedAt: d4.Add(time.Minute)},
	}

	sorted := FilterAssetTransactions(txs, "a1", "PETR4", "")
	assert.Len(t, sorted, 5)
	assert.Equal(t, "t1", sorted[0].ID)

	var calc PositionCalculator
	calc.ApplyAll(sorted)
	assert.True(t, calc.IsActive())
	assert.InDelta(t, 100.0, calc.Quantity, 1e-6)
	assert.Equal(t, 1, calc.BuyCount)
	assert.Equal(t, 2, calc.SellCount)
	assert.InDelta(t, 110.0, calc.TotalBoughtQty, 1e-6)
	assert.InDelta(t, 70.0, calc.TotalSoldQty, 1e-6)
	assert.InDelta(t, 3010.0, calc.TotalInvestedEver, 1e-6)
	assert.NotNil(t, calc.FirstTransactionAt)
	assert.NotNil(t, calc.LastTransactionAt)
	assert.True(t, calc.FirstTransactionAt.Equal(d1))
	assert.True(t, calc.LastTransactionAt.Equal(d4))
	assert.Greater(t, calc.RealizedPnL, 0.0)

	// QuantityAtDate respects cum_date inclusive
	assert.InDelta(t, 110.0, QuantityAtDate(sorted, d2), 1e-6)
	assert.InDelta(t, 60.0, QuantityAtDate(sorted, d3), 1e-6)
	assert.InDelta(t, 100.0, QuantityAtDate(sorted, d4), 1e-6)

	// AveragePriceFromTransactions
	assert.InDelta(t, 3010.0/110.0, AveragePriceFromTransactions(txs, "a1", "PETR4", d2), 1e-6)
	assert.Equal(t, 0.0, AveragePriceFromTransactions(txs, "missing", "NONE", d2))

	// ValidateSellFromTransactions
	assert.Error(t, ValidateSellFromTransactions(txs, "a1", "PETR4", "", 0, d4))
	assert.NoError(t, ValidateSellFromTransactions(txs, "a1", "PETR4", "", 100, d4))
	assert.Error(t, ValidateSellFromTransactions(txs, "a1", "PETR4", "", 101, d4))
	assert.NoError(t, ValidateSellFromTransactions(txs, "a1", "PETR4", "t5", 120, d4))

	revTxs := []Transaction{
		{ID: "r1", AssetID: "a2", Ticker: "ABCD11", Type: "BUY", Quantity: 25, UnitPrice: 10, ExecutedAt: d1, CreatedAt: d1},
		{ID: "r2", AssetID: "a2", Ticker: "ABCD11", Type: "REVERSE_SPLIT", Quantity: 10, ExecutedAt: d2, CreatedAt: d2},
	}
	assert.NoError(t, ValidateSellFromTransactions(revTxs, "a2", "ABCD11", "", 2, d3))
	assert.Error(t, ValidateSellFromTransactions(revTxs, "a2", "ABCD11", "", 3, d3))

	sameDayMidday := time.Date(2026, 3, 10, 14, 30, 0, 0, time.UTC)
	sameDayMidnight := time.Date(2026, 3, 10, 0, 0, 0, 0, time.UTC)
	intradayTxs := []Transaction{
		{ID: "id1", AssetID: "a3", Ticker: "PETR4", Type: "BUY", Quantity: 100, UnitPrice: 35, ExchangeRate: 1, ExecutedAt: sameDayMidday, CreatedAt: sameDayMidday},
	}
	assert.NoError(t, ValidateSellFromTransactions(intradayTxs, "a3", "PETR4", "", 100, sameDayMidnight))
	assert.InDelta(t, 35.0, AveragePriceFromTransactions(intradayTxs, "a3", "PETR4", sameDayMidnight), 1e-6)
}
