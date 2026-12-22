import { describe, it, expect } from 'vitest';
import {
  addMonthsIso,
  buildHistoricalPortfolioSeries,
  resolvePresetCutoffIso,
  runHistoricalProjectionBacktest,
} from '../projectionBacktest';
import {
  CalculatedDividend,
  FixedIncomePosition,
  PerformancePoint,
  Position,
  TreasuryPerfPoint,
  TreasuryPosition,
} from '../../types';
import { computePortfolioProjections, ProjectionAssumptions } from '../projections';

describe('projectionBacktest', () => {
  const baseAssumptions: ProjectionAssumptions = {
    monthlyContribution: 1000,
    adjustContributionByInflation: false,
    reinvestDividends: true,
    showRealValues: true,
    cdiAnnual: 11.0,
    ipcaAnnual: 4.5,
    rvAppreciationRealAnnual: 4.0,
    monthlyGoal: 0,
  };

  it('adds months safely with month-end clamping and resolves preset cutoffs', () => {
    expect(addMonthsIso('2026-05-31', -3)).toBe('2026-02-28');
    expect(addMonthsIso('2024-05-31', -3)).toBe('2024-02-29'); // leap year
    expect(addMonthsIso('2026-03-15', 3)).toBe('2026-06-15');

    expect(resolvePresetCutoffIso('2026-12-14', '1M')).toBe('2026-11-14');
    expect(resolvePresetCutoffIso('2026-12-14', '3M')).toBe('2026-09-14');
    expect(resolvePresetCutoffIso('2026-12-14', '6M')).toBe('2026-06-14');
    expect(resolvePresetCutoffIso('2026-12-14', '1Y')).toBe('2025-12-14');
    expect(resolvePresetCutoffIso('2026-12-14', 'CUSTOM', '2026-08-01')).toBe('2026-08-01');
    expect(resolvePresetCutoffIso('2026-12-14', 'CUSTOM')).toBe('2026-12-14');
  });

  it('builds consolidated historical portfolio series across RV, FI and TD with carry-forward', () => {
    expect(buildHistoricalPortfolioSeries({})).toEqual([]);

    const rvPerf: PerformancePoint[] = [
      { date: '2026-06-01T00:00:00Z', value: 10000, total_invested: 9000 },
      { date: '2026-09-01', value: 12000, total_invested: 10000 },
    ];
    const fiPerf: PerformancePoint[] = [
      { date: '2026-07-01', value: 5000, total_invested: 5000 },
    ];
    const tdPerf: TreasuryPerfPoint[] = [
      { date: '2026-08-01', value: 3000, total_invested: 3000 },
    ];

    const series = buildHistoricalPortfolioSeries({ rvPerf, fiPerf, tdPerf });
    expect(series).toHaveLength(4);
    expect(series[0]).toEqual({
      date: '2026-06-01',
      rvValue: 10000,
      fiValue: 0,
      tdValue: 0,
      totalValue: 10000,
      totalInvested: 9000,
    });
    expect(series[3]).toEqual({
      date: '2026-09-01',
      rvValue: 12000,
      fiValue: 5000,
      tdValue: 3000,
      totalValue: 20000,
      totalInvested: 18000,
    });
  });

  it('returns null when history is empty and handles planned vs actual contribution modes', () => {
    expect(
      runHistoricalProjectionBacktest({
        history: [],
        positions: [],
        fiPositions: [],
        treasuryPositions: [],
        dividends: [],
        fallbackMacroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
        assumptions: baseAssumptions,
        targetStartIso: '2026-09-14',
        contributionMode: 'planned',
      })
    ).toBeNull();

    const rvPerf: PerformancePoint[] = [];
    for (let i = 0; i < 13; i++) {
      const yr = i === 0 ? 2025 : 2026;
      const mo = i === 0 ? 12 : i;
      const monthStr = String(mo).padStart(2, '0');
      rvPerf.push({
        date: `${yr}-${monthStr}-14`,
        value: 20000 + i * 1500,
        total_invested: 18000 + i * 1000,
        cdi_return_pct: i * 0.9,
        ipca_return_pct: i * 0.35,
      });
    }
    const fiPerf: PerformancePoint[] = [
      { date: '2026-01-14', value: 10000, total_invested: 10000 },
      { date: '2026-12-14', value: 11200, total_invested: 10000 },
    ];
    const tdPerf: TreasuryPerfPoint[] = [
      { date: '2026-01-14', value: 5000, total_invested: 5000 },
      { date: '2026-12-14', value: 5600, total_invested: 5000 },
    ];

    const history = buildHistoricalPortfolioSeries({ rvPerf, fiPerf, tdPerf });

    const positions: Position[] = [
      {
        asset_id: 'a1',
        ticker: 'PETR4',
        name: 'Petrobras',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 1000,
        average_price: 25,
        total_cost: 25000,
        current_price: 36.5,
        current_value: 36500,
        dividend_yield: 9.5,
      },
    ];
    const fiPositions: FixedIncomePosition[] = [
      {
        asset: {
          id: 'fi1',
          portfolio_id: 'p1',
          institution: 'Banco Exemplo',
          type: 'CDB',
          debt_type: 'POS',
          indexer: 'CDI',
          rate: 110,
          maturity_date: '2027-06-01',
        },
        start_date: '2025-12-01',
        total_invested: 10000,
        gross_value: 11400,
        net_value: 11200,
        net_return_percent: 12,
        days_to_maturity: 180,
        is_matured: false,
      },
    ];
    const treasuryPositions: TreasuryPosition[] = [
      {
        transaction_id: 't1',
        asset_id: 't1',
        ticker: 'Tesouro Selic 2029',
        treasury_type: 'SELIC',
        maturity_date: '2029-03-01',
        has_coupons: false,
        start_date: '2025-12-01',
        quantity: 1,
        unit_price: 5000,
        contracted_rate: 0.1,
        total_invested: 5000,
        gross_value: 5700,
        net_value: 5600,
        is_matured: false,
        days_to_maturity: 900,
        taxes_calculated: 100,
        b3_fee: 5,
        ir_tax: 95,
        iof_tax: 0,
      },
    ];
    const dividends: CalculatedDividend[] = [
      {
        asset_id: 'a1',
        ticker: 'PETR4',
        cum_date: '2026-08-01',
        payment_date: '2026-08-15',
        gross_amount: 500,
        net_amount: 500,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 1000,
        per_share_amount: 0.5,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: 'a1',
        ticker: 'PETR4',
        cum_date: '2026-09-10',
        payment_date: '2026-09-25', // provisioned at 2026-09-14
        gross_amount: 300,
        net_amount: 300,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 1000,
        per_share_amount: 0.3,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: 'a1',
        ticker: 'PETR4',
        cum_date: '2026-11-01',
        payment_date: '', // falls back to cum_date
        gross_amount: 0,
        net_amount: 200,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 1000,
        per_share_amount: 0.2,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: 'fi1',
        ticker: 'CDB',
        cum_date: '2026-10-01',
        payment_date: '2026-10-15',
        gross_amount: 50,
        net_amount: 50,
        currency: 'BRL',
        type: 'YIELD',
        quantity: 1,
        per_share_amount: 50,
        asset_type: 'CDB',
        asset_name: 'CDB',
        is_accrued: true,
      },
      {
        asset_id: 'zero',
        ticker: 'ZERO',
        cum_date: '0001-01-01',
        payment_date: '',
        gross_amount: 10,
        net_amount: 10,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 1,
        per_share_amount: 10,
        asset_type: 'STOCK_BR',
        asset_name: 'Zero',
      },
    ];

    const liveNominalProjection = computePortfolioProjections({
      positions,
      fiPositions,
      treasuryPositions,
      dividends,
      macroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: { ...baseAssumptions, showRealValues: false },
    });

    const plannedRes = runHistoricalProjectionBacktest({
      history,
      rvPerf,
      positions,
      fiPositions,
      treasuryPositions,
      dividends,
      fallbackMacroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: baseAssumptions,
      targetStartIso: '2026-09-14',
      contributionMode: 'planned',
      liveNominalProjection,
    })!;

    expect(plannedRes).not.toBeNull();
    expect(plannedRes.summaryToToday.isClampedToInception).toBe(false);
    expect(plannedRes.summaryToToday.startDateIso).toBe('2026-09-14');
    expect(plannedRes.summaryToToday.endDateIso).toBe('2026-12-14');
    expect(plannedRes.summaryToToday.actualDividendsReceived).toBe(500);
    expect(plannedRes.summaryToToday.contributionsDiffMoney).toBe(
      plannedRes.summaryToToday.actualNetContributions - plannedRes.summaryToToday.plannedContributionsInPeriod
    );
    expect(plannedRes.summaryToToday.dividendsDiffMoney).toBeCloseTo(
      500 - plannedRes.summaryToToday.projectedDividendsInPeriod,
      6
    );
    expect(plannedRes.summaryToToday.dividendsDiffPct).not.toBeNull();
    expect(plannedRes.snapshotComparisons[3].isElapsed).toBe(true);
    expect(plannedRes.snapshotComparisons[3].actualPortfolio).toBe(54800);
    expect(plannedRes.snapshotComparisons[3].projectedRvDividendsInPeriod).toBeGreaterThan(0);
    expect(plannedRes.snapshotComparisons[3].dividendsDiffPct).not.toBeNull();
    expect(plannedRes.snapshotComparisons[3].actualMonthlyDividendsAvg).toBeCloseTo(500 / 3, 6);
    expect(plannedRes.snapshotComparisons[3].liveRefPortfolio).toBeNull();
    expect(plannedRes.snapshotComparisons[6].isElapsed).toBe(false);
    expect(plannedRes.snapshotComparisons[6].actualPortfolio).toBeNull();
    expect(plannedRes.snapshotComparisons[6].liveRefPortfolio).not.toBeNull();
    expect(plannedRes.snapshotComparisons[6].liveRefPortfolioDiffPct).not.toBeNull();
    expect(plannedRes.snapshotComparisons[6].liveRefMonthlyIncome).not.toBeNull();
    expect(plannedRes.snapshotComparisons[6].liveRefMonthlyIncomeDiffPct).not.toBeNull();
    expect(plannedRes.snapshotComparisons[6].liveRefMonthsRemaining).toBe(3);
    expect(plannedRes.timelineShort[0].month).toBe(0);
    expect(plannedRes.timelineShort[0].baseMonthlyDividends).toBe(0);
    expect(plannedRes.timelineShort[1].baseMonthlyDividends).toBeGreaterThan(0);
    expect(plannedRes.timelineShort[3].actualPortfolio).toBe(54800);
    expect(plannedRes.timelineShort[6].actualPortfolio).toBeNull();

    const actualRes = runHistoricalProjectionBacktest({
      history,
      rvPerf,
      positions,
      fiPositions,
      treasuryPositions,
      dividends,
      fallbackMacroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: { ...baseAssumptions, overrideRvDyAnnual: 8 },
      targetStartIso: '2025-01-01', // clamped to inception
      contributionMode: 'actual',
    })!;

    expect(actualRes.summaryToToday.isClampedToInception).toBe(true);
    expect(actualRes.summaryToToday.startDateIso).toBe('2025-12-14');
    expect(actualRes.snapshotComparisons[6].isElapsed).toBe(true);
  });

  it('handles synthetic FI/TD fallback, empty RV, DY fallback, calendar 3-day tolerance, and scenario extremes', () => {
    // 1. History with 2026-09-15 -> 2026-12-14 (elapsed 90 days, target 3m = 2026-12-15, within 3-day tolerance)
    //    and FI/TD positions with future start_date so synthetic FI/TD fallback triggers.
    const history = buildHistoricalPortfolioSeries({
      rvPerf: [
        { date: '2026-09-15', value: 10000, total_invested: 10000 },
        { date: '2026-12-14', value: 30000, total_invested: 10000 }, // huge gain -> above optimistic
      ],
      fiPerf: [
        { date: '2026-09-15', value: 5000, total_invested: 5000 },
        { date: '2026-12-14', value: 5200, total_invested: 5000 },
      ],
      tdPerf: [
        { date: '2026-09-15', value: 3000, total_invested: 3000 },
        { date: '2026-12-14', value: 3100, total_invested: 3000 },
      ],
    });

    const lateFi: FixedIncomePosition[] = [
      {
        asset: {
          id: 'late-fi',
          portfolio_id: 'p1',
          institution: 'Banco Futuro',
          type: 'CDB',
          debt_type: 'POS',
          indexer: 'CDI',
          rate: 100,
          maturity_date: '2028-01-01',
        },
        start_date: '2026-11-01',
        total_invested: 5200,
        gross_value: 5200,
        net_value: 5200,
        net_return_percent: 0,
        days_to_maturity: 365,
        is_matured: false,
      },
    ];
    const lateTd: TreasuryPosition[] = [
      {
        transaction_id: 'late-td',
        asset_id: 'late-td',
        ticker: 'Tesouro IPCA',
        treasury_type: 'IPCA+',
        maturity_date: '2035-01-01',
        has_coupons: false,
        start_date: '2026-11-01',
        quantity: 1,
        unit_price: 3100,
        contracted_rate: 6,
        total_invested: 3100,
        gross_value: 3100,
        net_value: 3100,
        is_matured: false,
        days_to_maturity: 2000,
        taxes_calculated: 0,
        b3_fee: 0,
        ir_tax: 0,
        iof_tax: 0,
      },
    ];

    const resAbove = runHistoricalProjectionBacktest({
      history,
      positions: [
        {
          asset_id: 'p1',
          ticker: 'VALE3',
          name: 'Vale',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 100,
          average_price: 50,
          total_cost: 5000,
          current_price: 60,
          current_value: 6000,
          dividend_yield: 8,
        },
      ],
      fiPositions: lateFi,
      treasuryPositions: lateTd,
      dividends: [],
      fallbackMacroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: { ...baseAssumptions, monthlyContribution: 0 },
      targetStartIso: '2026-09-15',
      contributionMode: 'planned',
    })!;

    expect(resAbove.snapshotComparisons[3].isElapsed).toBe(true);
    expect(resAbove.snapshotComparisons[3].actualPortfolio).toBe(38300);
    expect(resAbove.summaryToToday.withinScenarioCone).toBe(false);
    expect(resAbove.summaryToToday.diffMoney).toBeGreaterThan(0);

    // 2. Zero start portfolio and drop below conservative with zero-DY positions
    const emptyStartHistory = buildHistoricalPortfolioSeries({
      rvPerf: [
        { date: '2026-09-14', value: 0, total_invested: 0 },
        { date: '2026-12-14', value: 100, total_invested: 100 },
      ],
    });
    const resZeroStart = runHistoricalProjectionBacktest({
      history: emptyStartHistory,
      positions: [
        {
          asset_id: 'p1',
          ticker: 'ABCD11',
          name: 'FII',
          type: 'FII',
          currency: 'BRL',
          quantity: 1,
          average_price: 100,
          total_cost: 100,
          current_price: 100,
          current_value: 100,
        },
      ],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      fallbackMacroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: { ...baseAssumptions, monthlyContribution: 1000 },
      targetStartIso: '2026-09-14',
      contributionMode: 'planned',
    })!;

    expect(resZeroStart.summaryToToday.projectedTodayBase).toBeGreaterThan(100);
    expect(resZeroStart.summaryToToday.diffMoney).toBeLessThan(0);
    expect(resZeroStart.summaryToToday.withinScenarioCone).toBe(false);

    // 3. Positive RV start with zero dividends and zero DY on positions -> dyT0 = 0
    const noDyHistory = buildHistoricalPortfolioSeries({
      rvPerf: [
        { date: '2026-09-14', value: 10000, total_invested: 10000 },
        { date: '2026-12-14', value: 10200, total_invested: 10000 },
      ],
    });
    const resNoDy = runHistoricalProjectionBacktest({
      history: noDyHistory,
      positions: [
        {
          asset_id: 'p1',
          ticker: 'ABCD11',
          name: 'FII',
          type: 'FII',
          currency: 'BRL',
          quantity: 100,
          average_price: 100,
          total_cost: 10000,
          current_price: 102,
          current_value: 10200,
        },
      ],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      fallbackMacroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: { ...baseAssumptions, monthlyContribution: 0 },
      targetStartIso: '2026-09-14',
      contributionMode: 'planned',
    })!;

    expect(resNoDy.projection.impliedRvDyAnnual).toBe(0);
    expect(resNoDy.summaryToToday.withinScenarioCone).toBe(true);
    expect(resNoDy.summaryToToday.dividendsDiffPct).toBeNull();
    expect(resNoDy.snapshotComparisons[3].dividendsDiffPct).toBeNull();
    expect(resNoDy.snapshotComparisons[6].liveRefPortfolio).toBeNull();

    // 4. Fractional elapsed days (< 30 days) exercises fractional month interpolation in sumSimulatedRvDividends
    //    and zero-projected-portfolio/income branches with liveNominalProjection
    const fractionalHistory = buildHistoricalPortfolioSeries({
      rvPerf: [
        { date: '2026-11-30', value: 0, total_invested: 0 },
        { date: '2026-12-14', value: 1000, total_invested: 1000 },
      ],
    });
    const zeroLive = computePortfolioProjections({
      positions: [],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      macroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: { ...baseAssumptions, monthlyContribution: 0, showRealValues: false },
    });
    const resFrac = runHistoricalProjectionBacktest({
      history: fractionalHistory,
      positions: [
        {
          asset_id: 'p1',
          ticker: 'PETR4',
          name: 'Petrobras',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10,
          average_price: 100,
          total_cost: 1000,
          current_price: 100,
          current_value: 1000,
          dividend_yield: 12,
        },
      ],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      fallbackMacroRates: { cdiAnnual: 11, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: { ...baseAssumptions, monthlyContribution: 0, overrideRvDyAnnual: 12 },
      targetStartIso: '2026-11-30',
      contributionMode: 'planned',
      liveNominalProjection: zeroLive,
    })!;
    expect(resFrac.summaryToToday.projectedDividendsInPeriod).toBeGreaterThanOrEqual(0);
    expect(resFrac.snapshotComparisons[3].liveRefPortfolioDiffPct).toBeNull();
    expect(resFrac.snapshotComparisons[3].liveRefMonthlyIncomeDiffPct).toBeNull();
  });
});
