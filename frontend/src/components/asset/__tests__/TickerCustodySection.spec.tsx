import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import TickerCustodySection from '../TickerCustodySection';
import { TickerCustodyResponse } from '../types';

describe('TickerCustodySection', () => {
  const baseCustody: TickerCustodyResponse = {
    resolved_ticker: 'PETR4.SA',
    asset_name: 'Petrobras PN',
    asset_type: 'STOCK_BR',
    currency: 'BRL',
    consolidated: {
      portfolio_id: 'CONSOLIDATED',
      portfolio_name: 'Consolidado (Todas as Carteiras)',
      is_default: false,
      status: 'ACTIVE',
      currency: 'BRL',
      base_currency: 'BRL',
      quantity: 100,
      average_price: 30,
      total_cost: 3000,
      current_price: 40,
      current_value: 4000,
      profit_loss: 1000,
      return_percent: 33.33,
      realized_pnl: 500,
      dividends_received: 200,
      dividends_provisioned: 50,
      total_return: 1700,
      total_return_percent: 56.67,
      yield_on_cost: 6.67,
      portfolio_weight_pct: 40,
      buy_count: 2,
      sell_count: 1,
      total_bought_qty: 150,
      total_sold_qty: 50,
      first_transaction_at: '2025-01-10T00:00:00Z',
      last_transaction_at: '2025-06-10T00:00:00Z',
      transactions: [
        {
          id: 'tx-1',
          portfolio_id: 'p1',
          portfolio_name: 'Carteira Principal',
          asset_id: 'a1',
          type: 'BUY',
          quantity: 100,
          unit_price: 30,
          total_cost: 3000,
          fee: 0,
          exchange_rate: 1,
          executed_at: '2025-01-10T00:00:00Z',
          created_at: '2025-01-10T00:00:00Z',
        },
        {
          id: 'tx-2',
          portfolio_id: 'p2',
          portfolio_name: 'Carteira Trade',
          asset_id: 'a1',
          type: 'SELL',
          quantity: 50,
          unit_price: 30,
          total_cost: 1500,
          fee: 0,
          exchange_rate: 1,
          executed_at: '2025-06-10T00:00:00Z',
          created_at: '2025-06-10T00:00:00Z',
        },
      ],
      dividends: [
        {
          asset_id: 'a1',
          ticker: 'PETR4.SA',
          cum_date: '2025-03-01T00:00:00Z',
          payment_date: '2025-03-15T00:00:00Z',
          gross_amount: 200,
          net_amount: 200,
          currency: 'BRL',
          type: 'Dividendo',
          quantity: 100,
          per_share_amount: 2,
          asset_type: 'STOCK_BR',
          asset_name: 'Petrobras PN',
          portfolio_id: 'p1',
          portfolio_name: 'Carteira Principal',
        },
      ],
    },
    portfolios: [
      {
        portfolio_id: 'p1',
        portfolio_name: 'Carteira Principal',
        is_default: true,
        status: 'ACTIVE',
        currency: 'BRL',
        base_currency: 'BRL',
        quantity: 100,
        average_price: 30,
        total_cost: 3000,
        current_price: 40,
        current_value: 4000,
        profit_loss: 1000,
        return_percent: 33.33,
        realized_pnl: 0,
        dividends_received: 200,
        dividends_provisioned: 50,
        total_return: 1200,
        total_return_percent: 40,
        yield_on_cost: 6.67,
        portfolio_weight_pct: 40,
        buy_count: 1,
        sell_count: 0,
        total_bought_qty: 100,
        total_sold_qty: 0,
        first_transaction_at: '2025-01-10T00:00:00Z',
        last_transaction_at: '2025-01-10T00:00:00Z',
        transactions: [
          {
            id: 'tx-1',
            portfolio_id: 'p1',
            portfolio_name: 'Carteira Principal',
            asset_id: 'a1',
            type: 'BUY',
            quantity: 100,
            unit_price: 30,
            total_cost: 3000,
            fee: 0,
            exchange_rate: 1,
            executed_at: '2025-01-10T00:00:00Z',
            created_at: '2025-01-10T00:00:00Z',
          },
        ],
        dividends: [],
      },
      {
        portfolio_id: 'p2',
        portfolio_name: 'Carteira Trade',
        is_default: false,
        status: 'CLOSED',
        currency: 'BRL',
        base_currency: 'BRL',
        quantity: 0,
        average_price: 0,
        total_cost: 0,
        current_price: 40,
        current_value: 0,
        profit_loss: 0,
        return_percent: 0,
        realized_pnl: 500,
        dividends_received: 0,
        dividends_provisioned: 0,
        total_return: 500,
        total_return_percent: 50,
        yield_on_cost: 0,
        portfolio_weight_pct: 0,
        buy_count: 1,
        sell_count: 1,
        total_bought_qty: 50,
        total_sold_qty: 50,
        first_transaction_at: '2025-02-01T00:00:00Z',
        last_transaction_at: '2025-06-10T00:00:00Z',
        transactions: [
          {
            id: 'tx-2',
            portfolio_id: 'p2',
            portfolio_name: 'Carteira Trade',
            asset_id: 'a1',
            type: 'SELL',
            quantity: 50,
            unit_price: 30,
            total_cost: 1500,
            fee: 0,
            exchange_rate: 1,
            executed_at: '2025-06-10T00:00:00Z',
            created_at: '2025-06-10T00:00:00Z',
          },
        ],
        dividends: [],
      },
      {
        portfolio_id: 'p3',
        portfolio_name: 'Carteira Reserva',
        is_default: false,
        status: 'NONE',
        currency: 'BRL',
        base_currency: 'BRL',
        quantity: 0,
        average_price: 0,
        total_cost: 0,
        current_price: 40,
        current_value: 0,
        profit_loss: 0,
        return_percent: 0,
        realized_pnl: 0,
        dividends_received: 0,
        dividends_provisioned: 0,
        total_return: 0,
        total_return_percent: 0,
        yield_on_cost: 0,
        portfolio_weight_pct: 0,
        buy_count: 0,
        sell_count: 0,
        total_bought_qty: 0,
        total_sold_qty: 0,
        transactions: [],
        dividends: [],
      },
    ],
  };

  it('renders ACTIVE position KPIs, operations and portfolio selector', () => {
    const onSelectPortfolioId = vi.fn();
    render(
      <TickerCustodySection
        custody={baseCustody}
        isLoading={false}
        error={null}
        selectedPortfolioId="p1"
        onSelectPortfolioId={onSelectPortfolioId}
        onOpenTransactionModal={vi.fn()}
      />
    );

    expect(screen.getByText('🟢 Em Carteira')).toBeInTheDocument();
    expect(screen.getByText('Em 1 carteira')).toBeInTheDocument();
    expect(screen.getAllByText('100').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/YoC 12m:/i)).toBeInTheDocument();
    expect(screen.getByText(/6\.67%/i)).toBeInTheDocument();
    expect(screen.getByText('10/01/2025')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Consolidado (Todas)' }));
    expect(onSelectPortfolioId).toHaveBeenCalledWith('CONSOLIDATED');
  });

  it('renders CLOSED position badge and switches to dividends tab in CONSOLIDATED view', () => {
    render(
      <TickerCustodySection
        custody={baseCustody}
        isLoading={false}
        error={null}
        selectedPortfolioId="p2"
        onSelectPortfolioId={vi.fn()}
        onOpenTransactionModal={vi.fn()}
      />
    );

    expect(screen.getByText('⚪ Posição Encerrada')).toBeInTheDocument();
    expect(screen.getByText('Resultado nas Vendas')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Meus Proventos/i }));
    expect(screen.getByText(/Nenhum provento recebido ou provisionado/i)).toBeInTheDocument();
  });

  it('renders CONSOLIDATED table with portfolio column and user dividends', () => {
    render(
      <TickerCustodySection
        custody={baseCustody}
        isLoading={false}
        error={null}
        selectedPortfolioId="CONSOLIDATED"
        onSelectPortfolioId={vi.fn()}
        onOpenTransactionModal={vi.fn()}
      />
    );

    expect(screen.getByText('Carteira')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Meus Proventos \(1\)/i }));
    expect(screen.getByText('✓ Recebido')).toBeInTheDocument();
  });

  it('renders NONE state with jump links to other portfolios and CTA to register first buy', () => {
    const onSelectPortfolioId = vi.fn();
    const onOpenTxModal = vi.fn();

    render(
      <TickerCustodySection
        custody={baseCustody}
        isLoading={false}
        error={null}
        selectedPortfolioId="p3"
        onSelectPortfolioId={onSelectPortfolioId}
        onOpenTransactionModal={onOpenTxModal}
      />
    );

    expect(screen.getByText(/Você não possui posição ou operações para este ativo nesta carteira/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Carteira Principal \(100 un\.\)/i }));
    expect(onSelectPortfolioId).toHaveBeenCalledWith('p1');

    fireEvent.click(screen.getByRole('button', { name: /\+ Registrar Primeira Compra/i }));
    expect(onOpenTxModal).toHaveBeenCalledWith('p3');
  });

  it('renders loading and error states', () => {
    const { rerender } = render(
      <TickerCustodySection
        custody={null}
        isLoading={true}
        error={null}
        selectedPortfolioId="CONSOLIDATED"
        onSelectPortfolioId={vi.fn()}
        onOpenTransactionModal={vi.fn()}
      />
    );
    expect(screen.getByText('Calculando sua custódia...')).toBeInTheDocument();

    rerender(
      <TickerCustodySection
        custody={null}
        isLoading={false}
        error="Erro ao buscar custódia"
        selectedPortfolioId="CONSOLIDATED"
        onSelectPortfolioId={vi.fn()}
        onOpenTransactionModal={vi.fn()}
      />
    );
    expect(screen.getByText(/Erro ao buscar custódia/i)).toBeInTheDocument();
  });

  it('handles SPLIT, REVERSE_SPLIT, unknown tx types, fees, invalid/provisioned dates, and empty operations', () => {
    const onOpenTxModal = vi.fn();
    const edgeCustody: TickerCustodyResponse = {
      ...baseCustody,
      consolidated: {
        ...baseCustody.consolidated,
        current_value: 0,
        current_price: 20,
        profit_loss: -250,
        return_percent: -10.5,
        total_return: -150,
        total_return_percent: -5.0,
        transactions: [
          {
            id: 'tx-split',
            portfolio_id: 'p1',
            portfolio_name: 'Carteira Principal',
            asset_id: 'a1',
            type: 'SPLIT',
            quantity: 2,
            unit_price: 0,
            total_cost: 0,
            fee: 10,
            exchange_rate: 1,
            executed_at: '0001-01-01T00:00:00Z',
            created_at: '2025-01-01T00:00:00Z',
          },
          {
            id: 'tx-rsplit',
            portfolio_id: 'p1',
            portfolio_name: 'Carteira Principal',
            asset_id: 'a1',
            type: 'REVERSE_SPLIT',
            quantity: 10,
            unit_price: 0,
            total_cost: 0,
            fee: 0,
            exchange_rate: 1,
            executed_at: 'invalid-date',
            created_at: '2025-01-01T00:00:00Z',
          },
          {
            id: 'tx-custom',
            portfolio_id: 'p1',
            portfolio_name: 'Carteira Principal',
            asset_id: 'a1',
            type: 'CUSTOM_OP',
            quantity: 5,
            unit_price: 20,
            total_cost: 100,
            fee: 5,
            exchange_rate: 1,
            executed_at: '2025-04-01T00:00:00Z',
            created_at: '2025-04-01T00:00:00Z',
          },
        ],
        dividends: [
          {
            asset_id: 'a1',
            ticker: 'PETR4.SA',
            cum_date: '2099-01-01T00:00:00Z',
            payment_date: '2099-02-01T00:00:00Z',
            gross_amount: 50,
            net_amount: 50,
            currency: 'BRL',
            type: 'Dividendo',
            quantity: 100,
            per_share_amount: 0.5,
            asset_type: 'STOCK_BR',
            asset_name: 'Petrobras PN',
            portfolio_id: 'p1',
            portfolio_name: 'Carteira Principal',
          },
          {
            asset_id: 'a1',
            ticker: 'PETR4.SA',
            cum_date: '0001-01-01T00:00:00Z',
            payment_date: '0001-01-01T00:00:00Z',
            gross_amount: 10,
            net_amount: 10,
            currency: 'BRL',
            type: 'JCP',
            quantity: 10,
            per_share_amount: 1.0,
            asset_type: 'STOCK_BR',
            asset_name: 'Petrobras PN',
            portfolio_id: 'p1',
            portfolio_name: 'Carteira Principal',
          },
          {
            asset_id: 'a1',
            ticker: 'PETR4.SA',
            cum_date: '2025-05-01T00:00:00Z',
            payment_date: 'bad-date',
            gross_amount: 15,
            net_amount: 15,
            currency: 'BRL',
            type: 'Dividendo',
            quantity: 10,
            per_share_amount: 1.5,
            asset_type: 'STOCK_BR',
            asset_name: 'Petrobras PN',
            portfolio_id: 'p1',
            portfolio_name: 'Carteira Principal',
          },
        ],
      },
      portfolios: [
        ...baseCustody.portfolios,
        {
          ...baseCustody.portfolios[1],
          portfolio_id: 'p4',
          portfolio_name: 'Carteira Encerrada Sem Data',
          realized_pnl: -100,
          total_return: -100,
          first_transaction_at: undefined,
          last_transaction_at: undefined,
          transactions: [],
        },
        {
          ...baseCustody.portfolios[0],
          portfolio_id: 'p5',
          portfolio_name: 'Outra Ativa',
          status: 'ACTIVE',
        },
      ],
    };

    const { rerender } = render(
      <TickerCustodySection
        custody={edgeCustody}
        isLoading={false}
        error={null}
        selectedPortfolioId="CONSOLIDATED"
        onSelectPortfolioId={vi.fn()}
        onOpenTransactionModal={onOpenTxModal}
      />
    );

    expect(screen.getByText('Em 2 carteiras')).toBeInTheDocument();
    expect(screen.getByText('1:2')).toBeInTheDocument();
    expect(screen.getByText('10:1')).toBeInTheDocument();
    expect(screen.getByText('CUSTOM_OP')).toBeInTheDocument();
    expect(screen.getByText('--')).toBeInTheDocument();
    expect(screen.getByText('invalid-date')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Meus Proventos \(3\)/i }));
    expect(screen.getAllByText('⏳ Provisionado')).toHaveLength(3);

    // Closed portfolio with empty operations and missing dates + negative PnL
    rerender(
      <TickerCustodySection
        custody={edgeCustody}
        isLoading={false}
        error={null}
        selectedPortfolioId="p4"
        onSelectPortfolioId={vi.fn()}
        onOpenTransactionModal={onOpenTxModal}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Operações \(0\)/i }));
    expect(screen.getByText('Nenhuma operação registrada.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /\+ Comprar Novamente/i }));
    expect(onOpenTxModal).toHaveBeenCalledWith('p4');

    // NONE in CONSOLIDATED view
    const allNoneCustody: TickerCustodyResponse = {
      ...baseCustody,
      consolidated: {
        ...baseCustody.consolidated,
        status: 'NONE',
        transactions: [],
        dividends: [],
      },
      portfolios: [],
    };
    rerender(
      <TickerCustodySection
        custody={allNoneCustody}
        isLoading={false}
        error={null}
        selectedPortfolioId="CONSOLIDATED"
        onSelectPortfolioId={vi.fn()}
        onOpenTransactionModal={onOpenTxModal}
      />
    );
    expect(screen.getByText(/em nenhuma carteira/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /\+ Registrar Primeira Compra/i }));
    expect(onOpenTxModal).toHaveBeenCalledWith(undefined);
  });
});
