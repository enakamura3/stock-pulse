import { describe, it, expect } from 'vitest';
import {
  classifyTaxAssetClass,
  computeAnnualIrpfPreview,
  computeAssetTotalReturnVsCdi,
  computeContributionCadence,
  computeDividendSeasonalityAndGrowth,
  computePortfolioHealthScore,
  mapTaxPreviewApiResponse,
} from '../phase4Analytics';
import {
  CalculatedDividend,
  FixedIncomePosition,
  PerformancePoint,
  Position,
  TreasuryPosition,
  UnifiedTransaction,
} from '../../types';

const makeTx = (overrides: Partial<UnifiedTransaction> & { id: string; date: string; asset_name: string; type: string; total_value: number }): UnifiedTransaction => ({
  portfolio_id: 'p1',
  module: 'RV',
  asset_type: 'STOCK_BR',
  quantity: 10,
  unit_price: overrides.total_value / 10,
  exchange_rate: 1,
  currency: 'BRL',
  ...overrides,
});

const makeDiv = (overrides: Partial<CalculatedDividend> & { ticker: string; payment_date: string; net_amount: number }): CalculatedDividend => ({
  asset_id: '1',
  cum_date: overrides.payment_date,
  gross_amount: overrides.net_amount,
  currency: 'BRL',
  type: 'Dividendo',
  quantity: 10,
  per_share_amount: overrides.net_amount / 10,
  asset_type: 'STOCK_BR',
  asset_name: overrides.ticker,
  ...overrides,
});

const makePos = (overrides: Partial<Position> & { ticker: string; total_cost: number; current_value: number }): Position => ({
  asset_id: overrides.ticker,
  name: overrides.ticker,
  type: 'STOCK_BR',
  currency: 'BRL',
  quantity: 100,
  average_price: overrides.total_cost / 100,
  current_price: overrides.current_value / 100,
  ...overrides,
});

const makeFi = (id: string, institution: string, type: string, netValue: number, daysToMaturity = 300, totalInvested = netValue): FixedIncomePosition => ({
  asset: {
    id,
    portfolio_id: 'p1',
    institution,
    type,
    debt_type: 'POS',
    indexer: 'CDI',
    rate: 100,
    maturity_date: '2028-01-01',
  },
  start_date: '2025-01-01',
  total_invested: totalInvested,
  gross_value: netValue,
  net_value: netValue,
  net_return_percent: 5,
  days_to_maturity: daysToMaturity,
  is_matured: false,
});

const makeTd = (id: string, ticker: string, netValue: number, daysToMaturity = 500, totalInvested = netValue): TreasuryPosition => ({
  transaction_id: id,
  asset_id: id,
  ticker,
  treasury_type: 'SELIC',
  maturity_date: '2029-01-01',
  has_coupons: false,
  start_date: '2025-01-01',
  quantity: 1,
  unit_price: totalInvested,
  contracted_rate: 0.1,
  total_invested: totalInvested,
  gross_value: netValue,
  net_value: netValue,
  is_matured: false,
  days_to_maturity: daysToMaturity,
  taxes_calculated: 0,
  b3_fee: 0,
  ir_tax: 0,
  iof_tax: 0,
});

describe('phase4Analytics', () => {
  const refDate = new Date(2026, 5, 15); // 2026-06-15

  it('classifies tax asset classes correctly', () => {
    expect(classifyTaxAssetClass('FII', 'BRL')).toBe('FIIs / FIAGRO');
    expect(classifyTaxAssetClass('FIAGRO', 'BRL')).toBe('FIIs / FIAGRO');
    expect(classifyTaxAssetClass('STOCK_BR', 'BRL')).toBe('Ações B3');
    expect(classifyTaxAssetClass('STOCK_BR', 'USD')).toBe('Exterior / BDR / ETF');
    expect(classifyTaxAssetClass('BDR', 'BRL')).toBe('Exterior / BDR / ETF');
    expect(classifyTaxAssetClass(undefined, undefined)).toBe('Exterior / BDR / ETF');
  });

  it('computes contribution cadence, streaks, moving average and edge cases', () => {
    const empty = computeContributionCadence([]);
    expect(empty.hasData).toBe(false);
    expect(empty.bestMonth).toBeNull();
    expect(empty.currentStreakMonths).toBe(0);

    // Streak continues from previous month when current month has no BUY
    const txs: UnifiedTransaction[] = [
      makeTx({ id: 'split', date: '2026-06-01', asset_name: 'PETR4', type: 'SPLIT', total_value: 1000 }),
      makeTx({ id: 'bad1', date: '0001-01-01', asset_name: 'PETR4', type: 'BUY', total_value: 1000 }),
      makeTx({ id: 'bad2', date: '2026-13-01', asset_name: 'PETR4', type: 'BUY', total_value: 1000 }),
      makeTx({ id: 'bad3', date: 'invalid', asset_name: 'PETR4', type: 'BUY', total_value: 1000 }),
      makeTx({ id: 'zero', date: '2026-06-02', asset_name: 'PETR4', type: 'BUY', total_value: 0 }),
      makeTx({ id: 's1', date: '2026-05-10', asset_name: 'PETR4', type: 'BUY', total_value: 2000 }),
      makeTx({ id: 's2', date: '2026-04-10', asset_name: 'PETR4', type: 'BUY', total_value: 1500 }),
      makeTx({ id: 's3', date: '2026-03-10', asset_name: 'PETR4', type: 'SELL', total_value: 1200 }),
      makeTx({ id: 's4', date: '2026-03-12', asset_name: 'PETR4', type: 'BUY', total_value: 200 }),
    ];

    const res = computeContributionCadence(txs, refDate);
    expect(res.hasData).toBe(true);
    expect(res.activeMonths12m).toBe(2);
    expect(res.currentStreakMonths).toBe(2);
    expect(res.bestMonth?.label).toBe('Mai/26');
    expect(res.monthlySeries.find(m => m.key === '2026-03')?.net).toBeCloseTo(-1000, 6);

    // Active current month streak
    const activeNow = computeContributionCadence(
      [
        makeTx({ id: 'a1', date: '2026-06-01', asset_name: 'VALE3', type: 'BUY', total_value: 1000 }),
        makeTx({ id: 'a2', date: '2026-05-01', asset_name: 'VALE3', type: 'BUY', total_value: 1000 }),
      ],
      refDate
    );
    expect(activeNow.currentStreakMonths).toBe(2);

    // Only SELL -> bestMonth remains null
    const sellOnly = computeContributionCadence(
      [makeTx({ id: 'so', date: '2026-05-01', asset_name: 'VALE3', type: 'SELL', total_value: 500 })],
      refDate
    );
    expect(sellOnly.bestMonth).toBeNull();
    expect(sellOnly.suggestedMonthlyContribution).toBe(0);
  });

  it('computes portfolio health score across excellent, warning, danger and short-history tiers', () => {
    const buildSteadyPerf = (count: number, dailyStep: number, useValueFallback = false, withCdi = true): PerformancePoint[] =>
      Array.from({ length: count }, (_, i) => {
        const day = String((i % 28) + 1).padStart(2, '0');
        const month = String(Math.floor(i / 28) + 1).padStart(2, '0');
        const base = 1000 * Math.pow(1 + dailyStep, i);
        return useValueFallback
          ? { date: `2025-${month}-${day}`, value: base, total_invested: 1000 }
          : {
              date: `2025-${month}-${day}`,
              value: base,
              total_invested: 1000,
              return_pct: (Math.pow(1 + dailyStep, i) - 1) * 100,
              ...(withCdi ? { cdi_return_pct: i * 0.03 } : {}),
            };
      });

    // 1. Excellent (ok on all 6 pillars)
    const manyPos = Array.from({ length: 10 }, (_, i) =>
      makePos({ ticker: `ATIV${i}`, total_cost: 10000, current_value: 10000 })
    );
    const nineMonthsTxs = Array.from({ length: 10 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 5 - i, 10)).toISOString().split('T')[0];
      return makeTx({ id: `m${i}`, date: d, asset_name: 'ATIV0', type: 'BUY', total_value: 1000 });
    });
    const excellentPerf: PerformancePoint[] = [
      ...buildSteadyPerf(6, 0.004),
      { date: '2025-01-07', value: 1000, total_invested: 1000, return_pct: 2.0, cdi_return_pct: 0.2 },
      { date: '2025-01-08', value: 1000, total_invested: 1000, return_pct: 3.1, cdi_return_pct: 0.23 },
      { date: '2025-01-09', value: 1000, total_invested: 1000, return_pct: 2.7, cdi_return_pct: 0.26 },
      { date: '2025-01-10', value: 1000, total_invested: 1000, return_pct: 3.8, cdi_return_pct: 0.29 },
      { date: '2025-01-11', value: 1000, total_invested: 1000, return_pct: 4.5, cdi_return_pct: 0.32 },
    ];
    const excellent = computePortfolioHealthScore({
      positions: [
        ...manyPos,
        makePos({ ticker: 'ZERO', total_cost: 0, current_value: 0 }),
      ],
      fiPositions: [
        makeFi('fi1', 'Banco A', 'CDB', 10000, 400),
        makeFi('fi2', '', 'CRI', 5000, 400),
        makeFi('fi3', 'Banco B', 'CDB', 0, 400),
      ],
      treasuryPositions: [
        makeTd('td1', 'Tesouro Selic', 10000, 500),
        makeTd('td2', 'Tesouro Zero', 0, 500),
      ],
      performanceData: excellentPerf,
      transactions: nineMonthsTxs,
      currentTotalValue: 125000,
      forwardMonthlyIncome: 1000,
      forwardYieldPct: 9.6,
      referenceDate: refDate,
    });
    expect(excellent.grade).toBe('Excelente');
    expect(excellent.okCount).toBe(6);

    // 2. Warn across diversification, risk (value fallback), FGC (200k..250k), maturing <=15%, cadence 5..8, fire 15..50%
    // Carefully tuned daily returns to hit risk_efficiency 'warn' (Sharpe in [0.2, 0.8))
    const warnPerf: PerformancePoint[] = [
      { date: '2025-01-01', value: 1000, total_invested: 1000 },
      { date: '2025-01-02', value: 1015, total_invested: 1000 },
      { date: '2025-01-03', value: 998, total_invested: 1000 },
      { date: '2025-01-04', value: 1012, total_invested: 1000 },
      { date: '2025-01-05', value: 995, total_invested: 1000 },
      { date: '2025-01-06', value: 1010, total_invested: 1000 },
      { date: '2025-01-07', value: 996, total_invested: 1000 },
      { date: '2025-01-08', value: 1011, total_invested: 1000 },
      { date: '2025-01-09', value: 994, total_invested: 1000 },
      { date: '2025-01-10', value: 1008, total_invested: 1000 },
      { date: '2025-01-11', value: 1006, total_invested: 1000 },
    ];
    const sixMonthsTxs = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 5 - i, 10)).toISOString().split('T')[0];
      return makeTx({ id: `w${i}`, date: d, asset_name: 'PETR4', type: 'BUY', total_value: 1000 });
    });
    const warn = computePortfolioHealthScore({
      positions: [
        makePos({ ticker: 'A', total_cost: 50000, current_value: 50000 }),
        makePos({ ticker: 'B', total_cost: 50000, current_value: 50000 }),
        makePos({ ticker: 'C', total_cost: 50000, current_value: 50000 }),
        makePos({ ticker: 'D', total_cost: 50000, current_value: 50000 }),
      ],
      fiPositions: [
        makeFi('fi1', 'Banco X', 'CDB', 220000, 400),
        makeFi('fi2', 'Banco Y', 'LCI', 20000, 30),
      ],
      treasuryPositions: [],
      performanceData: warnPerf,
      transactions: sixMonthsTxs,
      currentTotalValue: 440000,
      forwardMonthlyIncome: 1500,
      forwardYieldPct: 4.5,
      referenceDate: refDate,
    });
    expect(warn.grade).toBe('Atenção');
    expect(warn.pillars.find(p => p.id === 'fgc_safety')?.status).toBe('warn');
    expect(warn.pillars.find(p => p.id === 'maturities_90d')?.status).toBe('warn');
    expect(warn.pillars.find(p => p.id === 'contribution_discipline')?.status).toBe('warn');
    expect(warn.pillars.find(p => p.id === 'fire_income')?.status).toBe('warn');

    // 3. Danger (grade Crítico)
    const dangerPerf: PerformancePoint[] = Array.from({ length: 12 }, (_, i) => ({
      date: `2025-01-${String(i + 1).padStart(2, '0')}`,
      value: 1000 - i * 40,
      total_invested: 1000,
      return_pct: -i * 4,
    }));
    const danger = computePortfolioHealthScore({
      positions: [makePos({ ticker: 'PETR4', total_cost: 10000, current_value: 10000 })],
      fiPositions: [makeFi('fi1', '', 'CDB', 280000, 20)],
      treasuryPositions: [],
      performanceData: dangerPerf,
      transactions: [makeTx({ id: 'd1', date: '2026-06-01', asset_name: 'PETR4', type: 'BUY', total_value: 100 })],
      currentTotalValue: 290000,
      forwardMonthlyIncome: 50,
      forwardYieldPct: 1.0,
      fireTargetValue: 3_000_000,
      referenceDate: refDate,
    });
    expect(danger.grade).toBe('Crítico');
    expect(danger.dangerCount).toBe(6);

    // 4. Short history / empty / zero volatility / < 5 valid daily returns
    const shortPerf = computePortfolioHealthScore({
      positions: [],
      fiPositions: [],
      treasuryPositions: [],
      performanceData: [
        ...Array.from({ length: 10 }, (_, i) => ({
          date: `2025-01-${String(i + 1).padStart(2, '0')}`,
          value: 0,
          total_invested: 0,
        })),
      ],
      transactions: [],
      currentTotalValue: 0,
      forwardMonthlyIncome: 0,
      forwardYieldPct: 0,
      fireTargetValue: 0,
    });
    expect(shortPerf.pillars.find(p => p.id === 'risk_efficiency')?.metricLabel).toBe('Histórico curto');
    expect(shortPerf.pillars.find(p => p.id === 'contribution_discipline')?.metricLabel).toBe('Sem histórico');

    const flatPerf = computePortfolioHealthScore({
      positions: [],
      fiPositions: [],
      treasuryPositions: [],
      performanceData: buildSteadyPerf(12, 0, false, false),
      transactions: [],
      currentTotalValue: 1000,
      forwardMonthlyIncome: 0,
      forwardYieldPct: 0,
    });
    expect(flatPerf.pillars.find(p => p.id === 'risk_efficiency')?.status).toBe('danger');
  });

  it('computes dividend seasonality and per-asset YoY growth statuses', () => {
    const empty = computeDividendSeasonalityAndGrowth([]);
    expect(empty.hasData).toBe(false);
    expect(empty.peakMonth).toBeNull();
    expect(empty.stabilityScorePct).toBe(0);

    const divs: CalculatedDividend[] = [
      makeDiv({ ticker: 'ACC', payment_date: '2026-01-10', net_amount: 100, is_accrued: true }),
      makeDiv({ ticker: 'FUT', payment_date: '2027-01-10', net_amount: 100 }),
      makeDiv({ ticker: 'BAD', payment_date: '0001-01-01', net_amount: 100 }),
      makeDiv({ ticker: 'ZERO', payment_date: '2026-01-10', net_amount: 0 }),
      // GROW: 200 prev, 400 last
      makeDiv({ ticker: 'GROW', payment_date: '2025-01-15', net_amount: 200 }),
      makeDiv({ ticker: 'GROW', payment_date: '2026-01-15', net_amount: 400 }),
      // CUT: 300 prev, 100 last
      makeDiv({ ticker: 'CUT', payment_date: '2025-02-15', net_amount: 300 }),
      makeDiv({ ticker: 'CUT', payment_date: '2026-02-15', net_amount: 100 }),
      // STABLE: 200 prev, 205 last (+2.5%)
      makeDiv({ ticker: 'STABLE', payment_date: '2025-03-15', net_amount: 200 }),
      makeDiv({ ticker: 'STABLE', payment_date: '2026-03-15', net_amount: 205 }),
      // NEW: 0 prev, 150 last
      makeDiv({ ticker: 'NEW1', payment_date: '2026-04-15', net_amount: 150 }),
    ];

    const res = computeDividendSeasonalityAndGrowth(divs, refDate);
    expect(res.hasData).toBe(true);
    expect(res.yearCount).toBe(2);
    expect(res.peakMonth?.label).toBe('Jan');
    expect(res.troughMonth?.avgAmount).toBe(0);
    expect(res.growingCount).toBe(1);
    expect(res.cuttingCount).toBe(1);
    expect(res.stableCount).toBe(1);
    expect(res.newCount).toBe(1);
    expect(res.assetGrowth.find(a => a.ticker === 'NEW1')?.growthPct).toBeNull();
  });

  it('computes annual IRPF preview, loss carry-forward by class and Bens e Direitos', () => {
    const empty = computeAnnualIrpfPreview({
      positions: [],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      transactions: [],
    });
    expect(empty.hasAnyData).toBe(false);
    expect(empty.years).toHaveLength(1);

    const divs: CalculatedDividend[] = [
      makeDiv({ ticker: 'PETR4', payment_date: '2025-03-10', net_amount: 500, asset_type: 'STOCK_BR' }),
      makeDiv({ ticker: 'HGLG11', payment_date: '2025-04-10', net_amount: 300, asset_type: 'FII' }),
      makeDiv({ ticker: 'ITUB4', payment_date: '2025-05-10', net_amount: 85, gross_amount: 100, type: 'JCP' }),
      makeDiv({ ticker: 'BBAS3', payment_date: '2025-06-10', net_amount: 170, gross_amount: 170, type: 'JCP' }),
      makeDiv({ ticker: 'CDB', payment_date: '2025-07-10', net_amount: 90, is_accrued: true }),
      makeDiv({ ticker: 'BAD', payment_date: '0001-01-01', net_amount: 50 }),
    ];

    const txs: UnifiedTransaction[] = [
      makeTx({ id: 'skip-mod', module: 'RF', date: '2025-01-01', asset_name: 'CDB', type: 'BUY', total_value: 1000 }),
      makeTx({ id: 'skip-type', date: '2025-01-01', asset_name: 'PETR4', type: 'OTHER', total_value: 1000 }),
      makeTx({ id: 'skip-date', date: 'bad', asset_name: 'PETR4', type: 'BUY', total_value: 1000 }),
      // Ações B3: buy 30000, sell at loss (-2000), exempt gain (+1000, sales <= 20k does NOT reduce loss), taxable gain (+500, sales > 20k reduces loss)
      makeTx({ id: 'b1', date: '2025-01-10', asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'BUY', quantity: 300, total_value: 30000 }),
      makeTx({ id: 's1', date: '2025-02-10', asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'SELL', quantity: 100, total_value: 8000 }),
      makeTx({ id: 's2', date: '2025-03-10', asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'SELL', quantity: 50, total_value: 6000 }),
      makeTx({ id: 'b2', date: '2026-01-10', asset_name: 'VALE3', asset_type: 'STOCK_BR', type: 'BUY', quantity: 500, total_value: 20000 }),
      makeTx({ id: 's3', date: '2026-02-10', asset_name: 'VALE3', asset_type: 'STOCK_BR', type: 'SELL', quantity: 500, total_value: 21000 }),
      // FII sell with no prior buy (qty state === 0)
      makeTx({ id: 'fii-s', date: '2025-04-10', asset_name: 'ABCD11', asset_type: 'FII', type: 'SELL', quantity: 10, total_value: 1000 }),
    ];

    const res = computeAnnualIrpfPreview({
      positions: [
        makePos({ ticker: 'PETR4', name: '', total_cost: 5000, current_value: 6000 }),
        makePos({ ticker: 'ZERO', total_cost: 0, current_value: 0 }),
      ],
      fiPositions: [
        makeFi('fi1', '', '', 4000, 300, 4000),
        makeFi('fi2', 'Banco Z', 'CDB', 0, 300, 0),
      ],
      treasuryPositions: [
        makeTd('td1', 'Tesouro Selic', 3000, 500, 3000),
        makeTd('td2', 'Tesouro Zero', 0, 500, 0),
      ],
      dividends: divs,
      transactions: txs,
      referenceDate: refDate,
    });

    expect(res.hasAnyData).toBe(true);
    expect(res.years).toEqual([2026, 2025]);
    expect(res.byYear[2025].exemptDividends).toBeCloseTo(500, 6);
    expect(res.byYear[2025].fiiYields).toBeCloseTo(300, 6);
    expect(res.byYear[2025].jcpNet).toBeCloseTo(255, 6);
    expect(res.byYear[2025].jcpIrWithheld).toBeCloseTo(45, 6);
    // In 2025 Ações B3 loss pool stays 2000 because March gain had sales 6000 <= 20000
    expect(res.byYear[2025].classes.find(c => c.taxClass === 'Ações B3')?.accumulatedLossEndOfYear).toBeCloseTo(2000, 6);
    // In 2026 Ações B3 gain 1000 with sales 21000 > 20000 reduces loss pool to 1000
    expect(res.byYear[2026].classes.find(c => c.taxClass === 'Ações B3')?.accumulatedLossEndOfYear).toBeCloseTo(1000, 6);
    expect(res.totalCostBasis).toBeCloseTo(12000, 6);
  });

  it('adjusts IRPF average cost across SPLIT, REVERSE_SPLIT, BONUS, CONVERSION_IN and CONVERSION_OUT', () => {
    const txs: UnifiedTransaction[] = [
      makeTx({ id: 'zero-qty', date: '2025-01-01', asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'SPLIT', quantity: 0, total_value: 0 }),
      makeTx({ id: 'zero-buy', date: '2025-01-01', asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'BUY', quantity: 10, total_value: 0 }),
      makeTx({ id: 'conv-empty', date: '2025-01-02', asset_name: 'ORIG11.SA', asset_type: 'FII', type: 'CONVERSION_OUT', quantity: 10, total_value: 0 }),
      makeTx({ id: 'f-buy', date: '2025-01-05', asset_name: 'ABCD11', asset_type: 'FII', type: 'BUY', quantity: 100, total_value: 2000 }),
      makeTx({ id: 'f-bonus', date: '2025-01-10', asset_name: 'ABCD11', asset_type: 'FII', type: 'BONUS', quantity: 25, total_value: 0 }),
      makeTx({ id: 'f-split', date: '2025-01-15', asset_name: 'ABCD11', asset_type: 'FII', type: 'SPLIT', quantity: 2, total_value: 0 }),
      makeTx({ id: 'f-rev', date: '2025-01-20', asset_name: 'ABCD11', asset_type: 'FII', type: 'REVERSE_SPLIT', quantity: 5, total_value: 0 }),
      makeTx({ id: 'f-cin', date: '2025-01-25', asset_name: 'ABCD11', asset_type: 'FII', type: 'CONVERSION_IN', quantity: 50, total_value: 3000 }),
      makeTx({ id: 'f-cout', date: '2025-01-28', asset_name: 'ABCD11', asset_type: 'FII', type: 'CONVERSION_OUT', quantity: 20, total_value: 0 }),
      makeTx({ id: 'f-sell', date: '2025-02-01', asset_name: 'ABCD11', asset_type: 'FII', type: 'SELL', quantity: 80, total_value: 4800 }),
    ];

    const res = computeAnnualIrpfPreview({
      positions: [],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      transactions: txs,
      referenceDate: refDate,
    });

    const fiiClass = res.byYear[2025].classes.find(c => c.taxClass === 'FIIs / FIAGRO');
    expect(fiiClass?.salesVolume).toBeCloseTo(4800, 6);
    expect(fiiClass?.realizedGain).toBeCloseTo(800, 6);
    expect(fiiClass?.realizedLoss).toBeCloseTo(0, 6);
  });

  it('handles same-day newest-first ordering, .SA ticker normalization, and sub-lot REVERSE_SPLIT cost reset in IRPF preview', () => {
    const txs: UnifiedTransaction[] = [
      // Sub-lot REVERSE_SPLIT on ABCD11 resets cost to 0 before subsequent BUY/SELL
      makeTx({ id: 'abcd-sell', date: '2025-07-15', asset_name: 'ABCD11', asset_type: 'FII', type: 'SELL', quantity: 10, total_value: 120 }),
      makeTx({ id: 'abcd-buy2', date: '2025-07-10', asset_name: 'ABCD11', asset_type: 'FII', type: 'BUY', quantity: 10, total_value: 100 }),
      makeTx({ id: 'abcd-rev', date: '2025-07-05', asset_name: 'ABCD11', asset_type: 'FII', type: 'REVERSE_SPLIT', quantity: 10, total_value: 0 }),
      makeTx({ id: 'abcd-buy1', date: '2025-07-01', asset_name: 'ABCD11', asset_type: 'FII', type: 'BUY', quantity: 5, total_value: 50 }),
      // Same-day SPLIT + SELL (newest-first) on DEST11.SA
      makeTx({ id: 'dest-sell', date: '2025-06-10', asset_name: 'DEST11.SA', asset_type: 'FII', type: 'SELL', quantity: 20, total_value: 240 }),
      makeTx({ id: 'dest-split', date: '2025-06-10', asset_name: 'DEST11.SA', asset_type: 'FII', type: 'SPLIT', quantity: 2, total_value: 0 }),
      makeTx({ id: 'dest-buy', date: '2025-06-01', asset_name: 'DEST11.SA', asset_type: 'FII', type: 'BUY', quantity: 10, total_value: 200 }),
      // Same-day SELL (listed first) + BUY with .SA suffix on ORIG11
      makeTx({ id: 'orig-sell', date: '2025-05-10', asset_name: 'ORIG11', asset_type: 'FII', type: 'SELL', quantity: 100, total_value: 1200 }),
      makeTx({ id: 'orig-buy', date: '2025-05-10', asset_name: 'ORIG11.SA', asset_type: 'FII', type: 'BUY', quantity: 100, total_value: 1000 }),
    ];

    const res = computeAnnualIrpfPreview({
      positions: [],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      transactions: txs,
      referenceDate: refDate,
    });

    const fiiClass = res.byYear[2025].classes.find(c => c.taxClass === 'FIIs / FIAGRO');
    expect(fiiClass?.salesVolume).toBeCloseTo(1560, 6);
    expect(fiiClass?.realizedGain).toBeCloseTo(260, 6);
    expect(fiiClass?.realizedLoss).toBeCloseTo(0, 6);
  });

  it('computes per-asset total return vs CDI and average price distance', () => {
    const res = computeAssetTotalReturnVsCdi({
      positions: [
        // Stretched & beats CDI (uses earliest BUY date)
        makePos({ ticker: 'PETR4', total_cost: 2000, current_value: 3000, average_price: 20, current_price: 30 }),
        // Below avg & lags CDI (uses perfData fallback)
        makePos({ ticker: 'VALE3', total_cost: 5000, current_value: 4000, average_price: 0, current_price: 0 }),
        // Near avg & uses default 365-day fallback & qty 0 fallback
        makePos({ ticker: 'ITUB4', total_cost: 1000, current_value: 1050, quantity: 0, average_price: 0, current_price: 0 }),
        // Zero cost skipped
        makePos({ ticker: 'ZERO', total_cost: 0, current_value: 0 }),
      ],
      dividends: [
        makeDiv({ ticker: 'PETR4', payment_date: '2026-01-10', net_amount: 400 }),
        makeDiv({ ticker: 'PETR4', payment_date: '2026-01-11', net_amount: 10, is_accrued: true }),
        makeDiv({ ticker: 'PETR4', payment_date: '2027-01-10', net_amount: 100 }),
        makeDiv({ ticker: 'PETR4', payment_date: '2026-01-12', net_amount: 0 }),
      ],
      transactions: [
        makeTx({ id: 'b-late', date: '2025-12-01', asset_name: 'PETR4', type: 'BUY', total_value: 1000 }),
        makeTx({ id: 'b-early', date: '2025-06-15', asset_name: 'PETR4', type: 'BUY', total_value: 1000 }),
        makeTx({ id: 's-skip', date: '2025-05-01', asset_name: 'PETR4', type: 'SELL', total_value: 500 }),
        makeTx({ id: 'bad-d', date: '0001-01-01', asset_name: 'PETR4', type: 'BUY', total_value: 500 }),
      ],
      performanceData: [{ date: '2025-06-15', value: 8000, total_invested: 8000 }],
      cdiAnnual: 10,
      referenceDate: refDate,
    });

    expect(res.items).toHaveLength(3);
    expect(res.beatingCdiCount).toBe(1);
    expect(res.stretchedCount).toBe(1);
    expect(res.belowAvgPriceCount).toBe(1);

    // Fallback when performanceData is empty and no referenceDate provided
    const fallback = computeAssetTotalReturnVsCdi({
      positions: [makePos({ ticker: 'AAPL', total_cost: 1000, current_value: 1000 })],
      dividends: [],
      transactions: [],
      performanceData: [],
      cdiAnnual: 10,
    });
    expect(fallback.items[0].daysHeld).toBe(365);
  });

  it('maps backend tax-preview DTO into AnnualIrpfPreviewResult', () => {
    const mapped = mapTaxPreviewApiResponse({
      years: [2026],
      by_year: {
        '2026': {
          year: 2026,
          exempt_dividends: 100,
          fii_yields: 50,
          jcp_net: 85,
          jcp_ir_withheld: 15,
          rf_accrued_yields: 0,
          classes: [
            {
              tax_class: 'Ações B3',
              sales_volume: 1000,
              realized_gain: 200,
              realized_loss: 0,
              net_realized: 200,
              accumulated_loss_end_of_year: 0,
            },
          ],
        },
      },
      bens_e_direitos: [
        {
          id: 'rv-a1',
          category: 'STOCK_BR',
          ticker: 'PETR4',
          label: 'Petrobras',
          quantity: 100,
          avg_price: 25,
          total_cost: 2500,
          current_value: 3000,
        },
      ],
      total_cost_basis: 2500,
      has_any_data: true,
    });

    expect(mapped.hasAnyData).toBe(true);
    expect(mapped.years).toEqual([2026]);
    expect(mapped.byYear[2026].exemptDividends).toBe(100);
    expect(mapped.byYear[2026].classes[0].taxClass).toBe('Ações B3');
    expect(mapped.bensEDireitos[0].totalCost).toBe(2500);

    const empty = mapTaxPreviewApiResponse({
      years: [],
      by_year: {},
      bens_e_direitos: [],
      total_cost_basis: 0,
      has_any_data: false,
    });
    expect(empty.hasAnyData).toBe(false);
    expect(empty.bensEDireitos).toEqual([]);
  });
});
