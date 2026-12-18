import { CalculatedDividend, Position } from '../types';
import { MacroRates } from '../helpers';

const EPS = 1e-6;

export interface AssetRange52WItem {
  ticker: string;
  asset_type: string;
  currency: string;
  current_price: number;
  low_52w: number;
  high_52w: number;
  range_position_pct: number;
  drawdown_from_high_pct: number;
  weight_pct: number;
  sample_days: number;
}

export interface CorrelationPairItem {
  ticker_a: string;
  ticker_b: string;
  correlation: number;
  overlap_days: number;
  combined_weight_pct: number;
}

export interface PortfolioMarketInsightsResponse {
  as_of_date: string;
  range_52w: AssetRange52WItem[];
  has_correlation_data: boolean;
  avg_pair_correlation: number;
  false_diversification_alert: boolean;
  high_correlation_pairs: CorrelationPairItem[];
  diversifier_pairs: CorrelationPairItem[];
}

export interface EquityRiskPremiumResult {
  totalRvValue: number;
  avgPE: number | null;
  earningsYieldPct: number | null;
  rvDyPct: number;
  cdiNetPct: number;
  cdiRealNetPct: number;
  eySpreadVsCdiNetPp: number | null;
  dySpreadVsRealRfPp: number;
  verdict: 'attractive' | 'neutral' | 'compressed' | 'no_rv';
}

function parseIsoDayMs(iso: string | undefined): number | null {
  if (!iso || iso.startsWith('0001')) return null;
  const parts = iso.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

export function computeEquityRiskPremium(input: {
  positions: Position[];
  dividends: CalculatedDividend[];
  macroRates: MacroRates;
  referenceDate?: Date;
}): EquityRiskPremiumResult {
  const { positions, dividends, macroRates, referenceDate } = input;
  const ref = referenceDate ?? new Date();
  const todayMs = Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const twelveMonthsAgoMs = Date.UTC(ref.getFullYear() - 1, ref.getMonth(), ref.getDate());

  const totalRvValue = positions.reduce((s, p) => s + (p.current_value || 0), 0);

  let peWeightSum = 0;
  let peWeightedSum = 0;
  let dyWeightedSum = 0;

  for (const p of positions) {
    const val = p.current_value || 0;
    if (val <= EPS) continue;
    if (p.pe && p.pe > EPS) {
      peWeightedSum += p.pe * val;
      peWeightSum += val;
    }
    if (p.dividend_yield && p.dividend_yield > EPS) {
      dyWeightedSum += p.dividend_yield * val;
    }
  }

  const avgPE = peWeightSum > EPS ? peWeightedSum / peWeightSum : null;
  const earningsYieldPct = avgPE !== null && avgPE > EPS ? (1 / avgPE) * 100 : null;

  let trailingDiv12m = 0;
  for (const d of dividends) {
    if (d.is_accrued) continue;
    const payMs = parseIsoDayMs(d.payment_date) ?? parseIsoDayMs(d.cum_date);
    if (payMs === null || payMs < twelveMonthsAgoMs || payMs > todayMs) continue;
    const amt = d.net_amount || d.gross_amount || 0;
    if (amt > EPS) {
      trailingDiv12m += amt;
    }
  }

  let rvDyPct = 0;
  if (totalRvValue > EPS) {
    rvDyPct = trailingDiv12m > EPS ? (trailingDiv12m / totalRvValue) * 100 : dyWeightedSum / totalRvValue;
  }

  const cdiNetPct = macroRates.cdiAnnual * 0.85;
  const cdiRealNetPct = (((1 + cdiNetPct / 100) / (1 + macroRates.ipcaAnnual / 100)) - 1) * 100;

  const eySpreadVsCdiNetPp = earningsYieldPct !== null ? earningsYieldPct - cdiNetPct : null;
  const dySpreadVsRealRfPp = rvDyPct - cdiRealNetPct;

  let verdict: 'attractive' | 'neutral' | 'compressed' | 'no_rv' = 'no_rv';
  if (totalRvValue > EPS) {
    const referenceSpread = eySpreadVsCdiNetPp ?? dySpreadVsRealRfPp;
    if (referenceSpread >= 2.0 - EPS) {
      verdict = 'attractive';
    } else if (referenceSpread >= -1.0 - EPS) {
      verdict = 'neutral';
    } else {
      verdict = 'compressed';
    }
  }

  return {
    totalRvValue,
    avgPE,
    earningsYieldPct,
    rvDyPct,
    cdiNetPct,
    cdiRealNetPct,
    eySpreadVsCdiNetPp,
    dySpreadVsRealRfPp,
    verdict,
  };
}

export function classify52WZone(rangePositionPct: number): 'near_low' | 'mid_range' | 'near_high' {
  if (rangePositionPct <= 25 + EPS) return 'near_low';
  if (rangePositionPct >= 75 - EPS) return 'near_high';
  return 'mid_range';
}

export function classifyCorrelationLevel(avgCorr: number): 'low' | 'moderate' | 'high' {
  if (avgCorr >= 0.65 - EPS) return 'high';
  if (avgCorr >= 0.35 - EPS) return 'moderate';
  return 'low';
}
