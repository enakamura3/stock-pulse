import { describe, it, expect } from 'vitest';
import {
  computeFireAnalysis,
  estimatePortfolioRealReturnPct,
  formatFireDuration,
  simulateMonthsToCoastFire,
  simulateMonthsToTarget,
} from '../fireAnalytics';

describe('fireAnalytics', () => {
  it('estimates portfolio real return with default fallback and clamping', () => {
    expect(
      estimatePortfolioRealReturnPct({
        eqValue: 0,
        fixedValue: 0,
        impliedRvDyAnnual: 6,
        weightedRfNetAnnual: 10,
        ipcaAnnual: 4.5,
      })
    ).toBe(6);

    const blended = estimatePortfolioRealReturnPct({
      eqValue: 50000,
      fixedValue: 50000,
      impliedRvDyAnnual: 5,
      weightedRfNetAnnual: 11,
      ipcaAnnual: 4.5,
    });
    expect(blended).toBeGreaterThan(6);
    expect(blended).toBeLessThan(10);

    expect(
      estimatePortfolioRealReturnPct({
        eqValue: 1000,
        fixedValue: 0,
        impliedRvDyAnnual: 25,
        weightedRfNetAnnual: 10,
        ipcaAnnual: 4,
      })
    ).toBe(12);

    expect(
      estimatePortfolioRealReturnPct({
        eqValue: 0,
        fixedValue: 1000,
        impliedRvDyAnnual: 0,
        weightedRfNetAnnual: 2,
        ipcaAnnual: 6,
      })
    ).toBe(2);
  });

  it('formats durations across all branches', () => {
    expect(formatFireDuration(null)).toBe('> 50 anos');
    expect(formatFireDuration(0)).toBe('Atingido');
    expect(formatFireDuration(0, 'Concluído')).toBe('Concluído');
    expect(formatFireDuration(8)).toBe('8m');
    expect(formatFireDuration(24)).toBe('2a');
    expect(formatFireDuration(30)).toBe('2a 6m');
  });

  it('computes all 5 FIRE variants, timeline, SWR and contribution sensitivities', () => {
    const res = computeFireAnalysis({
      currentPortfolioValue: 200000,
      monthlyExpenses: 6000,
      monthlyContribution: 3000,
      swrAnnualPct: 4.0,
      expectedRealReturnAnnualPct: 6.5,
      currentAge: 32,
      targetRetirementAge: 60,
      baristaMonthlyIncome: 2000,
      forwardMonthlyPassiveIncome: 1500,
      portfolioYieldPct: 9.0,
    });

    expect(res.variants).toHaveLength(5);
    const byKey = Object.fromEntries(res.variants.map(v => [v.key, v]));

    expect(byKey.lean.targetWealth).toBeLessThan(byKey.regular.targetWealth);
    expect(byKey.regular.targetWealth).toBeCloseTo(1800000, 2);
    expect(byKey.fat.targetWealth).toBeGreaterThan(byKey.regular.targetWealth);
    expect(byKey.barista.targetWealth).toBeLessThan(byKey.regular.targetWealth);
    expect(byKey.coast.targetWealth).toBeLessThan(byKey.regular.targetWealth);

    expect(byKey.regular.baseMonths).toBeGreaterThan(0);
    expect(byKey.regular.optimisticMonths!).toBeLessThan(byKey.regular.baseMonths!);
    expect(byKey.regular.conservativeMonths!).toBeGreaterThan(byKey.regular.baseMonths!);

    expect(res.timeline.length).toBeGreaterThanOrEqual(11);
    expect(res.timeline[0].label).toBe('Hoje');
    expect(res.swrSensitivity).toHaveLength(4);
    expect(res.contribSensitivity).toHaveLength(2);
    expect(res.contribSensitivity[0].monthsSaved!).toBeGreaterThan(0);
    expect(res.passiveIncomeTargetWealth).toBeCloseTo(800000, 2);
    expect(res.swrCoveragePct).toBeCloseTo((200000 * 0.04) / 12 / 6000 * 100, 2);
  });

  it('handles achieved, unreachable, zero-expense, zero-yield and coast edge cases', () => {
    const achieved = computeFireAnalysis({
      currentPortfolioValue: 5000000,
      monthlyExpenses: 5000,
      monthlyContribution: 0,
      swrAnnualPct: 4.0,
      expectedRealReturnAnnualPct: 6.0,
      currentAge: 45,
      targetRetirementAge: 45,
      baristaMonthlyIncome: 6000,
      forwardMonthlyPassiveIncome: 30000,
      portfolioYieldPct: 0,
    });
    expect(achieved.variants.every(v => v.achieved)).toBe(true);
    expect(achieved.contribSensitivity).toEqual([]);
    expect(achieved.passiveIncomeTargetWealth).toBeNull();
    expect(achieved.timeline).toHaveLength(21);

    const zeroExp = computeFireAnalysis({
      currentPortfolioValue: 10000,
      monthlyExpenses: 0,
      monthlyContribution: 0,
      swrAnnualPct: 4.0,
      expectedRealReturnAnnualPct: 6.0,
      currentAge: 30,
      targetRetirementAge: 60,
      baristaMonthlyIncome: 0,
      forwardMonthlyPassiveIncome: 0,
      portfolioYieldPct: 0,
    });
    expect(zeroExp.swrCoveragePct).toBe(100);
    expect(zeroExp.passiveCoveragePct).toBe(100);
    expect(zeroExp.variants.every(v => v.progressPct === 100)).toBe(true);

    expect(simulateMonthsToTarget(100, 100000000, 0, 1.0)).toBeNull();

    const unreachable = computeFireAnalysis({
      currentPortfolioValue: 1000,
      monthlyExpenses: 100000,
      monthlyContribution: 100,
      swrAnnualPct: 4.0,
      expectedRealReturnAnnualPct: 2.0,
      currentAge: 30,
      targetRetirementAge: 60,
      baristaMonthlyIncome: 0,
      forwardMonthlyPassiveIncome: 0,
      portfolioYieldPct: 5.0,
    });
    expect(unreachable.contribSensitivity[0].monthsSaved).toBeNull();

    expect(simulateMonthsToCoastFire(0, 0, 0, 6.0, 20)).toBe(0);
    expect(simulateMonthsToCoastFire(100, 10000000, 0, 1.0, 1)).toBeNull();
    expect(simulateMonthsToCoastFire(500000, 1000000, 0, 6.0, 20)).toBe(0);
    expect(simulateMonthsToCoastFire(100000, 1000000, 2500, 6.0, 20)).toBeGreaterThan(0);
  });
});
