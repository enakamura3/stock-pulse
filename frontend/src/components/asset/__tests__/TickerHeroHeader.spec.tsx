import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import TickerHeroHeader from '../TickerHeroHeader';
import { Quote, Watchlist } from '@/components/dashboard/types';
import { apiFetch } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

describe('TickerHeroHeader', () => {
  const sampleQuote: Quote = {
    ticker: 'PETR4.SA',
    name: 'Petrobras PN',
    price: 40.0,
    change: 1.5,
    change_percent: 3.9,
    open: 38.8,
    previous_close: 38.5,
    high: 40.2,
    low: 38.6,
    volume: 1234567,
    currency: 'BRL',
  };

  const watchlists: Watchlist[] = [
    {
      id: 'wl-1',
      name: 'Favoritos BR',
      user_id: 'u1',
      created_at: '2025-01-01',
      items: [{ id: 'i-1', watchlist_id: 'wl-1', ticker: 'PETR4.SA', added_at: '2025-01-01' }],
    },
    {
      id: 'wl-2',
      name: 'Dividendos',
      user_id: 'u1',
      created_at: '2025-01-01',
      items: [],
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders loading state and error state when quote is absent', () => {
    const { rerender } = render(
      <TickerHeroHeader
        tickerParam="PETR4.SA"
        quote={null}
        isLoadingQuote={true}
        quoteError={null}
        priceFlashing={{}}
        activeFavorited={false}
        isAddingToWatchlist={false}
        watchlists={[]}
        activeWatchlistId=""
        onSelectWatchlist={vi.fn()}
        onToggleFavorite={vi.fn()}
        onOpenAlertModal={vi.fn()}
        onOpenTransactionModal={vi.fn()}
        onRefreshQuote={vi.fn()}
        onSelectSearchTicker={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByText(/Carregando cotação de PETR4\.SA/i)).toBeInTheDocument();

    rerender(
      <TickerHeroHeader
        tickerParam="UNKNOWN"
        quote={null}
        isLoadingQuote={false}
        quoteError="Cotação não encontrada"
        priceFlashing={{}}
        activeFavorited={false}
        isAddingToWatchlist={false}
        watchlists={[]}
        activeWatchlistId=""
        onSelectWatchlist={vi.fn()}
        onToggleFavorite={vi.fn()}
        onOpenAlertModal={vi.fn()}
        onOpenTransactionModal={vi.fn()}
        onRefreshQuote={vi.fn()}
        onSelectSearchTicker={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByText(/Cotação não encontrada/i)).toBeInTheDocument();
  });

  it('renders quote, flashing colors, watchlists selector, negative variation and zero intraday fallbacks', () => {
    const onSelectWatchlist = vi.fn();
    const onToggleFavorite = vi.fn();
    const onOpenAlertModal = vi.fn();
    const onOpenTransactionModal = vi.fn();
    const onRefreshQuote = vi.fn();
    const onBack = vi.fn();

    const { rerender } = render(
      <TickerHeroHeader
        tickerParam="PETR4.SA"
        quote={sampleQuote}
        isLoadingQuote={false}
        quoteError={null}
        assetType="STOCK_BR"
        priceFlashing={{ 'PETR4.SA': 'up' }}
        activeFavorited={true}
        isAddingToWatchlist={false}
        watchlists={watchlists}
        activeWatchlistId="wl-1"
        onSelectWatchlist={onSelectWatchlist}
        onToggleFavorite={onToggleFavorite}
        onOpenAlertModal={onOpenAlertModal}
        onOpenTransactionModal={onOpenTransactionModal}
        onRefreshQuote={onRefreshQuote}
        onSelectSearchTicker={vi.fn()}
        onBack={onBack}
      />
    );

    expect(screen.getByText('Ações (B3)')).toBeInTheDocument();
    expect(screen.getByText('1.234.567')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Remover dos Favoritos'));
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText('Selecionar lista de favoritos'), {
      target: { value: 'wl-2' },
    });
    expect(onSelectWatchlist).toHaveBeenCalledWith('wl-2');

    fireEvent.click(screen.getByRole('button', { name: /← Voltar/i }));
    expect(onBack).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /\+ Lançar Operação/i }));
    expect(onOpenTransactionModal).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /🔔 Criar Alerta/i }));
    expect(onOpenAlertModal).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /🔄 Atualizar/i }));
    expect(onRefreshQuote).toHaveBeenCalledTimes(1);

    // Negative change, down flash, zero intraday fields
    rerender(
      <TickerHeroHeader
        tickerParam="AAPL"
        quote={{
          ticker: 'AAPL',
          name: '',
          price: 180.0,
          change: -2.0,
          change_percent: -1.1,
          open: 0,
          previous_close: 0,
          high: 0,
          low: 0,
          volume: 0,
          currency: 'USD',
        }}
        isLoadingQuote={false}
        quoteError={null}
        priceFlashing={{ AAPL: 'down' }}
        activeFavorited={false}
        isAddingToWatchlist={false}
        watchlists={watchlists}
        activeWatchlistId="wl-2"
        onSelectWatchlist={onSelectWatchlist}
        onToggleFavorite={onToggleFavorite}
        onOpenAlertModal={onOpenAlertModal}
        onOpenTransactionModal={onOpenTransactionModal}
        onRefreshQuote={onRefreshQuote}
        onSelectSearchTicker={vi.fn()}
        onBack={onBack}
      />
    );

    expect(screen.getByLabelText('Adicionar aos Favoritos')).toHaveTextContent('☆');
    expect(screen.getAllByText('—')).toHaveLength(5);
  });

  it('handles debounced quick search, focus reopening dropdown, selection, and API error catch', async () => {
    vi.useFakeTimers();
    const onSelectSearchTicker = vi.fn();

    (apiFetch as any)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ ticker: 'VALE3.SA', name: 'Vale ON', exchange: 'B3' }],
      })
      .mockRejectedValueOnce(new Error('network error'));

    render(
      <TickerHeroHeader
        tickerParam="PETR4.SA"
        quote={sampleQuote}
        isLoadingQuote={false}
        quoteError={null}
        priceFlashing={{}}
        activeFavorited={false}
        isAddingToWatchlist={false}
        watchlists={[]}
        activeWatchlistId=""
        onSelectWatchlist={vi.fn()}
        onToggleFavorite={vi.fn()}
        onOpenAlertModal={vi.fn()}
        onOpenTransactionModal={vi.fn()}
        onRefreshQuote={vi.fn()}
        onSelectSearchTicker={onSelectSearchTicker}
        onBack={vi.fn()}
      />
    );

    const searchInput = screen.getByPlaceholderText(/Pesquise ativos/i);
    fireEvent.change(searchInput, { target: { value: 'VALE' } });

    await React.act(async () => {
      vi.advanceTimersByTime(360);
    });

    expect(screen.getByText('VALE3.SA')).toBeInTheDocument();

    // Focus input when results already populated
    fireEvent.focus(searchInput);

    // Select asset from dropdown
    fireEvent.click(screen.getByText('VALE3.SA'));
    expect(onSelectSearchTicker).toHaveBeenCalledWith('VALE3.SA');

    // Type another query that rejects to exercise catch block
    fireEvent.change(searchInput, { target: { value: 'ERR' } });
    await React.act(async () => {
      vi.advanceTimersByTime(360);
    });
    expect(apiFetch).toHaveBeenCalledWith('/assets/search?q=ERR');
  });
});
