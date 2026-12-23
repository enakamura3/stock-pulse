import { describe, it, expect } from 'vitest';
import {
  computeConsolidatedPeriodSummary,
  computeMacroIndexerExposure,
  consolidateAndRebasePerformance,
  formatIsoDateBr,
} from '../consolidatedPerformance';

describe('consolidatedPerformance', () => {
  it('formats ISO dates safely for pt-BR display', () => {
    expect(formatIsoDateBr('2026-12-08T10:30:00Z')).toBe('08/12/2026');
    expect(formatIsoDateBr('invalid-date')).toBe('invalid-date');
  });

  it('computes macro indexer exposure across RV BR, Global, CDI/Selic, IPCA and Prefixado', () => {
    expect(computeMacroIndexerExposure([], [], [])).toEqual([]);

    const items = computeMacroIndexerExposure(
      [
        { asset_id: '1', ticker: 'PETR4', name: 'Petro', type: 'STOCK_BR', currency: 'BRL', quantity: 10, average_price: 20, total_cost: 200, current_value: 2000 },
        { asset_id: '2', ticker: 'AAPL', name: 'Apple', type: 'STOCK_US', currency: 'USD', quantity: 10, average_price: 100, total_cost: 5000, current_value: 3000 },
      ],
      [
        { asset: { id: 'f1', portfolio_id: 'p1', institution: 'B1', type: 'CDB', debt_type: 'POS', indexer: 'CDI', rate: 100, maturity_date: '' }, start_date: '', total_invested: 1000, gross_value: 1100, net_value: 1000, net_return_percent: 0, days_to_maturity: 100, is_matured: false },
        { asset: { id: 'f2', portfolio_id: 'p1', institution: 'B2', type: 'DEB', debt_type: 'HIBRIDO', indexer: 'IPCA', rate: 6, maturity_date: '' }, start_date: '', total_invested: 1000, gross_value: 1100, net_value: 1000, net_return_percent: 0, days_to_maturity: 100, is_matured: false },
        { asset: { id: 'f3', portfolio_id: 'p1', institution: 'B3', type: 'LCA', debt_type: 'PRE', indexer: 'PRE', rate: 12, maturity_date: '' }, start_date: '', total_invested: 1000, gross_value: 1100, net_value: 1000, net_return_percent: 0, days_to_maturity: 100, is_matured: false },
      ],
      [
        { transaction_id: 't1', asset_id: 't1', ticker: 'TD Selic', treasury_type: 'SELIC', maturity_date: '', has_coupons: false, start_date: '', quantity: 1, unit_price: 500, contracted_rate: 0, total_invested: 500, gross_value: 500, net_value: 500, is_matured: false, days_to_maturity: 100, taxes_calculated: 0, b3_fee: 0, ir_tax: 0, iof_tax: 0 },
        { transaction_id: 't2', asset_id: 't2', ticker: 'TD IPCA', treasury_type: 'IPCA+', maturity_date: '', has_coupons: false, start_date: '', quantity: 1, unit_price: 500, contracted_rate: 6, total_invested: 500, gross_value: 500, net_value: 500, is_matured: false, days_to_maturity: 100, taxes_calculated: 0, b3_fee: 0, ir_tax: 0, iof_tax: 0 },
        { transaction_id: 't3', asset_id: 't3', ticker: 'TD Pre', treasury_type: 'PREFIXADO', maturity_date: '', has_coupons: false, start_date: '', quantity: 1, unit_price: 1000, contracted_rate: 12, total_invested: 1000, gross_value: 1000, net_value: 1000, is_matured: false, days_to_maturity: 100, taxes_calculated: 0, b3_fee: 0, ir_tax: 0, iof_tax: 0 },
      ]
    );

    expect(items).toHaveLength(5);
    expect(items.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(100, 1);
  });

  it('consolidates RV, FI, Treasury and dividends and rebases across 1M, 3M, 6M, 1Y, 2Y, YTD and ALL periods', () => {
    const refNow = new Date('2026-06-20T12:00:00Z');
    expect(consolidateAndRebasePerformance({ rvPerf: [], period: 'ALL', includeDividends: true, now: refNow })).toEqual([]);
    expect(consolidateAndRebasePerformance({ rvPerf: [], period: '1Y', includeDividends: false, now: refNow })).toEqual([]);

    const rvPerf = [
      { date: '2023-01-01', value: 1000, total_invested: 1000, return_pct: 0, cdi_return_pct: 0, ipca_return_pct: 0, ibov_return_pct: 0, ifix_return_pct: 0, sp500_return_pct: 0 },
      { date: '2024-06-01', value: 1200, total_invested: 1000, return_pct: 20, cdi_return_pct: 15, ipca_return_pct: 6, ibov_return_pct: 10, ifix_return_pct: 8, sp500_return_pct: 18 },
      // Dia de venda com lucro: total_invested cai 200 mas return_pct TWRR sobe de 20 para 40
      { date: '2025-07-01', value: 1200, total_invested: 800, return_pct: 40, cdi_return_pct: 28, ipca_return_pct: 11, ibov_return_pct: 15, ifix_return_pct: 12, sp500_return_pct: 25 },
      { date: '2026-02-01', value: 1290, total_invested: 800, return_pct: 50, cdi_return_pct: 36, ipca_return_pct: 14, ibov_return_pct: 20, ifix_return_pct: 16, sp500_return_pct: 30 },
      { date: '2026-04-01', value: 1330, total_invested: 800, return_pct: 55, cdi_return_pct: 39, ipca_return_pct: 15, ibov_return_pct: 22, ifix_return_pct: 17, sp500_return_pct: 32 },
      { date: '2026-05-25', value: 1350, total_invested: 800, return_pct: 58, cdi_return_pct: 41, ipca_return_pct: 15.5, ibov_return_pct: 24, ifix_return_pct: 17.5, sp500_return_pct: 34 },
      { date: '2026-06-15', value: 1400, total_invested: 800, return_pct: 60, cdi_return_pct: 42, ipca_return_pct: 16, ibov_return_pct: 25, ifix_return_pct: 18, sp500_return_pct: 35 },
    ];

    const fiPerf = [
      { date: '2024-06-01', value: 500, total_invested: 500 },
      { date: '2026-06-15', value: 650, total_invested: 500 },
    ];

    const tdPerf = [
      { date: '2025-07-01', value: 300, total_invested: 300 },
      { date: '2026-06-15', value: 340, total_invested: 300 },
    ];

    const dividends = [
      { asset_id: '1', ticker: 'PETR4', cum_date: '2026-01-15', payment_date: '2026-02-01', gross_amount: 50, net_amount: 50, currency: 'BRL', type: 'Dividendo', quantity: 10, per_share_amount: 5, asset_type: 'STOCK_BR', asset_name: 'Petro' },
      { asset_id: '1', ticker: 'PETR4', cum_date: '2026-05-10', payment_date: '', gross_amount: 30, net_amount: 0, currency: 'BRL', type: 'Dividendo', quantity: 10, per_share_amount: 3, asset_type: 'STOCK_BR', asset_name: 'Petro' },
      { asset_id: '1', ticker: 'PETR4', cum_date: '2099-01-01', payment_date: '2099-01-15', gross_amount: 99, net_amount: 99, currency: 'BRL', type: 'Dividendo', quantity: 10, per_share_amount: 9.9, asset_type: 'STOCK_BR', asset_name: 'Petro' },
      { asset_id: 'f1', ticker: 'CDB', cum_date: '2026-02-01', payment_date: '2026-02-01', gross_amount: 20, net_amount: 20, currency: 'BRL', type: 'YIELD', quantity: 1, per_share_amount: 20, asset_type: 'CDB', asset_name: 'CDB', is_accrued: true },
      { asset_id: '2', ticker: 'VALE3', cum_date: '0001-01-01', payment_date: '', gross_amount: 10, net_amount: 10, currency: 'BRL', type: 'Dividendo', quantity: 1, per_share_amount: 10, asset_type: 'STOCK_BR', asset_name: 'Vale' },
    ];

    const allWithDiv = consolidateAndRebasePerformance({
      rvPerf,
      fiPerf,
      tdPerf,
      dividends,
      period: 'ALL',
      includeDividends: true,
      now: refNow,
    });
    expect(allWithDiv).toHaveLength(7);
    expect(allWithDiv[6].value).toBe(2390);
    // Verifica que retorno consolidado cresceu suavemente no dia da venda sem salto artificial
    expect(allWithDiv[2].return_pct).toBeGreaterThan(allWithDiv[1].return_pct!);

    // Check slicing across 1M, 3M, 6M, 1Y, 2Y, YTD
    expect(consolidateAndRebasePerformance({ rvPerf, period: '1M', includeDividends: false, now: refNow })[0].return_pct).toBe(0);
    expect(consolidateAndRebasePerformance({ rvPerf, period: '3M', includeDividends: false, now: refNow })[0].return_pct).toBe(0);
    expect(consolidateAndRebasePerformance({ rvPerf, period: '6M', includeDividends: false, now: refNow })[0].return_pct).toBe(0);
    expect(consolidateAndRebasePerformance({ rvPerf, period: '1Y', includeDividends: false, now: refNow })[0].return_pct).toBe(0);
    expect(consolidateAndRebasePerformance({ rvPerf, period: '2Y', includeDividends: false, now: refNow })[0].return_pct).toBe(0);
    expect(consolidateAndRebasePerformance({ rvPerf, period: 'YTD', includeDividends: false, now: refNow })[0].return_pct).toBe(0);

    // BaseFactor ~ 0 & fallback RV without return_pct
    const single = consolidateAndRebasePerformance({
      rvPerf: [
        { date: '2026-06-15', value: 1000, total_invested: 1000, return_pct: -100 },
        { date: '2026-06-16', value: 1100, total_invested: 1000, return_pct: 10 },
      ],
      period: '6M',
      includeDividends: false,
      now: refNow,
    });
    expect(single[0].return_pct).toBe(-100);

    const noRvRet = consolidateAndRebasePerformance({
      rvPerf: [
        { date: '2026-06-14', value: 1000, total_invested: 1000 },
        { date: '2026-06-15', value: 1050, total_invested: 1000 },
      ],
      fiPerf: [{ date: '2026-06-14', value: 500, total_invested: 500 }],
      period: 'ALL',
      includeDividends: false,
      now: refNow,
    });
    expect(noRvRet[1].return_pct).toBeCloseTo(3.3333, 2);

    // RF-only portfolio uses FI benchmarks when RV is empty
    const fiOnlyBench = consolidateAndRebasePerformance({
      rvPerf: [],
      fiPerf: [
        { date: '2026-06-14', value: 1000, total_invested: 1000, cdi_return_pct: 0, ibov_return_pct: 0 },
        { date: '2026-06-15', value: 1010, total_invested: 1000, cdi_return_pct: 0.5, ibov_return_pct: 1.2 },
      ],
      period: 'ALL',
      includeDividends: false,
      now: refNow,
    });
    expect(fiOnlyBench[1].cdi_return_pct).toBe(0.5);
    expect(fiOnlyBench[1].ibov_return_pct).toBe(1.2);

    // 100% Treasury-only portfolio uses Treasury benchmarks and rebases extended fields
    const tdOnlyBench = consolidateAndRebasePerformance({
      rvPerf: [],
      fiPerf: [],
      tdPerf: [
        { date: '2025-01-01', value: 1000, total_invested: 1000, cdi_return_pct: 0, sp500_tr_return_pct: 0, idiv_return_pct: 0, usd_return_pct: 0 },
        { date: '2026-01-01', value: 1120, total_invested: 1000, cdi_return_pct: 10, sp500_tr_return_pct: 20, idiv_return_pct: 15, usd_return_pct: 5 },
        { date: '2026-06-15', value: 1200, total_invested: 1000, cdi_return_pct: 21, sp500_tr_return_pct: 32, idiv_return_pct: 26.5, usd_return_pct: 10.25 },
      ],
      period: '6M',
      includeDividends: false,
      now: refNow,
    });
    expect(tdOnlyBench[1].cdi_return_pct).toBeCloseTo(10, 2);
    expect(tdOnlyBench[1].sp500_tr_return_pct).toBeCloseTo(10, 2);
    expect(tdOnlyBench[1].idiv_return_pct).toBeCloseTo(10, 2);
    expect(tdOnlyBench[1].usd_return_pct).toBeCloseTo(5, 2);

    // Earlier RV series with all-zero benchmarks (missing omitempty) must not mask real FI benchmarks
    const rvZeroMasked = consolidateAndRebasePerformance({
      rvPerf: [
        { date: '2026-06-10', value: 1000, total_invested: 1000, return_pct: 0, cdi_return_pct: 0, ipca_return_pct: 0, ifix_return_pct: 0, ibov_return_pct: 0, sp500_return_pct: 0 },
        { date: '2026-06-15', value: 1020, total_invested: 1000, return_pct: 2, cdi_return_pct: 0, ipca_return_pct: 0, ifix_return_pct: 0, ibov_return_pct: 0, sp500_return_pct: 0 },
      ],
      fiPerf: [
        { date: '2026-06-12', value: 500, total_invested: 500, cdi_return_pct: 0, ipca_return_pct: 0, ifix_return_pct: 0, ibov_return_pct: 0, sp500_return_pct: 0 },
        { date: '2026-06-15', value: 505, total_invested: 500, cdi_return_pct: 0.4, ipca_return_pct: 0.1, ifix_return_pct: 0.8, ibov_return_pct: 1.5, sp500_return_pct: 2.2 },
      ],
      period: 'ALL',
      includeDividends: false,
      now: refNow,
    });
    expect(rvZeroMasked[2].cdi_return_pct).toBeCloseTo(0.4, 2);
    expect(rvZeroMasked[2].ipca_return_pct).toBeCloseTo(0.1, 2);
    expect(rvZeroMasked[2].ifix_return_pct).toBeCloseTo(0.8, 2);
    expect(rvZeroMasked[2].ibov_return_pct).toBeCloseTo(1.5, 2);
    expect(rvZeroMasked[2].sp500_return_pct).toBeCloseTo(2.2, 2);
  });

  it('computes period summary, downsampled evolution curve, young-history truncation and empty series fallbacks', () => {
    const refNow = new Date('2026-12-08T12:00:00Z');
    const dailyRv: any[] = [];
    const start = new Date(Date.UTC(2026, 6, 1));
    for (let i = 0; i <= 150; i++) {
      const d = new Date(start.getTime() + i * 86400000);
      dailyRv.push({
        date: d.toISOString().split('T')[0],
        value: 10000 + i * 20,
        total_invested: 10000,
        return_pct: i * 0.2,
      });
    }
    const dividends: any[] = [
      { asset_id: '1', ticker: 'PETR4', cum_date: '2026-08-01', payment_date: '2026-08-14', gross_amount: 120, net_amount: 120, asset_type: 'STOCK_BR', asset_name: 'Petro' },
      { asset_id: '1', ticker: 'PETR4', cum_date: '2026-11-05', payment_date: '2026-11-18', gross_amount: 80, net_amount: 80, asset_type: 'STOCK_BR', asset_name: 'Petro' },
    ];

    // Young portfolio (starts 2026-07-01) viewed in 1Y -> truncated by history
    const young1Y = computeConsolidatedPeriodSummary({
      rvPerf: dailyRv,
      dividends,
      period: '1Y',
      includeDividends: true,
      liveTotalValue: 13000,
      liveTotalInvested: 10000,
      now: refNow,
    });
    expect(young1Y.isTruncatedByHistory).toBe(true);
    expect(young1Y.dividendsInPeriod).toBe(200);
    expect(young1Y.evolutionSeries.length).toBeLessThanOrEqual(77);
    expect(young1Y.evolutionSeries[young1Y.evolutionSeries.length - 1].cumulativeDividends).toBe(200);

    // 1M window is NOT truncated and filters only November dividend
    const window1MWithDiv = computeConsolidatedPeriodSummary({
      rvPerf: dailyRv,
      dividends,
      period: '1M',
      includeDividends: true,
      liveTotalValue: 13000,
      liveTotalInvested: 10000,
      now: refNow,
    });
    const window1MNoDiv = computeConsolidatedPeriodSummary({
      rvPerf: dailyRv,
      dividends,
      period: '1M',
      includeDividends: false,
      liveTotalValue: 13000,
      liveTotalInvested: 10000,
      now: refNow,
    });
    expect(window1MWithDiv.isTruncatedByHistory).toBe(false);
    expect(window1MWithDiv.dividendsInPeriod).toBe(80);
    expect(window1MWithDiv.receivedDividendsAllTime).toBe(200);
    expect(window1MWithDiv.periodReturnMoney - window1MNoDiv.periodReturnMoney).toBeCloseTo(80, 2);
    expect(window1MNoDiv.evolutionSeries[0].cumulativeDividends).toBe(0);

    // Empty series fallbacks (with and without invested capital, YTD and 6M)
    const emptyYtd = computeConsolidatedPeriodSummary({
      rvPerf: [],
      dividends,
      period: 'YTD',
      includeDividends: true,
      liveTotalValue: 1200,
      liveTotalInvested: 1000,
      now: refNow,
    });
    expect(emptyYtd.periodReturnPct).toBeCloseTo(40, 2); // (200 cap + 200 div) / 1000

    const emptyZero = computeConsolidatedPeriodSummary({
      rvPerf: [{ date: '2026-12-08', value: 0, total_invested: 0 }],
      dividends: [],
      period: '6M',
      includeDividends: false,
      liveTotalValue: 0,
      liveTotalInvested: 0,
      now: refNow,
    });
    expect(emptyZero.periodReturnPct).toBe(0);
    expect(emptyZero.evolutionSeries).toHaveLength(1);
  });
});
