import { describe, it, expect } from 'vitest';
import {
  classify52WZone,
  classifyCorrelationLevel,
  computeEquityRiskPremium,
} from '../phase2Analytics';
import { CalculatedDividend, Position } from '../../types';

describe('phase2Analytics', () => {
  const refDate = new Date(Date.UTC(2026, 5, 15));

  it('computes equity risk premium verdicts (attractive, neutral, compressed, no_rv) and fallback DY', () => {
    const basePos: Position[] = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        name: 'Petrobras',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 100,
        average_price: 20,
        total_cost: 2000,
        current_value: 10000,
        pe: 5, // EY = 20%
        dividend_yield: 12,
      },
      {
        asset_id: '2',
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

    const divs: CalculatedDividend[] = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2026-03-01',
        payment_date: '2026-03-15',
        gross_amount: 1000,
        net_amount: 1000,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 100,
        per_share_amount: 10,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: 'fi',
        ticker: 'CDB',
        cum_date: '2026-03-01',
        payment_date: '2026-03-15',
        gross_amount: 200,
        net_amount: 200,
        currency: 'BRL',
        type: 'YIELD',
        quantity: 1,
        per_share_amount: 200,
        asset_type: 'CDB',
        asset_name: 'CDB',
        is_accrued: true,
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2024-01-01',
        payment_date: '0001-01-01',
        gross_amount: 500,
        net_amount: 500,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 100,
        per_share_amount: 5,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2026-05-01',
        payment_date: '', // falls back to cum_date, net_amount 0 falls back to gross_amount
        gross_amount: 200,
        net_amount: 0,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 100,
        per_share_amount: 2,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
    ];

    // Attractive: EY = 20%, CDI net = 8.5% -> +11.5 p.p.
    const attr = computeEquityRiskPremium({
      positions: basePos,
      dividends: divs,
      macroRates: { cdiAnnual: 10, selicAnnual: 10, ipcaAnnual: 4 },
      referenceDate: refDate,
    });
    expect(attr.verdict).toBe('attractive');
    expect(attr.rvDyPct).toBeCloseTo(12, 4);
    expect(attr.eySpreadVsCdiNetPp!).toBeCloseTo(11.5, 4);

    // Neutral without PE (uses DY fallback vs real RF)
    const neutral = computeEquityRiskPremium({
      positions: [{ ...basePos[0], pe: undefined, dividend_yield: 6 }],
      dividends: [],
      macroRates: { cdiAnnual: 10, selicAnnual: 10, ipcaAnnual: 3 },
      referenceDate: refDate,
    });
    expect(neutral.avgPE).toBeNull();
    expect(neutral.eySpreadVsCdiNetPp).toBeNull();
    expect(neutral.verdict).toBe('neutral');

    // Compressed: high PE (33.3 -> EY 3%) vs high CDI net (12.75%) -> -9.75 p.p.
    const compressed = computeEquityRiskPremium({
      positions: [{ ...basePos[0], pe: 33.33 }],
      dividends: [],
      macroRates: { cdiAnnual: 15, selicAnnual: 15, ipcaAnnual: 4 },
      referenceDate: refDate,
    });
    expect(compressed.verdict).toBe('compressed');

    // Empty RV -> no_rv
    const noRv = computeEquityRiskPremium({
      positions: [],
      dividends: [],
      macroRates: { cdiAnnual: 10, selicAnnual: 10, ipcaAnnual: 4 },
      referenceDate: refDate,
    });
    expect(noRv.verdict).toBe('no_rv');
  });

  it('classifies 52W range zones and correlation levels with epsilon tolerance', () => {
    expect(classify52WZone(15)).toBe('near_low');
    expect(classify52WZone(25)).toBe('near_low');
    expect(classify52WZone(50)).toBe('mid_range');
    expect(classify52WZone(75)).toBe('near_high');
    expect(classify52WZone(95)).toBe('near_high');

    expect(classifyCorrelationLevel(0.1)).toBe('low');
    expect(classifyCorrelationLevel(0.45)).toBe('moderate');
    expect(classifyCorrelationLevel(0.65)).toBe('high');
  });
});
