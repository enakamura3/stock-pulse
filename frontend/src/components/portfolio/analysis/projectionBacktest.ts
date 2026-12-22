import {
  CalculatedDividend,
  FixedIncomePosition,
  PerformancePoint,
  Position,
  TreasuryPerfPoint,
  TreasuryPosition,
} from '../types';
import { inferMacroRatesFromPerformance, MacroRates } from '../helpers';
import { formatIsoDateBr } from './consolidatedPerformance';
import {
  computePortfolioProjections,
  ProjectionAssumptions,
  ProjectionResult,
  ProjectionSnapshot,
  ProjectionTimelinePoint,
} from './projections';

export type BacktestPreset = 'LIVE' | '1M' | '3M' | '6M' | '1Y' | 'CUSTOM';
export type BacktestContributionMode = 'planned' | 'actual';

export interface HistoricalPortfolioPoint {
  date: string;
  rvValue: number;
  fiValue: number;
  tdValue: number;
  totalValue: number;
  totalInvested: number;
}

export interface SnapshotRealizedComparison {
  targetDateIso: string;
  isElapsed: boolean;
  actualPortfolio: number | null;
  diffMoney: number | null;
  diffPct: number | null;
  withinScenarioCone: boolean | null;
  actualDividendsInPeriod: number | null;
  projectedRvDividendsInPeriod: number;
  dividendsDiffMoney: number | null;
  dividendsDiffPct: number | null;
  actualMonthlyDividendsAvg: number | null;
  liveRefPortfolio: number | null;
  liveRefPortfolioDiffMoney: number | null;
  liveRefPortfolioDiffPct: number | null;
  liveRefMonthlyIncome: number | null;
  liveRefMonthlyIncomeDiffMoney: number | null;
  liveRefMonthlyIncomeDiffPct: number | null;
  liveRefMonthsRemaining: number | null;
}

export interface BacktestTodaySummary {
  startDateIso: string;
  endDateIso: string;
  isClampedToInception: boolean;
  elapsedDays: number;
  startPortfolioValue: number;
  actualTodayValue: number;
  projectedTodayBase: number;
  projectedTodayConservative: number;
  projectedTodayOptimistic: number;
  diffMoney: number;
  diffPct: number;
  withinScenarioCone: boolean;
  actualNetContributions: number;
  plannedContributionsInPeriod: number;
  contributionsDiffMoney: number;
  actualDividendsReceived: number;
  projectedDividendsInPeriod: number;
  dividendsDiffMoney: number;
  dividendsDiffPct: number | null;
}

export interface BacktestTimelinePoint extends ProjectionTimelinePoint {
  actualPortfolio: number | null;
  actualMonthlyIncome: number | null;
}

export interface BacktestProjectionResult {
  projection: ProjectionResult;
  summaryToToday: BacktestTodaySummary;
  snapshotComparisons: Record<number, SnapshotRealizedComparison>;
  timelineShort: BacktestTimelinePoint[];
  timelineMedium: BacktestTimelinePoint[];
  timelineLong: BacktestTimelinePoint[];
}

export function addMonthsIso(isoDate: string, deltaMonths: number): string {
  const [y, m, d] = isoDate.split('T')[0].split('-').map(Number);
  const firstOfTarget = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const targetYear = firstOfTarget.getUTCFullYear();
  const targetMonth = firstOfTarget.getUTCMonth();
  const lastDayOfMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfMonth);
  const mm = String(targetMonth + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${targetYear}-${mm}-${dd}`;
}

export function resolvePresetCutoffIso(
  latestDateIso: string,
  preset: Exclude<BacktestPreset, 'LIVE'>,
  customDateIso?: string
): string {
  switch (preset) {
    case '1M':
      return addMonthsIso(latestDateIso, -1);
    case '3M':
      return addMonthsIso(latestDateIso, -3);
    case '6M':
      return addMonthsIso(latestDateIso, -6);
    case '1Y':
      return addMonthsIso(latestDateIso, -12);
    case 'CUSTOM':
      return customDateIso || latestDateIso;
  }
}

export function buildHistoricalPortfolioSeries(params: {
  rvPerf?: PerformancePoint[];
  fiPerf?: PerformancePoint[];
  tdPerf?: TreasuryPerfPoint[];
}): HistoricalPortfolioPoint[] {
  const { rvPerf = [], fiPerf = [], tdPerf = [] } = params;

  const rvMap = new Map<string, PerformancePoint>();
  const fiMap = new Map<string, PerformancePoint>();
  const tdMap = new Map<string, TreasuryPerfPoint>();
  const datesSet = new Set<string>();

  rvPerf.forEach((p) => {
    const key = p.date.split('T')[0];
    rvMap.set(key, p);
    datesSet.add(key);
  });
  fiPerf.forEach((p) => {
    const key = p.date.split('T')[0];
    fiMap.set(key, p);
    datesSet.add(key);
  });
  tdPerf.forEach((p) => {
    const key = p.date.split('T')[0];
    tdMap.set(key, p);
    datesSet.add(key);
  });

  const sortedDates = Array.from(datesSet).sort((a, b) => a.localeCompare(b));
  if (sortedDates.length === 0) return [];

  const result: HistoricalPortfolioPoint[] = [];
  let lastRv: PerformancePoint | null = null;
  let lastFi: PerformancePoint | null = null;
  let lastTd: TreasuryPerfPoint | null = null;

  sortedDates.forEach((date) => {
    if (rvMap.has(date)) lastRv = rvMap.get(date)!;
    if (fiMap.has(date)) lastFi = fiMap.get(date)!;
    if (tdMap.has(date)) lastTd = tdMap.get(date)!;

    const rvValue = lastRv?.value ?? 0;
    const fiValue = lastFi?.value ?? 0;
    const tdValue = lastTd?.value ?? 0;
    const totalInvested =
      (lastRv?.total_invested ?? 0) +
      (lastFi?.total_invested ?? 0) +
      (lastTd?.total_invested ?? 0);

    result.push({
      date,
      rvValue,
      fiValue,
      tdValue,
      totalValue: rvValue + fiValue + tdValue,
      totalInvested,
    });
  });

  return result;
}

function findPointAtOrBefore(
  history: HistoricalPortfolioPoint[],
  targetIso: string
): HistoricalPortfolioPoint {
  let chosen = history[0];
  for (let i = 0; i < history.length; i++) {
    if (history[i].date <= targetIso) {
      chosen = history[i];
    } else {
      break;
    }
  }
  return chosen;
}

function daysBetweenIso(startIso: string, endIso: string): number {
  return Math.round(
    (Date.parse(`${endIso}T00:00:00Z`) - Date.parse(`${startIso}T00:00:00Z`)) / 86400000
  );
}

function getDividendRefDateIso(d: CalculatedDividend): string {
  if (d.payment_date && !d.payment_date.startsWith('0001')) {
    return d.payment_date.split('T')[0];
  }
  if (d.cum_date && !d.cum_date.startsWith('0001')) {
    return d.cum_date.split('T')[0];
  }
  return '';
}

function sumDividendsInRange(
  dividends: CalculatedDividend[],
  afterExclusiveIso: string,
  upToInclusiveIso: string
): number {
  let total = 0;
  dividends.forEach((d) => {
    if (d.is_accrued) return;
    const amt = d.net_amount || d.gross_amount || 0;
    if (amt <= 1e-6) return;
    const refIso = getDividendRefDateIso(d);
    if (refIso !== '' && refIso > afterExclusiveIso && refIso <= upToInclusiveIso) {
      total += amt;
    }
  });
  return total;
}

function computeHistoricalRvDy(
  positions: Position[],
  dividends: CalculatedDividend[],
  startIso: string,
  rvValueAtT0: number
): number {
  if (rvValueAtT0 <= 1e-6) return 0;

  const oneYearBeforeT0 = addMonthsIso(startIso, -12);
  let trailing12mDivs = 0;
  dividends.forEach((d) => {
    if (d.is_accrued) return;
    const amt = d.net_amount || d.gross_amount || 0;
    if (amt <= 1e-6) return;
    const refIso = getDividendRefDateIso(d);
    if (refIso !== '' && refIso >= oneYearBeforeT0 && refIso <= startIso) {
      trailing12mDivs += amt;
    }
  });

  if (trailing12mDivs > 1e-6) {
    return Number(((trailing12mDivs / rvValueAtT0) * 100).toFixed(2));
  }

  let weightedDySum = 0;
  let totalWeight = 0;
  positions.forEach((p) => {
    const val = p.current_value || 0;
    const dy = p.dividend_yield || 0;
    if (val > 1e-6 && dy > 1e-6) {
      weightedDySum += val * dy;
      totalWeight += val;
    }
  });

  if (totalWeight > 1e-6) {
    return Number((weightedDySum / totalWeight).toFixed(2));
  }

  return 0;
}

function buildScaledFiAtT0(
  fiPositions: FixedIncomePosition[],
  fiValueAtT0: number,
  startIso: string
): FixedIncomePosition[] {
  if (fiValueAtT0 <= 1e-6) return [];

  const active = fiPositions.filter(
    (p) => !p.start_date || p.start_date.split('T')[0] <= startIso
  );
  const currentSum = active.reduce((s, p) => s + (p.net_value ?? 0), 0);

  if (currentSum > 1e-6) {
    const ratio = fiValueAtT0 / currentSum;
    return active.map((p) => ({
      ...p,
      net_value: (p.net_value ?? 0) * ratio,
      total_invested: p.total_invested * ratio,
    }));
  }

  return [
    {
      asset: {
        id: 'hist-fi',
        portfolio_id: 'hist',
        institution: 'Renda Fixa (Base Histórica)',
        type: 'CDB',
        debt_type: 'POS',
        indexer: 'CDI',
        rate: 100,
        maturity_date: '0001-01-01',
      },
      start_date: startIso,
      total_invested: fiValueAtT0,
      gross_value: fiValueAtT0,
      net_value: fiValueAtT0,
      net_return_percent: 0,
      days_to_maturity: 0,
      is_matured: false,
    },
  ];
}

function buildScaledTreasuryAtT0(
  treasuryPositions: TreasuryPosition[],
  tdValueAtT0: number,
  startIso: string
): TreasuryPosition[] {
  if (tdValueAtT0 <= 1e-6) return [];

  const active = treasuryPositions.filter(
    (p) => !p.start_date || p.start_date.split('T')[0] <= startIso
  );
  const currentSum = active.reduce((s, p) => s + (p.net_value ?? 0), 0);

  if (currentSum > 1e-6) {
    const ratio = tdValueAtT0 / currentSum;
    return active.map((p) => ({
      ...p,
      net_value: (p.net_value ?? 0) * ratio,
      total_invested: p.total_invested * ratio,
    }));
  }

  return [
    {
      transaction_id: 'hist-td',
      asset_id: 'hist-td',
      ticker: 'Tesouro Direto (Base Histórica)',
      treasury_type: 'SELIC',
      maturity_date: '0001-01-01',
      has_coupons: false,
      start_date: startIso,
      quantity: 1,
      unit_price: tdValueAtT0,
      contracted_rate: 0,
      total_invested: tdValueAtT0,
      gross_value: tdValueAtT0,
      net_value: tdValueAtT0,
      is_matured: false,
      days_to_maturity: 0,
      taxes_calculated: 0,
      b3_fee: 0,
      ir_tax: 0,
      iof_tax: 0,
    },
  ];
}

function interpolateTimelineMetric(
  timeline: ProjectionTimelinePoint[],
  startValue: number,
  exactMonths: number,
  key: 'basePortfolio' | 'conservativePortfolio' | 'optimisticPortfolio' | 'baseMonthlyIncome'
): number {
  const clampedMonths = Math.max(0, Math.min(240, exactMonths));
  const lowIdx = Math.floor(clampedMonths);
  const highIdx = Math.min(240, Math.ceil(clampedMonths));
  const frac = clampedMonths - lowIdx;

  const valAt = (idx: number) =>
    idx <= 0 ? startValue : timeline[idx - 1][key];

  const lowVal = valAt(lowIdx);
  const highVal = valAt(highIdx);
  return lowVal + (highVal - lowVal) * frac;
}

function sumSimulatedRvDividends(
  timeline: ProjectionTimelinePoint[],
  exactMonths: number
): number {
  const clamped = Math.max(0, Math.min(timeline.length, exactMonths));
  const fullMonths = Math.floor(clamped);
  const frac = clamped - fullMonths;
  let total = 0;
  for (let i = 0; i < fullMonths; i++) {
    total += timeline[i].baseMonthlyDividends;
  }
  if (frac > 1e-6 && fullMonths < timeline.length) {
    total += timeline[fullMonths].baseMonthlyDividends * frac;
  }
  return total;
}

export function runHistoricalProjectionBacktest(params: {
  history: HistoricalPortfolioPoint[];
  rvPerf?: PerformancePoint[];
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  dividends: CalculatedDividend[];
  fallbackMacroRates: MacroRates;
  assumptions: ProjectionAssumptions;
  targetStartIso: string;
  contributionMode: BacktestContributionMode;
  liveNominalProjection?: ProjectionResult;
}): BacktestProjectionResult | null {
  const {
    history,
    rvPerf = [],
    positions,
    fiPositions,
    treasuryPositions,
    dividends,
    fallbackMacroRates,
    assumptions,
    targetStartIso,
    contributionMode,
    liveNominalProjection,
  } = params;

  if (history.length === 0) return null;

  const latestPoint = history[history.length - 1];
  const isClampedToInception = targetStartIso < history[0].date;
  const startPoint = findPointAtOrBefore(history, targetStartIso);
  const startIso = startPoint.date;
  const elapsedDays = Math.max(0, daysBetweenIso(startIso, latestPoint.date));

  const rvPerfUpToT0 = rvPerf.filter((p) => p.date.split('T')[0] <= startIso);
  const macroAtT0 =
    rvPerfUpToT0.length >= 10
      ? inferMacroRatesFromPerformance(rvPerfUpToT0)
      : fallbackMacroRates;

  const impliedDyAtT0 = computeHistoricalRvDy(
    positions,
    dividends,
    startIso,
    startPoint.rvValue
  );

  const positionsAtT0: Position[] =
    startPoint.rvValue > 1e-6
      ? [
          {
            asset_id: 'hist-rv',
            ticker: 'CARTEIRA_RV',
            name: 'Renda Variável (Base Histórica)',
            type: 'STOCK_BR',
            currency: 'BRL',
            quantity: 1,
            average_price: startPoint.rvValue,
            total_cost: startPoint.rvValue,
            current_price: startPoint.rvValue,
            current_value: startPoint.rvValue,
            dividend_yield: impliedDyAtT0,
          },
        ]
      : [];

  const fiAtT0 = buildScaledFiAtT0(fiPositions, startPoint.fiValue, startIso);
  const tdAtT0 = buildScaledTreasuryAtT0(treasuryPositions, startPoint.tdValue, startIso);

  let monthlyContributionsOverride: Record<number, number> | undefined;
  if (contributionMode === 'actual') {
    monthlyContributionsOverride = {};
    for (let m = 1; m <= 240; m++) {
      const targetIso = addMonthsIso(startIso, m);
      if (targetIso > latestPoint.date) break;
      const prevIso = addMonthsIso(startIso, m - 1);
      const prevPt = findPointAtOrBefore(history, prevIso);
      const currPt = findPointAtOrBefore(history, targetIso);
      monthlyContributionsOverride[m] = currPt.totalInvested - prevPt.totalInvested;
    }
  }

  const provisionedDividendsAtT0 = dividends.filter((d) => {
    if (d.is_accrued) return false;
    const cumIso = d.cum_date && !d.cum_date.startsWith('0001') ? d.cum_date.split('T')[0] : '';
    const payIso = d.payment_date && !d.payment_date.startsWith('0001') ? d.payment_date.split('T')[0] : '';
    return cumIso !== '' && cumIso <= startIso && payIso !== '' && payIso > startIso;
  });

  const projection = computePortfolioProjections({
    positions: positionsAtT0,
    fiPositions: fiAtT0,
    treasuryPositions: tdAtT0,
    dividends: provisionedDividendsAtT0,
    macroRates: macroAtT0,
    assumptions: {
      ...assumptions,
      showRealValues: false,
    },
    referenceDate: new Date(Date.parse(`${startIso}T00:00:00Z`)),
    monthlyContributionsOverride,
  });

  const allSnapshots: ProjectionSnapshot[] = [
    ...projection.horizons.short,
    ...projection.horizons.medium,
    ...projection.horizons.long,
  ];
  const snapshotComparisons: Record<number, SnapshotRealizedComparison> = {};

  allSnapshots.forEach((snap) => {
    const targetDateIso = addMonthsIso(startIso, snap.months);
    const isElapsed =
      targetDateIso <= latestPoint.date ||
      (daysBetweenIso(latestPoint.date, targetDateIso) <= 3 && elapsedDays >= 27 * snap.months);

    if (!isElapsed) {
      const remainingDays = Math.max(0, daysBetweenIso(latestPoint.date, targetDateIso));
      const remainingMonths = remainingDays / 30.4375;
      const canCompareLive = Boolean(
        liveNominalProjection &&
        remainingMonths <= 240 &&
        liveNominalProjection.monthlyTimeline240.length > 0
      );

      let liveRefPortfolio: number | null = null;
      let liveRefPortfolioDiffMoney: number | null = null;
      let liveRefPortfolioDiffPct: number | null = null;
      let liveRefMonthlyIncome: number | null = null;
      let liveRefMonthlyIncomeDiffMoney: number | null = null;
      let liveRefMonthlyIncomeDiffPct: number | null = null;
      let liveRefMonthsRemaining: number | null = null;

      if (canCompareLive && liveNominalProjection) {
        liveRefPortfolio = interpolateTimelineMetric(
          liveNominalProjection.monthlyTimeline240,
          liveNominalProjection.currentTotalValue,
          remainingMonths,
          'basePortfolio'
        );
        liveRefMonthlyIncome = interpolateTimelineMetric(
          liveNominalProjection.monthlyTimeline240,
          liveNominalProjection.monthlyTimeline240[0].baseMonthlyIncome,
          remainingMonths,
          'baseMonthlyIncome'
        );
        liveRefPortfolioDiffMoney = liveRefPortfolio - snap.projectedPortfolio;
        liveRefPortfolioDiffPct =
          snap.projectedPortfolio > 1e-6
            ? (liveRefPortfolioDiffMoney / snap.projectedPortfolio) * 100
            : null;
        liveRefMonthlyIncomeDiffMoney = liveRefMonthlyIncome - snap.projectedMonthlyPassiveIncome;
        liveRefMonthlyIncomeDiffPct =
          snap.projectedMonthlyPassiveIncome > 1e-6
            ? (liveRefMonthlyIncomeDiffMoney / snap.projectedMonthlyPassiveIncome) * 100
            : null;
        liveRefMonthsRemaining = Math.max(1, Math.round(remainingMonths));
      }

      snapshotComparisons[snap.months] = {
        targetDateIso,
        isElapsed: false,
        actualPortfolio: null,
        diffMoney: null,
        diffPct: null,
        withinScenarioCone: null,
        actualDividendsInPeriod: null,
        projectedRvDividendsInPeriod: snap.cumulativeRvDividendsInPeriod,
        dividendsDiffMoney: null,
        dividendsDiffPct: null,
        actualMonthlyDividendsAvg: null,
        liveRefPortfolio,
        liveRefPortfolioDiffMoney,
        liveRefPortfolioDiffPct,
        liveRefMonthlyIncome,
        liveRefMonthlyIncomeDiffMoney,
        liveRefMonthlyIncomeDiffPct,
        liveRefMonthsRemaining,
      };
      return;
    }

    const actualPt =
      targetDateIso <= latestPoint.date
        ? findPointAtOrBefore(history, targetDateIso)
        : latestPoint;
    const actualPortfolio = actualPt.totalValue;
    const diffMoney = actualPortfolio - snap.projectedPortfolio;
    const diffPct =
      snap.projectedPortfolio > 1e-6 ? (diffMoney / snap.projectedPortfolio) * 100 : 0;
    const withinScenarioCone =
      actualPortfolio >= snap.conservativePortfolio - 1e-6 &&
      actualPortfolio <= snap.optimisticPortfolio + 1e-6;
    const actualDividendsInPeriod = sumDividendsInRange(dividends, startIso, actualPt.date);
    const projectedRvDividendsInPeriod = snap.cumulativeRvDividendsInPeriod;
    const dividendsDiffMoney = actualDividendsInPeriod - projectedRvDividendsInPeriod;
    const dividendsDiffPct =
      projectedRvDividendsInPeriod > 1e-6
        ? (dividendsDiffMoney / projectedRvDividendsInPeriod) * 100
        : null;
    const actualMonthlyDividendsAvg = actualDividendsInPeriod / snap.months;

    snapshotComparisons[snap.months] = {
      targetDateIso,
      isElapsed: true,
      actualPortfolio,
      diffMoney,
      diffPct,
      withinScenarioCone,
      actualDividendsInPeriod,
      projectedRvDividendsInPeriod,
      dividendsDiffMoney,
      dividendsDiffPct,
      actualMonthlyDividendsAvg,
      liveRefPortfolio: null,
      liveRefPortfolioDiffMoney: null,
      liveRefPortfolioDiffPct: null,
      liveRefMonthlyIncome: null,
      liveRefMonthlyIncomeDiffMoney: null,
      liveRefMonthlyIncomeDiffPct: null,
      liveRefMonthsRemaining: null,
    };
  });

  const exactMonths = elapsedDays / 30.4375;
  const projectedTodayBase = interpolateTimelineMetric(
    projection.monthlyTimeline240,
    startPoint.totalValue,
    exactMonths,
    'basePortfolio'
  );
  const projectedTodayConservative = interpolateTimelineMetric(
    projection.monthlyTimeline240,
    startPoint.totalValue,
    exactMonths,
    'conservativePortfolio'
  );
  const projectedTodayOptimistic = interpolateTimelineMetric(
    projection.monthlyTimeline240,
    startPoint.totalValue,
    exactMonths,
    'optimisticPortfolio'
  );

  const actualTodayValue = latestPoint.totalValue;
  const diffMoney = actualTodayValue - projectedTodayBase;
  const diffPct = projectedTodayBase > 1e-6 ? (diffMoney / projectedTodayBase) * 100 : 0;
  const withinScenarioCone =
    actualTodayValue >= projectedTodayConservative - 1e-6 &&
    actualTodayValue <= projectedTodayOptimistic + 1e-6;

  const projectedDividendsInPeriod = sumSimulatedRvDividends(
    projection.monthlyTimeline240,
    exactMonths
  );
  const actualNetContributions = latestPoint.totalInvested - startPoint.totalInvested;
  const plannedContributionsInPeriod =
    assumptions.monthlyContribution * Math.floor(elapsedDays / 30.4375);
  const contributionsDiffMoney = actualNetContributions - plannedContributionsInPeriod;
  const actualDividendsReceived = sumDividendsInRange(dividends, startIso, latestPoint.date);
  const dividendsDiffMoney = actualDividendsReceived - projectedDividendsInPeriod;
  const dividendsDiffPct =
    projectedDividendsInPeriod > 1e-6
      ? (dividendsDiffMoney / projectedDividendsInPeriod) * 100
      : null;

  const summaryToToday: BacktestTodaySummary = {
    startDateIso: startIso,
    endDateIso: latestPoint.date,
    isClampedToInception,
    elapsedDays,
    startPortfolioValue: startPoint.totalValue,
    actualTodayValue,
    projectedTodayBase,
    projectedTodayConservative,
    projectedTodayOptimistic,
    diffMoney,
    diffPct,
    withinScenarioCone,
    actualNetContributions,
    plannedContributionsInPeriod,
    contributionsDiffMoney,
    actualDividendsReceived,
    projectedDividendsInPeriod,
    dividendsDiffMoney,
    dividendsDiffPct,
  };

  const enrichTimeline = (timeline: ProjectionTimelinePoint[]): BacktestTimelinePoint[] => {
    const startNode: BacktestTimelinePoint = {
      month: 0,
      label: formatIsoDateBr(startIso),
      basePortfolio: Number(startPoint.totalValue.toFixed(2)),
      conservativePortfolio: Number(startPoint.totalValue.toFixed(2)),
      optimisticPortfolio: Number(startPoint.totalValue.toFixed(2)),
      baseMonthlyIncome: 0,
      baseMonthlyDividends: 0,
      conservativeMonthlyIncome: 0,
      optimisticMonthlyIncome: 0,
      investedCapital: Number(startPoint.totalValue.toFixed(2)),
      actualPortfolio: Number(startPoint.totalValue.toFixed(2)),
      actualMonthlyIncome: null,
    };

    const enrichedPoints = timeline.map((pt) => {
      const targetIso = addMonthsIso(startIso, pt.month);
      const isElapsed =
        targetIso <= latestPoint.date ||
        (daysBetweenIso(latestPoint.date, targetIso) <= 3 && elapsedDays >= 27 * pt.month);

      if (!isElapsed) {
        return {
          ...pt,
          actualPortfolio: null,
          actualMonthlyIncome: null,
        };
      }

      const actualPt =
        targetIso <= latestPoint.date
          ? findPointAtOrBefore(history, targetIso)
          : latestPoint;
      const prevWindowIso = addMonthsIso(startIso, pt.month - 1);
      const monthDivs = sumDividendsInRange(dividends, prevWindowIso, actualPt.date);

      return {
        ...pt,
        actualPortfolio: Number(actualPt.totalValue.toFixed(2)),
        actualMonthlyIncome: Number(monthDivs.toFixed(2)),
      };
    });

    return [startNode, ...enrichedPoints];
  };

  return {
    projection,
    summaryToToday,
    snapshotComparisons,
    timelineShort: enrichTimeline(projection.timelineShort),
    timelineMedium: enrichTimeline(projection.timelineMedium),
    timelineLong: enrichTimeline(projection.timelineLong),
  };
}
