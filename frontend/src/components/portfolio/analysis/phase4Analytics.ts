import {
  CalculatedDividend,
  FixedIncomePosition,
  PerformancePoint,
  Position,
  TreasuryPosition,
  UnifiedTransaction,
} from '../types';
import { isFgcCoveredFixedIncome } from '../fixedIncomeDomain';
import { applyTxQtyStep, normalizeTickerKey, parseIsoDateParts, ParsedDateParts } from '../helpers';

const EPS = 1e-6;
const DAY_MS = 86_400_000;
const FGC_LIMIT = 250_000;
const FGC_WARN_THRESHOLD = 200_000;
const STOCK_MONTHLY_EXEMPTION_LIMIT = 20_000;
const DEFAULT_FIRE_TARGET = 1_500_000;

export const MONTH_LABELS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export type HealthTargetTheme = 'wealth' | 'fire' | 'risk_macro' | 'income_fundamentals';
export type TaxAssetClass = 'Ações B3' | 'FIIs / FIAGRO' | 'Exterior / BDR / ETF';

function getMonthKey(year: number, monthZeroBased: number): string {
  return `${year}-${String(monthZeroBased + 1).padStart(2, '0')}`;
}

export function classifyTaxAssetClass(assetType?: string, currency?: string): TaxAssetClass {
  const t = (assetType || '').toUpperCase();
  if (t === 'FII' || t === 'FIAGRO') return 'FIIs / FIAGRO';
  const isBrStock = t === 'STOCK_BR' || t === 'STOCK' || t === 'EQUITY_BR';
  if (isBrStock && (currency || '').toUpperCase() !== 'USD') return 'Ações B3';
  return 'Exterior / BDR / ETF';
}

// ---------------------------------------------------------------------------
// 1. Disciplina & Cadência de Aportes (Histórico Mensal / DCA)
// ---------------------------------------------------------------------------

export interface MonthlyContributionPoint {
  key: string;
  label: string;
  buys: number;
  sells: number;
  net: number;
  movingAvg3m: number;
}

export interface ContributionCadenceResult {
  monthlySeries: MonthlyContributionPoint[];
  totalBuys12m: number;
  totalSells12m: number;
  totalNet12m: number;
  avgMonthlyNet12m: number;
  suggestedMonthlyContribution: number;
  activeMonths12m: number;
  consistencyPct: number;
  currentStreakMonths: number;
  bestMonth: MonthlyContributionPoint | null;
  hasData: boolean;
}

export function computeContributionCadence(
  transactions: UnifiedTransaction[],
  referenceDate?: Date
): ContributionCadenceResult {
  const ref = referenceDate ?? new Date();
  const refYear = ref.getFullYear();
  const refMonth = ref.getMonth();

  const bucketMap = new Map<string, { buys: number; sells: number }>();
  let hasAnyTx = false;

  for (const tx of transactions) {
    if (tx.type !== 'BUY' && tx.type !== 'SELL') continue;
    const parts = parseIsoDateParts(tx.date);
    const val = Math.abs(tx.total_value || 0);
    if (!parts || val <= EPS) continue;
    hasAnyTx = true;
    const key = getMonthKey(parts.year, parts.month);
    const entry = bucketMap.get(key) ?? { buys: 0, sells: 0 };
    if (tx.type === 'BUY') {
      entry.buys += val;
    } else {
      entry.sells += val;
    }
    bucketMap.set(key, entry);
  }

  const rawPoints: Omit<MonthlyContributionPoint, 'movingAvg3m'>[] = [];
  let totalBuys12m = 0;
  let totalSells12m = 0;

  for (let offset = 11; offset >= 0; offset--) {
    const d = new Date(Date.UTC(refYear, refMonth - offset, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const key = getMonthKey(y, m);
    const entry = bucketMap.get(key) ?? { buys: 0, sells: 0 };
    const net = entry.buys - entry.sells;
    totalBuys12m += entry.buys;
    totalSells12m += entry.sells;
    rawPoints.push({
      key,
      label: `${MONTH_LABELS[m]}/${String(y).slice(-2)}`,
      buys: entry.buys,
      sells: entry.sells,
      net,
    });
  }

  const monthlySeries: MonthlyContributionPoint[] = rawPoints.map((pt, idx) => {
    const startIdx = Math.max(0, idx - 2);
    let sum = 0;
    let count = 0;
    for (let i = startIdx; i <= idx; i++) {
      sum += rawPoints[i].net;
      count += 1;
    }
    return { ...pt, movingAvg3m: sum / count };
  });

  const totalNet12m = totalBuys12m - totalSells12m;
  const avgMonthlyNet12m = totalNet12m / 12;
  const suggestedMonthlyContribution = Math.max(0, Math.round(avgMonthlyNet12m));
  const activeMonths12m = monthlySeries.filter(pt => pt.net > EPS).length;
  const consistencyPct = (activeMonths12m / 12) * 100;

  let bestMonth: MonthlyContributionPoint | null = null;
  for (const pt of monthlySeries) {
    if (pt.net > EPS && (!bestMonth || pt.net > bestMonth.net + EPS)) {
      bestMonth = pt;
    }
  }

  let currentStreakMonths = 0;
  if (hasAnyTx) {
    const curKey = getMonthKey(refYear, refMonth);
    const curEntry = bucketMap.get(curKey);
    const curNet = curEntry ? curEntry.buys - curEntry.sells : 0;
    let backOffset = curNet > EPS ? 0 : 1;

    while (backOffset < 120) {
      const d = new Date(Date.UTC(refYear, refMonth - backOffset, 1));
      const key = getMonthKey(d.getUTCFullYear(), d.getUTCMonth());
      const entry = bucketMap.get(key);
      const net = entry ? entry.buys - entry.sells : 0;
      if (net > EPS) {
        currentStreakMonths += 1;
        backOffset += 1;
      } else {
        break;
      }
    }
  }

  return {
    monthlySeries,
    totalBuys12m,
    totalSells12m,
    totalNet12m,
    avgMonthlyNet12m,
    suggestedMonthlyContribution,
    activeMonths12m,
    consistencyPct,
    currentStreakMonths,
    bestMonth,
    hasData: hasAnyTx,
  };
}

// ---------------------------------------------------------------------------
// 2. Saúde da Carteira (Health Score & Checklist Acionável)
// ---------------------------------------------------------------------------

export type HealthStatus = 'ok' | 'warn' | 'danger';

export interface HealthPillar {
  id: string;
  label: string;
  status: HealthStatus;
  score: number;
  maxScore: number;
  metricLabel: string;
  summary: string;
  targetSectionId: string;
  targetTheme: HealthTargetTheme;
}

export interface PortfolioHealthResult {
  score: number;
  grade: 'Excelente' | 'Saudável' | 'Atenção' | 'Crítico';
  pillars: HealthPillar[];
  okCount: number;
  warnCount: number;
  dangerCount: number;
}

function computeSharpeAndDrawdown(performanceData: PerformancePoint[]): {
  sharpe: number;
  maxDrawdownPct: number;
  hasHistory: boolean;
} {
  if (!performanceData || performanceData.length < 10) {
    return { sharpe: 0, maxDrawdownPct: 0, hasHistory: false };
  }

  const dailyReturns: number[] = [];
  const cdiDailyReturns: number[] = [];
  let peak = 1;
  let equity = 1;
  let maxDrawdownPct = 0;

  for (let i = 1; i < performanceData.length; i++) {
    const prev = performanceData[i - 1];
    const curr = performanceData[i];
    let ret: number | null = null;

    if (typeof curr.return_pct === 'number' && typeof prev.return_pct === 'number') {
      const denom = 1 + prev.return_pct / 100;
      if (denom > EPS) ret = (1 + curr.return_pct / 100) / denom - 1;
    } else if (prev.value > EPS) {
      const cashFlow = (curr.total_invested ?? 0) - (prev.total_invested ?? 0);
      ret = (curr.value - cashFlow - prev.value) / prev.value;
    }

    if (ret === null || !Number.isFinite(ret)) continue;
    dailyReturns.push(ret);

    equity *= 1 + ret;
    if (equity > peak) peak = equity;
    const dd = ((equity - peak) / peak) * 100;
    if (dd < maxDrawdownPct) maxDrawdownPct = dd;

    if (typeof curr.cdi_return_pct === 'number' && typeof prev.cdi_return_pct === 'number') {
      const cdiDenom = 1 + prev.cdi_return_pct / 100;
      if (cdiDenom > EPS) cdiDailyReturns.push((1 + curr.cdi_return_pct / 100) / cdiDenom - 1);
    }
  }

  if (dailyReturns.length < 5) {
    return { sharpe: 0, maxDrawdownPct: 0, hasHistory: false };
  }

  const meanReturn = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
  const variance = dailyReturns.reduce((s, r) => s + Math.pow(r - meanReturn, 2), 0) / (dailyReturns.length - 1);
  const stdDev = Math.sqrt(variance);
  const rfDaily = cdiDailyReturns.length > 0
    ? cdiDailyReturns.reduce((s, r) => s + r, 0) / cdiDailyReturns.length
    : 0.0004;
  const annualizedVol = stdDev * Math.sqrt(252);
  const sharpe = annualizedVol > 1e-8 ? ((meanReturn - rfDaily) * 252) / annualizedVol : 0;

  return { sharpe, maxDrawdownPct, hasHistory: true };
}

export function computePortfolioHealthScore(input: {
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  performanceData: PerformancePoint[];
  transactions: UnifiedTransaction[];
  currentTotalValue: number;
  forwardMonthlyIncome: number;
  forwardYieldPct: number;
  fireTargetValue?: number;
  referenceDate?: Date;
}): PortfolioHealthResult {
  const {
    positions,
    fiPositions,
    treasuryPositions,
    performanceData,
    transactions,
    currentTotalValue,
    forwardYieldPct,
    fireTargetValue = DEFAULT_FIRE_TARGET,
    referenceDate,
  } = input;

  // Pillar 1: Diversification (HHI & Top 3) — max 20
  const weights: number[] = [];
  if (currentTotalValue > EPS) {
    for (const p of positions) {
      const v = p.current_value || 0;
      if (v > EPS) weights.push((v / currentTotalValue) * 100);
    }
    for (const p of fiPositions) {
      const v = p.net_value || 0;
      if (v > EPS) weights.push((v / currentTotalValue) * 100);
    }
    for (const p of treasuryPositions) {
      const v = p.net_value || 0;
      if (v > EPS) weights.push((v / currentTotalValue) * 100);
    }
  }
  weights.sort((a, b) => b - a);
  const top3Pct = weights.slice(0, 3).reduce((s, w) => s + w, 0);
  const hhi = weights.reduce((s, w) => s + w * w, 0);
  const count = weights.length;

  const divPillar: HealthPillar =
    count >= 8 && top3Pct <= 45 + EPS && hhi <= 1200 + EPS
      ? {
          id: 'diversification',
          label: 'Diversificação & HHI',
          status: 'ok',
          score: 20,
          maxScore: 20,
          metricLabel: `Top 3: ${top3Pct.toFixed(1)}% · HHI ${Math.round(hhi)}`,
          summary: `${count} posições bem distribuídas.`,
          targetSectionId: 'section-risk',
          targetTheme: 'risk_macro',
        }
      : count >= 4 && top3Pct <= 65 + EPS
        ? {
            id: 'diversification',
            label: 'Diversificação & HHI',
            status: 'warn',
            score: 13,
            maxScore: 20,
            metricLabel: `Top 3: ${top3Pct.toFixed(1)}% · HHI ${Math.round(hhi)}`,
            summary: 'Concentração moderada nos maiores ativos.',
            targetSectionId: 'section-risk',
            targetTheme: 'risk_macro',
          }
        : {
            id: 'diversification',
            label: 'Diversificação & HHI',
            status: 'danger',
            score: 6,
            maxScore: 20,
            metricLabel: `Top 3: ${top3Pct.toFixed(1)}% · HHI ${Math.round(hhi)}`,
            summary: 'Alta concentração em poucos ativos.',
            targetSectionId: 'section-risk',
            targetTheme: 'risk_macro',
          };

  // Pillar 2: Risk Efficiency (Sharpe & Max Drawdown) — max 20
  const risk = computeSharpeAndDrawdown(performanceData);
  const riskPillar: HealthPillar = !risk.hasHistory
    ? {
        id: 'risk_efficiency',
        label: 'Eficiência de Risco',
        status: 'warn',
        score: 12,
        maxScore: 20,
        metricLabel: 'Histórico curto',
        summary: 'Aguardando mais pregões para Sharpe e drawdown.',
        targetSectionId: 'section-risk',
        targetTheme: 'risk_macro',
      }
    : risk.sharpe >= 0.8 - EPS && risk.maxDrawdownPct >= -20 - EPS
      ? {
          id: 'risk_efficiency',
          label: 'Eficiência de Risco',
          status: 'ok',
          score: 20,
          maxScore: 20,
          metricLabel: `Sharpe ${risk.sharpe.toFixed(2)} · DD ${risk.maxDrawdownPct.toFixed(1)}%`,
          summary: 'Bom retorno ajustado ao risco e quedas controladas.',
          targetSectionId: 'section-risk',
          targetTheme: 'risk_macro',
        }
      : risk.sharpe >= 0.2 - EPS && risk.maxDrawdownPct >= -35 - EPS
        ? {
            id: 'risk_efficiency',
            label: 'Eficiência de Risco',
            status: 'warn',
            score: 13,
            maxScore: 20,
            metricLabel: `Sharpe ${risk.sharpe.toFixed(2)} · DD ${risk.maxDrawdownPct.toFixed(1)}%`,
            summary: 'Relação risco-retorno moderada no período.',
            targetSectionId: 'section-risk',
            targetTheme: 'risk_macro',
          }
        : {
            id: 'risk_efficiency',
            label: 'Eficiência de Risco',
            status: 'danger',
            score: 6,
            maxScore: 20,
            metricLabel: `Sharpe ${risk.sharpe.toFixed(2)} · DD ${risk.maxDrawdownPct.toFixed(1)}%`,
            summary: 'Sharpe pressionado ou queda máxima acentuada.',
            targetSectionId: 'section-risk',
            targetTheme: 'risk_macro',
          };

  // Pillar 3: FGC Safety — max 15
  const byInstitution = new Map<string, number>();
  for (const p of fiPositions) {
    const type = (p.asset?.type || '').toUpperCase();
    if (!isFgcCoveredFixedIncome(type)) continue;
    const inst = (p.asset?.institution || 'Emissor').trim();
    byInstitution.set(inst, (byInstitution.get(inst) ?? 0) + (p.net_value || 0));
  }
  let maxInstitutionValue = 0;
  for (const val of Array.from(byInstitution.values())) {
    if (val > maxInstitutionValue) maxInstitutionValue = val;
  }

  const fgcPillar: HealthPillar =
    maxInstitutionValue > FGC_LIMIT + EPS
      ? {
          id: 'fgc_safety',
          label: 'Segurança FGC',
          status: 'danger',
          score: 4,
          maxScore: 15,
          metricLabel: 'Acima de R$ 250k',
          summary: 'Existe emissor acima do teto coberto pelo FGC.',
          targetSectionId: 'section-risk',
          targetTheme: 'risk_macro',
        }
      : maxInstitutionValue > FGC_WARN_THRESHOLD + EPS
        ? {
            id: 'fgc_safety',
            label: 'Segurança FGC',
            status: 'warn',
            score: 10,
            maxScore: 15,
            metricLabel: 'Próximo do teto',
            summary: 'Emissor entre R$ 200k e R$ 250k no FGC.',
            targetSectionId: 'section-risk',
            targetTheme: 'risk_macro',
          }
        : {
            id: 'fgc_safety',
            label: 'Segurança FGC',
            status: 'ok',
            score: 15,
            maxScore: 15,
            metricLabel: 'Dentro do limite',
            summary: 'Exposição bancária coberta pelo FGC sob controle.',
            targetSectionId: 'section-risk',
            targetTheme: 'risk_macro',
          };

  // Pillar 4: Upcoming 90-day maturities — max 15
  let maturingCount = 0;
  let maturingValue = 0;
  for (const p of [...fiPositions, ...treasuryPositions]) {
    if (p.is_matured || (p.days_to_maturity > 0 && p.days_to_maturity <= 90)) {
      maturingCount += 1;
      maturingValue += p.net_value || 0;
    }
  }
  const maturingPct = currentTotalValue > EPS ? (maturingValue / currentTotalValue) * 100 : 0;

  const matPillar: HealthPillar =
    maturingCount === 0
      ? {
          id: 'maturities_90d',
          label: 'Vencimentos (90 dias)',
          status: 'ok',
          score: 15,
          maxScore: 15,
          metricLabel: 'Nenhum próximo',
          summary: 'Sem títulos vencendo nos próximos 90 dias.',
          targetSectionId: 'section-macro-stress',
          targetTheme: 'risk_macro',
        }
      : maturingPct <= 15 + EPS
        ? {
            id: 'maturities_90d',
            label: 'Vencimentos (90 dias)',
            status: 'warn',
            score: 11,
            maxScore: 15,
            metricLabel: `${maturingCount} título(s) · ${maturingPct.toFixed(1)}%`,
            summary: 'Planeje o reinvestimento dos títulos a vencer.',
            targetSectionId: 'section-macro-stress',
            targetTheme: 'risk_macro',
          }
        : {
            id: 'maturities_90d',
            label: 'Vencimentos (90 dias)',
            status: 'danger',
            score: 6,
            maxScore: 15,
            metricLabel: `${maturingCount} título(s) · ${maturingPct.toFixed(1)}%`,
            summary: 'Fatia relevante vence em até 90 dias.',
            targetSectionId: 'section-macro-stress',
            targetTheme: 'risk_macro',
          };

  // Pillar 5: Contribution Discipline — max 15
  const cadence = computeContributionCadence(transactions, referenceDate);
  const contribPillar: HealthPillar = !cadence.hasData
    ? {
        id: 'contribution_discipline',
        label: 'Disciplina de Aportes',
        status: 'warn',
        score: 9,
        maxScore: 15,
        metricLabel: 'Sem histórico',
        summary: 'Registre compras para medir sua constância DCA.',
        targetSectionId: 'section-contribution-cadence',
        targetTheme: 'wealth',
      }
    : cadence.activeMonths12m >= 9
      ? {
          id: 'contribution_discipline',
          label: 'Disciplina de Aportes',
          status: 'ok',
          score: 15,
          maxScore: 15,
          metricLabel: `${cadence.activeMonths12m}/12 meses`,
          summary: `Alta constância · sequência de ${cadence.currentStreakMonths} mês(es).`,
          targetSectionId: 'section-contribution-cadence',
          targetTheme: 'wealth',
        }
      : cadence.activeMonths12m >= 5
        ? {
            id: 'contribution_discipline',
            label: 'Disciplina de Aportes',
            status: 'warn',
            score: 10,
            maxScore: 15,
            metricLabel: `${cadence.activeMonths12m}/12 meses`,
            summary: 'Ritmo regular, mas com espaço para maior cadência.',
            targetSectionId: 'section-contribution-cadence',
            targetTheme: 'wealth',
          }
        : {
            id: 'contribution_discipline',
            label: 'Disciplina de Aportes',
            status: 'danger',
            score: 5,
            maxScore: 15,
            metricLabel: `${cadence.activeMonths12m}/12 meses`,
            summary: 'Baixa frequência de aportes nos últimos 12 meses.',
            targetSectionId: 'section-contribution-cadence',
            targetTheme: 'wealth',
          };

  // Pillar 6: FIRE Progress & Yield — max 15
  const fireProgressPct = fireTargetValue > EPS ? (currentTotalValue / fireTargetValue) * 100 : 0;
  const firePillar: HealthPillar =
    fireProgressPct >= 50 - EPS || forwardYieldPct >= 7 - EPS
      ? {
          id: 'fire_income',
          label: 'Renda & Progresso FIRE',
          status: 'ok',
          score: 15,
          maxScore: 15,
          metricLabel: `Yield ${forwardYieldPct.toFixed(1)}% · ${Math.min(100, fireProgressPct).toFixed(0)}% FIRE`,
          summary: 'Boa geração de renda ou avanço sólido rumo ao FIRE.',
          targetSectionId: 'section-fire',
          targetTheme: 'fire',
        }
      : fireProgressPct >= 15 - EPS || forwardYieldPct >= 4 - EPS
        ? {
            id: 'fire_income',
            label: 'Renda & Progresso FIRE',
            status: 'warn',
            score: 11,
            maxScore: 15,
            metricLabel: `Yield ${forwardYieldPct.toFixed(1)}% · ${fireProgressPct.toFixed(0)}% FIRE`,
            summary: 'Construção em andamento rumo à independência.',
            targetSectionId: 'section-fire',
            targetTheme: 'fire',
          }
        : {
            id: 'fire_income',
            label: 'Renda & Progresso FIRE',
            status: 'danger',
            score: 7,
            maxScore: 15,
            metricLabel: `Yield ${forwardYieldPct.toFixed(1)}% · ${fireProgressPct.toFixed(0)}% FIRE`,
            summary: 'Fase inicial de acumulação ou foco em baixa renda.',
            targetSectionId: 'section-fire',
            targetTheme: 'fire',
          };

  const pillars = [divPillar, riskPillar, fgcPillar, matPillar, contribPillar, firePillar];
  const score = Math.round(pillars.reduce((s, p) => s + p.score, 0));
  const grade: PortfolioHealthResult['grade'] =
    score >= 80 ? 'Excelente' : score >= 65 ? 'Saudável' : score >= 45 ? 'Atenção' : 'Crítico';

  return {
    score,
    grade,
    pillars,
    okCount: pillars.filter(p => p.status === 'ok').length,
    warnCount: pillars.filter(p => p.status === 'warn').length,
    dangerCount: pillars.filter(p => p.status === 'danger').length,
  };
}

// ---------------------------------------------------------------------------
// 3. Sazonalidade (Jan–Dez) & Crescimento YoY de Dividendos por Ativo
// ---------------------------------------------------------------------------

export interface DividendSeasonalityMonth {
  monthIndex: number;
  label: string;
  totalAmount: number;
  avgAmount: number;
  sharePct: number;
}

export type DividendGrowthStatus = 'growing' | 'cutting' | 'stable' | 'new';

export interface AssetDividendGrowthItem {
  ticker: string;
  last12m: number;
  prev12m: number;
  deltaAmount: number;
  growthPct: number | null;
  status: DividendGrowthStatus;
}

export interface DividendSeasonalityAndGrowthResult {
  months: DividendSeasonalityMonth[];
  yearCount: number;
  peakMonth: DividendSeasonalityMonth | null;
  troughMonth: DividendSeasonalityMonth | null;
  stabilityScorePct: number;
  assetGrowth: AssetDividendGrowthItem[];
  growingCount: number;
  cuttingCount: number;
  stableCount: number;
  newCount: number;
  hasData: boolean;
}

export function computeDividendSeasonalityAndGrowth(
  dividends: CalculatedDividend[],
  referenceDate?: Date
): DividendSeasonalityAndGrowthResult {
  const ref = referenceDate ?? new Date();
  const todayMs = Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const twelveMonthsAgoMs = Date.UTC(ref.getFullYear() - 1, ref.getMonth(), ref.getDate());
  const twentyFourMonthsAgoMs = Date.UTC(ref.getFullYear() - 2, ref.getMonth(), ref.getDate());

  const monthTotals = new Array<number>(12).fill(0);
  const distinctYears = new Set<number>();
  const tickerWindows = new Map<string, { last12m: number; prev12m: number }>();
  let grandTotal = 0;

  for (const d of dividends) {
    if (d.is_accrued) continue;
    const parts = parseIsoDateParts(d.payment_date) ?? parseIsoDateParts(d.cum_date);
    if (!parts || parts.ms > todayMs) continue;
    const amt = d.net_amount || d.gross_amount || 0;
    if (amt <= EPS) continue;

    grandTotal += amt;
    monthTotals[parts.month] += amt;
    distinctYears.add(parts.year);

    if (parts.ms >= twelveMonthsAgoMs) {
      const entry = tickerWindows.get(d.ticker) ?? { last12m: 0, prev12m: 0 };
      entry.last12m += amt;
      tickerWindows.set(d.ticker, entry);
    } else if (parts.ms >= twentyFourMonthsAgoMs) {
      const entry = tickerWindows.get(d.ticker) ?? { last12m: 0, prev12m: 0 };
      entry.prev12m += amt;
      tickerWindows.set(d.ticker, entry);
    }
  }

  const yearCount = Math.max(1, distinctYears.size);
  const months: DividendSeasonalityMonth[] = monthTotals.map((totalAmount, monthIndex) => ({
    monthIndex,
    label: MONTH_LABELS[monthIndex],
    totalAmount,
    avgAmount: totalAmount / yearCount,
    sharePct: grandTotal > EPS ? (totalAmount / grandTotal) * 100 : 0,
  }));

  let peakMonth: DividendSeasonalityMonth | null = null;
  let troughMonth: DividendSeasonalityMonth | null = null;
  if (grandTotal > EPS) {
    for (const m of months) {
      if (!peakMonth || m.avgAmount > peakMonth.avgAmount + EPS) peakMonth = m;
      if (!troughMonth || m.avgAmount < troughMonth.avgAmount - EPS) troughMonth = m;
    }
  }

  const avgOfMonths = months.reduce((s, m) => s + m.avgAmount, 0) / 12;
  let stabilityScorePct = 0;
  if (avgOfMonths > EPS) {
    const variance = months.reduce((s, m) => s + Math.pow(m.avgAmount - avgOfMonths, 2), 0) / 12;
    const cv = Math.sqrt(variance) / avgOfMonths;
    stabilityScorePct = Math.max(0, Math.min(100, (1 - cv / 1.5) * 100));
  }

  const assetGrowth: AssetDividendGrowthItem[] = [];
  for (const [ticker, win] of Array.from(tickerWindows.entries())) {
    const deltaAmount = win.last12m - win.prev12m;
    const growthPct = win.prev12m > EPS ? (deltaAmount / win.prev12m) * 100 : null;
    const status: DividendGrowthStatus =
      win.prev12m <= EPS
        ? 'new'
        : growthPct! > 5 + EPS
          ? 'growing'
          : growthPct! < -5 - EPS
            ? 'cutting'
            : 'stable';
    assetGrowth.push({ ticker, last12m: win.last12m, prev12m: win.prev12m, deltaAmount, growthPct, status });
  }
  assetGrowth.sort((a, b) => b.deltaAmount - a.deltaAmount);

  return {
    months,
    yearCount,
    peakMonth,
    troughMonth,
    stabilityScorePct,
    assetGrowth,
    growingCount: assetGrowth.filter(a => a.status === 'growing').length,
    cuttingCount: assetGrowth.filter(a => a.status === 'cutting').length,
    stableCount: assetGrowth.filter(a => a.status === 'stable').length,
    newCount: assetGrowth.filter(a => a.status === 'new').length,
    hasData: grandTotal > EPS,
  };
}

// ---------------------------------------------------------------------------
// 4. Prévia de IRPF Anual & Prejuízo Acumulado por Classe
// ---------------------------------------------------------------------------

export interface IrpfClassYearSummary {
  taxClass: TaxAssetClass;
  salesVolume: number;
  realizedGain: number;
  realizedLoss: number;
  netRealized: number;
  accumulatedLossEndOfYear: number;
}

export interface IrpfYearSummary {
  year: number;
  exemptDividends: number;
  fiiYields: number;
  jcpNet: number;
  jcpIrWithheld: number;
  rfAccruedYields: number;
  classes: IrpfClassYearSummary[];
}

export interface IrpfAssetCostBasisItem {
  id: string;
  category: string;
  ticker: string;
  label: string;
  quantity: number;
  avgPrice: number;
  totalCost: number;
  currentValue: number;
}

export interface AnnualIrpfPreviewResult {
  years: number[];
  byYear: Record<number, IrpfYearSummary>;
  bensEDireitos: IrpfAssetCostBasisItem[];
  totalCostBasis: number;
  hasAnyData: boolean;
}

export interface TaxPreviewApiResponse {
  years: number[];
  by_year: Record<string, {
    year: number;
    exempt_dividends: number;
    fii_yields: number;
    jcp_net: number;
    jcp_ir_withheld: number;
    rf_accrued_yields: number;
    classes: {
      tax_class: TaxAssetClass;
      sales_volume: number;
      realized_gain: number;
      realized_loss: number;
      net_realized: number;
      accumulated_loss_end_of_year: number;
    }[];
  }>;
  bens_e_direitos: {
    id: string;
    category: string;
    ticker: string;
    label: string;
    quantity: number;
    avg_price: number;
    total_cost: number;
    current_value: number;
  }[];
  total_cost_basis: number;
  has_any_data: boolean;
}

export function mapTaxPreviewApiResponse(dto: TaxPreviewApiResponse): AnnualIrpfPreviewResult {
  const byYear: Record<number, IrpfYearSummary> = {};
  Object.entries(dto.by_year || {}).forEach(([k, v]) => {
    const year = Number(k);
    byYear[year] = {
      year: v.year,
      exemptDividends: v.exempt_dividends,
      fiiYields: v.fii_yields,
      jcpNet: v.jcp_net,
      jcpIrWithheld: v.jcp_ir_withheld,
      rfAccruedYields: v.rf_accrued_yields,
      classes: (v.classes || []).map(c => ({
        taxClass: c.tax_class,
        salesVolume: c.sales_volume,
        realizedGain: c.realized_gain,
        realizedLoss: c.realized_loss,
        netRealized: c.net_realized,
        accumulatedLossEndOfYear: c.accumulated_loss_end_of_year,
      })),
    };
  });
  return {
    years: dto.years || [],
    byYear,
    bensEDireitos: (dto.bens_e_direitos || []).map(item => ({
      id: item.id,
      category: item.category,
      ticker: item.ticker,
      label: item.label,
      quantity: item.quantity,
      avgPrice: item.avg_price,
      totalCost: item.total_cost,
      currentValue: item.current_value,
    })),
    totalCostBasis: dto.total_cost_basis || 0,
    hasAnyData: Boolean(dto.has_any_data),
  };
}

const ALL_TAX_CLASSES: TaxAssetClass[] = ['Ações B3', 'FIIs / FIAGRO', 'Exterior / BDR / ETF'];

export function computeAnnualIrpfPreview(input: {
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  dividends: CalculatedDividend[];
  transactions: UnifiedTransaction[];
  referenceDate?: Date;
}): AnnualIrpfPreviewResult {
  const { positions, fiPositions, treasuryPositions, dividends, transactions, referenceDate } = input;
  const fallbackYear = (referenceDate ?? new Date()).getFullYear();

  const yearsSet = new Set<number>();
  const divByYear = new Map<number, { exemptDividends: number; fiiYields: number; jcpNet: number; jcpIrWithheld: number; rfAccruedYields: number }>();

  const ensureDivYear = (y: number) => {
    let entry = divByYear.get(y);
    if (!entry) {
      entry = { exemptDividends: 0, fiiYields: 0, jcpNet: 0, jcpIrWithheld: 0, rfAccruedYields: 0 };
      divByYear.set(y, entry);
    }
    return entry;
  };

  for (const d of dividends) {
    const parts = parseIsoDateParts(d.payment_date) ?? parseIsoDateParts(d.cum_date);
    const net = d.net_amount || 0;
    if (!parts || net <= EPS) continue;
    yearsSet.add(parts.year);
    const bucket = ensureDivYear(parts.year);
    if (d.is_accrued) {
      bucket.rfAccruedYields += net;
    } else if ((d.type || '').toLowerCase().includes('jcp')) {
      bucket.jcpNet += net;
      const withheld = d.gross_amount > net + EPS ? d.gross_amount - net : (net / 0.85) * 0.15;
      bucket.jcpIrWithheld += withheld;
    } else if (d.asset_type === 'FII' || d.asset_type === 'FIAGRO') {
      bucket.fiiYields += net;
    } else {
      bucket.exemptDividends += net;
    }
  }

  const getIrpfTxSortRank = (txType: string): number => {
    if (txType === 'SPLIT' || txType === 'REVERSE_SPLIT') return 0;
    if (txType === 'SELL' || txType === 'CONVERSION_OUT') return 2;
    return 1;
  };

  // Realized gains/losses from RV transactions sorted chronologically
  const validTxs = [...transactions]
    .reverse()
    .map(tx => ({ tx, parts: parseIsoDateParts(tx.date) }))
    .filter((item): item is { tx: UnifiedTransaction; parts: ParsedDateParts } => {
      if (!item.parts) return false;
      const mod = (item.tx.module || 'RV').toUpperCase();
      if (mod !== 'RV') return false;
      if ((item.tx.quantity || 0) <= EPS) return false;
      const t = item.tx.type;
      if (t === 'BUY' || t === 'SELL') {
        return Math.abs(item.tx.total_value || 0) > EPS;
      }
      return t === 'SPLIT' || t === 'REVERSE_SPLIT' || t === 'BONUS' || t === 'CONVERSION_IN' || t === 'CONVERSION_OUT';
    })
    .sort((a, b) => {
      if (a.parts.ms !== b.parts.ms) return a.parts.ms - b.parts.ms;
      return getIrpfTxSortRank(a.tx.type) - getIrpfTxSortRank(b.tx.type);
    });

  const avgCostState = new Map<string, { qty: number; cost: number }>();
  const monthlyClassStats = new Map<string, { year: number; month: number; taxClass: TaxAssetClass; sales: number; gain: number; loss: number }>();

  for (const { tx, parts } of validTxs) {
    yearsSet.add(parts.year);
    const qty = tx.quantity || 0;
    const totalVal = Math.abs(tx.total_value || 0);
    const key = normalizeTickerKey(tx.asset_name);
    const state = avgCostState.get(key) ?? { qty: 0, cost: 0 };

    if (tx.type === 'BUY' || tx.type === 'BONUS' || tx.type === 'CONVERSION_IN') {
      state.qty = applyTxQtyStep(state.qty, tx);
      state.cost += totalVal;
      avgCostState.set(key, state);
      continue;
    }

    if (tx.type === 'SPLIT' || tx.type === 'REVERSE_SPLIT') {
      state.qty = applyTxQtyStep(state.qty, tx);
      if (state.qty <= EPS) {
        state.qty = 0;
        state.cost = 0;
      }
      avgCostState.set(key, state);
      continue;
    }

    if (tx.type === 'CONVERSION_OUT') {
      const outQty = state.qty > EPS ? Math.min(qty, state.qty) : qty;
      const avgOut = state.qty > EPS ? state.cost / state.qty : 0;
      state.qty = Math.max(0, applyTxQtyStep(state.qty, { type: tx.type, quantity: outQty }));
      state.cost = Math.max(0, state.cost - avgOut * outQty);
      avgCostState.set(key, state);
      continue;
    }

    const avg = state.qty > EPS ? state.cost / state.qty : 0;
    const sellQty = state.qty > EPS ? Math.min(qty, state.qty) : qty;
    const costSold = avg * sellQty;
    const pnl = totalVal - costSold;
    state.qty = Math.max(0, applyTxQtyStep(state.qty, { type: tx.type, quantity: sellQty }));
    state.cost = Math.max(0, state.cost - costSold);
    avgCostState.set(key, state);

    const taxClass = classifyTaxAssetClass(tx.asset_type, tx.currency);
    const statKey = `${taxClass}|${getMonthKey(parts.year, parts.month)}`;
    const stat = monthlyClassStats.get(statKey) ?? { year: parts.year, month: parts.month, taxClass, sales: 0, gain: 0, loss: 0 };
    stat.sales += totalVal;
    if (pnl >= -EPS) {
      stat.gain += Math.max(0, pnl);
    } else {
      stat.loss += Math.abs(pnl);
    }
    monthlyClassStats.set(statKey, stat);
  }

  const years = yearsSet.size > 0
    ? Array.from(yearsSet).sort((a, b) => b - a)
    : [fallbackYear];
  const yearsAsc = [...years].sort((a, b) => a - b);

  const byYear: Record<number, IrpfYearSummary> = {};
  for (const year of yearsAsc) {
    const db = divByYear.get(year) ?? { exemptDividends: 0, fiiYields: 0, jcpNet: 0, jcpIrWithheld: 0, rfAccruedYields: 0 };
    byYear[year] = {
      year,
      ...db,
      classes: ALL_TAX_CLASSES.map(taxClass => ({
        taxClass,
        salesVolume: 0,
        realizedGain: 0,
        realizedLoss: 0,
        netRealized: 0,
        accumulatedLossEndOfYear: 0,
      })),
    };
  }

  for (const taxClass of ALL_TAX_CLASSES) {
    const classMonths = Array.from(monthlyClassStats.values())
      .filter(s => s.taxClass === taxClass)
      .sort((a, b) => a.year - b.year || a.month - b.month);

    let lossPool = 0;
    const endPoolByYear = new Map<number, number>();
    let monthCursor = 0;

    for (const year of yearsAsc) {
      const target = byYear[year].classes.find(c => c.taxClass === taxClass)!;
      while (monthCursor < classMonths.length && classMonths[monthCursor].year === year) {
        const cm = classMonths[monthCursor];
        target.salesVolume += cm.sales;
        target.realizedGain += cm.gain;
        target.realizedLoss += cm.loss;
        const netPnl = cm.gain - cm.loss;
        target.netRealized += netPnl;

        if (netPnl < -EPS) {
          lossPool += Math.abs(netPnl);
        } else if (netPnl > EPS) {
          const isExemptBrStockMonth = taxClass === 'Ações B3' && cm.sales <= STOCK_MONTHLY_EXEMPTION_LIMIT + EPS;
          if (!isExemptBrStockMonth) {
            lossPool = Math.max(0, lossPool - netPnl);
          }
        }
        monthCursor += 1;
      }
      endPoolByYear.set(year, lossPool);
      target.accumulatedLossEndOfYear = endPoolByYear.get(year) ?? 0;
    }
  }

  const bensEDireitos: IrpfAssetCostBasisItem[] = [];
  for (const p of positions) {
    if ((p.total_cost || 0) <= EPS) continue;
    bensEDireitos.push({
      id: `rv-${p.asset_id || p.ticker}`,
      category: p.type,
      ticker: p.ticker,
      label: p.name || p.ticker,
      quantity: p.quantity,
      avgPrice: p.average_price,
      totalCost: p.total_cost,
      currentValue: p.current_value ?? p.total_cost,
    });
  }
  for (const p of fiPositions) {
    if ((p.total_invested || 0) <= EPS) continue;
    const label = `${p.asset?.institution || 'Renda Fixa'} (${p.asset?.type || 'RF'})`;
    bensEDireitos.push({
      id: `fi-${p.asset?.id || label}`,
      category: p.asset?.type || 'RF',
      ticker: label,
      label,
      quantity: 1,
      avgPrice: p.total_invested,
      totalCost: p.total_invested,
      currentValue: p.net_value,
    });
  }
  for (const p of treasuryPositions) {
    if ((p.total_invested || 0) <= EPS) continue;
    bensEDireitos.push({
      id: `td-${p.transaction_id}`,
      category: 'TESOURO',
      ticker: p.ticker,
      label: p.ticker,
      quantity: p.quantity,
      avgPrice: p.unit_price,
      totalCost: p.total_invested,
      currentValue: p.net_value,
    });
  }
  bensEDireitos.sort((a, b) => b.totalCost - a.totalCost);
  const totalCostBasis = bensEDireitos.reduce((s, item) => s + item.totalCost, 0);

  const hasAnyData = yearsSet.size > 0 || bensEDireitos.length > 0;

  return { years, byYear, bensEDireitos, totalCostBasis, hasAnyData };
}

// ---------------------------------------------------------------------------
// 5. Retorno Total por Ativo vs. CDI & Distância do Preço Médio
// ---------------------------------------------------------------------------

export type PriceZone = 'below_avg' | 'near_avg' | 'stretched';

export interface AssetTotalReturnItem {
  ticker: string;
  assetType: string;
  totalCost: number;
  currentValue: number;
  capitalGain: number;
  capitalGainPct: number;
  dividendsReceived: number;
  totalReturnMoney: number;
  totalReturnPct: number;
  daysHeld: number;
  cdiReturnPct: number;
  alphaVsCdiPct: number;
  beatsCdi: boolean;
  avgPrice: number;
  currentPrice: number;
  distanceFromAvgPricePct: number;
  priceZone: PriceZone;
}

export interface AssetTotalReturnVsCdiResult {
  items: AssetTotalReturnItem[];
  beatingCdiCount: number;
  belowAvgPriceCount: number;
  stretchedCount: number;
}

export function computeAssetTotalReturnVsCdi(input: {
  positions: Position[];
  dividends: CalculatedDividend[];
  transactions: UnifiedTransaction[];
  performanceData: PerformancePoint[];
  cdiAnnual: number;
  referenceDate?: Date;
}): AssetTotalReturnVsCdiResult {
  const { positions, dividends, transactions, performanceData, cdiAnnual, referenceDate } = input;
  const ref = referenceDate ?? new Date();
  const todayMs = Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const defaultStartMs = todayMs - 365 * DAY_MS;

  const paidDivByTicker = new Map<string, number>();
  for (const d of dividends) {
    if (d.is_accrued) continue;
    const parts = parseIsoDateParts(d.payment_date) ?? parseIsoDateParts(d.cum_date);
    if (!parts || parts.ms > todayMs) continue;
    const amt = d.net_amount || d.gross_amount || 0;
    if (amt <= EPS) continue;
    paidDivByTicker.set(d.ticker, (paidDivByTicker.get(d.ticker) ?? 0) + amt);
  }

  const earliestBuyByTicker = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.type !== 'BUY') continue;
    const parts = parseIsoDateParts(tx.date);
    if (!parts) continue;
    const prev = earliestBuyByTicker.get(tx.asset_name);
    if (prev === undefined || parts.ms < prev) {
      earliestBuyByTicker.set(tx.asset_name, parts.ms);
    }
  }

  let perfStartMs: number | null = null;
  if (performanceData.length > 0) {
    const firstPerf = parseIsoDateParts(performanceData[0].date);
    if (firstPerf) perfStartMs = firstPerf.ms;
  }

  const items: AssetTotalReturnItem[] = [];
  for (const p of positions) {
    const cost = p.total_cost || 0;
    if (cost <= EPS) continue;
    const currentValue = p.current_value ?? cost;
    const capitalGain = currentValue - cost;
    const capitalGainPct = (capitalGain / cost) * 100;
    const dividendsReceived = paidDivByTicker.get(p.ticker) ?? 0;
    const totalReturnMoney = capitalGain + dividendsReceived;
    const totalReturnPct = (totalReturnMoney / cost) * 100;

    const startMs = earliestBuyByTicker.get(p.ticker) ?? perfStartMs ?? defaultStartMs;
    const daysHeld = Math.max(1, Math.round((todayMs - startMs) / DAY_MS));
    const cdiReturnPct = (Math.pow(1 + Math.max(0, cdiAnnual) / 100, daysHeld / 365) - 1) * 100;
    const alphaVsCdiPct = totalReturnPct - cdiReturnPct;
    const beatsCdi = alphaVsCdiPct > EPS;

    const avgPrice = p.average_price > EPS ? p.average_price : (p.quantity > EPS ? cost / p.quantity : 0);
    const currentPrice =
      p.current_price && p.current_price > EPS
        ? p.current_price
        : (p.quantity > EPS ? currentValue / p.quantity : avgPrice);
    const distanceFromAvgPricePct = avgPrice > EPS ? ((currentPrice - avgPrice) / avgPrice) * 100 : 0;
    const priceZone: PriceZone =
      distanceFromAvgPricePct < -5 - EPS
        ? 'below_avg'
        : distanceFromAvgPricePct > 15 + EPS
          ? 'stretched'
          : 'near_avg';

    items.push({
      ticker: p.ticker,
      assetType: p.type,
      totalCost: cost,
      currentValue,
      capitalGain,
      capitalGainPct,
      dividendsReceived,
      totalReturnMoney,
      totalReturnPct,
      daysHeld,
      cdiReturnPct,
      alphaVsCdiPct,
      beatsCdi,
      avgPrice,
      currentPrice,
      distanceFromAvgPricePct,
      priceZone,
    });
  }

  items.sort((a, b) => b.totalReturnPct - a.totalReturnPct);

  return {
    items,
    beatingCdiCount: items.filter(i => i.beatsCdi).length,
    belowAvgPriceCount: items.filter(i => i.priceZone === 'below_avg').length,
    stretchedCount: items.filter(i => i.priceZone === 'stretched').length,
  };
}
