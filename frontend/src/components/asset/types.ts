import type { CalculatedDividend, Transaction } from '@/components/portfolio/types';

export interface FundamentalsDTO {
  ticker: string;
  eps: number;
  book_value: number;
  dividend_yield: number;
  graham_value: number;
  bazin_value: number;
  pe: number;
  pvp: number;
  current_price: number;
  currency: string;
}

export interface HistoricalPricePoint {
  timestamp: number;
  date: string;
  close: number;
}

export interface AssetDividendItem {
  type: string;
  gross_amount: number;
  net_amount: number;
  cum_date: string;
  payment_date: string;
  currency: string;
}

export interface TickerTransactionItem extends Transaction {
  portfolio_name: string;
}

export interface TickerDividendItem extends CalculatedDividend {
  portfolio_id: string;
  portfolio_name: string;
}

export interface TickerPortfolioPosition {
  portfolio_id: string;
  portfolio_name: string;
  is_default: boolean;
  status: 'ACTIVE' | 'CLOSED' | 'NONE';
  currency: string;
  base_currency: string;
  quantity: number;
  average_price: number;
  total_cost: number;
  current_price: number;
  current_value: number;
  profit_loss: number;
  return_percent: number;
  realized_pnl: number;
  dividends_received: number;
  dividends_provisioned: number;
  total_return: number;
  total_return_percent: number;
  yield_on_cost: number;
  portfolio_weight_pct: number;
  buy_count: number;
  sell_count: number;
  total_bought_qty: number;
  total_sold_qty: number;
  first_transaction_at?: string;
  last_transaction_at?: string;
  transactions: TickerTransactionItem[];
  dividends: TickerDividendItem[];
}

export interface TickerCustodyResponse {
  resolved_ticker: string;
  asset_name?: string;
  asset_type: string;
  currency: string;
  consolidated: TickerPortfolioPosition;
  portfolios: TickerPortfolioPosition[];
}
