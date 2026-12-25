import {
  CalculatedDividend,
  FixedIncomePosition,
  Position,
  TreasuryPosition,
  UnifiedTransaction,
} from '../types';
import { getAssetCategory, MacroRates } from '../helpers';
import { isFII } from './constants';

const EPS = 1e-6;
const DAY_MS = 86400000;
const YEAR_MS = 365.25 * DAY_MS;
const TAX_FREE_FI_TYPES = new Set(['LCI', 'LCA', 'CRI', 'CRA']);
const FX_SENSITIVE_TYPES = new Set(['BDR', 'STOCK_US', 'ETF_US', 'REIT', 'CRYPTO']);
const INFLATION_REAL_RV_TYPES = new Set(['STOCK_BR', 'FII', 'FIAGRO']);

function parseIsoDayMs(iso: string | undefined): number | null {
  if (!iso || iso.startsWith('0001')) return null;
  const parts = iso.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function getTodayUtcMs(referenceDate?: Date): number {
  const ref = referenceDate ?? new Date();
  return Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate());
}

export function readSavedMonthlyContribution(fallback = 1000): number {
  try {
    const saved = localStorage.getItem('stockpulse_monthly_contribution');
    if (saved) {
      const parsed = parseFloat(saved);
      if (!isNaN(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function readSavedTargetAllocation(): Record<string, number> {
  try {
    const saved = localStorage.getItem('stockpulse_target_allocation');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, number>;
      }
    }
  } catch {
    return {};
  }
  return {};
}

export interface CashFlowPoint {
  dateMs: number;
  amount: number;
}

export function solveAnnualXirr(flows: CashFlowPoint[]): number | null {
  let minNegDateMs = Infinity;
  let maxDateMs = -Infinity;
  let hasNeg = false;
  let hasPos = false;

  for (const f of flows) {
    if (f.amount < -EPS) {
      hasNeg = true;
      if (f.dateMs < minNegDateMs) minNegDateMs = f.dateMs;
    } else if (f.amount > EPS) {
      hasPos = true;
    }
    if (f.dateMs > maxDateMs) maxDateMs = f.dateMs;
  }

  if (!hasNeg || !hasPos) return null;
  const spanYears = (maxDateMs - minNegDateMs) / YEAR_MS;
  if (spanYears < 30 / 365.25) return null;

  const npv = (rate: number) => {
    let sum = 0;
    for (const f of flows) {
      const t = (f.dateMs - minNegDateMs) / YEAR_MS;
      sum += f.amount / Math.pow(1 + rate, t);
    }
    return sum;
  };

  let low = -0.95;
  let high = 10.0;
  if (npv(low) <= EPS || npv(high) >= -EPS) {
    return null;
  }

  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (npv(mid) > 0) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return ((low + high) / 2) * 100;
}

export interface AnnualWealthFlow {
  year: string;
  netContribution: number;
  dividendsReceived: number;
}

export interface WealthOriginXirrResult {
  currentTotalValue: number;
  netContributions: number;
  marketAndRfGain: number;
  receivedRvDividends: number;
  snowballGain: number;
  totalWealthGenerated: number;
  contributionsSharePct: number;
  snowballSharePct: number;
  xirrAnnualPct: number | null;
  twrrAnnualPct: number | null;
  timingVerdict: 'positive' | 'negative' | 'neutral' | null;
  annualFlows: AnnualWealthFlow[];
}

export function computeWealthOriginAndXirr(input: {
  currentTotalValue: number;
  totalInvested: number;
  dividends: CalculatedDividend[];
  transactions: UnifiedTransaction[];
  twrrTotalPct: number;
  inceptionDateIso?: string;
  referenceDate?: Date;
}): WealthOriginXirrResult {
  const {
    currentTotalValue,
    totalInvested,
    dividends,
    transactions,
    twrrTotalPct,
    inceptionDateIso,
    referenceDate,
  } = input;

  const todayMs = getTodayUtcMs(referenceDate);
  const annualMap: Record<string, AnnualWealthFlow> = {};
  const xirrFlows: CashFlowPoint[] = [];

  const ensureYear = (ms: number) => {
    const year = String(new Date(ms).getUTCFullYear());
    if (!annualMap[year]) {
      annualMap[year] = { year, netContribution: 0, dividendsReceived: 0 };
    }
    return annualMap[year];
  };

  let earliestTxMs: number | null = null;
  for (const tx of transactions) {
    const txMs = parseIsoDayMs(tx.date);
    if (txMs === null || txMs > todayMs) continue;
    const val = Math.abs(tx.total_value || 0);
    if (val <= EPS) continue;

    const txType = (tx.type || '').toUpperCase();
    if (txType === 'BUY') {
      ensureYear(txMs).netContribution += val;
      xirrFlows.push({ dateMs: txMs, amount: -val });
      if (earliestTxMs === null || txMs < earliestTxMs) earliestTxMs = txMs;
    } else if (txType === 'SELL' || txType === 'MATURITY') {
      ensureYear(txMs).netContribution -= val;
      xirrFlows.push({ dateMs: txMs, amount: val });
    }
  }

  let receivedRvDividends = 0;
  for (const d of dividends) {
    if (d.is_accrued) continue;
    const payMs = parseIsoDayMs(d.payment_date) ?? parseIsoDayMs(d.cum_date);
    if (payMs === null || payMs > todayMs) continue;
    const amt = d.net_amount || d.gross_amount || 0;
    if (amt <= EPS) continue;

    receivedRvDividends += amt;
    ensureYear(payMs).dividendsReceived += amt;
    xirrFlows.push({ dateMs: payMs, amount: amt });
  }

  if (currentTotalValue > EPS) {
    xirrFlows.push({ dateMs: todayMs, amount: currentTotalValue });
  }

  const netContributions = totalInvested;
  const marketAndRfGain = currentTotalValue - totalInvested;
  const snowballGain = marketAndRfGain + receivedRvDividends;
  const totalWealthGenerated = currentTotalValue + receivedRvDividends;

  const baseScale = Math.max(netContributions, totalWealthGenerated);
  const contributionsSharePct =
    baseScale > EPS ? Math.max(0, Math.min(100, (netContributions / baseScale) * 100)) : 0;
  const snowballSharePct =
    baseScale > EPS ? Math.max(0, Math.min(100, (snowballGain / baseScale) * 100)) : 0;

  const xirrAnnualPct = solveAnnualXirr(xirrFlows);

  const inceptionMs = parseIsoDayMs(inceptionDateIso) ?? earliestTxMs;
  let twrrAnnualPct: number | null = null;
  if (inceptionMs !== null && twrrTotalPct > -99) {
    const spanYears = (todayMs - inceptionMs) / YEAR_MS;
    if (spanYears >= 30 / 365.25) {
      twrrAnnualPct = (Math.pow(1 + twrrTotalPct / 100, 1 / spanYears) - 1) * 100;
    }
  }

  let timingVerdict: 'positive' | 'negative' | 'neutral' | null = null;
  if (xirrAnnualPct !== null && twrrAnnualPct !== null) {
    const diff = xirrAnnualPct - twrrAnnualPct;
    if (diff >= 0.5 - EPS) timingVerdict = 'positive';
    else if (diff <= -0.5 + EPS) timingVerdict = 'negative';
    else timingVerdict = 'neutral';
  }

  const annualFlows = Object.values(annualMap).sort((a, b) => a.year.localeCompare(b.year));

  return {
    currentTotalValue,
    netContributions,
    marketAndRfGain,
    receivedRvDividends,
    snowballGain,
    totalWealthGenerated,
    contributionsSharePct,
    snowballSharePct,
    xirrAnnualPct,
    twrrAnnualPct,
    timingVerdict,
    annualFlows,
  };
}

export interface MacroStressScenariosResult {
  totalValue: number;
  ratesShock: {
    exposedValue: number;
    exposedPct: number;
    annualNetPlus2pp: number;
    annualNetMinus2pp: number;
  };
  inflationShock: {
    ipcaLinkedValue: number;
    realRvValue: number;
    prefixedValue: number;
    realAndIpcaProtectedPct: number;
    prefixedPct: number;
    ipcaAnnualExtraPlus2pp: number;
  };
  fxShock: {
    fxExposedValue: number;
    fxExposurePct: number;
    deltaPlus10Pct: number;
    deltaMinus10Pct: number;
    deltaPlus20Pct: number;
    deltaMinus20Pct: number;
    fxMonthlyIncomeBase: number;
    incomeDeltaPlus10Monthly: number;
    incomeDeltaMinus10Monthly: number;
    incomeDeltaPlus20Monthly: number;
    incomeDeltaMinus20Monthly: number;
  };
  equityCrashShock: {
    rvValue: number;
    fixedValue: number;
    loss20: number;
    loss30: number;
    portfolioDrop20Pct: number;
    portfolioDrop30Pct: number;
    recoveryMonths20: number | null;
  };
}

function getFiNetFactor(p: FixedIncomePosition): number {
  const assetType = (p.asset?.type || '').toUpperCase();
  if (TAX_FREE_FI_TYPES.has(assetType)) return 1;
  const irFrac = p.ir_rate && p.ir_rate > EPS ? p.ir_rate / 100 : 0.15;
  return Math.max(0, 1 - irFrac);
}

export function computeMacroStressScenarios(input: {
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  macroRates: MacroRates;
  forwardMonthlyIncome: number;
  monthlyContribution: number;
}): MacroStressScenariosResult {
  const {
    positions,
    fiPositions,
    treasuryPositions,
    forwardMonthlyIncome,
    monthlyContribution,
  } = input;

  let rvValue = 0;
  let realRvValue = 0;
  let fxExposedValue = 0;
  let fxMonthlyIncomeBase = 0;

  for (const p of positions) {
    const val = p.current_value || 0;
    if (val <= EPS) continue;
    rvValue += val;
    if (INFLATION_REAL_RV_TYPES.has(p.type)) {
      realRvValue += val;
    }
    if (p.currency === 'USD' || FX_SENSITIVE_TYPES.has(p.type)) {
      fxExposedValue += val;
      const dyPct = p.dividend_yield || 0;
      if (dyPct > EPS) {
        fxMonthlyIncomeBase += (val * (dyPct / 100)) / 12;
      }
    }
  }

  let fixedValue = 0;
  let postFixedNetExposed = 0;
  let postFixedGrossExposed = 0;
  let ipcaLinkedValue = 0;
  let ipcaNetExposed = 0;
  let prefixedValue = 0;

  for (const p of fiPositions) {
    const val = p.net_value ?? 0;
    if (val <= EPS) continue;
    fixedValue += val;

    const indexer = (p.asset?.indexer || p.asset?.debt_type || '').toUpperCase();
    const netFactor = getFiNetFactor(p);

    if (indexer === 'CDI' || indexer === 'POS' || indexer === 'SELIC') {
      postFixedGrossExposed += val;
      postFixedNetExposed += val * ((p.asset?.rate ?? 100) / 100) * netFactor;
    } else if (indexer === 'IPCA' || indexer === 'IPCA+' || indexer === 'HIBRIDO') {
      ipcaLinkedValue += val;
      ipcaNetExposed += val * netFactor;
    } else if (indexer === 'PREFIXADO' || indexer === 'PRE') {
      prefixedValue += val;
    }
  }

  for (const tp of treasuryPositions) {
    const val = tp.net_value ?? 0;
    if (val <= EPS) continue;
    fixedValue += val;

    const tType = (tp.treasury_type || '').toUpperCase();
    if (tType === 'SELIC') {
      postFixedGrossExposed += val;
      postFixedNetExposed += val * 0.85;
    } else if (tType.includes('IPCA')) {
      ipcaLinkedValue += val;
      ipcaNetExposed += val * 0.85;
    } else {
      prefixedValue += val;
    }
  }

  const totalValue = rvValue + fixedValue;
  const pctOf = (part: number) => (totalValue > EPS ? (part / totalValue) * 100 : 0);

  const annualNetPlus2pp = postFixedNetExposed * 0.02;
  const loss20 = rvValue * 0.2;
  const loss30 = rvValue * 0.3;
  const monthlyFlow = Math.max(0, forwardMonthlyIncome) + Math.max(0, monthlyContribution);

  return {
    totalValue,
    ratesShock: {
      exposedValue: postFixedGrossExposed,
      exposedPct: pctOf(postFixedGrossExposed),
      annualNetPlus2pp,
      annualNetMinus2pp: -annualNetPlus2pp,
    },
    inflationShock: {
      ipcaLinkedValue,
      realRvValue,
      prefixedValue,
      realAndIpcaProtectedPct: pctOf(ipcaLinkedValue + realRvValue),
      prefixedPct: pctOf(prefixedValue),
      ipcaAnnualExtraPlus2pp: ipcaNetExposed * 0.02,
    },
    fxShock: {
      fxExposedValue,
      fxExposurePct: pctOf(fxExposedValue),
      deltaPlus10Pct: fxExposedValue * 0.1,
      deltaMinus10Pct: -fxExposedValue * 0.1,
      deltaPlus20Pct: fxExposedValue * 0.2,
      deltaMinus20Pct: -fxExposedValue * 0.2,
      fxMonthlyIncomeBase,
      incomeDeltaPlus10Monthly: fxMonthlyIncomeBase * 0.1,
      incomeDeltaMinus10Monthly: -fxMonthlyIncomeBase * 0.1,
      incomeDeltaPlus20Monthly: fxMonthlyIncomeBase * 0.2,
      incomeDeltaMinus20Monthly: -fxMonthlyIncomeBase * 0.2,
    },
    equityCrashShock: {
      rvValue,
      fixedValue,
      loss20,
      loss30,
      portfolioDrop20Pct: pctOf(loss20),
      portfolioDrop30Pct: pctOf(loss30),
      recoveryMonths20: monthlyFlow > EPS && loss20 > EPS ? Math.ceil(loss20 / monthlyFlow) : null,
    },
  };
}

export interface ValuationRadarItem {
  ticker: string;
  category: string;
  currentPrice: number;
  ceilingPrice: number;
  basis: 'Graham' | 'Bazin' | 'VP';
  discountPct: number;
  status: 'discounted' | 'fair' | 'stretched';
  isPriorityContribution: boolean;
}

export function computeValuationRadar(
  positions: Position[],
  targetAlloc: Record<string, number>,
  totalPortfolioValue: number
): ValuationRadarItem[] {
  const categoryValues: Record<string, number> = {};
  for (const p of positions) {
    const cat = getAssetCategory(p.type);
    categoryValues[cat] = (categoryValues[cat] || 0) + (p.current_value || 0);
  }

  const items: ValuationRadarItem[] = [];
  for (const p of positions) {
    const price = p.current_price ?? 0;
    if (price <= EPS) continue;

    const candidates: { basis: 'Graham' | 'Bazin' | 'VP'; ceilingPrice: number; discountPct: number }[] = [];
    if (p.graham_value && p.graham_value > EPS) {
      candidates.push({
        basis: 'Graham',
        ceilingPrice: p.graham_value,
        discountPct: ((p.graham_value - price) / p.graham_value) * 100,
      });
    }
    if (p.bazin_value && p.bazin_value > EPS) {
      candidates.push({
        basis: 'Bazin',
        ceilingPrice: p.bazin_value,
        discountPct: ((p.bazin_value - price) / p.bazin_value) * 100,
      });
    }
    if (isFII(p.type) && p.pvp && p.pvp > EPS) {
      const vpPrice = price / p.pvp;
      candidates.push({
        basis: 'VP',
        ceilingPrice: vpPrice,
        discountPct: ((vpPrice - price) / vpPrice) * 100,
      });
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.discountPct - a.discountPct);
    const best = candidates[0];

    const status: 'discounted' | 'fair' | 'stretched' =
      best.discountPct > 5 + EPS ? 'discounted' : best.discountPct >= -5 - EPS ? 'fair' : 'stretched';

    const category = getAssetCategory(p.type);
    const currentCategoryPct =
      totalPortfolioValue > EPS ? ((categoryValues[category] || 0) / totalPortfolioValue) * 100 : 0;
    const isPriorityContribution =
      best.discountPct > EPS && (targetAlloc[category] || 0) > currentCategoryPct + 0.5;

    items.push({
      ticker: p.ticker,
      category,
      currentPrice: price,
      ceilingPrice: best.ceilingPrice,
      basis: best.basis,
      discountPct: best.discountPct,
      status,
      isPriorityContribution,
    });
  }

  return items.sort((a, b) => b.discountPct - a.discountPct);
}

export interface AssetDividendPaybackItem {
  ticker: string;
  totalCost: number;
  totalReceived: number;
  paybackPct: number;
  yocPct: number;
  currentDyPct: number;
}

export function computeAssetDividendPayback(
  positions: Position[],
  dividends: CalculatedDividend[],
  referenceDate?: Date
): AssetDividendPaybackItem[] {
  const ref = referenceDate ?? new Date();
  const todayMs = getTodayUtcMs(ref);
  const twelveMonthsAgoMs = Date.UTC(ref.getFullYear() - 1, ref.getMonth(), ref.getDate());

  const divTotals: Record<string, { allTime: number; last12m: number }> = {};
  for (const d of dividends) {
    if (d.is_accrued) continue;
    const payMs = parseIsoDayMs(d.payment_date) ?? parseIsoDayMs(d.cum_date);
    if (payMs === null || payMs > todayMs) continue;
    const amt = d.net_amount || d.gross_amount || 0;
    if (amt <= EPS) continue;

    if (!divTotals[d.ticker]) {
      divTotals[d.ticker] = { allTime: 0, last12m: 0 };
    }
    divTotals[d.ticker].allTime += amt;
    if (payMs >= twelveMonthsAgoMs) {
      divTotals[d.ticker].last12m += amt;
    }
  }

  const items: AssetDividendPaybackItem[] = [];
  for (const p of positions) {
    const cost = p.total_cost || 0;
    const val = p.current_value || 0;
    if (cost <= EPS && val <= EPS) continue;

    const stats = divTotals[p.ticker] || { allTime: 0, last12m: 0 };
    const yocPct = cost > EPS ? (stats.last12m / cost) * 100 : 0;
    const currentDyPct =
      val > EPS && stats.last12m > EPS ? (stats.last12m / val) * 100 : (p.dividend_yield || 0);
    const paybackPct = cost > EPS ? (stats.allTime / cost) * 100 : 0;

    if (stats.allTime <= EPS && currentDyPct <= EPS) continue;

    items.push({
      ticker: p.ticker,
      totalCost: cost,
      totalReceived: stats.allTime,
      paybackPct,
      yocPct,
      currentDyPct,
    });
  }

  return items.sort((a, b) => {
    const diff = b.paybackPct - a.paybackPct;
    if (Math.abs(diff) > EPS) return diff;
    return b.yocPct - a.yocPct;
  });
}
