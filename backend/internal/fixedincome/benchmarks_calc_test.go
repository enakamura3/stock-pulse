package fixedincome

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestComputeBenchmarkSeries_EdgeCases(t *testing.T) {
	assert.Nil(t, ComputeBenchmarkSeries(nil, "BRL", nil, nil))

	invalid := ComputeBenchmarkSeries([]string{"invalid-date"}, "BRL", nil, nil)
	require.Len(t, invalid, 1)
	assert.Equal(t, "invalid-date", invalid[0].Date)
	assert.InDelta(t, 0.0, invalid[0].CdiReturnPct, 1e-6)
}

func TestComputeBenchmarkSeries_LookbackWeekendAndMidMonth(t *testing.T) {
	// Janela inicia no sábado (2026-01-17) no meio do mês e termina na segunda (2026-02-02).
	// Os dados de referência existem na sexta anterior (2026-01-16) e no dia 01 do mês (2026-01-01).
	dates := []string{
		"2026-01-17", // sábado
		"2026-01-18", // domingo
		"2026-01-19", // segunda
		"2026-02-02", // segunda (mês sem IPCA publicado ainda -> fallback para latestIpcaRate)
	}

	fri := time.Date(2026, 1, 16, 0, 0, 0, 0, time.UTC)
	mon := time.Date(2026, 1, 19, 0, 0, 0, 0, time.UTC)
	feb := time.Date(2026, 2, 2, 0, 0, 0, 0, time.UTC)

	rates := map[string][]IndexRate{
		"CDI": {
			{Date: mon, Rate: 0.05},
			{Date: feb, Rate: 0.05},
		},
		"IPCA": {
			{Date: time.Date(2025, 12, 1, 0, 0, 0, 0, time.UTC), Rate: 0.30},
			{Date: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), Rate: 0.50},
		},
		"IFIX": {
			{Date: fri, Rate: 3000.0},
			{Date: mon, Rate: 3030.0},
			{Date: feb, Rate: 3090.0},
		},
		"IBOV": {
			{Date: fri, Rate: 100000.0},
			{Date: mon, Rate: 101000.0},
			{Date: feb, Rate: 103000.0},
		},
		"IDIV": {
			{Date: fri, Rate: 100.0},
			{Date: mon, Rate: 101.0},
			{Date: feb, Rate: 104.0},
		},
		"SP500": {
			{Date: fri, Rate: 5000.0},
			{Date: mon, Rate: 5050.0},
			{Date: feb, Rate: 5100.0},
		},
		"SP500TR": {
			{Date: fri, Rate: 10000.0},
			{Date: mon, Rate: 10100.0},
			{Date: feb, Rate: 10250.0},
		},
		"USDBRL": {
			{Date: fri, Rate: 5.0},
			{Date: mon, Rate: 5.1},
			// 2026-02-02 ausente propositalmente para testar LOCF
		},
	}

	// usdBrlFallback vazio no dia 02-02 mas com valor 0 ignorado
	usdFallback := map[string]float64{
		"2026-01-19": 5.2, // sobrescreve USDBRL do index_rates
		"2026-02-02": 0.0,
	}

	res := ComputeBenchmarkSeries(dates, "BRL", rates, usdFallback)
	require.Len(t, res, 4)

	// Primeiro ponto sempre começa em 0%
	assert.InDelta(t, 0.0, res[0].CdiReturnPct, 1e-6)
	assert.InDelta(t, 0.0, res[0].IfixReturnPct, 1e-6)
	assert.InDelta(t, 0.0, res[0].IbovReturnPct, 1e-6)
	assert.InDelta(t, 0.0, res[0].IdivReturnPct, 1e-6)
	assert.InDelta(t, 0.0, res[0].Sp500ReturnPct, 1e-6)
	assert.InDelta(t, 0.0, res[0].Sp500TrReturnPct, 1e-6)
	assert.InDelta(t, 0.0, res[0].UsdReturnPct, 1e-6)

	// Domingo mantém valores sem acumular CDI/IPCA
	assert.InDelta(t, 0.0, res[1].CdiReturnPct, 1e-6)
	assert.InDelta(t, 0.0, res[1].IpcaReturnPct, 1e-6)

	// Segunda e Fevereiro acumulam corretamente a partir do lookback da sexta anterior
	last := res[3]
	assert.True(t, last.CdiReturnPct > 0)
	assert.True(t, last.IpcaReturnPct > 0)
	assert.InDelta(t, 3.0, last.IfixReturnPct, 1e-4)
	assert.InDelta(t, 3.0, last.IbovReturnPct, 1e-4)
	assert.InDelta(t, 4.0, last.IdivReturnPct, 1e-4)
	assert.InDelta(t, 4.0, last.UsdReturnPct, 1e-4)
	// SP500 em BRL: (5100 * 5.2) / (5000 * 5.0) - 1 = 26520 / 25000 - 1 = 6.08%
	assert.InDelta(t, 6.08, last.Sp500ReturnPct, 1e-4)
	// SP500TR em BRL: (10250 * 5.2) / (10000 * 5.0) - 1 = 53300 / 50000 - 1 = 6.60%
	assert.InDelta(t, 6.60, last.Sp500TrReturnPct, 1e-4)
}

func TestComputeBenchmarkSeries_UsdAndMissingFxFallback(t *testing.T) {
	dates := []string{"2026-01-19", "2026-01-20"}
	d1 := time.Date(2026, 1, 19, 0, 0, 0, 0, time.UTC)
	d2 := time.Date(2026, 1, 20, 0, 0, 0, 0, time.UTC)

	rates := map[string][]IndexRate{
		"SP500": {
			{Date: d1, Rate: 5000.0},
			{Date: d2, Rate: 5100.0},
		},
		"SP500TR": {
			{Date: d1, Rate: 10000.0},
			{Date: d2, Rate: 10300.0},
		},
	}

	// Em BRL sem nenhum dado de câmbio -> não distorce multiplicando por 1.0 depois
	resBrlNoFx := ComputeBenchmarkSeries(dates, "BRL", rates, nil)
	require.Len(t, resBrlNoFx, 2)
	assert.InDelta(t, 2.0, resBrlNoFx[1].Sp500ReturnPct, 1e-4)
	assert.InDelta(t, 3.0, resBrlNoFx[1].Sp500TrReturnPct, 1e-4)

	// Em USD -> retorno puro do índice
	resUsd := ComputeBenchmarkSeries(dates, "USD", rates, nil)
	require.Len(t, resUsd, 2)
	assert.InDelta(t, 2.0, resUsd[1].Sp500ReturnPct, 1e-4)
	assert.InDelta(t, 3.0, resUsd[1].Sp500TrReturnPct, 1e-4)

	// Em BRL quando há câmbio inicial mas getRateLOCF retorna 0 no ponto futuro (gap > 100 dias)
	farDates := []string{"2026-01-19", "2026-06-01"}
	dFar := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	ratesGap := map[string][]IndexRate{
		"SP500": {
			{Date: d1, Rate: 5000.0},
			{Date: dFar, Rate: 5100.0},
		},
		"USDBRL": {
			{Date: d1, Rate: 5.0},
		},
	}
	resGap := ComputeBenchmarkSeries(farDates, "BRL", ratesGap, nil)
	require.Len(t, resGap, 2)
	assert.InDelta(t, 2.0, resGap[1].Sp500ReturnPct, 1e-4)
}
