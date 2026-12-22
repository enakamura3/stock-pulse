import { Position, FixedIncomePosition, TreasuryPosition, CalculatedDividend } from '../types';
import { MacroRates } from '../helpers';

export type ProjectionHorizon = 'short' | 'medium' | 'long';
export type ProjectionScenario = 'conservative' | 'base' | 'optimistic';

export interface ProjectionAssumptions {
  monthlyContribution: number;
  adjustContributionByInflation: boolean;
  reinvestDividends: boolean;
  showRealValues: boolean;
  cdiAnnual: number;
  ipcaAnnual: number;
  rvAppreciationRealAnnual: number;
  overrideRvDyAnnual?: number | null;
  monthlyGoal?: number;
}

export interface ProjectionEngineInput {
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  dividends: CalculatedDividend[];
  macroRates: MacroRates;
  assumptions: ProjectionAssumptions;
  referenceDate?: Date;
  monthlyContributionsOverride?: Record<number, number>;
}

export interface ProjectionSnapshot {
  months: number;
  label: string;
  projectedPortfolio: number;
  conservativePortfolio: number;
  optimisticPortfolio: number;
  initialCapital: number;
  contributionsTotal: number;
  reinvestedIncomeTotal: number;
  capitalAppreciationTotal: number;
  projectedMonthlyDividends: number;
  projectedMonthlyPassiveIncome: number;
  conservativeMonthlyPassiveIncome: number;
  optimisticMonthlyPassiveIncome: number;
  cumulativeIncomeInPeriod: number;
  cumulativeRvDividendsInPeriod: number;
  totalReturnPct: number;
  annualizedReturnPct: number;
}

export interface ProjectionTimelinePoint {
  month: number;
  label: string;
  basePortfolio: number;
  conservativePortfolio: number;
  optimisticPortfolio: number;
  baseMonthlyIncome: number;
  baseMonthlyDividends: number;
  conservativeMonthlyIncome: number;
  optimisticMonthlyIncome: number;
  investedCapital: number;
}

export interface ShortTermCashFlow {
  provisionedDividends: number;
  estimatedRemainingDividends12m: number;
  treasuryCoupons12m: number;
  totalProjectedDividends12m: number;
  maturing3m: number;
  maturing6m: number;
  maturing12m: number;
}

export interface ProjectionMilestones {
  crossoverMonths: number | null;
  goalMonths: number | null;
  nextWealthTarget: number | null;
  monthsToNextWealthTarget: number | null;
}

export interface ProjectionResult {
  currentTotalValue: number;
  currentRvValue: number;
  currentFixedValue: number;
  impliedRvDyAnnual: number;
  weightedRfNetAnnual: number;
  shortTermCashFlow: ShortTermCashFlow;
  horizons: {
    short: ProjectionSnapshot[];
    medium: ProjectionSnapshot[];
    long: ProjectionSnapshot[];
  };
  timelineShort: ProjectionTimelinePoint[];
  timelineMedium: ProjectionTimelinePoint[];
  timelineLong: ProjectionTimelinePoint[];
  monthlyTimeline240: ProjectionTimelinePoint[];
  milestones: ProjectionMilestones;
}

const WEALTH_TARGETS = [50000, 100000, 250000, 500000, 1000000, 2000000, 5000000, 10000000];
const TAX_FREE_FI_TYPES = new Set(['LCI', 'LCA', 'CRI', 'CRA']);

function parseIsoDayMs(iso: string | undefined): number | null {
  if (!iso || iso.startsWith('0001')) return null;
  const parts = iso.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function estimateAnnualGrossRate(
  indexer: string,
  rate: number,
  cdiAnnual: number,
  selicAnnual: number,
  ipcaAnnual: number
): number {
  const idx = (indexer || '').toUpperCase();
  if (idx === 'PREFIXADO' || idx === 'PRE') {
    return rate / 100;
  }
  if (idx === 'CDI' || idx === 'POS') {
    return (cdiAnnual / 100) * (rate / 100);
  }
  if (idx === 'SELIC') {
    if (rate > 1e-6 && rate < 5) {
      return (1 + selicAnnual / 100) * (1 + rate / 100) - 1;
    }
    return selicAnnual / 100;
  }
  if (idx === 'IPCA' || idx === 'IPCA+' || idx === 'HIBRIDO') {
    return (1 + ipcaAnnual / 100) * (1 + rate / 100) - 1;
  }
  return rate / 100;
}

function formatMonthLabel(month: number): string {
  if (month < 12) return `${month}m`;
  const years = month / 12;
  if (Number.isInteger(years)) {
    return years === 1 ? '1 ano' : `${years} anos`;
  }
  return `${years.toFixed(1)}a`;
}

function runScenarioSimulation(params: {
  scenario: ProjectionScenario;
  currentRvValue: number;
  currentFixedValue: number;
  rvDyAnnual: number;
  rvAppreciationRealAnnual: number;
  rfNetAnnual: number;
  ipcaAnnual: number;
  monthlyContribution: number;
  adjustContributionByInflation: boolean;
  reinvestDividends: boolean;
  showRealValues: boolean;
  monthlyGoal: number;
  nextWealthTarget: number | null;
  monthlyContributionsOverride?: Record<number, number>;
}) {
  const {
    scenario,
    currentRvValue,
    currentFixedValue,
    rvDyAnnual,
    rvAppreciationRealAnnual,
    rfNetAnnual,
    ipcaAnnual,
    monthlyContribution,
    adjustContributionByInflation,
    reinvestDividends,
    showRealValues,
    monthlyGoal,
    nextWealthTarget,
    monthlyContributionsOverride,
  } = params;

  const currentTotalValue = currentRvValue + currentFixedValue;
  const nominalRvAppBase = ((1 + ipcaAnnual / 100) * (1 + rvAppreciationRealAnnual / 100) - 1) * 100;

  let effectiveDy = rvDyAnnual;
  let effectiveApp = nominalRvAppBase;
  let effectiveRf = rfNetAnnual;

  if (scenario === 'conservative') {
    effectiveDy = rvDyAnnual * 0.85;
    effectiveApp = Math.max(0, nominalRvAppBase - 2.5);
    effectiveRf = Math.max(0, rfNetAnnual * 0.85);
  } else if (scenario === 'optimistic') {
    effectiveDy = rvDyAnnual * 1.15;
    effectiveApp = nominalRvAppBase + 2.5;
    effectiveRf = rfNetAnnual * 1.12;
  }

  const rvMonthlyDy = effectiveDy / 12 / 100;
  const rvMonthlyApp = Math.pow(1 + Math.max(-95, effectiveApp) / 100, 1 / 12) - 1;
  const rfMonthlyNet = Math.pow(1 + Math.max(-95, effectiveRf) / 100, 1 / 12) - 1;
  const monthlyIpca = Math.pow(1 + Math.max(-50, ipcaAnnual) / 100, 1 / 12) - 1;

  const rvWeight = currentTotalValue > 1e-6 ? currentRvValue / currentTotalValue : 0.5;
  const rfWeight = 1 - rvWeight;

  let rvBal = currentRvValue;
  let rfBal = currentFixedValue;
  let realInvestedTotal = currentTotalValue;
  let nominalContributions = 0;
  let nominalReinvested = 0;
  let nominalAppreciation = 0;
  let nominalCumulativeIncome = 0;
  let nominalCumulativeRvDividends = 0;

  let crossoverMonths: number | null = null;
  let goalMonths: number | null = null;
  let monthsToNextWealthTarget: number | null = null;

  const monthlyStates: {
    month: number;
    portfolio: number;
    investedCapital: number;
    contributionsTotal: number;
    reinvestedIncomeTotal: number;
    capitalAppreciationTotal: number;
    monthlyDividends: number;
    monthlyPassiveIncome: number;
    cumulativeIncomeInPeriod: number;
    cumulativeRvDividendsInPeriod: number;
    totalReturnPct: number;
    annualizedReturnPct: number;
  }[] = [];

  for (let m = 1; m <= 240; m++) {
    const yearIdx = Math.floor((m - 1) / 12);
    const hasOverride =
      monthlyContributionsOverride !== undefined &&
      Object.prototype.hasOwnProperty.call(monthlyContributionsOverride, m);
    const currContrib = hasOverride
      ? monthlyContributionsOverride[m]
      : adjustContributionByInflation
        ? monthlyContribution * Math.pow(1 + ipcaAnnual / 100, yearIdx)
        : monthlyContribution;
    const effectiveReinvest = reinvestDividends && !hasOverride;

    const inflFactor = Math.pow(1 + monthlyIpca, m);
    const deflate = showRealValues ? inflFactor : 1;

    const rvDiv = rvBal * rvMonthlyDy;
    const rvGain = rvBal * rvMonthlyApp;
    const rfGain = rfBal * rfMonthlyNet;
    const monthPassive = rvDiv + rfGain;

    rvBal += rvGain + (effectiveReinvest ? rvDiv : 0) + currContrib * rvWeight;
    rfBal += rfGain + currContrib * rfWeight;

    nominalContributions += currContrib;
    nominalReinvested += (effectiveReinvest ? rvDiv : 0) + rfGain;
    nominalAppreciation += rvGain;
    nominalCumulativeIncome += monthPassive;
    nominalCumulativeRvDividends += rvDiv;

    realInvestedTotal += currContrib / inflFactor;

    const rawPortfolio = rvBal + rfBal;
    const displayPortfolio = rawPortfolio / deflate;
    const displayInvested = showRealValues ? realInvestedTotal : currentTotalValue + nominalContributions;
    const displayMonthlyPassive = monthPassive / deflate;
    const displayMonthlyDiv = rvDiv / deflate;
    const displayContrib = (showRealValues ? realInvestedTotal - currentTotalValue : nominalContributions);
    const displayReinvested = nominalReinvested / deflate;
    const displayAppreciation = nominalAppreciation / deflate;
    const displayCumulativeIncome = nominalCumulativeIncome / deflate;
    const displayCumulativeRvDividends = nominalCumulativeRvDividends / deflate;

    const totalReturnPct = displayInvested > 1e-6
      ? ((displayPortfolio - displayInvested) / displayInvested) * 100
      : 0;
    const yearsElapsed = m / 12;
    const annualizedReturnPct = totalReturnPct > -99
      ? (Math.pow(1 + totalReturnPct / 100, 1 / yearsElapsed) - 1) * 100
      : 0;

    if (crossoverMonths === null && monthlyContribution > 1e-6 && monthPassive >= currContrib) {
      crossoverMonths = m;
    }
    if (goalMonths === null && monthlyGoal > 1e-6 && displayMonthlyPassive >= monthlyGoal) {
      goalMonths = m;
    }
    if (monthsToNextWealthTarget === null && nextWealthTarget !== null && displayPortfolio >= nextWealthTarget) {
      monthsToNextWealthTarget = m;
    }

    monthlyStates.push({
      month: m,
      portfolio: displayPortfolio,
      investedCapital: displayInvested,
      contributionsTotal: displayContrib,
      reinvestedIncomeTotal: displayReinvested,
      capitalAppreciationTotal: displayAppreciation,
      monthlyDividends: displayMonthlyDiv,
      monthlyPassiveIncome: displayMonthlyPassive,
      cumulativeIncomeInPeriod: displayCumulativeIncome,
      cumulativeRvDividendsInPeriod: displayCumulativeRvDividends,
      totalReturnPct,
      annualizedReturnPct,
    });
  }

  return {
    monthlyStates,
    crossoverMonths,
    goalMonths,
    monthsToNextWealthTarget,
  };
}

export function computePortfolioProjections(input: ProjectionEngineInput): ProjectionResult {
  const {
    positions = [],
    fiPositions = [],
    treasuryPositions = [],
    dividends = [],
    macroRates,
    assumptions,
    referenceDate,
    monthlyContributionsOverride,
  } = input;

  const refDate = referenceDate ?? new Date();
  const todayMs = Date.UTC(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const twelveMonthsAgoMs = Date.UTC(refDate.getFullYear() - 1, refDate.getMonth(), refDate.getDate());

  const currentRvValue = positions.reduce((s, p) => s + (p.current_value || 0), 0);
  const currentFiValue = fiPositions.reduce((s, p) => s + (p.net_value ?? 0), 0);
  const currentTdValue = treasuryPositions.reduce((s, p) => s + (p.net_value ?? 0), 0);
  const currentFixedValue = currentFiValue + currentTdValue;
  const currentTotalValue = currentRvValue + currentFixedValue;

  // 1. Forward 12m dividends using current share count
  const provisionedByTicker: Record<string, number> = {};
  const trailingPerShareByTicker: Record<string, number> = {};
  let provisionedDividendsTotal = 0;

  dividends.forEach(d => {
    if (d.is_accrued) return;
    const net = d.net_amount || d.gross_amount || 0;
    if (net <= 1e-6) return;

    const payMs = parseIsoDayMs(d.payment_date);
    if (payMs !== null && payMs > todayMs) {
      provisionedDividendsTotal += net;
      provisionedByTicker[d.ticker] = (provisionedByTicker[d.ticker] || 0) + net;
      return;
    }

    const refMs = payMs ?? parseIsoDayMs(d.cum_date);
    if (refMs !== null && refMs >= twelveMonthsAgoMs && refMs <= todayMs && (d.quantity ?? 0) > 1e-6) {
      const perShare = d.per_share_amount > 1e-6 ? d.per_share_amount : net / d.quantity;
      trailingPerShareByTicker[d.ticker] = (trailingPerShareByTicker[d.ticker] || 0) + perShare;
    }
  });

  let rvForward12m = 0;
  positions.forEach(p => {
    const posVal = p.current_value || 0;
    const trailingPerShare = trailingPerShareByTicker[p.ticker] || 0;
    const provisioned = provisionedByTicker[p.ticker] || 0;
    const stat12m = trailingPerShare > 1e-6
      ? trailingPerShare * (p.quantity || 0)
      : (p.dividend_yield && p.dividend_yield > 1e-6 ? posVal * (p.dividend_yield / 100) : 0);
    rvForward12m += Math.max(stat12m, provisioned);
  });

  let treasuryCoupons12m = 0;
  treasuryPositions.forEach(tp => {
    if (tp.has_coupons && (tp.net_value ?? 0) > 1e-6) {
      const couponAnnualPct = tp.contracted_rate > 1e-6 ? Math.min(tp.contracted_rate, 15) : 5.5;
      treasuryCoupons12m += tp.net_value * (couponAnnualPct / 100) * 0.85;
    }
  });

  const totalProjectedDividends12m = rvForward12m + treasuryCoupons12m;
  const estimatedRemainingDividends12m = Math.max(0, totalProjectedDividends12m - provisionedDividendsTotal - treasuryCoupons12m);

  // 2. Weighted RF net rate & maturity schedule
  let weightedRateSum = 0;
  let maturing3m = 0;
  let maturing6m = 0;
  let maturing12m = 0;

  fiPositions.forEach(p => {
    const val = p.net_value ?? 0;
    const indexer = p.asset?.indexer || p.asset?.debt_type || 'CDI';
    const grossAnnual = estimateAnnualGrossRate(
      indexer,
      p.asset?.rate ?? 0,
      assumptions.cdiAnnual,
      macroRates.selicAnnual,
      assumptions.ipcaAnnual
    );
    const assetType = (p.asset?.type || '').toUpperCase();
    const isTaxFree = TAX_FREE_FI_TYPES.has(assetType);
    const irFrac = isTaxFree ? 0 : (p.ir_rate && p.ir_rate > 1e-6 ? p.ir_rate / 100 : 0.15);
    const netAnnualPct = Math.max(0, grossAnnual * (1 - irFrac)) * 100;
    weightedRateSum += val * netAnnualPct;

    const hasMat = Boolean(p.asset?.maturity_date && !p.asset.maturity_date.startsWith('0001'));
    if (hasMat && typeof p.days_to_maturity === 'number' && p.days_to_maturity > 0) {
      if (p.days_to_maturity <= 90) maturing3m += val;
      if (p.days_to_maturity <= 180) maturing6m += val;
      if (p.days_to_maturity <= 365) maturing12m += val;
    }
  });

  treasuryPositions.forEach(p => {
    const val = p.net_value ?? 0;
    const grossAnnual = estimateAnnualGrossRate(
      p.treasury_type,
      p.contracted_rate ?? 0,
      assumptions.cdiAnnual,
      macroRates.selicAnnual,
      assumptions.ipcaAnnual
    );
    const netAnnualPct = Math.max(0, grossAnnual * 0.85 - 0.002) * 100;
    weightedRateSum += val * netAnnualPct;

    const hasMat = Boolean(p.maturity_date && !p.maturity_date.startsWith('0001'));
    if (hasMat && typeof p.days_to_maturity === 'number' && p.days_to_maturity > 0) {
      if (p.days_to_maturity <= 90) maturing3m += val;
      if (p.days_to_maturity <= 180) maturing6m += val;
      if (p.days_to_maturity <= 365) maturing12m += val;
    }
  });

  const impliedRvDyAnnual =
    assumptions.overrideRvDyAnnual !== undefined && assumptions.overrideRvDyAnnual !== null
      ? assumptions.overrideRvDyAnnual
      : (currentRvValue > 1e-6 ? Number(((rvForward12m / currentRvValue) * 100).toFixed(2)) : 0);

  const weightedRfNetAnnual = currentFixedValue > 1e-6
    ? Number((weightedRateSum / currentFixedValue).toFixed(2))
    : Number((assumptions.cdiAnnual * 0.85).toFixed(2));

  const nextWealthTarget = WEALTH_TARGETS.find(t => t > currentTotalValue + 1e-6) ?? null;

  const commonSimParams = {
    currentRvValue,
    currentFixedValue,
    rvDyAnnual: impliedRvDyAnnual,
    rvAppreciationRealAnnual: assumptions.rvAppreciationRealAnnual,
    rfNetAnnual: weightedRfNetAnnual,
    ipcaAnnual: assumptions.ipcaAnnual,
    monthlyContribution: assumptions.monthlyContribution,
    adjustContributionByInflation: assumptions.adjustContributionByInflation,
    reinvestDividends: assumptions.reinvestDividends,
    showRealValues: assumptions.showRealValues,
    monthlyGoal: assumptions.monthlyGoal ?? 0,
    nextWealthTarget,
    monthlyContributionsOverride,
  };

  const baseSim = runScenarioSimulation({ ...commonSimParams, scenario: 'base' });
  const consSim = runScenarioSimulation({ ...commonSimParams, scenario: 'conservative' });
  const optSim = runScenarioSimulation({ ...commonSimParams, scenario: 'optimistic' });

  const buildSnapshot = (m: number): ProjectionSnapshot => {
    const s = baseSim.monthlyStates[m - 1];
    const c = consSim.monthlyStates[m - 1];
    const o = optSim.monthlyStates[m - 1];
    return {
      months: m,
      label: formatMonthLabel(m),
      projectedPortfolio: s.portfolio,
      conservativePortfolio: c.portfolio,
      optimisticPortfolio: o.portfolio,
      initialCapital: currentTotalValue,
      contributionsTotal: s.contributionsTotal,
      reinvestedIncomeTotal: s.reinvestedIncomeTotal,
      capitalAppreciationTotal: s.capitalAppreciationTotal,
      projectedMonthlyDividends: s.monthlyDividends,
      projectedMonthlyPassiveIncome: s.monthlyPassiveIncome,
      conservativeMonthlyPassiveIncome: c.monthlyPassiveIncome,
      optimisticMonthlyPassiveIncome: o.monthlyPassiveIncome,
      cumulativeIncomeInPeriod: s.cumulativeIncomeInPeriod,
      cumulativeRvDividendsInPeriod: s.cumulativeRvDividendsInPeriod,
      totalReturnPct: s.totalReturnPct,
      annualizedReturnPct: s.annualizedReturnPct,
    };
  };

  const buildTimeline = (monthsList: number[]): ProjectionTimelinePoint[] => {
    return monthsList.map(m => {
      const b = baseSim.monthlyStates[m - 1];
      const c = consSim.monthlyStates[m - 1];
      const o = optSim.monthlyStates[m - 1];
      return {
        month: m,
        label: formatMonthLabel(m),
        basePortfolio: Number(b.portfolio.toFixed(2)),
        conservativePortfolio: Number(c.portfolio.toFixed(2)),
        optimisticPortfolio: Number(o.portfolio.toFixed(2)),
        baseMonthlyIncome: Number(b.monthlyPassiveIncome.toFixed(2)),
        baseMonthlyDividends: Number(b.monthlyDividends.toFixed(2)),
        conservativeMonthlyIncome: Number(c.monthlyPassiveIncome.toFixed(2)),
        optimisticMonthlyIncome: Number(o.monthlyPassiveIncome.toFixed(2)),
        investedCapital: Number(b.investedCapital.toFixed(2)),
      };
    });
  };

  return {
    currentTotalValue,
    currentRvValue,
    currentFixedValue,
    impliedRvDyAnnual,
    weightedRfNetAnnual,
    shortTermCashFlow: {
      provisionedDividends: provisionedDividendsTotal,
      estimatedRemainingDividends12m,
      treasuryCoupons12m,
      totalProjectedDividends12m,
      maturing3m,
      maturing6m,
      maturing12m,
    },
    horizons: {
      short: [3, 6, 12].map(buildSnapshot),
      medium: [24, 36, 60].map(buildSnapshot),
      long: [120, 180, 240].map(buildSnapshot),
    },
    timelineShort: buildTimeline([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
    timelineMedium: buildTimeline([6, 12, 18, 24, 30, 36, 42, 48, 54, 60]),
    timelineLong: buildTimeline([12, 24, 36, 48, 60, 84, 108, 120, 144, 168, 180, 204, 228, 240]),
    monthlyTimeline240: buildTimeline(Array.from({ length: 240 }, (_, i) => i + 1)),
    milestones: {
      crossoverMonths: baseSim.crossoverMonths,
      goalMonths: baseSim.goalMonths,
      nextWealthTarget,
      monthsToNextWealthTarget: baseSim.monthsToNextWealthTarget,
    },
  };
}
