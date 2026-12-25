import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import TaxEfficiencySection from '../TaxEfficiencySection';

describe('TaxEfficiencySection', () => {
  it('renders correctly with exempt and taxable assets, ETF_BR as taxable, JCP, FI and Treasury taxes', () => {
    const mockPositions = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'STOCK_BR',
        current_value: 10000,
      },
      {
        asset_id: '2',
        ticker: 'AAPL34',
        type: 'BDR',
        current_value: 5000,
      },
      {
        asset_id: '3',
        ticker: 'BOVA11',
        type: 'ETF_BR', // tributável
        current_value: 5000,
      },
    ];

    const mockFiPositions = [
      {
        id: 'fi-1',
        net_value: 4000,
        asset: { type: 'LCI' },
        ir_amount: 0,
        iof_amount: 0,
      },
      {
        id: 'fi-2',
        net_value: 6000,
        type: 'CDB',
        ir_amount: 600,
        iof_amount: 50,
      },
    ];

    const mockTreasuryPositions = [
      {
        transaction_id: 'td-1',
        ticker: 'TESOURO SELIC',
        net_value: 5000,
        ir_tax: 500,
        iof_tax: 20,
        b3_fee: 15,
      },
    ];

    const mockDividends = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'Dividendo',
        net_amount: 100,
        is_accrued: false,
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'Juros sobre Capital Próprio',
        net_amount: 85,
        is_accrued: false,
      },
      {
        asset_id: 'fi-2',
        ticker: 'CDB',
        type: 'Rendimento',
        net_amount: 50,
        is_accrued: true,
      },
    ];

    render(
      <TaxEfficiencySection
        positions={mockPositions as any}
        dividends={mockDividends as any}
        fiPositions={mockFiPositions as any}
        treasuryPositions={mockTreasuryPositions as any}
        kpiCurrency="BRL"
      />
    );

    const expandButtons = screen.getAllByText('Ver detalhes e ativos');
    expandButtons.forEach(btn => fireEvent.click(btn));

    expect(screen.getByText(/Eficiência Tributária/)).toBeInTheDocument();
    expect(screen.getByText('Patrimônio com Benefício Fiscal')).toBeInTheDocument();
    expect(screen.getByText('Proventos Isentos')).toBeInTheDocument();
    expect(screen.getByText('Impostos Retidos (RF/TD)')).toBeInTheDocument();
    expect(screen.getByText(/Excelente escolha de alocação/)).toBeInTheDocument();
    expect(screen.getByText(/Taxa de Custódia B3/)).toBeInTheDocument();
    expect(screen.getByText(/IOF Retido/)).toBeInTheDocument();
  });

  it('handles empty portfolio, moderate/low exemptions, monthly stock sales thermometer and IR step alerts', () => {
    const { rerender } = render(
      <TaxEfficiencySection
        positions={[]}
        dividends={[]}
        fiPositions={[]}
        treasuryPositions={[]}
        kpiCurrency=""
      />
    );

    expect(screen.getAllByText('0.0%')[0]).toBeInTheDocument();

    const now = new Date();
    const curYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const daysAgo170 = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - 170))
      .toISOString()
      .split('T')[0];
    const futureDate = new Date(Date.UTC(now.getFullYear() + 1, 0, 1)).toISOString().split('T')[0];

    const moderatePositions = [
      { asset_id: '1', ticker: 'HGLG11', type: 'FII', current_value: 3000 },
      { asset_id: '2', ticker: 'AAPL34', type: 'BDR', current_value: 7000 },
      { asset_id: '3', ticker: 'PETR4', type: 'STOCK_BR', current_value: 2000 },
    ];

    const fiWithIrSteps = [
      {
        id: 'fi-step-180',
        net_value: 1000,
        asset: { id: 'fi-1', institution: 'Banco A', type: 'CDB' },
        days_in_portfolio: 170,
        ir_amount: 1500,
        iof_amount: 0,
      },
      {
        id: 'fi-step-720',
        net_value: 1000,
        asset: { id: 'fi-2', institution: 'Banco B', type: 'CDB' },
        days_in_portfolio: 700,
        ir_amount: 0,
        iof_amount: 0,
      },
      {
        id: 'fi-far',
        net_value: 1000,
        asset: { id: 'fi-3', institution: 'Banco C', type: 'CDB' },
        days_in_portfolio: 100, // > 45 days away
        ir_amount: 0,
        iof_amount: 0,
      },
      {
        id: 'fi-long',
        net_value: 1000,
        asset: { id: 'fi-4', institution: 'Banco D', type: 'CDB' },
        days_in_portfolio: 800, // already lowest rate
        ir_amount: 0,
        iof_amount: 0,
      },
    ];

    const treasuryWithSteps = [
      {
        transaction_id: 'td-near',
        ticker: 'Tesouro Prefixado 2029',
        net_value: 2000,
        start_date: daysAgo170,
        ir_tax: 0,
        iof_tax: 0,
        b3_fee: 0,
      },
      {
        transaction_id: 'td-invalid',
        ticker: 'Tesouro Bad Date',
        net_value: 1000,
        start_date: '0001-01-01',
        ir_tax: 0,
        iof_tax: 0,
        b3_fee: 0,
      },
      {
        transaction_id: 'td-future',
        ticker: 'Tesouro Future',
        net_value: 1000,
        start_date: futureDate,
        ir_tax: 0,
        iof_tax: 0,
        b3_fee: 0,
      },
    ];

    const txsWithinLimit = [
      { id: 't1', portfolio_id: 'p1', module: 'RV', date: `${curYM}-05`, asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'SELL', quantity: 100, unit_price: 160, total_value: 16000, currency: 'BRL' },
      { id: 't2', portfolio_id: 'p1', module: 'RV', date: `${curYM}-06`, asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'BUY', quantity: 50, unit_price: 30, total_value: 1500, currency: 'BRL' },
      { id: 't3', portfolio_id: 'p1', module: 'RV', date: `${curYM}-07`, asset_name: 'AAPL', asset_type: 'STOCK', type: 'SELL', quantity: 10, unit_price: 100, total_value: 1000, currency: 'USD' },
      { id: 't4', portfolio_id: 'p1', module: 'RV', date: '2020-01-05', asset_name: 'VALE3', asset_type: 'STOCK_BR', type: 'SELL', quantity: 10, unit_price: 100, total_value: 1000, currency: 'BRL' },
    ];

    rerender(
      <TaxEfficiencySection
        positions={moderatePositions as any}
        dividends={[{ asset_id: '2', ticker: 'AAPL34', type: 'JCP', net_amount: 1000, is_accrued: false }] as any}
        fiPositions={fiWithIrSteps as any}
        treasuryPositions={treasuryWithSteps as any}
        transactions={txsWithinLimit as any}
        kpiCurrency="BRL"
      />
    );

    const expandButtons = screen.getAllByText('Ver detalhes e ativos');
    expandButtons.forEach(btn => fireEvent.click(btn));

    expect(screen.getByText(/IR estimado retido na fonte/)).toBeInTheDocument();
    expect(screen.getByText(/Termômetro de Vendas no Mês/i)).toBeInTheDocument();
    expect(screen.getByText(/Margem isenta restante no mês:/i)).toBeInTheDocument();
    expect(screen.getByText(/Banco A \(CDB\) reduzirá a alíquota de 22,5% para 20,0% em 11 dia/i)).toBeInTheDocument();
    expect(screen.getByText(/Banco B \(CDB\) reduzirá a alíquota de 17,5% para 15,0% em 21 dia/i)).toBeInTheDocument();
    expect(screen.getByText(/Tesouro Prefixado 2029 reduzirá a alíquota/i)).toBeInTheDocument();

    // Exceed R$ 20k limit + low isentoPct (< 25%)
    const txsExceeded = [
      { id: 't5', portfolio_id: 'p1', module: 'RV', date: `${curYM}-10`, asset_name: 'VALE3', asset_type: 'STOCK_BR', type: 'SELL', quantity: 500, unit_price: 50, total_value: 25000, currency: 'BRL' },
    ];
    rerender(
      <TaxEfficiencySection
        positions={[{ asset_id: '1', ticker: 'PETR4', type: 'STOCK_BR', current_value: 1000 }, { asset_id: '2', ticker: 'AAPL34', type: 'BDR', current_value: 9000 }] as any}
        dividends={[]}
        fiPositions={[]}
        treasuryPositions={[]}
        transactions={txsExceeded as any}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getAllByText('10.0%')[0]).toBeInTheDocument();
    expect(screen.getByText(/Limite mensal de R\$ 20\.000 ultrapassado/i)).toBeInTheDocument();

    // Annual IRPF preview: switch years, loss carry-forward, and Bens e Direitos
    rerender(
      <TaxEfficiencySection
        positions={[{ asset_id: '1', ticker: 'PETR4', type: 'STOCK_BR', total_cost: 5000, current_value: 6000 }] as any}
        dividends={[
          { asset_id: '1', ticker: 'PETR4', type: 'Dividendo', payment_date: '2025-03-10', net_amount: 100, is_accrued: false },
          { asset_id: '1', ticker: 'PETR4', type: 'Dividendo', payment_date: '2026-03-10', net_amount: 200, is_accrued: false },
        ] as any}
        fiPositions={[]}
        treasuryPositions={[]}
        transactions={[
          { id: 'b1', portfolio_id: 'p1', module: 'RV', date: '2025-01-10', asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'BUY', quantity: 100, unit_price: 50, total_value: 5000, currency: 'BRL' },
          { id: 's1', portfolio_id: 'p1', module: 'RV', date: '2025-02-10', asset_name: 'PETR4', asset_type: 'STOCK_BR', type: 'SELL', quantity: 50, unit_price: 30, total_value: 1500, currency: 'BRL' },
        ] as any}
        kpiCurrency="BRL"
      />
    );
    expect(screen.getByTestId('irpf-annual-preview')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('irpf-year-2025'));
    fireEvent.click(screen.getByTestId('toggle-bens-e-direitos'));
    expect(screen.getByTestId('bens-e-direitos-panel')).toHaveTextContent('PETR4');
    fireEvent.click(screen.getByTestId('toggle-bens-e-direitos'));
    expect(screen.queryByTestId('bens-e-direitos-panel')).not.toBeInTheDocument();
  });
});
