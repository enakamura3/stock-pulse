import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  computeAssetDividendPayback,
  computeMacroStressScenarios,
  computeValuationRadar,
  computeWealthOriginAndXirr,
  readSavedMonthlyContribution,
  readSavedTargetAllocation,
  solveAnnualXirr,
} from '../phase1Analytics';
import { CalculatedDividend, FixedIncomePosition, Position, TreasuryPosition, UnifiedTransaction } from '../../types';

describe('phase1Analytics', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('reads localStorage contribution and target allocation safely including errors and malformed values', () => {
    expect(readSavedMonthlyContribution(750)).toBe(750);
    expect(readSavedTargetAllocation()).toEqual({});

    localStorage.setItem('stockpulse_monthly_contribution', '1500');
    localStorage.setItem('stockpulse_target_allocation', JSON.stringify({ 'FIIs': 30, 'Ações (B3)': 40 }));
    expect(readSavedMonthlyContribution(750)).toBe(1500);
    expect(readSavedTargetAllocation()).toEqual({ 'FIIs': 30, 'Ações (B3)': 40 });

    localStorage.setItem('stockpulse_monthly_contribution', '-10');
    localStorage.setItem('stockpulse_target_allocation', '[1,2]');
    expect(readSavedMonthlyContribution(750)).toBe(750);
    expect(readSavedTargetAllocation()).toEqual({});

    localStorage.setItem('stockpulse_target_allocation', '{broken-json');
    expect(readSavedTargetAllocation()).toEqual({});

    const spyGet = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    expect(readSavedMonthlyContribution(500)).toBe(500);
    expect(readSavedTargetAllocation()).toEqual({});
    spyGet.mockRestore();
  });

  it('solves annual XIRR accurately and handles short spans, missing signs, and unbracketed roots', () => {
    const t0 = Date.UTC(2025, 0, 1);
    const t1 = Date.UTC(2026, 0, 1);
    const xirr = solveAnnualXirr([
      { dateMs: t0, amount: -1000 },
      { dateMs: t1, amount: 1120 },
    ]);
    expect(xirr).not.toBeNull();
    expect(xirr!).toBeCloseTo(12.0, 1);

    // No positive or no negative
    expect(solveAnnualXirr([{ dateMs: t0, amount: -1000 }])).toBeNull();
    expect(solveAnnualXirr([{ dateMs: t0, amount: 1000 }])).toBeNull();

    // Span < 30 days
    expect(
      solveAnnualXirr([
        { dateMs: t0, amount: -1000 },
        { dateMs: t0 + 10 * 86400000, amount: 1050 },
      ])
    ).toBeNull();

    // Out of bounds (> 1000% or <= -95% loss)
    expect(
      solveAnnualXirr([
        { dateMs: t0, amount: -1000 },
        { dateMs: t1, amount: 50000 },
      ])
    ).toBeNull();

    // Multiple negative dates where later investment sets minNegDate check branch
    const xirrMulti = solveAnnualXirr([
      { dateMs: t0 + 60 * 86400000, amount: -500 },
      { dateMs: t0, amount: -500 },
      { dateMs: t1, amount: 1200 },
    ]);
    expect(xirrMulti).not.toBeNull();
  });

  it('computes wealth origin, annual flows, XIRR vs TWRR verdicts and edge cases', () => {
    const refDate = new Date(Date.UTC(2026, 5, 15));

    const txs: UnifiedTransaction[] = [
      {
        id: 'tx1',
        portfolio_id: 'p1',
        module: 'RV',
        date: '2024-06-15',
        asset_name: 'PETR4',
        asset_type: 'STOCK_BR',
        type: 'BUY',
        quantity: 100,
        unit_price: 20,
        exchange_rate: 1,
        total_value: 2000,
        currency: 'BRL',
      },
      {
        id: 'tx2',
        portfolio_id: 'p1',
        module: 'RV',
        date: '2025-06-15',
        asset_name: 'PETR4',
        asset_type: 'STOCK_BR',
        type: 'BUY',
        quantity: 100,
        unit_price: 20,
        exchange_rate: 1,
        total_value: 2000,
        currency: 'BRL',
      },
      {
        id: 'tx3',
        portfolio_id: 'p1',
        module: 'RV',
        date: '2025-09-01',
        asset_name: 'PETR4',
        asset_type: 'STOCK_BR',
        type: 'SELL',
        quantity: 20,
        unit_price: 25,
        exchange_rate: 1,
        total_value: 500,
        currency: 'BRL',
      },
      {
        id: 'tx-ignore',
        portfolio_id: 'p1',
        module: 'RV',
        date: 'invalid',
        asset_name: 'VALE3',
        asset_type: 'STOCK_BR',
        type: 'BUY',
        quantity: 0,
        unit_price: 0,
        exchange_rate: 1,
        total_value: 0,
        currency: 'BRL',
      },
      {
        id: 'tx-zero',
        portfolio_id: 'p1',
        module: 'RV',
        date: '2025-01-01',
        asset_name: 'VALE3',
        asset_type: 'STOCK_BR',
        type: 'SPLIT',
        quantity: 2,
        unit_price: 0,
        exchange_rate: 1,
        total_value: 0,
        currency: 'BRL',
      },
    ];

    const divs: CalculatedDividend[] = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2025-02-01',
        payment_date: '2025-02-15',
        gross_amount: 300,
        net_amount: 300,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 100,
        per_share_amount: 3,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2026-04-01',
        payment_date: '', // fallback to cum_date
        gross_amount: 200,
        net_amount: 0, // fallback to gross_amount
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 100,
        per_share_amount: 2,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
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
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '0001-01-01',
        payment_date: '',
        gross_amount: 0,
        net_amount: 0,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 0,
        per_share_amount: 0,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
    ];

    // Positive timing verdict (XIRR > TWRR + 0.5)
    const positive = computeWealthOriginAndXirr({
      currentTotalValue: 4800,
      totalInvested: 3500,
      dividends: divs,
      transactions: txs,
      twrrTotalPct: 20,
      inceptionDateIso: '2024-06-15',
      referenceDate: refDate,
    });
    expect(positive.receivedRvDividends).toBe(500);
    expect(positive.marketAndRfGain).toBe(1300);
    expect(positive.snowballGain).toBe(1800);
    expect(positive.timingVerdict).toBe('positive');
    expect(positive.annualFlows.map(f => f.year)).toEqual(['2024', '2025', '2026']);

    // Negative timing verdict (XIRR < TWRR - 0.5)
    const negative = computeWealthOriginAndXirr({
      currentTotalValue: 3530,
      totalInvested: 3500,
      dividends: [],
      transactions: [
        {
          id: 'b1',
          portfolio_id: 'p1',
          module: 'RV',
          date: '2024-06-15',
          asset_name: 'PETR4',
          asset_type: 'STOCK_BR',
          type: 'BUY',
          quantity: 10,
          unit_price: 10,
          exchange_rate: 1,
          total_value: 100,
          currency: 'BRL',
        },
        {
          id: 'b2',
          portfolio_id: 'p1',
          module: 'RV',
          date: '2026-05-01',
          asset_name: 'PETR4',
          asset_type: 'STOCK_BR',
          type: 'BUY',
          quantity: 340,
          unit_price: 10,
          exchange_rate: 1,
          total_value: 3400,
          currency: 'BRL',
        },
      ],
      twrrTotalPct: 80,
      referenceDate: refDate,
    });
    expect(negative.timingVerdict).toBe('negative');

    // Neutral timing verdict when XIRR matches TWRR closely
    const neutral = computeWealthOriginAndXirr({
      currentTotalValue: 1120,
      totalInvested: 1000,
      dividends: [],
      transactions: [
        {
          id: 'n1',
          portfolio_id: 'p1',
          module: 'RV',
          date: '2025-06-15',
          asset_name: 'PETR4',
          asset_type: 'STOCK_BR',
          type: 'BUY',
          quantity: 100,
          unit_price: 10,
          exchange_rate: 1,
          total_value: 1000,
          currency: 'BRL',
        },
      ],
      twrrTotalPct: 12,
      referenceDate: refDate,
    });
    expect(neutral.timingVerdict).toBe('neutral');

    // Empty / zero portfolio -> null verdict & zero shares
    const empty = computeWealthOriginAndXirr({
      currentTotalValue: 0,
      totalInvested: 0,
      dividends: [{ ...divs[0], gross_amount: 0, net_amount: 0 }],
      transactions: [{ ...txs[0], date: '2026-06-05' }], // < 30 days
      twrrTotalPct: 0,
      referenceDate: refDate,
    });
    expect(empty.timingVerdict).toBeNull();
    expect(empty.contributionsSharePct).toBe(0);
  });

  it('computes macro stress scenarios across indexers, currencies, and crash recovery', () => {
    const positions: Position[] = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        name: 'Petrobras',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 100,
        average_price: 25,
        total_cost: 2500,
        current_value: 3000,
      },
      {
        asset_id: '2',
        ticker: 'AAPL',
        name: 'Apple',
        type: 'STOCK_US',
        currency: 'USD',
        quantity: 10,
        average_price: 150,
        total_cost: 1500,
        current_value: 2000,
      },
      {
        asset_id: '3',
        ticker: 'ZERO',
        name: 'Zero',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 0,
        average_price: 0,
        total_cost: 0,
        current_value: 0,
      },
    ];

    const fiPositions: FixedIncomePosition[] = [
      {
        asset: { id: 'fi1', portfolio_id: 'p1', institution: 'Banco A', type: 'LCI', debt_type: 'POS', indexer: 'CDI', rate: 95, maturity_date: '2027-01-01' },
        start_date: '2025-01-01',
        total_invested: 1000,
        gross_value: 1100,
        net_value: 1100,
        net_return_percent: 10,
        days_to_maturity: 200,
        is_matured: false,
      },
      {
        asset: { id: 'fi2', portfolio_id: 'p1', institution: 'Banco B', type: 'CDB', debt_type: 'HIBRIDO', indexer: 'IPCA', rate: 6, maturity_date: '2028-01-01' },
        start_date: '2025-01-01',
        total_invested: 1000,
        gross_value: 1150,
        net_value: 1100,
        net_return_percent: 10,
        ir_rate: 17.5,
        days_to_maturity: 400,
        is_matured: false,
      },
      {
        asset: { id: 'fi3', portfolio_id: 'p1', institution: 'Banco C', type: 'CDB', debt_type: 'PRE', indexer: 'PRE', rate: 12, maturity_date: '2027-06-01' },
        start_date: '2025-01-01',
        total_invested: 1000,
        gross_value: 1080,
        net_value: 1050,
        net_return_percent: 5,
        days_to_maturity: 100,
        is_matured: false,
      },
      {
        asset: { id: 'fi4', portfolio_id: 'p1', institution: 'Banco D', type: 'CDB', debt_type: 'POS', indexer: '', rate: 100, maturity_date: '2027-06-01' },
        start_date: '2025-01-01',
        total_invested: 0,
        gross_value: 0,
        net_value: 0,
        net_return_percent: 0,
        days_to_maturity: 10,
        is_matured: false,
      },
    ];

    const treasuryPositions: TreasuryPosition[] = [
      {
        transaction_id: 't1',
        asset_id: 't1',
        ticker: 'Tesouro Selic',
        treasury_type: 'SELIC',
        maturity_date: '2029-01-01',
        has_coupons: false,
        start_date: '2025-01-01',
        quantity: 1,
        unit_price: 1000,
        contracted_rate: 0.1,
        total_invested: 1000,
        gross_value: 1100,
        net_value: 1000,
        is_matured: false,
        days_to_maturity: 800,
        taxes_calculated: 100,
        b3_fee: 10,
        ir_tax: 90,
        iof_tax: 0,
      },
      {
        transaction_id: 't2',
        asset_id: 't2',
        ticker: 'Tesouro IPCA+',
        treasury_type: 'IPCA+',
        maturity_date: '2035-01-01',
        has_coupons: false,
        start_date: '2025-01-01',
        quantity: 1,
        unit_price: 1000,
        contracted_rate: 6,
        total_invested: 1000,
        gross_value: 1100,
        net_value: 1000,
        is_matured: false,
        days_to_maturity: 3000,
        taxes_calculated: 100,
        b3_fee: 10,
        ir_tax: 90,
        iof_tax: 0,
      },
      {
        transaction_id: 't3',
        asset_id: 't3',
        ticker: 'Tesouro Prefixado',
        treasury_type: 'PREFIXADO',
        maturity_date: '2029-01-01',
        has_coupons: false,
        start_date: '2025-01-01',
        quantity: 1,
        unit_price: 1000,
        contracted_rate: 12,
        total_invested: 1000,
        gross_value: 1000,
        net_value: 950,
        is_matured: false,
        days_to_maturity: 800,
        taxes_calculated: 50,
        b3_fee: 5,
        ir_tax: 45,
        iof_tax: 0,
      },
      {
        transaction_id: 't4',
        asset_id: 't4',
        ticker: 'Tesouro Zero',
        treasury_type: 'SELIC',
        maturity_date: '2029-01-01',
        has_coupons: false,
        start_date: '2025-01-01',
        quantity: 0,
        unit_price: 0,
        contracted_rate: 0,
        total_invested: 0,
        gross_value: 0,
        net_value: 0,
        is_matured: false,
        days_to_maturity: 0,
        taxes_calculated: 0,
        b3_fee: 0,
        ir_tax: 0,
        iof_tax: 0,
      },
    ];

    const stress = computeMacroStressScenarios({
      positions,
      fiPositions,
      treasuryPositions,
      macroRates: { cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 },
      forwardMonthlyIncome: 200,
      monthlyContribution: 800,
    });

    expect(stress.totalValue).toBe(11200);
    expect(stress.ratesShock.exposedValue).toBe(2100);
    expect(stress.fxShock.fxExposedValue).toBe(2000);
    expect(stress.fxShock.deltaPlus10Pct).toBeCloseTo(200, 6);
    expect(stress.fxShock.deltaPlus20Pct).toBeCloseTo(400, 6);
    expect(stress.fxShock.deltaMinus20Pct).toBeCloseTo(-400, 6);
    expect(stress.fxShock.fxMonthlyIncomeBase).toBeCloseTo(0, 6);
    expect(stress.equityCrashShock.loss20).toBeCloseTo(1000, 6);
    expect(stress.equityCrashShock.recoveryMonths20).toBe(1);

    const fxIncomeStress = computeMacroStressScenarios({
      positions: [{ ...positions[1], dividend_yield: 6 }],
      fiPositions: [],
      treasuryPositions: [],
      macroRates: { cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 },
      forwardMonthlyIncome: 10,
      monthlyContribution: 0,
    });
    expect(fxIncomeStress.fxShock.fxMonthlyIncomeBase).toBeCloseTo(10, 6);
    expect(fxIncomeStress.fxShock.incomeDeltaPlus10Monthly).toBeCloseTo(1, 6);
    expect(fxIncomeStress.fxShock.incomeDeltaMinus10Monthly).toBeCloseTo(-1, 6);
    expect(fxIncomeStress.fxShock.incomeDeltaPlus20Monthly).toBeCloseTo(2, 6);
    expect(fxIncomeStress.fxShock.incomeDeltaMinus20Monthly).toBeCloseTo(-2, 6);

    const emptyStress = computeMacroStressScenarios({
      positions: [],
      fiPositions: [],
      treasuryPositions: [],
      macroRates: { cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 },
      forwardMonthlyIncome: 0,
      monthlyContribution: 0,
    });
    expect(emptyStress.totalValue).toBe(0);
    expect(emptyStress.equityCrashShock.recoveryMonths20).toBeNull();

    const intlEtfStress = computeMacroStressScenarios({
      positions: [
        {
          ...positions[0],
          ticker: 'IVVB11',
          type: 'ETF_BR',
          currency: 'BRL',
          sector: 'ETF — Internacional',
          current_value: 1500,
        },
      ],
      fiPositions: [],
      treasuryPositions: [],
      macroRates: { cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 },
      forwardMonthlyIncome: 0,
      monthlyContribution: 0,
    });
    expect(intlEtfStress.fxShock.fxExposedValue).toBe(1500);
  });

  it('computes valuation radar (Graham, Bazin, VP) with contribution priority and payback/YoC', () => {
    const refDate = new Date(Date.UTC(2026, 5, 15));
    const positions: Position[] = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        name: 'Petrobras',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 100,
        average_price: 20,
        total_cost: 2000,
        current_price: 30,
        current_value: 3000,
        graham_value: 45,
        bazin_value: 40,
        dividend_yield: 10,
      },
      {
        asset_id: '2',
        ticker: 'HGLG11',
        name: 'HGLG',
        type: 'FII',
        currency: 'BRL',
        quantity: 50,
        average_price: 150,
        total_cost: 7500,
        current_price: 150,
        current_value: 7500,
        pvp: 0.98,
        dividend_yield: 9,
      },
      {
        asset_id: '3',
        ticker: 'VALE3',
        name: 'Vale',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 100,
        average_price: 60,
        total_cost: 6000,
        current_price: 70,
        current_value: 7000,
        bazin_value: 55,
      },
      {
        asset_id: '4',
        ticker: 'NO_PRICE',
        name: 'NoPrice',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 1,
        average_price: 10,
        total_cost: 0,
        current_price: 0,
        current_value: 0,
      },
    ];

    const radar = computeValuationRadar(positions, { 'Ações (B3)': 70 }, 17500);
    expect(radar.map(i => i.ticker)).toEqual(['PETR4', 'HGLG11', 'VALE3']);
    expect(radar[0].status).toBe('discounted');
    expect(radar[0].isPriorityContribution).toBe(true);
    expect(radar[1].basis).toBe('VP');
    expect(radar[1].status).toBe('fair');
    expect(radar[2].status).toBe('stretched');

    // Zero totalPortfolioValue handles 0% current category weight cleanly
    const radarZero = computeValuationRadar(positions, { 'FIIs': 20 }, 0);
    expect(radarZero[1].isPriorityContribution).toBe(true);

    const dividends: CalculatedDividend[] = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2026-03-01',
        payment_date: '2026-03-15',
        gross_amount: 600,
        net_amount: 600,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 100,
        per_share_amount: 6,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2024-03-01',
        payment_date: '2024-03-15',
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
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2026-08-01',
        payment_date: '2026-08-15', // future ignored
        gross_amount: 999,
        net_amount: 999,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 100,
        per_share_amount: 9.99,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: 'fi',
        ticker: 'CDB',
        cum_date: '2026-05-01',
        payment_date: '2026-05-30',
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
        asset_id: '2',
        ticker: 'HGLG11',
        cum_date: '2025-01-01',
        payment_date: '',
        gross_amount: 0,
        net_amount: 0,
        currency: 'BRL',
        type: 'Rendimento',
        quantity: 50,
        per_share_amount: 0,
        asset_type: 'FII',
        asset_name: 'HGLG',
      },
    ];

    const payback = computeAssetDividendPayback(positions, dividends, refDate);
    expect(payback[0].ticker).toBe('PETR4');
    expect(payback[0].totalReceived).toBe(1000);
    expect(payback[0].paybackPct).toBeCloseTo(50, 4);
    expect(payback[0].yocPct).toBeCloseTo(30, 4);
    expect(payback[1].ticker).toBe('HGLG11'); // tie-breaker by yoc/DY since payback = 0

    // Same payback ties on yocPct
    const tiePayback = computeAssetDividendPayback(
      [
        { ...positions[1], ticker: 'FII_A', dividend_yield: 5 },
        { ...positions[1], ticker: 'FII_B', dividend_yield: 11 },
      ],
      [
        {
          ...dividends[0],
          ticker: 'FII_A',
          cum_date: '2024-03-01',
          payment_date: '2024-03-15',
          gross_amount: 100,
          net_amount: 100,
        },
        {
          ...dividends[0],
          ticker: 'FII_B',
          cum_date: '2026-05-01',
          payment_date: '2026-05-15',
          gross_amount: 100,
          net_amount: 100,
        },
      ],
      refDate
    );
    expect(tiePayback.map(x => x.ticker)).toEqual(['FII_B', 'FII_A']);
  });
});
