import { describe, it, expect } from 'vitest';
import {
  DEFAULT_ANNUAL_CDI,
  DEFAULT_ANNUAL_SELIC,
  DEFAULT_ANNUAL_IPCA,
  TAX_FREE_FI_TYPES,
  FGC_COVERED_TYPES,
  IR_REGRESSIVE_STEPS,
  isTaxFreeFixedIncome,
  isFgcCoveredFixedIncome,
  estimateAnnualFixedIncomeRate,
  calculateDailyFixedIncomeRate,
  calculateEstimatedDailyGain,
} from '../fixedIncomeDomain';

describe('fixedIncomeDomain', () => {
  it('exports default macro rates and IR regressive steps', () => {
    expect(DEFAULT_ANNUAL_CDI).toBeCloseTo(10.4, 6);
    expect(DEFAULT_ANNUAL_SELIC).toBeCloseTo(10.5, 6);
    expect(DEFAULT_ANNUAL_IPCA).toBeCloseTo(4.5, 6);
    expect(TAX_FREE_FI_TYPES.has('CRI')).toBe(true);
    expect(FGC_COVERED_TYPES.has('CDB')).toBe(true);
    expect(IR_REGRESSIVE_STEPS).toHaveLength(3);
  });

  it('classifies tax-free and FGC-covered fixed income types', () => {
    expect(isTaxFreeFixedIncome('LCI')).toBe(true);
    expect(isTaxFreeFixedIncome(' lca ')).toBe(true);
    expect(isTaxFreeFixedIncome('CRI')).toBe(true);
    expect(isTaxFreeFixedIncome('CRA')).toBe(true);
    expect(isTaxFreeFixedIncome('CDB')).toBe(false);
    expect(isTaxFreeFixedIncome(undefined)).toBe(false);

    expect(isFgcCoveredFixedIncome('CDB')).toBe(true);
    expect(isFgcCoveredFixedIncome('lci')).toBe(true);
    expect(isFgcCoveredFixedIncome('LCA')).toBe(true);
    expect(isFgcCoveredFixedIncome('RDB')).toBe(true);
    expect(isFgcCoveredFixedIncome('LC')).toBe(true);
    expect(isFgcCoveredFixedIncome('CRI')).toBe(false);
    expect(isFgcCoveredFixedIncome(undefined)).toBe(false);
  });

  it('estimates annual and daily rates across all indexers', () => {
    expect(estimateAnnualFixedIncomeRate('PRE', 12, 10.4, 10.5, 4.5)).toBeCloseTo(0.12, 6);
    expect(estimateAnnualFixedIncomeRate('CDI', 110, 10.4, 10.5, 4.5)).toBeCloseTo(0.1144, 6);
    expect(estimateAnnualFixedIncomeRate('SELIC', 0.15, 10.4, 10.5, 4.5)).toBeCloseTo(1.105 * 1.0015 - 1, 6);
    expect(estimateAnnualFixedIncomeRate('SELIC', 100, 10.4, 10.5, 4.5)).toBeCloseTo(0.105, 6);
    expect(estimateAnnualFixedIncomeRate('IPCA+', 6, 10.4, 10.5, 4.5)).toBeCloseTo(1.045 * 1.06 - 1, 6);
    expect(estimateAnnualFixedIncomeRate('IPCA', 6, 10.4, 10.5)).toBeCloseTo(0.06, 6);
    expect(estimateAnnualFixedIncomeRate('', 10, 10.4, 10.5)).toBeCloseTo(0.10, 6);

    expect(calculateDailyFixedIncomeRate('PRE', 12)).toBeGreaterThan(0);
    expect(calculateDailyFixedIncomeRate('SELIC', 100, 0)).toBeGreaterThan(0);
    expect(calculateDailyFixedIncomeRate('PRE', -150)).toBe(0);

    expect(calculateEstimatedDailyGain(0, 0.05)).toBe(0);
    expect(calculateEstimatedDailyGain(1000, 0)).toBe(0);
    expect(calculateEstimatedDailyGain(1000, 0.05)).toBeCloseTo(0.5, 6);
  });
});
