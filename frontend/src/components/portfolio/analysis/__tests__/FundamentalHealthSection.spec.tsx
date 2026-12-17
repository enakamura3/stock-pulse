import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import FundamentalHealthSection from '../FundamentalHealthSection';

describe('FundamentalHealthSection', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders with low PVP (< 0.95), low PE (< 10), DY, safety margin summary and FI liquidity', () => {
    localStorage.setItem('stockpulse_target_allocation', JSON.stringify({ 'Ações (B3)': 60 }));
    const mockPositions = [
      {
        asset_id: '1',
        ticker: 'HGLG11',
        type: 'FII',
        pvp: 0.90,
        current_value: 10000,
        current_price: 150,
        return_percent: 15.5,
        dividend_yield: 9.2,
      },
      {
        asset_id: '2',
        ticker: 'PETR4',
        type: 'STOCK_BR',
        pe: 4.5,
        current_value: 12000,
        return_percent: 25.0,
        dividend_yield: 12.0,
        current_price: 30,
        graham_value: 45, // 33.3% discount
        bazin_value: 40,  // 25.0% discount
      },
      {
        asset_id: '3',
        ticker: 'VALE3',
        type: 'STOCK_BR',
        pe: 6.0,
        current_value: 8000,
        return_percent: -10.2,
        current_price: 70,
        graham_value: 60,
        bazin_value: 50,
      },
    ];

    const mockFi = [
      { id: 'fi-1', net_value: 5000, days_to_maturity: 0 },
      { id: 'fi-2', net_value: 10000, days_to_maturity: 200 },
      { id: 'fi-3', net_value: 15000, days_to_maturity: 700 },
      { id: 'fi-4', net_value: 20000, days_to_maturity: 1500 },
    ];

    const mockTreasury = [
      { transaction_id: 'td-1', ticker: 'TESOURO SELIC', net_value: 3000, days_to_maturity: 0 },
      { transaction_id: 'td-2', ticker: 'TESOURO 2026', net_value: 4000, days_to_maturity: 300 },
      { transaction_id: 'td-3', ticker: 'TESOURO 2028', net_value: 5000, days_to_maturity: 800 },
      { transaction_id: 'td-4', ticker: 'TESOURO 2035', net_value: 6000, days_to_maturity: 3000 },
    ];

    render(
      <FundamentalHealthSection
        positions={mockPositions as any}
        fiPositions={mockFi as any}
        treasuryPositions={mockTreasury as any}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Fundamentos da Carteira/)).toBeInTheDocument();
    expect(screen.getByText(/Abaixo do VP/)).toBeInTheDocument();
    expect(screen.getByText(/P\/L atrativo/)).toBeInTheDocument();
    expect(screen.getByText('DY Médio')).toBeInTheDocument();
    expect(screen.getByText('Margem de Segurança')).toBeInTheDocument();
    expect(screen.getByText('2 de 3')).toBeInTheDocument();
    expect(screen.getByText(/Maior desconto: PETR4/i)).toBeInTheDocument();
    expect(screen.getByText(/Liquidez da Renda Fixa/)).toBeInTheDocument();

    // Open individual valuation radar panel
    const radarToggle = screen.getByTestId('toggle-valuation-radar');
    fireEvent.click(radarToggle);
    const panel = screen.getByTestId('valuation-radar-panel');
    expect(panel).toHaveTextContent('PETR4');
    expect(panel).toHaveTextContent('Prioridade de Aporte');
    expect(panel).toHaveTextContent('VALE3');
    fireEvent.click(radarToggle);
    expect(screen.queryByTestId('valuation-radar-panel')).not.toBeInTheDocument();
  });

  it('renders PVP between 0.95 and 1.05, PE between 10 and 18, and evaluated safety margin with zero discounts', () => {
    const mockPositions = [
      { asset_id: '1', ticker: 'HGLG11', type: 'FII', pvp: 1.00, current_value: 10000 },
      { asset_id: '2', ticker: 'MXRF11', type: 'FII', pvp: 1.02, current_value: 10000 },
      { asset_id: '3', ticker: 'ITUB4', type: 'STOCK_BR', pe: 12.0, current_value: 10000 },
      { asset_id: '4', ticker: 'VALE3', type: 'STOCK_BR', pe: 14.0, current_value: 10000 },
    ];

    render(
      <FundamentalHealthSection
        positions={mockPositions as any}
        fiPositions={[]}
        treasuryPositions={[]}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Próximo ao VP/)).toBeInTheDocument();
    expect(screen.getByText(/P\/L na média do mercado/)).toBeInTheDocument();
    expect(screen.getByText('0 de 2')).toBeInTheDocument();
    expect(screen.getByText(/Nenhum ativo negociando abaixo do teto Graham\/Bazin ou VP/i)).toBeInTheDocument();
    expect(screen.queryByText(/Liquidez da Renda Fixa/)).not.toBeInTheDocument();
  });

  it('renders PVP > 1.05 and PE > 18, and tracks best discount when Bazin beats Graham', () => {
    const mockPositions = [
      { asset_id: '1', ticker: 'ABCD11', type: 'FII', pvp: 1.15, current_value: 10000 },
      { asset_id: '2', ticker: 'PETR4', type: 'STOCK_BR', pe: 35.0, current_value: 10000, current_price: 20, graham_value: 22, bazin_value: 40 },
      { asset_id: '3', ticker: 'VALE3', type: 'STOCK_BR', pe: 22.0, current_value: 10000, current_price: 50, graham_value: 60 },
    ];

    render(
      <FundamentalHealthSection
        positions={mockPositions as any}
        fiPositions={[]}
        treasuryPositions={[]}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Acima do VP/)).toBeInTheDocument();
    expect(screen.getByText(/P\/L elevado/)).toBeInTheDocument();
    expect(screen.getByText(/Maior desconto: PETR4 \(-50\.0% · Bazin\)/i)).toBeInTheDocument();
  });

  it('renders placeholders when no FIIs, stocks, or safety margin data are provided', () => {
    render(
      <FundamentalHealthSection
        positions={[]}
        fiPositions={[]}
        treasuryPositions={[]}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText('Sem FIIs/FIAGROs com P/VP disponível')).toBeInTheDocument();
    expect(screen.getByText('Sem ações/ETFs com P/L disponível')).toBeInTheDocument();
    expect(screen.getByText('Sem dados suficientes de preço-teto na carteira.')).toBeInTheDocument();

    // Render asset with fair valuation (-5% <= discount <= +5%) and fallback empty currency
    render(
      <FundamentalHealthSection
        positions={[
          { asset_id: 'fair1', ticker: 'ITUB4', type: 'STOCK_BR', current_value: 5000, current_price: 100, graham_value: 102 },
        ] as any}
        fiPositions={[]}
        treasuryPositions={[]}
        kpiCurrency=""
      />
    );
    fireEvent.click(screen.getByTestId('toggle-valuation-radar'));
    expect(screen.getByTestId('valuation-radar-panel')).toHaveTextContent('Preço Justo');
  });
});
