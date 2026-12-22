import {
  FixedIncomePosition,
  PerformancePoint,
  Position,
  TreasuryPosition,
} from '../types';
import {
  BENCHMARK_COLORS,
  isExposicaoGlobal,
  isFII,
  MONTHS_LABEL,
} from './constants';
import { formatIsoDateBr } from './consolidatedPerformance';
import { BenchmarkPoint } from './types';

export type BenchmarkKey = 'cdi' | 'ipca' | 'ipcaPlus' | 'ifix' | 'ibov' | 'sp500' | 'mix';
export type MixBucketKey = 'cdi' | 'ibov' | 'ifix' | 'sp500';

export interface PortfolioMixWeights {
  cdi: number;
  ibov: number;
  ifix: number;
  sp500: number;
  hasWeights: boolean;
  summary: string;
}

export interface BenchmarkSeriesResult {
  fullSeries: BenchmarkPoint[];
  displaySeries: BenchmarkPoint[];
  availableBenchmarks: Record<BenchmarkKey, boolean>;
  spanDays: number;
}

export interface BenchmarkScorecardRow {
  key: 'portfolio' | BenchmarkKey;
  name: string;
  color: string;
  cumulativeReturnPct: number;
  annualizedReturnPct: number | null;
  alphaVsPortfolioPp: number | null;
  annualizedVolPct: number | null;
  maxDrawdownPct: number;
  winRatePct: number | null;
  winsCount: number;
  totalMonths: number;
}

export interface MonthlyComparisonPoint {
  monthKey: string;
  label: string;
  portfolio: number;
  benchmark: number;
  beat: boolean;
}

export interface MonthlyComparisonResult {
  points: MonthlyComparisonPoint[];
  wins: number;
  total: number;
  winRatePct: number | null;
}

export interface AlphaPoint {
  date: string;
  label: string;
  fullDate: string;
  alpha: number;
  alphaPos: number;
  alphaNeg: number;
  portfolio: number;
  benchmark: number;
}

export interface DrawdownPoint {
  date: string;
  label: string;
  fullDate: string;
  portfolioDD: number;
  benchmarkDD: number;
}

export const BENCHMARK_META: Record<BenchmarkKey, { name: string; color: string; dash: string }> = {
  cdi: { name: 'CDI', color: BENCHMARK_COLORS.cdi, dash: '6 3' },
  ipca: { name: 'IPCA', color: BENCHMARK_COLORS.ipca, dash: '4 4' },
  ipcaPlus: { name: 'IPCA + 6%', color: BENCHMARK_COLORS.ipcaPlus, dash: '3 3' },
  ifix: { name: 'IFIX', color: BENCHMARK_COLORS.ifix, dash: '8 4' },
  ibov: { name: 'Ibovespa', color: BENCHMARK_COLORS.ibov, dash: '5 5' },
  sp500: { name: 'S&P 500', color: BENCHMARK_COLORS.sp500, dash: '3 6' },
  mix: { name: 'Mix da Carteira', color: BENCHMARK_COLORS.mix, dash: '7 3' },
};

const EPS = 1e-6;
const DAY_MS = 86400000;

export function computePortfolioMixWeights(
  positions: Position[] = [],
  fiPositions: FixedIncomePosition[] = [],
  treasuryPositions: TreasuryPosition[] = []
): PortfolioMixWeights {
  let cdiVal = 0;
  let ibovVal = 0;
  let ifixVal = 0;
  let sp500Val = 0;

  positions.forEach(p => {
    const val = Math.max(0, p.current_value || 0);
    if (isFII(p.type)) {
      ifixVal += val;
    } else if (isExposicaoGlobal(p.type) || p.type === 'CRYPTO' || (p.currency || '').toUpperCase() === 'USD') {
      sp500Val += val;
    } else {
      ibovVal += val;
    }
  });

  fiPositions.forEach(p => {
    cdiVal += Math.max(0, p.net_value ?? 0);
  });

  treasuryPositions.forEach(p => {
    cdiVal += Math.max(0, p.net_value ?? 0);
  });

  const total = cdiVal + ibovVal + ifixVal + sp500Val;
  if (total <= EPS) {
    return { cdi: 0, ibov: 0, ifix: 0, sp500: 0, hasWeights: false, summary: '' };
  }

  const cdi = cdiVal / total;
  const ibov = ibovVal / total;
  const ifix = ifixVal / total;
  const sp500 = sp500Val / total;

  const parts: string[] = [];
  if (cdi > 0.005) parts.push(`${Math.round(cdi * 100)}% CDI`);
  if (ibov > 0.005) parts.push(`${Math.round(ibov * 100)}% IBOV`);
  if (ifix > 0.005) parts.push(`${Math.round(ifix * 100)}% IFIX`);
  if (sp500 > 0.005) parts.push(`${Math.round(sp500 * 100)}% S&P 500`);

  return {
    cdi,
    ibov,
    ifix,
    sp500,
    hasWeights: true,
    summary: parts.join(' · '),
  };
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function deflatePct(nominalPct: number, ipcaPct: number): number {
  const ipcaFactor = 1 + ipcaPct / 100;
  if (Math.abs(ipcaFactor) < EPS) return nominalPct;
  return round2(((1 + nominalPct / 100) / ipcaFactor - 1) * 100);
}

function formatAxisLabel(isoDate: string, isShortSpan: boolean): string {
  const [y, m, d] = isoDate.split('-');
  const monthIdx = Number(m) - 1;
  const monthShort = MONTHS_LABEL[monthIdx]?.toLowerCase() ?? m;
  return isShortSpan ? `${d}/${monthShort}` : `${monthShort}/${y.slice(-2)}`;
}

export function buildBenchmarkSeries(
  performanceData: PerformancePoint[],
  options: {
    showReal: boolean;
    ipcaSpreadAnnual: number;
    mixWeights: PortfolioMixWeights;
  }
): BenchmarkSeriesResult {
  const emptyAvail: Record<BenchmarkKey, boolean> = {
    cdi: false,
    ipca: false,
    ipcaPlus: false,
    ifix: false,
    ibov: false,
    sp500: false,
    mix: false,
  };

  if (!performanceData || performanceData.length === 0) {
    return { fullSeries: [], displaySeries: [], availableBenchmarks: emptyAvail, spanDays: 0 };
  }

  const { showReal, ipcaSpreadAnnual, mixWeights } = options;
  const firstIso = performanceData[0].date.split('T')[0];
  const lastIso = performanceData[performanceData.length - 1].date.split('T')[0];
  const firstMs = Date.parse(firstIso);
  const lastMs = Date.parse(lastIso);
  const spanDays = Number.isFinite(firstMs) && Number.isFinite(lastMs)
    ? Math.max(0, (lastMs - firstMs) / DAY_MS)
    : 0;
  const isShortSpan = spanDays <= 185;

  const hasNonZero = (getter: (p: PerformancePoint) => number | undefined): boolean =>
    performanceData.some(p => Math.abs(getter(p) ?? 0) > EPS);

  const availCdi = hasNonZero(p => p.cdi_return_pct);
  const availIpca = hasNonZero(p => p.ipca_return_pct);
  const availIfix = hasNonZero(p => p.ifix_return_pct);
  const availIbov = hasNonZero(p => p.ibov_return_pct);
  const availSp500 = hasNonZero(p => p.sp500_return_pct);

  const bucketAvail: Record<MixBucketKey, boolean> = {
    cdi: availCdi,
    ibov: availIbov,
    ifix: availIfix,
    sp500: availSp500,
  };

  const activeMixWeightSum = (['cdi', 'ibov', 'ifix', 'sp500'] as MixBucketKey[])
    .reduce((sum, key) => sum + (bucketAvail[key] ? mixWeights[key] : 0), 0);

  const availMix = mixWeights.hasWeights && activeMixWeightSum > EPS;
  const availIpcaPlus = spanDays > 0;

  let cumMixFactor = 1;
  let prevPoint: PerformancePoint | null = null;

  const stepReturn = (currPct: number | undefined, prevPct: number | undefined): number => {
    const prevF = 1 + (prevPct ?? 0) / 100;
    const currF = 1 + (currPct ?? 0) / 100;
    return Math.abs(prevF) > EPS ? currF / prevF - 1 : 0;
  };

  const fullSeries: BenchmarkPoint[] = performanceData.map((pt, idx) => {
    const iso = pt.date.split('T')[0];
    const currMs = Date.parse(iso);
    const daysElapsed = Number.isFinite(currMs) && Number.isFinite(firstMs)
      ? Math.max(0, (currMs - firstMs) / DAY_MS)
      : 0;

    const portfolioNom = pt.return_pct ?? 0;
    const cdiNom = pt.cdi_return_pct ?? 0;
    const ipcaNom = pt.ipca_return_pct ?? 0;
    const ifixNom = pt.ifix_return_pct ?? 0;
    const ibovNom = pt.ibov_return_pct ?? 0;
    const sp500Nom = pt.sp500_return_pct ?? 0;

    const spreadFactor = Math.pow(1 + ipcaSpreadAnnual / 100, daysElapsed / 365.25);
    const ipcaPlusNom = ((1 + ipcaNom / 100) * spreadFactor - 1) * 100;

    if (idx > 0 && prevPoint && availMix) {
      const dailyMixRet =
        (bucketAvail.cdi ? (mixWeights.cdi / activeMixWeightSum) * stepReturn(pt.cdi_return_pct, prevPoint.cdi_return_pct) : 0) +
        (bucketAvail.ibov ? (mixWeights.ibov / activeMixWeightSum) * stepReturn(pt.ibov_return_pct, prevPoint.ibov_return_pct) : 0) +
        (bucketAvail.ifix ? (mixWeights.ifix / activeMixWeightSum) * stepReturn(pt.ifix_return_pct, prevPoint.ifix_return_pct) : 0) +
        (bucketAvail.sp500 ? (mixWeights.sp500 / activeMixWeightSum) * stepReturn(pt.sp500_return_pct, prevPoint.sp500_return_pct) : 0);
      cumMixFactor *= 1 + dailyMixRet;
    }
    prevPoint = pt;
    const mixNom = (cumMixFactor - 1) * 100;

    return {
      date: iso,
      label: formatAxisLabel(iso, isShortSpan),
      fullDate: formatIsoDateBr(iso),
      portfolio: showReal ? deflatePct(portfolioNom, ipcaNom) : round2(portfolioNom),
      cdi: showReal ? deflatePct(cdiNom, ipcaNom) : round2(cdiNom),
      ipca: round2(ipcaNom),
      ipcaPlus: showReal ? deflatePct(ipcaPlusNom, ipcaNom) : round2(ipcaPlusNom),
      ifix: showReal ? deflatePct(ifixNom, ipcaNom) : round2(ifixNom),
      ibov: showReal ? deflatePct(ibovNom, ipcaNom) : round2(ibovNom),
      sp500: showReal ? deflatePct(sp500Nom, ipcaNom) : round2(sp500Nom),
      mix: showReal ? deflatePct(mixNom, ipcaNom) : round2(mixNom),
    };
  });

  const step = Math.max(1, Math.floor(fullSeries.length / 75));
  const displaySeries = fullSeries.filter((_, i) => i === 0 || i === fullSeries.length - 1 || i % step === 0);

  return {
    fullSeries,
    displaySeries,
    availableBenchmarks: {
      cdi: availCdi,
      ipca: availIpca,
      ipcaPlus: availIpcaPlus,
      ifix: availIfix,
      ibov: availIbov,
      sp500: availSp500,
      mix: availMix,
    },
    spanDays,
  };
}

function getSeriesMetricValue(pt: BenchmarkPoint, key: 'portfolio' | BenchmarkKey): number {
  return pt[key];
}

function computeSeriesRiskStats(
  fullSeries: BenchmarkPoint[],
  key: 'portfolio' | BenchmarkKey,
  spanDays: number
): {
  cumulativeReturnPct: number;
  annualizedReturnPct: number | null;
  annualizedVolPct: number | null;
  maxDrawdownPct: number;
} {
  const last = fullSeries[fullSeries.length - 1];
  const cumulativeReturnPct = getSeriesMetricValue(last, key);

  let annualizedReturnPct: number | null = null;
  const endFactor = 1 + cumulativeReturnPct / 100;
  if (spanDays >= 30 && endFactor > EPS) {
    annualizedReturnPct = round2((Math.pow(endFactor, 365.25 / spanDays) - 1) * 100);
  }

  const dailyReturns: number[] = [];
  let peak = 1 + getSeriesMetricValue(fullSeries[0], key) / 100;
  let maxDD = 0;

  for (let i = 0; i < fullSeries.length; i++) {
    const val = 1 + getSeriesMetricValue(fullSeries[i], key) / 100;
    if (val > peak) peak = val;
    if (peak > EPS) {
      const dd = ((val - peak) / peak) * 100;
      if (dd < maxDD) maxDD = dd;
    }

    if (i > 0) {
      const prevVal = 1 + getSeriesMetricValue(fullSeries[i - 1], key) / 100;
      if (prevVal > EPS) {
        dailyReturns.push(val / prevVal - 1);
      }
    }
  }

  let annualizedVolPct: number | null = null;
  if (dailyReturns.length >= 5) {
    const mean = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
    const variance = dailyReturns.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (dailyReturns.length - 1);
    annualizedVolPct = round2(Math.sqrt(variance) * Math.sqrt(252) * 100);
  }

  return {
    cumulativeReturnPct: round2(cumulativeReturnPct),
    annualizedReturnPct,
    annualizedVolPct,
    maxDrawdownPct: round2(maxDD),
  };
}

export function computeMonthlyComparison(
  fullSeries: BenchmarkPoint[],
  benchmarkKey: BenchmarkKey
): MonthlyComparisonResult {
  if (fullSeries.length < 2) {
    return { points: [], wins: 0, total: 0, winRatePct: null };
  }

  const monthOrder: string[] = [];
  const monthBounds = new Map<string, { last: BenchmarkPoint }>();

  fullSeries.forEach(pt => {
    const monthKey = pt.date.slice(0, 7);
    if (!monthBounds.has(monthKey)) {
      monthOrder.push(monthKey);
    }
    monthBounds.set(monthKey, { last: pt });
  });

  const points: MonthlyComparisonPoint[] = [];
  let prevPortFactor = 1 + fullSeries[0].portfolio / 100;
  let prevBenchFactor = 1 + fullSeries[0][benchmarkKey] / 100;
  let wins = 0;

  monthOrder.forEach(monthKey => {
    const { last } = monthBounds.get(monthKey)!;
    const currPortFactor = 1 + last.portfolio / 100;
    const currBenchFactor = 1 + last[benchmarkKey] / 100;

    const portRet = Math.abs(prevPortFactor) > EPS ? (currPortFactor / prevPortFactor - 1) * 100 : 0;
    const benchRet = Math.abs(prevBenchFactor) > EPS ? (currBenchFactor / prevBenchFactor - 1) * 100 : 0;

    prevPortFactor = currPortFactor;
    prevBenchFactor = currBenchFactor;

    const [y, m] = monthKey.split('-');
    const monthName = MONTHS_LABEL[Number(m) - 1] ?? m;
    const beat = portRet >= benchRet - EPS;
    if (beat) wins++;

    points.push({
      monthKey,
      label: `${monthName}/${y.slice(-2)}`,
      portfolio: round2(portRet),
      benchmark: round2(benchRet),
      beat,
    });
  });

  const total = points.length;
  return {
    points,
    wins,
    total,
    winRatePct: total > 0 ? round2((wins / total) * 100) : null,
  };
}

export function computeBenchmarkScorecard(
  fullSeries: BenchmarkPoint[],
  availableBenchmarks: Record<BenchmarkKey, boolean>,
  keys: BenchmarkKey[],
  spanDays: number,
  ipcaSpreadAnnual: number
): BenchmarkScorecardRow[] {
  if (fullSeries.length === 0) return [];

  const portStats = computeSeriesRiskStats(fullSeries, 'portfolio', spanDays);
  const rows: BenchmarkScorecardRow[] = [
    {
      key: 'portfolio',
      name: 'Carteira',
      color: BENCHMARK_COLORS.portfolio,
      ...portStats,
      alphaVsPortfolioPp: null,
      winRatePct: null,
      winsCount: 0,
      totalMonths: 0,
    },
  ];

  keys.forEach(key => {
    if (!availableBenchmarks[key]) return;
    const stats = computeSeriesRiskStats(fullSeries, key, spanDays);
    const monthly = computeMonthlyComparison(fullSeries, key);
    const name = key === 'ipcaPlus' ? `IPCA + ${ipcaSpreadAnnual}%` : BENCHMARK_META[key].name;

    rows.push({
      key,
      name,
      color: BENCHMARK_META[key].color,
      ...stats,
      alphaVsPortfolioPp: round2(portStats.cumulativeReturnPct - stats.cumulativeReturnPct),
      winRatePct: monthly.winRatePct,
      winsCount: monthly.wins,
      totalMonths: monthly.total,
    });
  });

  return rows;
}

export function computeAlphaSeries(
  displaySeries: BenchmarkPoint[],
  benchmarkKey: BenchmarkKey
): AlphaPoint[] {
  return displaySeries.map(pt => {
    const bench = pt[benchmarkKey];
    const alpha = round2(pt.portfolio - bench);
    return {
      date: pt.date,
      label: pt.label,
      fullDate: pt.fullDate,
      alpha,
      alphaPos: alpha > 0 ? alpha : 0,
      alphaNeg: alpha < 0 ? alpha : 0,
      portfolio: pt.portfolio,
      benchmark: bench,
    };
  });
}

export function computeDrawdownSeries(
  fullSeries: BenchmarkPoint[],
  benchmarkKey: BenchmarkKey
): DrawdownPoint[] {
  if (fullSeries.length === 0) return [];

  let peakP = 1 + fullSeries[0].portfolio / 100;
  let peakB = 1 + fullSeries[0][benchmarkKey] / 100;
  let worstIdx = 0;
  let worstDD = 0;

  const raw: DrawdownPoint[] = fullSeries.map((pt, idx) => {
    const valP = 1 + pt.portfolio / 100;
    const valB = 1 + pt[benchmarkKey] / 100;
    if (valP > peakP) peakP = valP;
    if (valB > peakB) peakB = valB;

    const portfolioDD = peakP > EPS ? round2(((valP - peakP) / peakP) * 100) : 0;
    const benchmarkDD = peakB > EPS ? round2(((valB - peakB) / peakB) * 100) : 0;

    if (portfolioDD < worstDD) {
      worstDD = portfolioDD;
      worstIdx = idx;
    }

    return {
      date: pt.date,
      label: pt.label,
      fullDate: pt.fullDate,
      portfolioDD,
      benchmarkDD,
    };
  });

  const step = Math.max(1, Math.floor(raw.length / 75));
  return raw.filter((_, i) => i === 0 || i === raw.length - 1 || i === worstIdx || i % step === 0);
}
