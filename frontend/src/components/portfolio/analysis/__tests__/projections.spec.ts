import { describe, it, expect } from 'vitest';
import { computePortfolioProjections } from '../projections';
import { Position, FixedIncomePosition, TreasuryPosition, CalculatedDividend } from '../../types';

describe('computePortfolioProjections', () => {
  const refDate = new Date(Date.UTC(2026, 5, 15));

  const mockPositions: Position[] = [
    {
      asset_id: 'p1',
      ticker: 'PETR4',
      name: 'Petrobras',
      type: 'STOCK_BR',
      currency: 'BRL',
      quantity: 200,
      average_price: 25,
      total_cost: 5000,
      current_price: 30,
      current_value: 6000,
      dividend_yield: 10,
    },
    {
      asset_id: 'p2',
      ticker: 'HGLG11',
      name: 'CSHG Logística',
      type: 'FII',
      currency: 'BRL',
      quantity: 50,
      average_price: 150,
      total_cost: 7500,
      current_price: 160,
      current_value: 8000,
      dividend_yield: 8.5,
    },
    {
      asset_id: 'p3',
      ticker: 'VALE3',
      name: 'Vale',
      type: 'STOCK_BR',
      currency: 'BRL',
      quantity: 100,
      average_price: 60,
      total_cost: 6000,
      current_price: 60,
      current_value: 6000,
    },
  ];

  const mockDividends: CalculatedDividend[] = [
    {
      asset_id: 'p1',
      ticker: 'PETR4',
      cum_date: '2026-03-01',
      payment_date: '2026-03-15',
      gross_amount: 400,
      net_amount: 400,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 100,
      per_share_amount: 4,
      asset_type: 'STOCK_BR',
      asset_name: 'Petrobras',
    },
    {
      asset_id: 'p2',
      ticker: 'HGLG11',
      cum_date: '2026-06-01',
      payment_date: '2026-06-25', // provisioned future dividend
      gross_amount: 55,
      net_amount: 55,
      currency: 'BRL',
      type: 'Rendimento',
      quantity: 50,
      per_share_amount: 1.1,
      asset_type: 'FII',
      asset_name: 'CSHG Logística',
    },
    {
      asset_id: 'p3',
      ticker: 'VALE3',
      cum_date: '2026-01-10',
      payment_date: '2026-02-10',
      gross_amount: 200,
      net_amount: 200,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 100,
      per_share_amount: 0, // falls back to net / quantity
      asset_type: 'STOCK_BR',
      asset_name: 'Vale',
    },
    {
      asset_id: 'fi1',
      ticker: 'CDB',
      cum_date: '2026-05-01',
      payment_date: '2026-05-30',
      gross_amount: 100,
      net_amount: 100,
      currency: 'BRL',
      type: 'YIELD',
      quantity: 1,
      per_share_amount: 100,
      asset_type: 'CDB',
      asset_name: 'CDB',
      is_accrued: true,
    },
    {
      asset_id: 'p_zero',
      ticker: 'ZERO',
      cum_date: '0001-01-01',
      payment_date: '',
      gross_amount: 0,
      net_amount: 0,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 0,
      per_share_amount: 0,
      asset_type: 'STOCK_BR',
      asset_name: 'Zero',
    },
  ];

  const mockFI: FixedIncomePosition[] = [
    {
      asset: {
        id: 'fi1',
        portfolio_id: 'p1',
        institution: 'Banco A',
        type: 'CDB',
        debt_type: 'POS',
        indexer: 'CDI',
        rate: 110,
        maturity_date: '2026-08-01',
      },
      start_date: '2025-01-01',
      total_invested: 5000,
      gross_value: 5600,
      net_value: 5500,
      net_return_percent: 10,
      days_to_maturity: 45,
      ir_rate: 17.5,
      is_matured: false,
    },
    {
      asset: {
        id: 'fi2',
        portfolio_id: 'p1',
        institution: 'Banco B',
        type: 'LCI',
        debt_type: 'PRE',
        indexer: 'PRE',
        rate: 11.5,
        maturity_date: '2026-11-15',
      },
      start_date: '2025-01-01',
      total_invested: 4000,
      gross_value: 4300,
      net_value: 4300,
      net_return_percent: 7.5,
      days_to_maturity: 150,
      is_matured: false,
    },
    {
      asset: {
        id: 'fi3',
        portfolio_id: 'p1',
        institution: 'Banco C',
        type: 'DEBENTURE',
        debt_type: 'HIBRIDO',
        indexer: 'IPCA',
        rate: 6.5,
        maturity_date: '2027-03-01',
      },
      start_date: '2025-01-01',
      total_invested: 3000,
      gross_value: 3200,
      net_value: 3150,
      net_return_percent: 5,
      days_to_maturity: 260,
      is_matured: false,
    },
    {
      asset: {
        id: 'fi4',
        portfolio_id: 'p1',
        institution: 'Banco D',
        type: 'RDB',
        debt_type: 'OTHER',
        indexer: 'OTHER',
        rate: 10,
        maturity_date: '0001-01-01',
      },
      start_date: '2025-01-01',
      total_invested: 1000,
      gross_value: 1050,
      net_value: 1040,
      net_return_percent: 4,
      days_to_maturity: 0,
      is_matured: false,
    },
  ];

  const mockTreasury: TreasuryPosition[] = [
    {
      transaction_id: 't1',
      asset_id: 't1',
      ticker: 'Tesouro Selic 2027',
      treasury_type: 'SELIC',
      maturity_date: '2026-09-01',
      has_coupons: false,
      start_date: '2025-01-01',
      quantity: 1,
      unit_price: 10000,
      contracted_rate: 0.15,
      total_invested: 10000,
      gross_value: 10500,
      net_value: 10400,
      is_matured: false,
      days_to_maturity: 75,
      taxes_calculated: 100,
      b3_fee: 10,
      ir_tax: 90,
      iof_tax: 0,
    },
    {
      transaction_id: 't2',
      asset_id: 't2',
      ticker: 'Tesouro IPCA+ Juros 2035',
      treasury_type: 'IPCA+',
      maturity_date: '2035-05-15',
      has_coupons: true,
      start_date: '2025-01-01',
      quantity: 1,
      unit_price: 5000,
      contracted_rate: 6.2,
      total_invested: 5000,
      gross_value: 5300,
      net_value: 5200,
      is_matured: false,
      days_to_maturity: 3000,
      taxes_calculated: 100,
      b3_fee: 5,
      ir_tax: 95,
      iof_tax: 0,
    },
  ];

  it('computes short, medium and long term horizons, forward dividends, maturities and milestones', () => {
    const result = computePortfolioProjections({
      positions: mockPositions,
      fiPositions: mockFI,
      treasuryPositions: mockTreasury,
      dividends: mockDividends,
      macroRates: { cdiAnnual: 11.0, selicAnnual: 11.1, ipcaAnnual: 4.5 },
      assumptions: {
        monthlyContribution: 1500,
        adjustContributionByInflation: true,
        reinvestDividends: true,
        showRealValues: true,
        cdiAnnual: 11.0,
        ipcaAnnual: 4.5,
        rvAppreciationRealAnnual: 4.0,
        monthlyGoal: 1200,
      },
      referenceDate: refDate,
    });

    expect(result.currentRvValue).toBe(20000);
    expect(result.currentFixedValue).toBe(29590);
    expect(result.currentTotalValue).toBe(49590);
    expect(result.shortTermCashFlow.provisionedDividends).toBe(55);
    expect(result.shortTermCashFlow.treasuryCoupons12m).toBeGreaterThan(0);
    // PETR4 trailing per-share (4 * 200 = 800) + HGLG11 DY (8.5% * 8000 = 680) + VALE3 trailing (200)
    expect(result.shortTermCashFlow.totalProjectedDividends12m).toBeGreaterThan(1680);
    expect(result.shortTermCashFlow.maturing3m).toBe(15900); // fi1 (5500) + t1 (10400)
    expect(result.shortTermCashFlow.maturing6m).toBe(20200); // + fi2 (4300)
    expect(result.shortTermCashFlow.maturing12m).toBe(23350); // + fi3 (3150)

    expect(result.horizons.short).toHaveLength(3);
    expect(result.horizons.short[0].cumulativeRvDividendsInPeriod).toBeGreaterThan(0);
    expect(result.horizons.short[0].cumulativeRvDividendsInPeriod).toBeLessThanOrEqual(
      result.horizons.short[0].cumulativeIncomeInPeriod
    );
    expect(result.timelineShort[0].baseMonthlyDividends).toBeGreaterThan(0);
    expect(result.horizons.short[0].conservativePortfolio).toBeLessThan(result.horizons.short[0].projectedPortfolio);
    expect(result.horizons.short[0].projectedPortfolio).toBeLessThan(result.horizons.short[0].optimisticPortfolio);
    expect(result.horizons.short[0].conservativeMonthlyPassiveIncome).toBeLessThanOrEqual(
      result.horizons.short[0].projectedMonthlyPassiveIncome
    );
    expect(result.horizons.short[0].projectedMonthlyPassiveIncome).toBeLessThanOrEqual(
      result.horizons.short[0].optimisticMonthlyPassiveIncome
    );
    expect(result.horizons.medium).toHaveLength(3);
    expect(result.horizons.long).toHaveLength(3);
    expect(result.timelineShort).toHaveLength(12);
    expect(result.timelineMedium).toHaveLength(10);
    expect(result.timelineLong).toHaveLength(14);
    expect(result.milestones.nextWealthTarget).toBe(50000);
    expect(result.milestones.monthsToNextWealthTarget).toBe(1);
    expect(result.milestones.crossoverMonths).not.toBeNull();
    expect(result.milestones.goalMonths).not.toBeNull();
  });

  it('handles empty portfolio, nominal mode, no dividend reinvestment, and overridden DY', () => {
    const result = computePortfolioProjections({
      positions: [],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      macroRates: { cdiAnnual: 10.75, selicAnnual: 10.75, ipcaAnnual: 4.5 },
      assumptions: {
        monthlyContribution: 0,
        adjustContributionByInflation: false,
        reinvestDividends: false,
        showRealValues: false,
        cdiAnnual: 10.75,
        ipcaAnnual: 4.5,
        rvAppreciationRealAnnual: 4.0,
        overrideRvDyAnnual: 7.5,
        monthlyGoal: 0,
      },
      referenceDate: refDate,
    });

    expect(result.currentTotalValue).toBe(0);
    expect(result.impliedRvDyAnnual).toBe(7.5);
    expect(result.milestones.crossoverMonths).toBeNull();
    expect(result.milestones.goalMonths).toBeNull();
    expect(result.horizons.short[0].totalReturnPct).toBe(0);
  });

  it('covers SELIC full rate branch and unreached wealth targets above 10M', () => {
    const result = computePortfolioProjections({
      positions: [{
        asset_id: 'big',
        ticker: 'PETR4',
        name: 'Petrobras',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 1000,
        average_price: 10000,
        total_cost: 10000000,
        current_price: 12000,
        current_value: 12000000,
      }],
      fiPositions: [],
      treasuryPositions: [{
        transaction_id: 't_selic_full',
        asset_id: 't_selic_full',
        ticker: 'Tesouro Selic',
        treasury_type: 'SELIC',
        maturity_date: '2026-08-01',
        has_coupons: true,
        start_date: '2025-01-01',
        quantity: 1,
        unit_price: 1000,
        contracted_rate: 0, // triggers fallback 5.5% coupon & full selic rate
        total_invested: 1000,
        gross_value: 1050,
        net_value: 1000,
        is_matured: false,
        days_to_maturity: 20,
        taxes_calculated: 50,
        b3_fee: 0,
        ir_tax: 50,
        iof_tax: 0,
      }],
      dividends: [],
      macroRates: { cdiAnnual: 10.75, selicAnnual: 10.75, ipcaAnnual: 4.5 },
      assumptions: {
        monthlyContribution: 100,
        adjustContributionByInflation: false,
        reinvestDividends: true,
        showRealValues: false,
        cdiAnnual: 10.75,
        ipcaAnnual: 4.5,
        rvAppreciationRealAnnual: 4.0,
        monthlyGoal: 99999999,
      },
      referenceDate: refDate,
    });

    expect(result.milestones.nextWealthTarget).toBeNull();
    expect(result.milestones.goalMonths).toBeNull();

    // Extreme negative appreciation hits totalReturnPct <= -99 branch in annualizedReturnPct
    const crashResult = computePortfolioProjections({
      positions: [{
        asset_id: 'c1',
        ticker: 'PETR4',
        name: 'Petrobras',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 100,
        average_price: 100,
        total_cost: 10000,
        current_price: 100,
        current_value: 10000,
      }],
      fiPositions: [],
      treasuryPositions: [],
      dividends: [],
      macroRates: { cdiAnnual: 10, selicAnnual: 10, ipcaAnnual: 0 },
      assumptions: {
        monthlyContribution: 0,
        adjustContributionByInflation: false,
        reinvestDividends: false,
        showRealValues: false,
        cdiAnnual: 10,
        ipcaAnnual: 0,
        rvAppreciationRealAnnual: -99,
        monthlyGoal: 0,
      },
      referenceDate: refDate,
    });
    expect(crashResult.horizons.medium[2].annualizedReturnPct).toBe(0);

    // Cover monthlyContributionsOverride (suppresses automatic dividend reinvestment in overridden months)
    const overrideResult = computePortfolioProjections({
      positions: mockPositions,
      fiPositions: [],
      treasuryPositions: [],
      dividends: mockDividends,
      macroRates: { cdiAnnual: 10, selicAnnual: 10, ipcaAnnual: 0 },
      assumptions: {
        monthlyContribution: 1000,
        adjustContributionByInflation: false,
        reinvestDividends: true,
        showRealValues: false,
        cdiAnnual: 10,
        ipcaAnnual: 0,
        rvAppreciationRealAnnual: 4,
        monthlyGoal: 0,
      },
      referenceDate: refDate,
      monthlyContributionsOverride: { 1: 2500, 2: 0 },
    });
    expect(overrideResult.horizons.short[0].contributionsTotal).toBe(3500);
    expect(overrideResult.monthlyTimeline240).toHaveLength(240);
  });
});
