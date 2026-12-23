import { describe, it, expect } from 'vitest';
import {
  buildBenchmarkSeries,
  computeAlphaSeries,
  computeBenchmarkScorecard,
  computeCaptureRatios,
  computeDrawdownSeries,
  computeMonthlyComparison,
  computeMonthlyHeatmap,
  computePortfolioMixWeights,
  computeRiskReturnScatter,
  computeRollingAlphaSeries,
  getBenchmarkDisplayName,
} from '../benchmarkAnalytics';
import { PerformancePoint } from '../../types';

describe('benchmarkAnalytics', () => {
  it('computes portfolio mix weights across CDI, IBOV, IFIX and S&P 500 buckets', () => {
    expect(computePortfolioMixWeights([], [], [])).toEqual({
      cdi: 0,
      ibov: 0,
      ifix: 0,
      sp500: 0,
      hasWeights: false,
      summary: '',
    });

    const mix = computePortfolioMixWeights(
      [
        { asset_id: '1', ticker: 'PETR4', name: 'Petro', type: 'STOCK_BR', currency: 'BRL', quantity: 10, average_price: 20, total_cost: 200, current_value: 3000 },
        { asset_id: '2', ticker: 'ABCD11', name: 'FII', type: 'FII', currency: 'BRL', quantity: 10, average_price: 100, total_cost: 1000, current_value: 2000 },
        { asset_id: '3', ticker: 'AAPL', name: 'Apple', type: 'STOCK_US', currency: 'USD', quantity: 1, average_price: 500, total_cost: 500, current_value: 1000 },
      ],
      [
        { asset: { id: 'f1', portfolio_id: 'p1', institution: 'B1', type: 'CDB', debt_type: 'POS', indexer: 'CDI', rate: 100, maturity_date: '' }, start_date: '', total_invested: 2000, gross_value: 2100, net_value: 2000, net_return_percent: 0, days_to_maturity: 100, is_matured: false },
      ],
      [
        { transaction_id: 't1', asset_id: 't1', ticker: 'TD Selic', treasury_type: 'SELIC', maturity_date: '', has_coupons: false, start_date: '', quantity: 1, unit_price: 2000, contracted_rate: 0, total_invested: 2000, gross_value: 2000, net_value: 2000, is_matured: false, days_to_maturity: 100, taxes_calculated: 0, b3_fee: 0, ir_tax: 0, iof_tax: 0 },
      ]
    );

    expect(mix.hasWeights).toBe(true);
    expect(mix.cdi).toBeCloseTo(0.4, 4);
    expect(mix.ibov).toBeCloseTo(0.3, 4);
    expect(mix.ifix).toBeCloseTo(0.2, 4);
    expect(mix.sp500).toBeCloseTo(0.1, 4);
    expect(mix.summary).toBe('40% CDI · 30% IBOV · 20% IFIX · 10% S&P 500');
  });

  it('builds benchmark series including IDIV, Dólar and S&P 500 Total Return preference', () => {
    const emptyMix = computePortfolioMixWeights([], [], []);
    expect(buildBenchmarkSeries([], { showReal: false, ipcaSpreadAnnual: 6, mixWeights: emptyMix }).fullSeries).toEqual([]);

    const singleInvalid = buildBenchmarkSeries(
      [{ date: 'invalid', value: 100, total_invested: 100, return_pct: 0 }],
      { showReal: false, ipcaSpreadAnnual: 6, mixWeights: emptyMix }
    );
    expect(singleInvalid.spanDays).toBe(0);
    expect(singleInvalid.availableBenchmarks.ipcaPlus).toBe(false);
    expect(singleInvalid.usingSp500Tr).toBe(false);

    const mix = { cdi: 0.5, ibov: 0.25, ifix: 0.15, sp500: 0.1, hasWeights: true, summary: '50% CDI · 25% IBOV · 15% IFIX · 10% S&P 500' };
    const perf: PerformancePoint[] = [];
    const baseMs = Date.UTC(2025, 0, 1);
    for (let i = 0; i < 160; i++) {
      const d = new Date(baseMs + i * 2 * 86400000);
      perf.push({
        date: d.toISOString().split('T')[0],
        value: 1000 + i * 5,
        total_invested: 1000,
        return_pct: i * 0.2,
        cdi_return_pct: i * 0.1,
        ipca_return_pct: i === 159 ? -100 : i * 0.04,
        ifix_return_pct: i * 0.08,
        ibov_return_pct: i % 10 === 0 ? i * 0.15 - 3 : i * 0.15,
        idiv_return_pct: i * 0.11,
        sp500_return_pct: i * 0.12,
        sp500_tr_return_pct: i * 0.14,
        usd_return_pct: i * 0.03,
      });
    }

    const nominalPrice = buildBenchmarkSeries(perf, { showReal: false, ipcaSpreadAnnual: 6, mixWeights: mix, preferSp500TotalReturn: false });
    expect(nominalPrice.usingSp500Tr).toBe(false);
    expect(nominalPrice.availableBenchmarks.idiv).toBe(true);
    expect(nominalPrice.availableBenchmarks.usd).toBe(true);
    expect(nominalPrice.fullSeries).toHaveLength(160);
    expect(nominalPrice.displaySeries.length).toBeLessThan(160);

    const nominalTr = buildBenchmarkSeries(perf, { showReal: false, ipcaSpreadAnnual: 6, mixWeights: mix, preferSp500TotalReturn: true });
    expect(nominalTr.usingSp500Tr).toBe(true);
    expect(nominalTr.fullSeries[10].sp500).toBeGreaterThan(nominalPrice.fullSeries[10].sp500);

    const real = buildBenchmarkSeries(perf, { showReal: true, ipcaSpreadAnnual: 6, mixWeights: mix, preferSp500TotalReturn: true });
    expect(real.fullSeries[1].cdi).toBeLessThan(nominalTr.fullSeries[1].cdi);
    expect(real.fullSeries[1].idiv).toBeLessThan(nominalTr.fullSeries[1].idiv);
    expect(real.fullSeries[1].usd).toBeLessThan(nominalTr.fullSeries[1].usd);
    expect(real.fullSeries[159].portfolio).toBe(nominalTr.fullSeries[159].portfolio);
  });

  it('computes scorecard, monthly comparison, heatmap, alpha, rolling alpha and drawdown', () => {
    const mix = { cdi: 0.5, ibov: 0.5, ifix: 0, sp500: 0, hasWeights: true, summary: '50% CDI · 50% IBOV' };
    const perf: PerformancePoint[] = [
      { date: '2025-11-05', value: 1000, total_invested: 1000, return_pct: 0, cdi_return_pct: 0, ipca_return_pct: 0, ibov_return_pct: 0, idiv_return_pct: 0, ifix_return_pct: 0, sp500_return_pct: 0, usd_return_pct: 0 },
      { date: '2025-12-15', value: 1050, total_invested: 1000, return_pct: 5, cdi_return_pct: 0.5, ipca_return_pct: 0.2, ibov_return_pct: 3, idiv_return_pct: 4, ifix_return_pct: 1, sp500_return_pct: 2, usd_return_pct: 1 },
      { date: '2026-01-15', value: 1100, total_invested: 1000, return_pct: 10, cdi_return_pct: 1.0, ipca_return_pct: 0.4, ibov_return_pct: 5, idiv_return_pct: 6, ifix_return_pct: 2, sp500_return_pct: 4, usd_return_pct: 1.5 },
      { date: '2026-02-10', value: 990, total_invested: 1000, return_pct: -1, cdi_return_pct: 1.6, ipca_return_pct: 0.6, ibov_return_pct: 8, idiv_return_pct: 7, ifix_return_pct: 3, sp500_return_pct: 6, usd_return_pct: 2 },
      { date: '2026-03-10', value: 1080, total_invested: 1000, return_pct: 8, cdi_return_pct: 2.2, ipca_return_pct: 0.9, ibov_return_pct: 6, idiv_return_pct: 8, ifix_return_pct: 4, sp500_return_pct: 7, usd_return_pct: 2.5 },
      { date: '2026-04-10', value: 1150, total_invested: 1000, return_pct: 15, cdi_return_pct: 2.9, ipca_return_pct: 1.2, ibov_return_pct: 10, idiv_return_pct: 11, ifix_return_pct: 5, sp500_return_pct: 9, usd_return_pct: 3 },
      { date: '2026-05-10', value: 1120, total_invested: 1000, return_pct: 12, cdi_return_pct: 3.6, ipca_return_pct: 1.5, ibov_return_pct: 11, idiv_return_pct: 10, ifix_return_pct: 6, sp500_return_pct: 10, usd_return_pct: 3.5 },
      { date: '2026-06-10', value: 1200, total_invested: 1000, return_pct: 20, cdi_return_pct: 4.3, ipca_return_pct: 1.8, ibov_return_pct: 12, idiv_return_pct: 13, ifix_return_pct: 7, sp500_return_pct: 11, usd_return_pct: 4 },
    ];

    expect(getBenchmarkDisplayName('ipcaPlus', 6)).toBe('IPCA + 6%');
    expect(getBenchmarkDisplayName('sp500', 6, false)).toBe('S&P 500');
    expect(getBenchmarkDisplayName('sp500', 6, true)).toBe('S&P 500 TR');
    expect(getBenchmarkDisplayName('cdi', 6, true)).toBe('CDI');

    const built = buildBenchmarkSeries(perf, { showReal: false, ipcaSpreadAnnual: 6, mixWeights: mix });
    const scorecard = computeBenchmarkScorecard(
      built.fullSeries,
      built.availableBenchmarks,
      ['cdi', 'ipca', 'ipcaPlus', 'ibov', 'idiv', 'sp500', 'usd', 'mix'],
      built.spanDays,
      6
    );
    const portRow = scorecard[0];
    expect(portRow.key).toBe('portfolio');
    expect(portRow.sharpeRatio).not.toBeNull();
    expect(portRow.sortinoRatio).not.toBeNull();
    expect(portRow.betaVsBenchmark).toBeNull();
    expect(portRow.correlation).toBeNull();
    expect(portRow.upCapturePct).toBeNull();
    expect(portRow.downCapturePct).toBeNull();

    const cdiRow = scorecard.find(r => r.key === 'cdi');
    expect(cdiRow?.sharpeRatio).toBeNull();
    expect(cdiRow?.sortinoRatio).toBeNull();
    expect(cdiRow?.betaVsBenchmark).toBeNull();
    expect(cdiRow?.correlation).toBeNull();
    expect(cdiRow?.upCapturePct).toBeNull();
    expect(cdiRow?.downCapturePct).toBeNull();

    const ibovRow = scorecard.find(r => r.key === 'ibov');
    expect(typeof ibovRow?.betaVsBenchmark).toBe('number');
    expect(ibovRow?.correlation).toBeGreaterThanOrEqual(-1);
    expect(ibovRow?.correlation).toBeLessThanOrEqual(1);
    expect(typeof ibovRow?.upCapturePct).toBe('number');
    expect(typeof ibovRow?.downCapturePct).toBe('number');

    expect(scorecard.find(r => r.key === 'ipcaPlus')?.name).toBe('IPCA + 6%');
    expect(scorecard.find(r => r.key === 'sp500')?.name).toBe('S&P 500');
    expect(scorecard.find(r => r.key === 'idiv')?.annualizedVolPct).not.toBeNull();
    expect(scorecard.find(r => r.key === 'usd')?.annualizedVolPct).not.toBeNull();
    expect(portRow.maxDrawdownPct).toBeLessThan(0);

    const scatter = computeRiskReturnScatter(scorecard);
    expect(scatter.length).toBeGreaterThanOrEqual(2);
    expect(scatter[0].isPortfolio).toBe(true);
    expect(scatter.every(pt => typeof pt.volatilityPct === 'number')).toBe(true);

    // Short series (< 6 points) and missing CDI fallback cover null branches
    const shortPerf: PerformancePoint[] = [
      { date: '2026-01-01', value: 1000, total_invested: 1000, return_pct: 0, ibov_return_pct: 0 },
      { date: '2026-01-10', value: 1050, total_invested: 1000, return_pct: 5, ibov_return_pct: 2 },
    ];
    const shortBuilt = buildBenchmarkSeries(shortPerf, { showReal: false, ipcaSpreadAnnual: 6, mixWeights: mix });
    const shortScorecard = computeBenchmarkScorecard(
      shortBuilt.fullSeries,
      shortBuilt.availableBenchmarks,
      ['ibov'],
      shortBuilt.spanDays,
      6
    );
    expect(shortScorecard[0].sharpeRatio).toBeNull();
    expect(shortScorecard[0].sortinoRatio).toBeNull();
    expect(shortScorecard[1].betaVsBenchmark).toBeNull();
    expect(shortScorecard[1].correlation).toBeNull();
    expect(computeRiskReturnScatter(shortScorecard)).toEqual([]);
    expect(computeCaptureRatios([])).toEqual({ upCapturePct: null, downCapturePct: null });

    const scorecardTr = computeBenchmarkScorecard(
      built.fullSeries,
      built.availableBenchmarks,
      ['sp500'],
      built.spanDays,
      6,
      true
    );
    expect(scorecardTr.find(r => r.key === 'sp500')?.name).toBe('S&P 500 TR');

    const monthly = computeMonthlyComparison(built.fullSeries, 'ibov');
    expect(monthly.total).toBe(8);
    expect(monthly.wins).toBeGreaterThan(0);
    expect(monthly.winRatePct).not.toBeNull();

    const heatmap = computeMonthlyHeatmap(built.fullSeries, 'ibov');
    expect(heatmap).toHaveLength(2);
    expect(heatmap[0].year).toBe('2026');
    expect(heatmap[1].year).toBe('2025');
    expect(heatmap[0].months[0]).not.toBeNull();
    expect(heatmap[0].months[11]).toBeNull();

    const alpha = computeAlphaSeries(built.displaySeries, 'ibov');
    expect(alpha.some(a => a.alphaPos > 0)).toBe(true);
    expect(alpha.some(a => a.alphaNeg < 0)).toBe(true);

    const roll3 = computeRollingAlphaSeries(built.fullSeries, 'ibov', 3);
    expect(roll3.length).toBeGreaterThan(0);
    expect(roll3.some(r => r.alphaPos > 0)).toBe(true);
    expect(roll3.some(r => r.alphaNeg < 0)).toBe(true);
    const roll12 = computeRollingAlphaSeries(built.fullSeries, 'ibov', 12);
    expect(roll12).toEqual([]);

    const dd = computeDrawdownSeries(built.fullSeries, 'ibov');
    expect(dd.some(d => d.portfolioDD < 0)).toBe(true);

    // Edge cases for empty/single-point inputs
    expect(computeBenchmarkScorecard([], built.availableBenchmarks, ['cdi'], 0, 6)).toEqual([]);
    expect(computeMonthlyComparison([], 'cdi')).toEqual({ points: [], wins: 0, total: 0, winRatePct: null });
    expect(computeMonthlyHeatmap([], 'cdi')).toEqual([]);
    expect(computeRollingAlphaSeries([], 'cdi', 3)).toEqual([]);
    expect(computeDrawdownSeries([], 'cdi')).toEqual([]);
  });
});
