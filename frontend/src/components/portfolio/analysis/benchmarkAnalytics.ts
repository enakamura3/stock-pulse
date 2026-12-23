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

export type BenchmarkKey = 'cdi' | 'ipca' | 'ipcaPlus' | 'ifix' | 'ibov' | 'idiv' | 'sp500' | 'usd' | 'mix';
export type MixBucketKey = 'cdi' | 'ibov' | 'ifix' | 'sp500';
export type RollingWindowMonths = 3 | 6 | 12;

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
  usingSp500Tr: boolean;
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
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  betaVsBenchmark: number | null;
  correlation: number | null;
  upCapturePct: number | null;
  downCapturePct: number | null;
}

export interface RiskReturnPoint {
  key: 'portfolio' | BenchmarkKey;
  name: string;
  color: string;
  volatilityPct: number;
  returnPct: number;
  returnIsAnnualized: boolean;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdownPct: number;
  isPortfolio: boolean;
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

export interface MonthlyHeatmapYearRow {
  year: string;
  months: Array<{ portfolio: number; benchmark: number; beat: boolean } | null>;
  yearPortfolio: number;
  yearBenchmark: number;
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
  idiv: { name: 'IDIV', color: BENCHMARK_COLORS.idiv, dash: '6 4' },
  sp500: { name: 'S&P 500', color: BENCHMARK_COLORS.sp500, dash: '3 6' },
  usd: { name: 'Dólar', color: BENCHMARK_COLORS.usd, dash: '4 3' },
  mix: { name: 'Mix da Carteira', color: BENCHMARK_COLORS.mix, dash: '7 3' },
};

const EPS = 1e-6;
const DAY_MS = 86400000;
const NON_MARKET_RISK_KEYS = new Set<BenchmarkKey>(['cdi', 'ipca', 'ipcaPlus']);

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
    preferSp500TotalReturn?: boolean;
  }
): BenchmarkSeriesResult {
  const emptyAvail: Record<BenchmarkKey, boolean> = {
    cdi: false,
    ipca: false,
    ipcaPlus: false,
    ifix: false,
    ibov: false,
    idiv: false,
    sp500: false,
    usd: false,
    mix: false,
  };

  if (!performanceData || performanceData.length === 0) {
    return {
      fullSeries: [],
      displaySeries: [],
      availableBenchmarks: emptyAvail,
      spanDays: 0,
      usingSp500Tr: false,
    };
  }

  const { showReal, ipcaSpreadAnnual, mixWeights, preferSp500TotalReturn = false } = options;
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

  const availSp500Tr = hasNonZero(p => p.sp500_tr_return_pct);
  const usingSp500Tr = preferSp500TotalReturn && availSp500Tr;
  const getSp500Pct = (p: PerformancePoint) => (usingSp500Tr ? p.sp500_tr_return_pct : p.sp500_return_pct);

  const availCdi = hasNonZero(p => p.cdi_return_pct);
  const availIpca = hasNonZero(p => p.ipca_return_pct);
  const availIfix = hasNonZero(p => p.ifix_return_pct);
  const availIbov = hasNonZero(p => p.ibov_return_pct);
  const availIdiv = hasNonZero(p => p.idiv_return_pct);
  const availSp500 = hasNonZero(getSp500Pct);
  const availUsd = hasNonZero(p => p.usd_return_pct);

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
    const idivNom = pt.idiv_return_pct ?? 0;
    const sp500Nom = getSp500Pct(pt) ?? 0;
    const usdNom = pt.usd_return_pct ?? 0;

    const spreadFactor = Math.pow(1 + ipcaSpreadAnnual / 100, daysElapsed / 365.25);
    const ipcaPlusNom = ((1 + ipcaNom / 100) * spreadFactor - 1) * 100;

    if (idx > 0 && prevPoint && availMix) {
      const dailyMixRet =
        (bucketAvail.cdi ? (mixWeights.cdi / activeMixWeightSum) * stepReturn(pt.cdi_return_pct, prevPoint.cdi_return_pct) : 0) +
        (bucketAvail.ibov ? (mixWeights.ibov / activeMixWeightSum) * stepReturn(pt.ibov_return_pct, prevPoint.ibov_return_pct) : 0) +
        (bucketAvail.ifix ? (mixWeights.ifix / activeMixWeightSum) * stepReturn(pt.ifix_return_pct, prevPoint.ifix_return_pct) : 0) +
        (bucketAvail.sp500 ? (mixWeights.sp500 / activeMixWeightSum) * stepReturn(getSp500Pct(pt), getSp500Pct(prevPoint)) : 0);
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
      idiv: showReal ? deflatePct(idivNom, ipcaNom) : round2(idivNom),
      sp500: showReal ? deflatePct(sp500Nom, ipcaNom) : round2(sp500Nom),
      usd: showReal ? deflatePct(usdNom, ipcaNom) : round2(usdNom),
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
      idiv: availIdiv,
      sp500: availSp500,
      usd: availUsd,
      mix: availMix,
    },
    spanDays,
    usingSp500Tr,
  };
}

function getSeriesMetricValue(pt: BenchmarkPoint, key: 'portfolio' | BenchmarkKey): number {
  return pt[key];
}

function extractDailyReturns(
  fullSeries: BenchmarkPoint[],
  key: 'portfolio' | BenchmarkKey
): number[] {
  const returns: number[] = [];
  for (let i = 1; i < fullSeries.length; i++) {
    const prevVal = 1 + getSeriesMetricValue(fullSeries[i - 1], key) / 100;
    const currVal = 1 + getSeriesMetricValue(fullSeries[i], key) / 100;
    returns.push(prevVal > EPS ? currVal / prevVal - 1 : 0);
  }
  return returns;
}

function computeSharpeAndSortino(
  seriesReturns: number[],
  rfReturns: number[] | null
): { sharpeRatio: number | null; sortinoRatio: number | null } {
  const n = seriesReturns.length;
  if (n < 5) {
    return { sharpeRatio: null, sortinoRatio: null };
  }

  const excess = seriesReturns.map((r, i) => r - (rfReturns ? rfReturns[i] : 0));
  const meanExcess = excess.reduce((s, r) => s + r, 0) / n;
  const variance = excess.reduce((s, r) => s + Math.pow(r - meanExcess, 2), 0) / (n - 1);
  const excessStd = Math.sqrt(variance);
  const downsideDev = Math.sqrt(excess.reduce((s, r) => (r < -EPS ? s + r * r : s), 0) / n);
  const sqrt252 = Math.sqrt(252);

  return {
    sharpeRatio: excessStd > 1e-8 ? round2((meanExcess / excessStd) * sqrt252) : null,
    sortinoRatio: downsideDev > 1e-8 ? round2((meanExcess / downsideDev) * sqrt252) : null,
  };
}

function computeBetaAndCorrelation(
  portReturns: number[],
  benchReturns: number[]
): { beta: number | null; correlation: number | null } {
  const n = Math.min(portReturns.length, benchReturns.length);
  if (n < 5) {
    return { beta: null, correlation: null };
  }

  let sumP = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumP += portReturns[i];
    sumB += benchReturns[i];
  }
  const meanP = sumP / n;
  const meanB = sumB / n;

  let cov = 0;
  let varP = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const dp = portReturns[i] - meanP;
    const db = benchReturns[i] - meanB;
    cov += dp * db;
    varP += dp * dp;
    varB += db * db;
  }

  const beta = varB > 1e-10 ? round2(cov / varB) : null;
  const denom = Math.sqrt(varP * varB);
  const correlation = denom > 1e-10 ? round2(Math.max(-1, Math.min(1, cov / denom))) : null;
  return { beta, correlation };
}

function geometricMonthlyMean(valuesPct: number[]): number {
  const prod = valuesPct.reduce((acc, v) => acc * Math.max(EPS, 1 + v / 100), 1);
  return Math.pow(prod, 1 / valuesPct.length) - 1;
}

export function computeCaptureRatios(
  monthlyPoints: MonthlyComparisonPoint[]
): { upCapturePct: number | null; downCapturePct: number | null } {
  const upMonths = monthlyPoints.filter(m => m.benchmark > EPS);
  const downMonths = monthlyPoints.filter(m => m.benchmark < -EPS);

  let upCapturePct: number | null = null;
  if (upMonths.length > 0) {
    const benchUp = geometricMonthlyMean(upMonths.map(m => m.benchmark));
    const portUp = geometricMonthlyMean(upMonths.map(m => m.portfolio));
    upCapturePct = Math.abs(benchUp) > EPS ? round2((portUp / benchUp) * 100) : null;
  }

  let downCapturePct: number | null = null;
  if (downMonths.length > 0) {
    const benchDown = geometricMonthlyMean(downMonths.map(m => m.benchmark));
    const portDown = geometricMonthlyMean(downMonths.map(m => m.portfolio));
    downCapturePct = Math.abs(benchDown) > EPS ? round2((portDown / benchDown) * 100) : null;
  }

  return { upCapturePct, downCapturePct };
}

function computeSeriesRiskStats(
  fullSeries: BenchmarkPoint[],
  key: 'portfolio' | BenchmarkKey,
  spanDays: number,
  rfReturns: number[] | null
): {
  cumulativeReturnPct: number;
  annualizedReturnPct: number | null;
  annualizedVolPct: number | null;
  maxDrawdownPct: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  dailyReturns: number[];
} {
  const last = fullSeries[fullSeries.length - 1];
  const cumulativeReturnPct = getSeriesMetricValue(last, key);

  let annualizedReturnPct: number | null = null;
  const endFactor = 1 + cumulativeReturnPct / 100;
  if (spanDays >= 30 && endFactor > EPS) {
    annualizedReturnPct = round2((Math.pow(endFactor, 365.25 / spanDays) - 1) * 100);
  }

  let peak = 1 + getSeriesMetricValue(fullSeries[0], key) / 100;
  let maxDD = 0;

  for (let i = 0; i < fullSeries.length; i++) {
    const val = 1 + getSeriesMetricValue(fullSeries[i], key) / 100;
    if (val > peak) peak = val;
    if (peak > EPS) {
      const dd = ((val - peak) / peak) * 100;
      if (dd < maxDD) maxDD = dd;
    }
  }

  const dailyReturns = extractDailyReturns(fullSeries, key);

  let annualizedVolPct: number | null = null;
  if (dailyReturns.length >= 5) {
    const mean = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
    const variance = dailyReturns.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (dailyReturns.length - 1);
    annualizedVolPct = round2(Math.sqrt(variance) * Math.sqrt(252) * 100);
  }

  const { sharpeRatio, sortinoRatio } = computeSharpeAndSortino(dailyReturns, rfReturns);

  return {
    cumulativeReturnPct: round2(cumulativeReturnPct),
    annualizedReturnPct,
    annualizedVolPct,
    maxDrawdownPct: round2(maxDD),
    sharpeRatio,
    sortinoRatio,
    dailyReturns,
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

export function computeMonthlyHeatmap(
  fullSeries: BenchmarkPoint[],
  benchmarkKey: BenchmarkKey
): MonthlyHeatmapYearRow[] {
  const monthly = computeMonthlyComparison(fullSeries, benchmarkKey);
  if (monthly.points.length === 0) return [];

  const byYear = new Map<string, {
    months: Array<{ portfolio: number; benchmark: number; beat: boolean } | null>;
    portFactor: number;
    benchFactor: number;
  }>();

  monthly.points.forEach(pt => {
    const year = pt.monthKey.slice(0, 4);
    const monthIdx = Number(pt.monthKey.slice(5, 7)) - 1;
    if (!byYear.has(year)) {
      byYear.set(year, {
        months: Array.from({ length: 12 }, () => null),
        portFactor: 1,
        benchFactor: 1,
      });
    }
    const row = byYear.get(year)!;
    row.months[monthIdx] = {
      portfolio: pt.portfolio,
      benchmark: pt.benchmark,
      beat: pt.beat,
    };
    row.portFactor *= 1 + pt.portfolio / 100;
    row.benchFactor *= 1 + pt.benchmark / 100;
  });

  return Array.from(byYear.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([year, row]) => ({
      year,
      months: row.months,
      yearPortfolio: round2((row.portFactor - 1) * 100),
      yearBenchmark: round2((row.benchFactor - 1) * 100),
    }));
}

export function getBenchmarkDisplayName(
  key: BenchmarkKey,
  ipcaSpreadAnnual: number,
  usingSp500Tr = false
): string {
  if (key === 'ipcaPlus') return `IPCA + ${ipcaSpreadAnnual}%`;
  if (key === 'sp500' && usingSp500Tr) return 'S&P 500 TR';
  return BENCHMARK_META[key].name;
}

export function computeBenchmarkScorecard(
  fullSeries: BenchmarkPoint[],
  availableBenchmarks: Record<BenchmarkKey, boolean>,
  keys: BenchmarkKey[],
  spanDays: number,
  ipcaSpreadAnnual: number,
  usingSp500Tr = false
): BenchmarkScorecardRow[] {
  if (fullSeries.length === 0) return [];

  const rfReturns = availableBenchmarks.cdi ? extractDailyReturns(fullSeries, 'cdi') : null;
  const { dailyReturns: portDailyReturns, ...portPublicStats } = computeSeriesRiskStats(
    fullSeries,
    'portfolio',
    spanDays,
    rfReturns
  );
  const rows: BenchmarkScorecardRow[] = [
    {
      key: 'portfolio',
      name: 'Carteira',
      color: BENCHMARK_COLORS.portfolio,
      ...portPublicStats,
      alphaVsPortfolioPp: null,
      winRatePct: null,
      winsCount: 0,
      totalMonths: 0,
      betaVsBenchmark: null,
      correlation: null,
      upCapturePct: null,
      downCapturePct: null,
    },
  ];

  keys.forEach(key => {
    if (!availableBenchmarks[key]) return;
    const { dailyReturns: benchDailyReturns, ...publicStats } = computeSeriesRiskStats(
      fullSeries,
      key,
      spanDays,
      rfReturns
    );
    const monthly = computeMonthlyComparison(fullSeries, key);
    const name = getBenchmarkDisplayName(key, ipcaSpreadAnnual, usingSp500Tr);
    const isMarketBench = !NON_MARKET_RISK_KEYS.has(key);
    const { beta, correlation } = isMarketBench
      ? computeBetaAndCorrelation(portDailyReturns, benchDailyReturns)
      : { beta: null, correlation: null };
    const { upCapturePct, downCapturePct } = isMarketBench
      ? computeCaptureRatios(monthly.points)
      : { upCapturePct: null, downCapturePct: null };

    rows.push({
      key,
      name,
      color: BENCHMARK_META[key].color,
      ...publicStats,
      alphaVsPortfolioPp: round2(portPublicStats.cumulativeReturnPct - publicStats.cumulativeReturnPct),
      winRatePct: monthly.winRatePct,
      winsCount: monthly.wins,
      totalMonths: monthly.total,
      betaVsBenchmark: beta,
      correlation,
      upCapturePct,
      downCapturePct,
    });
  });

  return rows;
}

export function computeRiskReturnScatter(
  scorecardRows: BenchmarkScorecardRow[]
): RiskReturnPoint[] {
  return scorecardRows
    .filter(row => row.annualizedVolPct !== null)
    .map(row => ({
      key: row.key,
      name: row.name,
      color: row.color,
      volatilityPct: row.annualizedVolPct as number,
      returnPct: row.annualizedReturnPct ?? row.cumulativeReturnPct,
      returnIsAnnualized: row.annualizedReturnPct !== null,
      sharpeRatio: row.sharpeRatio,
      sortinoRatio: row.sortinoRatio,
      maxDrawdownPct: row.maxDrawdownPct,
      isPortfolio: row.key === 'portfolio',
    }));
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

export function computeRollingAlphaSeries(
  fullSeries: BenchmarkPoint[],
  benchmarkKey: BenchmarkKey,
  windowMonths: RollingWindowMonths
): AlphaPoint[] {
  if (fullSeries.length < 2) return [];

  const windowMs = Math.round(windowMonths * 30.4375) * DAY_MS;
  const timestamps = fullSeries.map(pt => Date.parse(pt.date));
  const raw: AlphaPoint[] = [];

  let j = 0;
  for (let i = 1; i < fullSeries.length; i++) {
    while (j + 1 < i && timestamps[i] - timestamps[j + 1] >= windowMs) {
      j++;
    }
    if (timestamps[i] - timestamps[j] < windowMs) continue;

    const basePt = fullSeries[j];
    const currPt = fullSeries[i];
    const basePortF = 1 + basePt.portfolio / 100;
    const baseBenchF = 1 + basePt[benchmarkKey] / 100;
    const portRoll = Math.abs(basePortF) > EPS ? ((1 + currPt.portfolio / 100) / basePortF - 1) * 100 : 0;
    const benchRoll = Math.abs(baseBenchF) > EPS ? ((1 + currPt[benchmarkKey] / 100) / baseBenchF - 1) * 100 : 0;
    const alpha = round2(portRoll - benchRoll);

    raw.push({
      date: currPt.date,
      label: currPt.label,
      fullDate: currPt.fullDate,
      alpha,
      alphaPos: alpha > 0 ? alpha : 0,
      alphaNeg: alpha < 0 ? alpha : 0,
      portfolio: round2(portRoll),
      benchmark: round2(benchRoll),
    });
  }

  const step = Math.max(1, Math.floor(raw.length / 75));
  return raw.filter((_, idx) => idx === 0 || idx === raw.length - 1 || idx % step === 0);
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
