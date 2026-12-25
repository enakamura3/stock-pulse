import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import WealthOriginXirrSection from '../WealthOriginXirrSection';
import MacroStressSection from '../MacroStressSection';
import { CalculatedDividend, FixedIncomePosition, Position, TreasuryPosition, UnifiedTransaction } from '../../types';

describe('Phase 1 Analysis Sections', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const positions: Position[] = [
    {
      asset_id: '1',
      ticker: 'PETR4',
      name: 'Petrobras',
      type: 'STOCK_BR',
      currency: 'BRL',
      quantity: 100,
      average_price: 20,
      total_cost: 2000,
      current_price: 30,
      current_value: 3000,
    },
    {
      asset_id: '2',
      ticker: 'AAPL',
      name: 'Apple',
      type: 'STOCK_US',
      currency: 'USD',
      quantity: 10,
      average_price: 150,
      total_cost: 1500,
      current_price: 200,
      current_value: 2000,
    },
  ];

  const fiPositions: FixedIncomePosition[] = [
    {
      asset: {
        id: 'fi1',
        portfolio_id: 'p1',
        institution: 'Banco A',
        type: 'CDB',
        debt_type: 'POS',
        indexer: 'CDI',
        rate: 100,
        maturity_date: '2027-01-01',
      },
      start_date: '2025-01-01',
      total_invested: 2000,
      gross_value: 2200,
      net_value: 2150,
      net_return_percent: 7.5,
      days_to_maturity: 200,
      is_matured: false,
    },
  ];

  const treasuryPositions: TreasuryPosition[] = [];

  const transactions: UnifiedTransaction[] = [
    {
      id: 't1',
      portfolio_id: 'p1',
      module: 'RV',
      date: '2024-01-10',
      asset_name: 'PETR4',
      asset_type: 'STOCK_BR',
      type: 'BUY',
      quantity: 100,
      unit_price: 20,
      exchange_rate: 1,
      total_value: 2000,
      currency: 'BRL',
    },
    {
      id: 't2',
      portfolio_id: 'p1',
      module: 'RV',
      date: '2025-02-10',
      asset_name: 'AAPL',
      asset_type: 'STOCK_US',
      type: 'BUY',
      quantity: 10,
      unit_price: 150,
      exchange_rate: 1,
      total_value: 1500,
      currency: 'USD',
    },
  ];

  const dividends: CalculatedDividend[] = [
    {
      asset_id: '1',
      ticker: 'PETR4',
      cum_date: '2025-03-01',
      payment_date: '2025-03-15',
      gross_amount: 400,
      net_amount: 400,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 100,
      per_share_amount: 4,
      asset_type: 'STOCK_BR',
      asset_name: 'Petrobras',
    },
  ];

  it('renders WealthOriginXirrSection across positive, negative, neutral, and insufficient-history states', () => {
    const { rerender } = render(
      <WealthOriginXirrSection
        currentTotalValue={7150}
        totalInvested={5500}
        dividends={dividends}
        transactions={transactions}
        twrrTotalPct={20}
        inceptionDateIso="2024-01-10"
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Construção Patrimonial & TIR Pessoal/i)).toBeInTheDocument();
    expect(screen.getByTestId('xirr-vs-twrr-panel')).toBeInTheDocument();
    expect(screen.getByTestId('annual-wealth-flows')).toBeInTheDocument();
    expect(screen.getByText(/timing de aportes gerou ganho extra/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ajuda TIR Pessoal XIRR' }));
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    // Negative gain & negative timing verdict
    rerender(
      <WealthOriginXirrSection
        currentTotalValue={3600}
        totalInvested={4500}
        dividends={[]}
        transactions={[
          transactions[0],
          { ...transactions[1], date: '2026-06-01', total_value: 2500 },
        ]}
        twrrTotalPct={50}
        kpiCurrency=""
      />
    );
    expect(screen.getByText(/XIRR abaixo do TWRR/i)).toBeInTheDocument();

    // Neutral timing verdict
    rerender(
      <WealthOriginXirrSection
        currentTotalValue={2240}
        totalInvested={2000}
        dividends={[]}
        transactions={[{ ...transactions[0], date: '2025-12-16' }]}
        twrrTotalPct={12}
        kpiCurrency="BRL"
      />
    );
    expect(screen.getByText(/Timing de aportes equilibrado/i)).toBeInTheDocument();

    // Insufficient history (< 30 days & no annual flows)
    rerender(
      <WealthOriginXirrSection
        currentTotalValue={0}
        totalInvested={0}
        dividends={[]}
        transactions={[]}
        twrrTotalPct={0}
        kpiCurrency="BRL"
      />
    );
    expect(screen.getByText(/São necessários pelo menos 30 dias/i)).toBeInTheDocument();
    expect(screen.queryByTestId('annual-wealth-flows')).not.toBeInTheDocument();
  });

  it('renders MacroStressSection cards, macro indexers, FI liquidity buckets, and empty fallback', () => {
    localStorage.setItem('stockpulse_monthly_contribution', '1000');

    const richFi: FixedIncomePosition[] = [
      ...fiPositions,
      {
        ...fiPositions[0],
        asset: { ...fiPositions[0].asset, id: 'fi-daily' },
        net_value: 1000,
        days_to_maturity: 0,
      },
      {
        ...fiPositions[0],
        asset: { ...fiPositions[0].asset, id: 'fi-mid', indexer: 'IPCA' },
        net_value: 1500,
        days_to_maturity: 700,
      },
    ];
    const richTd: TreasuryPosition[] = [
      {
        transaction_id: 'td-long',
        asset_id: 'td-long',
        ticker: 'Tesouro IPCA+ 2035',
        treasury_type: 'IPCA+',
        maturity_date: '2035-01-01',
        has_coupons: false,
        start_date: '2025-01-01',
        quantity: 1,
        unit_price: 2000,
        contracted_rate: 6,
        total_invested: 2000,
        gross_value: 2100,
        net_value: 2000,
        is_matured: false,
        days_to_maturity: 1500,
        taxes_calculated: 100,
        b3_fee: 10,
        ir_tax: 90,
        iof_tax: 0,
      },
    ];

    const { rerender } = render(
      <MacroStressSection
        positions={positions}
        fiPositions={richFi}
        treasuryPositions={richTd}
        macroRates={{ cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 }}
        forwardMonthlyIncome={250}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Teste de Estresse, Indexadores Macro & Liquidez RF/i)).toBeInTheDocument();
    expect(screen.getByTestId('macro-indexer-exposure')).toHaveTextContent(/Exposição por Indexador Econômico/i);
    expect(screen.getByTestId('stress-card-rates')).toBeInTheDocument();
    expect(screen.getByTestId('stress-card-inflation')).toBeInTheDocument();
    expect(screen.getByTestId('stress-card-fx')).toHaveTextContent(/\+20%/);

    rerender(
      <MacroStressSection
        positions={[{ ...positions[1], dividend_yield: 6 }]}
        fiPositions={[]}
        treasuryPositions={[]}
        macroRates={{ cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 }}
        forwardMonthlyIncome={10}
        kpiCurrency="BRL"
      />
    );
    expect(screen.getByTestId('stress-card-fx')).toHaveTextContent(/Renda mensal USD \(±20%\):/);

    rerender(
      <MacroStressSection
        positions={[]}
        fiPositions={[]}
        treasuryPositions={[]}
        macroRates={{ cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 }}
        forwardMonthlyIncome={0}
        kpiCurrency=""
      />
    );

    expect(screen.getByTestId('stress-card-equity')).toHaveTextContent(
      /Sem posição em RV ou fluxo mensal zero/i
    );
    expect(screen.queryByTestId('macro-indexer-exposure')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fi-liquidity-panel')).not.toBeInTheDocument();
  });
});
