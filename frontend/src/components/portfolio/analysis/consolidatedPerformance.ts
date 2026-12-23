import {
  PerformancePoint,
  TreasuryPerfPoint,
  CalculatedDividend,
  Position,
  FixedIncomePosition,
  TreasuryPosition,
} from '../types';
import { isExposicaoGlobal } from './constants';

export type AnalysisPeriod = '1M' | '3M' | '6M' | '1Y' | '2Y' | 'YTD' | 'ALL';

export interface MacroExposureItem {
  label: string;
  value: number;
  pct: number;
  color: string;
}

export interface ConsolidatedEvolutionPoint {
  date: string;
  label: string;
  fullDateLabel: string;
  value: number;
  displayValue: number;
  totalInvested: number;
  returnPct: number;
  cumulativeDividends: number;
}

export interface ConsolidatedPeriodSummary {
  rebasedSeries: PerformancePoint[];
  evolutionSeries: ConsolidatedEvolutionPoint[];
  effectiveStartDate: string | null;
  effectiveEndDate: string | null;
  isTruncatedByHistory: boolean;
  periodStartValue: number;
  periodEndValue: number;
  netContributionsInPeriod: number;
  dividendsInPeriod: number;
  receivedDividendsAllTime: number;
  periodCapitalGain: number;
  periodReturnMoney: number;
  periodReturnPct: number;
  periodMonthsApprox: number;
}

export function formatIsoDateBr(isoDate: string): string {
  const clean = isoDate.split('T')[0];
  const parts = clean.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function computeMacroIndexerExposure(
  positions: Position[],
  fiPositions: FixedIncomePosition[],
  treasuryPositions: TreasuryPosition[]
): MacroExposureItem[] {
  let cdiSelic = 0;
  let ipca = 0;
  let prefixado = 0;
  let rvBrasil = 0;
  let globalOrCrypto = 0;

  positions.forEach(p => {
    const val = p.current_value || 0;
    if (isExposicaoGlobal(p.type) || p.type === 'CRYPTO' || (p.currency || '').toUpperCase() === 'USD') {
      globalOrCrypto += val;
    } else {
      rvBrasil += val;
    }
  });

  fiPositions.forEach(p => {
    const val = p.net_value ?? 0;
    const idx = (p.asset?.indexer || p.asset?.debt_type || '').toUpperCase();
    if (idx === 'IPCA' || idx === 'IPCA+' || idx === 'HIBRIDO') {
      ipca += val;
    } else if (idx === 'PRE' || idx === 'PREFIXADO') {
      prefixado += val;
    } else {
      cdiSelic += val;
    }
  });

  treasuryPositions.forEach(p => {
    const val = p.net_value ?? 0;
    const tType = (p.treasury_type || '').toUpperCase();
    if (tType === 'IPCA' || tType === 'IPCA+') {
      ipca += val;
    } else if (tType === 'PREFIXADO' || tType === 'PRE') {
      prefixado += val;
    } else {
      cdiSelic += val;
    }
  });

  const total = cdiSelic + ipca + prefixado + rvBrasil + globalOrCrypto;
  if (total <= 1e-6) return [];

  return [
    { label: 'Pós (CDI / Selic)', value: cdiSelic, pct: (cdiSelic / total) * 100, color: '#4ade80' },
    { label: 'Inflação (IPCA+)', value: ipca, pct: (ipca / total) * 100, color: '#fbbf24' },
    { label: 'Prefixado', value: prefixado, pct: (prefixado / total) * 100, color: '#60a5fa' },
    { label: 'RV Brasil', value: rvBrasil, pct: (rvBrasil / total) * 100, color: 'var(--accent-color)' },
    { label: 'Dólar / Global', value: globalOrCrypto, pct: (globalOrCrypto / total) * 100, color: '#c084fc' },
  ].filter(item => item.value > 1e-6);
}

function rebasePct(currPct: number | undefined, basePct: number | undefined): number | undefined {
  if (typeof currPct !== 'number') return currPct;
  const baseFactor = 1 + (basePct ?? 0) / 100;
  if (Math.abs(baseFactor) < 1e-6) return currPct;
  return Number((((1 + currPct / 100) / baseFactor - 1) * 100).toFixed(4));
}

function getPeriodCutoffIso(anchorDateStr: string, period: Exclude<AnalysisPeriod, 'ALL'>): string {
  const [ly, lm, ld] = anchorDateStr.split('-').map(Number);
  const anchor = new Date(Date.UTC(ly, lm - 1, ld));
  let cutoffDate: Date;

  switch (period) {
    case '1M':
      cutoffDate = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - 1, anchor.getUTCDate()));
      break;
    case '3M':
      cutoffDate = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - 3, anchor.getUTCDate()));
      break;
    case '6M':
      cutoffDate = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - 6, anchor.getUTCDate()));
      break;
    case '1Y':
      cutoffDate = new Date(Date.UTC(anchor.getUTCFullYear() - 1, anchor.getUTCMonth(), anchor.getUTCDate()));
      break;
    case '2Y':
      cutoffDate = new Date(Date.UTC(anchor.getUTCFullYear() - 2, anchor.getUTCMonth(), anchor.getUTCDate()));
      break;
    case 'YTD':
      cutoffDate = new Date(Date.UTC(anchor.getUTCFullYear(), 0, 1));
      break;
  }

  return cutoffDate.toISOString().split('T')[0];
}

function buildReceivedDividendByDate(
  dividends: CalculatedDividend[],
  refNow: Date
): { byDate: Map<string, number>; allTimeTotal: number } {
  const byDate = new Map<string, number>();
  let allTimeTotal = 0;

  dividends.forEach(d => {
    if (d.is_accrued) return;
    if (d.payment_date && !d.payment_date.startsWith('0001')) {
      const pDate = new Date(d.payment_date);
      if (pDate > refNow) return;
    }
    const raw = (d.payment_date && !d.payment_date.startsWith('0001')) ? d.payment_date : d.cum_date;
    if (!raw || raw.startsWith('0001')) return;
    const key = raw.split('T')[0];
    const amt = d.net_amount || d.gross_amount || 0;
    allTimeTotal += amt;
    byDate.set(key, (byDate.get(key) || 0) + amt);
  });

  return { byDate, allTimeTotal };
}

const BENCH_EPS = 1e-6;

function hasBenchmarkData(series: Array<PerformancePoint | TreasuryPerfPoint>): boolean {
  return series.some(
    p =>
      Math.abs(p.cdi_return_pct ?? 0) > BENCH_EPS ||
      Math.abs(p.ipca_return_pct ?? 0) > BENCH_EPS ||
      Math.abs(p.ifix_return_pct ?? 0) > BENCH_EPS ||
      Math.abs(p.ibov_return_pct ?? 0) > BENCH_EPS ||
      Math.abs(p.sp500_return_pct ?? 0) > BENCH_EPS ||
      Math.abs(p.sp500_tr_return_pct ?? 0) > BENCH_EPS ||
      Math.abs(p.idiv_return_pct ?? 0) > BENCH_EPS ||
      Math.abs(p.usd_return_pct ?? 0) > BENCH_EPS
  );
}

function buildFullConsolidatedSeries(params: {
  rvPerf: PerformancePoint[];
  fiPerf: PerformancePoint[];
  tdPerf: TreasuryPerfPoint[];
  divByDate: Map<string, number>;
  includeDividends: boolean;
}): PerformancePoint[] {
  const { rvPerf, fiPerf, tdPerf, divByDate, includeDividends } = params;
  const hasFixedSeries = fiPerf.length > 0 || tdPerf.length > 0;

  if (!hasFixedSeries && !includeDividends) {
    return rvPerf.map(p => ({ ...p }));
  }

  const candidates: Array<{ key: 'rv' | 'fi' | 'td'; firstDate: string }> = [];
  if (hasBenchmarkData(rvPerf)) candidates.push({ key: 'rv', firstDate: rvPerf[0].date.split('T')[0] });
  if (hasBenchmarkData(fiPerf)) candidates.push({ key: 'fi', firstDate: fiPerf[0].date.split('T')[0] });
  if (hasBenchmarkData(tdPerf)) candidates.push({ key: 'td', firstDate: tdPerf[0].date.split('T')[0] });
  candidates.sort((a, b) => a.firstDate.localeCompare(b.firstDate));
  const benchSource = candidates[0]?.key ?? 'rv';

  const rvMap = new Map<string, PerformancePoint>();
  const fiMap = new Map<string, PerformancePoint>();
  const tdMap = new Map<string, TreasuryPerfPoint>();
  const datesSet = new Set<string>();

  rvPerf.forEach(p => {
    const key = p.date.split('T')[0];
    rvMap.set(key, p);
    datesSet.add(key);
  });
  fiPerf.forEach(p => {
    const key = p.date.split('T')[0];
    fiMap.set(key, p);
    datesSet.add(key);
  });
  tdPerf.forEach(p => {
    const key = p.date.split('T')[0];
    tdMap.set(key, p);
    datesSet.add(key);
  });

  const sortedDates = Array.from(datesSet).sort((a, b) => a.localeCompare(b));
  if (sortedDates.length === 0) return [];

  const combined: PerformancePoint[] = [];
  let lastRv: PerformancePoint | null = null;
  let lastFi: PerformancePoint | null = null;
  let lastTd: TreasuryPerfPoint | null = null;
  let cumTwrr = 0;
  let prevValue = 0;
  let prevRvVal = 0;
  let prevRvInv = 0;
  let prevRvRetPct: number | undefined;
  let prevFiVal = 0;
  let prevFiInv = 0;
  let prevTdVal = 0;
  let prevTdInv = 0;

  sortedDates.forEach((dateKey, idx) => {
    if (rvMap.has(dateKey)) lastRv = rvMap.get(dateKey)!;
    if (fiMap.has(dateKey)) lastFi = fiMap.get(dateKey)!;
    if (tdMap.has(dateKey)) lastTd = tdMap.get(dateKey)!;

    const rvVal = lastRv?.value ?? 0;
    const rvInv = lastRv?.total_invested ?? 0;
    const rvRetPct = lastRv?.return_pct;
    const fiVal = lastFi?.value ?? 0;
    const fiInv = lastFi?.total_invested ?? 0;
    const tdVal = lastTd?.value ?? 0;
    const tdInv = lastTd?.total_invested ?? 0;

    const value = rvVal + fiVal + tdVal;
    const totalInvested = rvInv + fiInv + tdInv;

    let dailyRet = 0;
    const divDay = includeDividends ? (divByDate.get(dateKey) || 0) : 0;

    if (idx > 0 && prevValue > 1e-6) {
      // Usa TWRR do backend para RV quando disponível (evita distorções em dias de venda parcial)
      let rvGain: number;
      const prevRvFactor = typeof prevRvRetPct === 'number' ? 1 + prevRvRetPct / 100 : 0;
      if (typeof rvRetPct === 'number' && typeof prevRvRetPct === 'number' && Math.abs(prevRvFactor) > 1e-6) {
        const rvDailyRet = (1 + rvRetPct / 100) / prevRvFactor - 1;
        rvGain = prevRvVal * rvDailyRet;
      } else {
        rvGain = (rvVal - prevRvVal) - (rvInv - prevRvInv);
      }

      const fiGain = (fiVal - prevFiVal) - (fiInv - prevFiInv);
      const tdGain = (tdVal - prevTdVal) - (tdInv - prevTdInv);
      dailyRet = (rvGain + fiGain + tdGain + divDay) / prevValue;
    }

    cumTwrr = (1 + cumTwrr) * (1 + dailyRet) - 1;
    const returnPct = Number((cumTwrr * 100).toFixed(4));

    prevValue = value;
    prevRvVal = rvVal;
    prevRvInv = rvInv;
    prevRvRetPct = rvRetPct;
    prevFiVal = fiVal;
    prevFiInv = fiInv;
    prevTdVal = tdVal;
    prevTdInv = tdInv;

    const benchSrc: PerformancePoint | TreasuryPerfPoint | null =
      benchSource === 'td' ? lastTd : benchSource === 'fi' ? lastFi : lastRv;

    combined.push({
      date: dateKey,
      value,
      total_invested: totalInvested,
      return_pct: returnPct,
      cdi_return_pct: benchSrc?.cdi_return_pct,
      ipca_return_pct: benchSrc?.ipca_return_pct,
      ifix_return_pct: benchSrc?.ifix_return_pct,
      ibov_return_pct: benchSrc?.ibov_return_pct,
      sp500_return_pct: benchSrc?.sp500_return_pct,
      sp500_tr_return_pct: benchSrc?.sp500_tr_return_pct,
      idiv_return_pct: benchSrc?.idiv_return_pct,
      usd_return_pct: benchSrc?.usd_return_pct,
    });
  });

  return combined;
}

function sliceAndRebase(
  combined: PerformancePoint[],
  period: AnalysisPeriod
): {
  rebasedSeries: PerformancePoint[];
  cutoffStr: string | null;
  isTruncatedByHistory: boolean;
} {
  if (combined.length === 0 || period === 'ALL') {
    return { rebasedSeries: combined, cutoffStr: null, isTruncatedByHistory: false };
  }

  const lastDateStr = combined[combined.length - 1].date.split('T')[0];
  const cutoffStr = getPeriodCutoffIso(lastDateStr, period);
  const firstDateStr = combined[0].date.split('T')[0];
  const isTruncatedByHistory = cutoffStr <= firstDateStr;

  const sliced = combined.filter(pt => pt.date.split('T')[0] >= cutoffStr);
  if (sliced.length <= 1) {
    return {
      rebasedSeries: sliced,
      cutoffStr,
      isTruncatedByHistory,
    };
  }

  const base = sliced[0];
  const rebasedSeries = sliced.map(pt => ({
    ...pt,
    return_pct: rebasePct(pt.return_pct, base.return_pct),
    cdi_return_pct: rebasePct(pt.cdi_return_pct, base.cdi_return_pct),
    ipca_return_pct: rebasePct(pt.ipca_return_pct, base.ipca_return_pct),
    ifix_return_pct: rebasePct(pt.ifix_return_pct, base.ifix_return_pct),
    ibov_return_pct: rebasePct(pt.ibov_return_pct, base.ibov_return_pct),
    sp500_return_pct: rebasePct(pt.sp500_return_pct, base.sp500_return_pct),
    sp500_tr_return_pct: rebasePct(pt.sp500_tr_return_pct, base.sp500_tr_return_pct),
    idiv_return_pct: rebasePct(pt.idiv_return_pct, base.idiv_return_pct),
    usd_return_pct: rebasePct(pt.usd_return_pct, base.usd_return_pct),
  }));

  return { rebasedSeries, cutoffStr, isTruncatedByHistory };
}

export function consolidateAndRebasePerformance(params: {
  rvPerf: PerformancePoint[];
  fiPerf?: PerformancePoint[];
  tdPerf?: TreasuryPerfPoint[];
  dividends?: CalculatedDividend[];
  period: AnalysisPeriod;
  includeDividends: boolean;
  now?: Date;
}): PerformancePoint[] {
  const {
    rvPerf = [],
    fiPerf = [],
    tdPerf = [],
    dividends = [],
    period,
    includeDividends,
    now,
  } = params;

  const refNow = now ?? new Date();
  const { byDate } = includeDividends
    ? buildReceivedDividendByDate(dividends, refNow)
    : { byDate: new Map<string, number>() };

  const fullSeries = buildFullConsolidatedSeries({
    rvPerf,
    fiPerf,
    tdPerf,
    divByDate: byDate,
    includeDividends,
  });

  return sliceAndRebase(fullSeries, period).rebasedSeries;
}

const FALLBACK_PERIOD_MONTHS: Record<AnalysisPeriod, number> = {
  '1M': 1,
  '3M': 3,
  '6M': 6,
  '1Y': 12,
  '2Y': 24,
  YTD: 1,
  ALL: 12,
};

export function computeConsolidatedPeriodSummary(params: {
  rvPerf: PerformancePoint[];
  fiPerf?: PerformancePoint[];
  tdPerf?: TreasuryPerfPoint[];
  dividends?: CalculatedDividend[];
  period: AnalysisPeriod;
  includeDividends: boolean;
  liveTotalValue: number;
  liveTotalInvested: number;
  now?: Date;
}): ConsolidatedPeriodSummary {
  const {
    rvPerf = [],
    fiPerf = [],
    tdPerf = [],
    dividends = [],
    period,
    includeDividends,
    liveTotalValue,
    liveTotalInvested,
    now,
  } = params;

  const refNow = now ?? new Date();
  const { byDate: divByDate, allTimeTotal: receivedDividendsAllTime } = buildReceivedDividendByDate(dividends, refNow);

  const fullSeries = buildFullConsolidatedSeries({
    rvPerf,
    fiPerf,
    tdPerf,
    divByDate,
    includeDividends,
  });

  const { rebasedSeries, cutoffStr, isTruncatedByHistory } = sliceAndRebase(fullSeries, period);

  const effectiveStartDate = rebasedSeries.length > 0 ? rebasedSeries[0].date.split('T')[0] : null;
  const effectiveEndDate = rebasedSeries.length > 0 ? rebasedSeries[rebasedSeries.length - 1].date.split('T')[0] : null;

  let dividendsInPeriod = receivedDividendsAllTime;
  if (period !== 'ALL' && !isTruncatedByHistory) {
    const activeCutoff = cutoffStr ?? getPeriodCutoffIso(refNow.toISOString().split('T')[0], period);
    dividendsInPeriod = 0;
    divByDate.forEach((amt, dateKey) => {
      if (dateKey >= activeCutoff) {
        dividendsInPeriod += amt;
      }
    });
  }

  const isFullHistoryWindow = period === 'ALL' || isTruncatedByHistory || rebasedSeries.length < 2;
  let periodStartValue = 0;
  let periodEndValue = liveTotalValue;
  let netContributionsInPeriod = liveTotalInvested;
  let periodCapitalGain = liveTotalValue - liveTotalInvested;

  if (!isFullHistoryWindow) {
    const first = rebasedSeries[0];
    const last = rebasedSeries[rebasedSeries.length - 1];
    periodStartValue = first.value;
    periodEndValue = last.value;
    netContributionsInPeriod = last.total_invested - first.total_invested;
    periodCapitalGain = (last.value - first.value) - netContributionsInPeriod;
  }

  const periodReturnMoney = includeDividends ? periodCapitalGain + dividendsInPeriod : periodCapitalGain;

  let periodReturnPct = 0;
  if (rebasedSeries.length >= 2) {
    periodReturnPct = rebasedSeries[rebasedSeries.length - 1].return_pct ?? 0;
  } else {
    const denom = periodStartValue > 1e-6 ? periodStartValue : liveTotalInvested;
    if (denom > 1e-6) {
      periodReturnPct = (periodReturnMoney / denom) * 100;
    }
  }

  let periodMonthsApprox = period === 'YTD' ? Math.max(1, refNow.getUTCMonth() + 1) : FALLBACK_PERIOD_MONTHS[period];
  if (effectiveStartDate && effectiveEndDate) {
    const days = Math.max(1, (Date.parse(effectiveEndDate) - Date.parse(effectiveStartDate)) / 86400000);
    periodMonthsApprox = Math.max(1, days / 30.4375);
  }

  const evolutionSeries: ConsolidatedEvolutionPoint[] = [];
  if (rebasedSeries.length > 0) {
    const firstMs = Date.parse(effectiveStartDate!);
    const lastMs = Date.parse(effectiveEndDate!);
    const isShortWindow = (lastMs - firstMs) / 86400000 <= 185;
    const step = Math.max(1, Math.floor(rebasedSeries.length / 75));
    const windowStartCutoff = (!isTruncatedByHistory && cutoffStr) ? cutoffStr : '';
    const windowDividends = Array.from(divByDate.entries())
      .filter(([dKey]) => dKey >= windowStartCutoff)
      .sort(([a], [b]) => a.localeCompare(b));
    let divPtr = 0;
    let cumDiv = 0;

    rebasedSeries.forEach((pt, idx) => {
      const dateKey = pt.date.split('T')[0];
      while (divPtr < windowDividends.length && windowDividends[divPtr][0] <= dateKey) {
        cumDiv += windowDividends[divPtr][1];
        divPtr++;
      }

      if (idx === 0 || idx === rebasedSeries.length - 1 || idx % step === 0) {
        const [y, m, d] = dateKey.split('-');
        const activeCumDiv = includeDividends ? Number(cumDiv.toFixed(2)) : 0;
        evolutionSeries.push({
          date: dateKey,
          label: isShortWindow ? `${d}/${m}` : `${m}/${y.slice(-2)}`,
          fullDateLabel: `${d}/${m}/${y}`,
          value: Number(pt.value.toFixed(2)),
          displayValue: Number((pt.value + activeCumDiv).toFixed(2)),
          totalInvested: Number(pt.total_invested.toFixed(2)),
          returnPct: Number((pt.return_pct ?? 0).toFixed(2)),
          cumulativeDividends: activeCumDiv,
        });
      }
    });
  }

  return {
    rebasedSeries,
    evolutionSeries,
    effectiveStartDate,
    effectiveEndDate,
    isTruncatedByHistory,
    periodStartValue,
    periodEndValue,
    netContributionsInPeriod,
    dividendsInPeriod,
    receivedDividendsAllTime,
    periodCapitalGain,
    periodReturnMoney,
    periodReturnPct,
    periodMonthsApprox,
  };
}
