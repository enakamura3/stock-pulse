import { Position, CalculatedDividend, FixedIncomePosition, PerformancePoint, TreasuryPosition } from '../types';

export interface PortfolioAnalysisProps {
  positions: Position[];
  dividends: CalculatedDividend[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions?: TreasuryPosition[];
  performanceData: PerformancePoint[];
  kpiCurrency: string;
}

export interface BenchmarkPoint {
  date: string;
  label: string;
  fullDate: string;
  portfolio: number;
  cdi: number;
  ipca: number;
  ipcaPlus: number;
  ifix: number;
  ibov: number;
  idiv: number;
  sp500: number;
  usd: number;
  mix: number;
}
