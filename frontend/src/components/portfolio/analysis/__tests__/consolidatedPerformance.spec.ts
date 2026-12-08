import { describe, it, expect } from 'vitest';
import {
  computeMacroIndexerExposure,
  consolidateAndRebasePerformance,
} from '../consolidatedPerformance';

describe('consolidatedPerformance', () => {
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

  it('consolidates RV, FI, Treasury and dividends and rebases across 6M, 1Y, 2Y, YTD and ALL periods', () => {
    expect(consolidateAndRebasePerformance({ rvPerf: [], period: 'ALL', includeDividends: true })).toEqual([]);
    expect(consolidateAndRebasePerformance({ rvPerf: [], period: '1Y', includeDividends: false })).toEqual([]);

    const rvPerf = [
      { date: '2023-01-01', value: 1000, total_invested: 1000, return_pct: 0, cdi_return_pct: 0, ipca_return_pct: 0, ibov_return_pct: 0, ifix_return_pct: 0, sp500_return_pct: 0 },
      { date: '2024-06-01', value: 1200, total_invested: 1000, return_pct: 20, cdi_return_pct: 15, ipca_return_pct: 6, ibov_return_pct: 10, ifix_return_pct: 8, sp500_return_pct: 18 },
      { date: '2025-07-01', value: 1400, total_invested: 1000, return_pct: 40, cdi_return_pct: 28, ipca_return_pct: 11, ibov_return_pct: 15, ifix_return_pct: 12, sp500_return_pct: 25 },
      { date: '2026-02-01', value: 1500, total_invested: 1000, return_pct: 50, cdi_return_pct: 36, ipca_return_pct: 14, ibov_return_pct: 20, ifix_return_pct: 16, sp500_return_pct: 30 },
      { date: '2026-06-15', value: 1600, total_invested: 1000, return_pct: 60, cdi_return_pct: 42, ipca_return_pct: 16, ibov_return_pct: 25, ifix_return_pct: 18, sp500_return_pct: 35 },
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
    });
    expect(allWithDiv).toHaveLength(5);
    expect(allWithDiv[4].value).toBe(2590);

    // Check slicing across 6M, 1Y, 2Y, YTD
    const p6m = consolidateAndRebasePerformance({ rvPerf, period: '6M', includeDividends: false });
    expect(p6m[0].return_pct).toBe(0);

    const p1y = consolidateAndRebasePerformance({ rvPerf, period: '1Y', includeDividends: false });
    expect(p1y[0].return_pct).toBe(0);

    const p2y = consolidateAndRebasePerformance({ rvPerf, period: '2Y', includeDividends: false });
    expect(p2y[0].return_pct).toBe(0);

    const pYtd = consolidateAndRebasePerformance({ rvPerf, period: 'YTD', includeDividends: false });
    expect(pYtd[0].return_pct).toBe(0);

    // Single point after slice returns single point un-rebased; empty slice falls back; baseFactor ~ 0 handled
    const single = consolidateAndRebasePerformance({
      rvPerf: [{ date: '2026-06-15', value: 1000, total_invested: 1000, return_pct: -100 }, { date: '2026-06-16', value: 1100, total_invested: 1000, return_pct: 10 }],
      period: '6M',
      includeDividends: false,
    });
    expect(single[0].return_pct).toBe(-100);
  });
});
