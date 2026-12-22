package fixedincome

import (
	"math"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/calculator"
)

// BenchmarkSeriesPoint representa os retornos acumulados (%) dos benchmarks para uma data.
type BenchmarkSeriesPoint struct {
	Date             string
	CdiReturnPct     float64
	IpcaReturnPct    float64
	IfixReturnPct    float64
	IbovReturnPct    float64
	Sp500ReturnPct   float64
	Sp500TrReturnPct float64
	IdivReturnPct    float64
	UsdReturnPct     float64
}

func indexRatesToMap(rates []IndexRate) map[string]float64 {
	m := make(map[string]float64, len(rates))
	for _, r := range rates {
		m[r.Date.Format("2006-01-02")] = r.Rate
	}
	return m
}

func getRateLOCF(d time.Time, rates map[string]float64) float64 {
	chk := d
	for i := 0; i < 100; i++ {
		if val, ok := rates[chk.Format("2006-01-02")]; ok && val > calculator.FinancialEpsilon {
			return val
		}
		chk = chk.AddDate(0, 0, -1)
	}
	return 0.0
}

func countBusinessDaysInMonth(year int, month time.Month) int {
	days := 0
	t := time.Date(year, month, 1, 0, 0, 0, 0, time.UTC)
	for t.Month() == month {
		wd := t.Weekday()
		if wd != time.Saturday && wd != time.Sunday {
			days++
		}
		t = t.AddDate(0, 0, 1)
	}
	return days
}

func calcFxAdjustedReturn(val, initVal, usdVal, usdInit float64, useBrlFx bool) float64 {
	if useBrlFx {
		fx := usdVal
		if fx <= calculator.FinancialEpsilon {
			fx = usdInit
		}
		initBrl := initVal * usdInit
		return ((val*fx - initBrl) / initBrl) * 100.0
	}
	return ((val - initVal) / initVal) * 100.0
}

// ComputeBenchmarkSeries calcula o retorno acumulado (%) de CDI, IPCA, IFIX, IBOV, IDIV, S&P 500,
// S&P 500 Total Return e USD/BRL para uma sequência ordenada de datas (YYYY-MM-DD), iniciando em 0.0%.
func ComputeBenchmarkSeries(
	dates []string,
	baseCurrency string,
	ratesByIndexer map[string][]IndexRate,
	usdBrlFallback map[string]float64,
) []BenchmarkSeriesPoint {
	if len(dates) == 0 {
		return nil
	}

	out := make([]BenchmarkSeriesPoint, len(dates))
	startT, err := time.Parse("2006-01-02", dates[0])
	if err != nil {
		for i, ds := range dates {
			out[i] = BenchmarkSeriesPoint{Date: ds}
		}
		return out
	}

	cdiMap := indexRatesToMap(ratesByIndexer["CDI"])
	ifixMap := indexRatesToMap(ratesByIndexer["IFIX"])
	ibovMap := indexRatesToMap(ratesByIndexer["IBOV"])
	idivMap := indexRatesToMap(ratesByIndexer["IDIV"])
	sp500Map := indexRatesToMap(ratesByIndexer["SP500"])
	sp500TrMap := indexRatesToMap(ratesByIndexer["SP500TR"])

	ipcaMap := make(map[string]float64)
	var latestIpcaRate float64
	var latestIpcaDate string
	for _, r := range ratesByIndexer["IPCA"] {
		key := r.Date.Format("2006-01-02")
		ipcaMap[key] = r.Rate
		if key > latestIpcaDate {
			latestIpcaDate = key
			latestIpcaRate = r.Rate
		}
	}

	usdBrlMap := make(map[string]float64)
	for _, r := range ratesByIndexer["USDBRL"] {
		if r.Rate > calculator.FinancialEpsilon {
			usdBrlMap[r.Date.Format("2006-01-02")] = r.Rate
		}
	}
	for k, v := range usdBrlFallback {
		if v > calculator.FinancialEpsilon {
			usdBrlMap[k] = v
		}
	}

	ifixInit := getRateLOCF(startT, ifixMap)
	ibovInit := getRateLOCF(startT, ibovMap)
	idivInit := getRateLOCF(startT, idivMap)
	sp500Init := getRateLOCF(startT, sp500Map)
	sp500TrInit := getRateLOCF(startT, sp500TrMap)

	usdInit := getRateLOCF(startT, usdBrlMap)
	useBrlFx := baseCurrency == "BRL" && usdInit > calculator.FinancialEpsilon

	cdiCumulativeFactor := 1.0
	ipcaCumulativeFactor := 1.0

	for idx, dateStr := range dates {
		d, _ := time.Parse("2006-01-02", dateStr)

		if idx > 0 {
			wd := d.Weekday()
			if wd != time.Saturday && wd != time.Sunday {
				cdiCumulativeFactor *= 1.0 + (cdiMap[dateStr] / 100.0)

				monthKey := time.Date(d.Year(), d.Month(), 1, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
				rMonthly, ok := ipcaMap[monthKey]
				if !ok {
					rMonthly = latestIpcaRate
				}
				busDays := countBusinessDaysInMonth(d.Year(), d.Month())
				if busDays > 0 {
					ipcaCumulativeFactor *= math.Pow(1.0+(rMonthly/100.0), 1.0/float64(busDays))
				}
			}
		}

		pt := BenchmarkSeriesPoint{
			Date:          dateStr,
			CdiReturnPct:  (cdiCumulativeFactor - 1.0) * 100.0,
			IpcaReturnPct: (ipcaCumulativeFactor - 1.0) * 100.0,
		}

		if ifixInit > calculator.FinancialEpsilon {
			if ifixVal := getRateLOCF(d, ifixMap); ifixVal > calculator.FinancialEpsilon {
				pt.IfixReturnPct = ((ifixVal - ifixInit) / ifixInit) * 100.0
			}
		}

		if ibovInit > calculator.FinancialEpsilon {
			if ibovVal := getRateLOCF(d, ibovMap); ibovVal > calculator.FinancialEpsilon {
				pt.IbovReturnPct = ((ibovVal - ibovInit) / ibovInit) * 100.0
			}
		}

		if idivInit > calculator.FinancialEpsilon {
			if idivVal := getRateLOCF(d, idivMap); idivVal > calculator.FinancialEpsilon {
				pt.IdivReturnPct = ((idivVal - idivInit) / idivInit) * 100.0
			}
		}

		usdVal := 0.0
		if usdInit > calculator.FinancialEpsilon {
			usdVal = getRateLOCF(d, usdBrlMap)
			if usdVal > calculator.FinancialEpsilon {
				pt.UsdReturnPct = ((usdVal - usdInit) / usdInit) * 100.0
			}
		}

		if sp500Init > calculator.FinancialEpsilon {
			if sp500Val := getRateLOCF(d, sp500Map); sp500Val > calculator.FinancialEpsilon {
				pt.Sp500ReturnPct = calcFxAdjustedReturn(sp500Val, sp500Init, usdVal, usdInit, useBrlFx)
			}
		}

		if sp500TrInit > calculator.FinancialEpsilon {
			if sp500TrVal := getRateLOCF(d, sp500TrMap); sp500TrVal > calculator.FinancialEpsilon {
				pt.Sp500TrReturnPct = calcFxAdjustedReturn(sp500TrVal, sp500TrInit, usdVal, usdInit, useBrlFx)
			}
		}

		out[idx] = pt
	}

	return out
}
