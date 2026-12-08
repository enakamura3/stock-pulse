import {
  PerformancePoint,
  TreasuryPerfPoint,
  CalculatedDividend,
  Position,
  FixedIncomePosition,
  TreasuryPosition,
} from '../types';
import { isExposicaoGlobal } from './constants';

export type AnalysisPeriod = '6M' | '1Y' | '2Y' | 'YTD' | 'ALL';

export interface MacroExposureItem {
  label: string;
  value: number;
  pct: number;
  color: string;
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

export function consolidateAndRebasePerformance(params: {
  rvPerf: PerformancePoint[];
  fiPerf?: PerformancePoint[];
  tdPerf?: TreasuryPerfPoint[];
  dividends?: CalculatedDividend[];
  period: AnalysisPeriod;
  includeDividends: boolean;
}): PerformancePoint[] {
  const {
    rvPerf = [],
    fiPerf = [],
    tdPerf = [],
    dividends = [],
    period,
    includeDividends,
  } = params;

  const hasFixedSeries = fiPerf.length > 0 || tdPerf.length > 0;
  let combined: PerformancePoint[] = [];

  if (!hasFixedSeries && !includeDividends) {
    combined = rvPerf.map(p => ({ ...p }));
  } else {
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

    const divByDate = new Map<string, number>();
    if (includeDividends) {
      dividends.forEach(d => {
        if (d.is_accrued) return;
        const raw = (d.payment_date && !d.payment_date.startsWith('0001')) ? d.payment_date : d.cum_date;
        if (!raw || raw.startsWith('0001')) return;
        const key = raw.split('T')[0];
        divByDate.set(key, (divByDate.get(key) || 0) + (d.net_amount || d.gross_amount || 0));
      });
    }

    let lastRv: PerformancePoint | null = null;
    let lastFi: PerformancePoint | null = null;
    let lastTd: TreasuryPerfPoint | null = null;
    let cumTwrr = 0;
    let prevValue = 0;
    let prevInvested = 0;

    sortedDates.forEach((dateKey, idx) => {
      if (rvMap.has(dateKey)) lastRv = rvMap.get(dateKey)!;
      if (fiMap.has(dateKey)) lastFi = fiMap.get(dateKey)!;
      if (tdMap.has(dateKey)) lastTd = tdMap.get(dateKey)!;

      const value = (lastRv?.value ?? 0) + (lastFi?.value ?? 0) + (lastTd?.value ?? 0);
      const totalInvested =
        (lastRv?.total_invested ?? 0) + (lastFi?.total_invested ?? 0) + (lastTd?.total_invested ?? 0);

      let returnPct = lastRv?.return_pct ?? 0;

      if (hasFixedSeries || includeDividends) {
        let dailyRet = 0;
        const divDay = includeDividends ? (divByDate.get(dateKey) || 0) : 0;
        if (idx > 0 && prevValue > 1e-6) {
          const cashFlow = totalInvested - prevInvested;
          dailyRet = (value - cashFlow + divDay - prevValue) / prevValue;
        }
        cumTwrr = (1 + cumTwrr) * (1 + dailyRet) - 1;
        returnPct = Number((cumTwrr * 100).toFixed(4));
      }

      prevValue = value;
      prevInvested = totalInvested;

      combined.push({
        date: dateKey,
        value,
        total_invested: totalInvested,
        return_pct: returnPct,
        cdi_return_pct: lastRv?.cdi_return_pct,
        ipca_return_pct: lastRv?.ipca_return_pct,
        ifix_return_pct: lastRv?.ifix_return_pct,
        ibov_return_pct: lastRv?.ibov_return_pct,
        sp500_return_pct: lastRv?.sp500_return_pct,
      });
    });
  }

  if (combined.length === 0 || period === 'ALL') {
    return combined;
  }

  const lastDateStr = combined[combined.length - 1].date.split('T')[0];
  const [ly, lm, ld] = lastDateStr.split('-').map(Number);
  const anchor = new Date(Date.UTC(ly, lm - 1, ld));
  let cutoffDate: Date;

  switch (period) {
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

  const cutoffStr = cutoffDate.toISOString().split('T')[0];
  const sliced = combined.filter(pt => pt.date.split('T')[0] >= cutoffStr);
  if (sliced.length <= 1) return sliced.length === 1 ? sliced : combined;

  const base = sliced[0];
  return sliced.map(pt => ({
    ...pt,
    return_pct: rebasePct(pt.return_pct, base.return_pct),
    cdi_return_pct: rebasePct(pt.cdi_return_pct, base.cdi_return_pct),
    ipca_return_pct: rebasePct(pt.ipca_return_pct, base.ipca_return_pct),
    ifix_return_pct: rebasePct(pt.ifix_return_pct, base.ifix_return_pct),
    ibov_return_pct: rebasePct(pt.ibov_return_pct, base.ibov_return_pct),
    sp500_return_pct: rebasePct(pt.sp500_return_pct, base.sp500_return_pct),
  }));
}
