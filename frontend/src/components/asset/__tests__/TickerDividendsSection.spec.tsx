import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import TickerDividendsSection from '../TickerDividendsSection';
import { AssetDividendItem, TickerDividendItem } from '../types';

describe('TickerDividendsSection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders 12m summary, highlights user dividends and paginates list', () => {
    const marketDivs: AssetDividendItem[] = Array.from({ length: 12 }, (_, idx) => ({
      type: idx === 0 ? 'JCP' : 'Dividendo',
      gross_amount: 1.0,
      net_amount: idx === 0 ? 0.85 : 1.0,
      cum_date: `2026-0${Math.max(1, 6 - (idx % 5))}-05T00:00:00Z`,
      payment_date: idx === 0 ? '2026-06-25T00:00:00Z' : '2026-05-15T00:00:00Z',
      currency: 'BRL',
    }));

    const userDivs: TickerDividendItem[] = [
      {
        asset_id: 'a1',
        ticker: 'ABCD11.SA',
        cum_date: marketDivs[0].cum_date,
        payment_date: marketDivs[0].payment_date,
        gross_amount: 100,
        net_amount: 85,
        currency: 'BRL',
        type: 'JCP',
        quantity: 100,
        per_share_amount: 1,
        asset_type: 'STOCK_BR',
        asset_name: 'Fundo Exemplo',
        portfolio_id: 'p1',
        portfolio_name: 'Principal',
      },
    ];

    render(
      <TickerDividendsSection
        dividends={marketDivs}
        isLoading={false}
        currency="BRL"
        currentPrice={100}
        userDividends={userDivs}
      />
    );

    expect(screen.getByText(/\[ 12 EVENTOS \]/i)).toBeInTheDocument();
    expect(screen.getByText(/11\.00%/)).toBeInTheDocument();
    expect(screen.getAllByText(/⏳ A receber/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Página 1 de 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Próxima/i }));
    expect(screen.getByText('Página 2 de 2')).toBeInTheDocument();
  });

  it('renders empty state when no dividends exist', () => {
    render(
      <TickerDividendsSection
        dividends={[]}
        isLoading={false}
        currency="USD"
      />
    );

    expect(screen.getByText(/Nenhum provento registrado para este ativo/i)).toBeInTheDocument();
  });
});
