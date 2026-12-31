package fixedincome

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestDomain_Taxes(t *testing.T) {
	assert.Equal(t, 1.0, IOFRate(-5))
	assert.Equal(t, 1.0, IOFRate(0))
	assert.Equal(t, 0.96, IOFRate(1))
	assert.Equal(t, 0.03, IOFRate(29))
	assert.Equal(t, 0.0, IOFRate(30))
	assert.Equal(t, 0.0, IOFRate(100))

	assert.Equal(t, 0.225, IRRate(100))
	assert.Equal(t, 0.225, IRRate(180))
	assert.Equal(t, 0.20, IRRate(181))
	assert.Equal(t, 0.20, IRRate(360))
	assert.Equal(t, 0.175, IRRate(361))
	assert.Equal(t, 0.175, IRRate(720))
	assert.Equal(t, 0.15, IRRate(721))

	iof, ir := CalculateTaxes(0, 10, false)
	assert.Equal(t, 0.0, iof)
	assert.Equal(t, 0.0, ir)

	iof, ir = CalculateTaxes(100, 10, true)
	assert.Equal(t, 0.0, iof)
	assert.Equal(t, 0.0, ir)

	iof, ir = CalculateTaxes(100, 1, false)
	assert.InDelta(t, 96.0, iof, 1e-6)
	assert.InDelta(t, 4.0*0.225, ir, 1e-6)

	net, taxes := CalculateNetValue(1100, 1000, 400, false)
	assert.InDelta(t, 17.5, taxes, 1e-6)
	assert.InDelta(t, 1082.5, net, 1e-6)
}

func TestDomain_BusinessDays(t *testing.T) {
	holidays := map[string]bool{"2026-01-01": true}
	thuHoliday := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	fri := time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)
	sat := time.Date(2026, 1, 3, 0, 0, 0, 0, time.UTC)
	sun := time.Date(2026, 1, 4, 0, 0, 0, 0, time.UTC)
	thuNext := time.Date(2026, 1, 8, 0, 0, 0, 0, time.UTC)

	assert.False(t, IsBusinessDay(thuHoliday, holidays))
	assert.True(t, IsBusinessDay(fri, holidays))
	assert.False(t, IsBusinessDay(sat, holidays))
	assert.False(t, IsBusinessDay(sun, holidays))

	assert.Equal(t, 5, CountBusinessDays(thuHoliday, thuNext, holidays))
	assert.Equal(t, 0, CountBusinessDays(thuNext, thuHoliday, holidays))
}

func TestDomain_ClassificationAndNormalization(t *testing.T) {
	assert.Equal(t, "SELIC", InferTreasuryType("TESOURO SELIC 2029"))
	assert.Equal(t, "SELIC", InferTreasuryType("LFT 2029"))
	assert.Equal(t, "PREFIXADO", InferTreasuryType("TESOURO PREFIXADO 2031"))
	assert.Equal(t, "PREFIXADO", InferTreasuryType("NTN-F 2033"))
	assert.Equal(t, "IPCA+", InferTreasuryType("TESOURO IPCA+ 2045"))
	assert.Equal(t, "IPCA+", InferTreasuryType("NTN-B 2035"))
	assert.Equal(t, "IPCA+", InferTreasuryType("TESOURO RENDA+ 2060"))
	assert.Equal(t, "IPCA+", InferTreasuryType("TESOURO EDUCA+ 2035"))
	assert.Equal(t, "SELIC", InferTreasuryType("TITULO GENERICO"))

	assert.Equal(t, 2045, ExtractYearFromTicker("TESOURO IPCA+ 2045"))
	assert.Equal(t, 0, ExtractYearFromTicker("TESOURO SEM ANO"))

	assert.Equal(t, "SUBSCRIPTION", NormalizeTxType("compra"))
	assert.Equal(t, "SUBSCRIPTION", NormalizeTxType("APLICAÇÃO"))
	assert.Equal(t, "REDEMPTION", NormalizeTxType("venda"))
	assert.Equal(t, "REDEMPTION", NormalizeTxType("RESGATE"))
	assert.Equal(t, "", NormalizeTxType("INVALIDO"))
}

func TestDomain_AssetMethods(t *testing.T) {
	for _, tp := range []string{"LCI", "LCA", "CRI", "CRA", " lci "} {
		assert.True(t, (Asset{Type: tp}).IsTaxExempt())
	}
	assert.False(t, (Asset{Type: "CDB"}).IsTaxExempt())

	for _, tp := range []string{"CDB", "LCI", "LCA", "RDB", "LC"} {
		assert.True(t, (Asset{Type: tp}).IsFGCCovered())
	}
	assert.False(t, (Asset{Type: "CRI"}).IsFGCCovered())

	assert.Equal(t, "CDB 12.00% a.a. - Banco A", (Asset{Type: "CDB", DebtType: "PRE", Rate: 12, Institution: "Banco A"}).DisplayName())
	assert.Equal(t, "CRI IPCA + 6.50% - Banco B", (Asset{Type: "CRI", DebtType: "HIBRIDO", Indexer: "IPCA", Rate: 6.5, Institution: "Banco B"}).DisplayName())
	assert.Equal(t, "CDB 110.00% CDI - Banco C", (Asset{Type: "CDB", DebtType: "POS", Indexer: "CDI", Rate: 110, Institution: "Banco C"}).DisplayName())

	holiday := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	bizDay := time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)
	holidays := map[string]bool{"2026-01-01": true}
	rates := map[string]float64{"2026-01-02": 0.05}

	assert.Equal(t, 1.0, (Asset{DebtType: "POS", Rate: 100}).DailyAccrualFactor(holiday, rates, holidays))
	assert.Greater(t, (Asset{DebtType: "PRE", Rate: 12}).DailyAccrualFactor(bizDay, rates, holidays), 1.0)
	assert.InDelta(t, 1.0005, (Asset{DebtType: "POS", Rate: 100}).DailyAccrualFactor(bizDay, rates, holidays), 1e-8)
	assert.InDelta(t, 1.0004, (Asset{DebtType: "POS", Rate: 100}).DailyAccrualFactor(bizDay, map[string]float64{}, holidays), 1e-8)
	assert.Greater(t, (Asset{DebtType: "HIBRIDO", Rate: 6}).DailyAccrualFactor(bizDay, rates, holidays), 1.0)
	assert.Greater(t, (Asset{DebtType: "HIBRIDO", Rate: 6}).DailyAccrualFactor(bizDay, map[string]float64{}, holidays), 1.0)
	assert.Equal(t, 1.0, (Asset{DebtType: "UNKNOWN", Rate: 10}).DailyAccrualFactor(bizDay, rates, holidays))
}

func TestSimulateAssetAccrual_PartialRedemptionPreservesYield(t *testing.T) {
	start := time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)
	redDate := time.Date(2026, 2, 2, 0, 0, 0, 0, time.UTC)
	today := time.Date(2026, 2, 3, 0, 0, 0, 0, time.UTC)

	a := Asset{
		ID:           "a1",
		PortfolioID:  "p1",
		Institution:  "Banco A",
		Type:         "CDB",
		DebtType:     "PRE",
		Rate:         12.0,
		MaturityDate: time.Date(2028, 1, 2, 0, 0, 0, 0, time.UTC),
	}
	txs := []Transaction{
		{ID: "t1", AssetID: "a1", Type: "SUBSCRIPTION", Amount: 1000.0, Date: start},
		{ID: "t2", AssetID: "a1", Type: "REDEMPTION", Amount: 1000.0, Date: redDate},
	}

	res := simulateAssetAccrual(a, txs, nil, map[string]bool{}, today)
	assert.NotNil(t, res.position)
	assert.Greater(t, res.position.GrossValue, 0.0)
	assert.Greater(t, res.position.TotalInvested, 0.0)
}
