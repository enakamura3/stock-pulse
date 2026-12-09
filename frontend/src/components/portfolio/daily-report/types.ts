import { Position, CalculatedDividend } from '../types';

export type SortKey = 'ticker' | 'previousClose' | 'current_price' | 'daily_change' | 'daily_change_percent' | 'impact';
export type SortDir = 'asc' | 'desc';

export interface AssetTypeBadge {
  label: string;
  color: string;
}

export interface EnrichedPosition {
  pos: Position;
  percent: number;
  absChange: number;
  currentPrice: number;
  previousClose: number;
  qty: number;
  rate: number;
  impact: number;
  portfolioWeight: number;
}

export interface DailyBreadth {
  up: number;
  down: number;
  flat: number;
}

export interface DayOpportunity {
  ticker: string;
  typeLabel: string;
  dailyPercent: number;
  currentPrice: number;
  currency: string;
  targetLabel: string;
  discountPct: number;
}

export interface FixedIncomeMaturityAlert {
  id: string;
  label: string;
  category: string;
  daysToMaturity: number;
  isMatured: boolean;
  netValue: number;
}

export interface DailyReportCalculations {
  equityDailyChange: number;
  totalDailyChange: number;
  totalPortfolioValue: number;
  totalDailyPercent: number;
  isDailyPos: boolean;
  totalEstimatedFixedIncomeGain: number;
  fiDailyGain: number;
  treasuryDailyGain: number;
  totalFixedIncomeValue: number;
  totalTreasuryValue: number;
  breadth: DailyBreadth;
  alphaVsIbovPp: number | null;
  fxEffectToday: number | null;
  todayDividends: CalculatedDividend[];
  totalTodayDividends: number;
  upcomingPayments7d: CalculatedDividend[];
  upcomingCumDates7d: CalculatedDividend[];
  dayOpportunities: DayOpportunity[];
  maturityAlerts: FixedIncomeMaturityAlert[];
  enrichedPositions: EnrichedPosition[];
  sortedRows: EnrichedPosition[];
  topRisers: EnrichedPosition[];
  topFallers: EnrichedPosition[];
  topRisersByImpact: EnrichedPosition[];
  topFallersByImpact: EnrichedPosition[];
  sortKey: SortKey;
  sortDir: SortDir;
  handleSort: (key: SortKey) => void;
  getAssetTypeBadge: (pos: Position) => AssetTypeBadge | null;
}
