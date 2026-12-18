import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import CorrelationSection from '../CorrelationSection';
import MarketCycleSpreadSection from '../MarketCycleSpreadSection';
import { PortfolioMarketInsightsResponse } from '../phase2Analytics';
import { Position } from '../../types';

describe('Phase 2 Analysis Sections', () => {
  const fullInsights: PortfolioMarketInsightsResponse = {
    as_of_date: '2026-12-15',
    has_correlation_data: true,
    avg_pair_correlation: 0.72,
    false_diversification_alert: true,
    high_correlation_pairs: [
      { ticker_a: 'PETR4', ticker_b: 'VALE3', correlation: 0.84, overlap_days: 200, combined_weight_pct: 45 },
    ],
    diversifier_pairs: [
      { ticker_a: 'PETR4', ticker_b: 'AAPL', correlation: -0.15, overlap_days: 180, combined_weight_pct: 30 },
    ],
    range_52w: [
      {
        ticker: 'VALE3',
        asset_type: 'STOCK_BR',
        currency: 'BRL',
        current_price: 52,
        low_52w: 50,
        high_52w: 80,
        range_position_pct: 6.67,
        drawdown_from_high_pct: -35,
        weight_pct: 30,
        sample_days: 250,
      },
      {
        ticker: 'PETR4',
        asset_type: 'STOCK_BR',
        currency: 'BRL',
        current_price: 35,
        low_52w: 30,
        high_52w: 40,
        range_position_pct: 50,
        drawdown_from_high_pct: -12.5,
        weight_pct: 40,
        sample_days: 250,
      },
      {
        ticker: 'AAPL',
        asset_type: 'STOCK_US',
        currency: '',
        current_price: 235,
        low_52w: 170,
        high_52w: 240,
        range_position_pct: 92.86,
        drawdown_from_high_pct: -2.08,
        weight_pct: 30,
        sample_days: 250,
      },
    ],
  };

  it('renders CorrelationSection across high, moderate, low, empty pairs, and insufficient data states', () => {
    const { rerender } = render(<CorrelationSection portfolioId="p1" insights={fullInsights} />);

    expect(screen.getByTestId('correlation-summary-card')).toHaveTextContent('Alta — Risco de Movimento Conjunto');
    expect(screen.getByText(/Alerta de Falsa Diversificação/i)).toBeInTheDocument();
    expect(screen.getByTestId('high-correlation-pairs')).toHaveTextContent('VALE3');
    expect(screen.getByTestId('diversifier-pairs')).toHaveTextContent('AAPL');

    fireEvent.click(screen.getByRole('button', { name: 'Ajuda Correlação Média Ponderada' }));
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    // Moderate & Low with empty pair lists
    rerender(
      <CorrelationSection
        portfolioId="p1"
        insights={{
          ...fullInsights,
          avg_pair_correlation: 0.45,
          false_diversification_alert: false,
          high_correlation_pairs: [],
          diversifier_pairs: [],
        }}
      />
    );
    expect(screen.getByTestId('correlation-summary-card')).toHaveTextContent('Moderada');
    expect(screen.getByTestId('high-correlation-pairs')).toHaveTextContent(/Nenhum par com alta redundância/i);
    expect(screen.getByTestId('diversifier-pairs')).toHaveTextContent(/Nenhum par amortecedor/i);

    rerender(
      <CorrelationSection
        portfolioId="p1"
        insights={{
          ...fullInsights,
          avg_pair_correlation: 0.15,
          false_diversification_alert: false,
        }}
      />
    );
    expect(screen.getByTestId('correlation-summary-card')).toHaveTextContent('Baixa — Diversificação Forte');

    // Empty / null insights
    rerender(<CorrelationSection insights={null} />);
    expect(screen.getByTestId('correlation-empty-state')).toBeInTheDocument();
  });

  it('renders MarketCycleSpreadSection across all risk premium verdicts and 52W thermometer zones', () => {
    const positions: Position[] = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        name: 'Petrobras',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 100,
        average_price: 25,
        total_cost: 2500,
        current_value: 10000,
        pe: 5,
        dividend_yield: 12,
      },
    ];

    const { rerender } = render(
      <MarketCycleSpreadSection
        portfolioId="p1"
        positions={positions}
        dividends={[]}
        macroRates={{ cdiAnnual: 10, selicAnnual: 10, ipcaAnnual: 4 }}
        insights={fullInsights}
      />
    );

    expect(screen.getByTestId('risk-premium-grid')).toHaveTextContent('Atrativo vs. Renda Fixa');
    expect(screen.getByTestId('range-52w-panel')).toHaveTextContent('1 próx. da mínima (≤ 25%)');
    expect(screen.getByTestId('range-52w-panel')).toHaveTextContent('1 próx. do topo (≥ 75%)');

    // Neutral without PE
    rerender(
      <MarketCycleSpreadSection
        positions={[{ ...positions[0], pe: undefined, dividend_yield: 6 }]}
        dividends={[]}
        macroRates={{ cdiAnnual: 10, selicAnnual: 10, ipcaAnnual: 3 }}
        insights={null}
      />
    );
    expect(screen.getByTestId('risk-premium-grid')).toHaveTextContent('Equilibrado / Neutro');
    expect(screen.queryByTestId('range-52w-panel')).not.toBeInTheDocument();

    // Compressed
    rerender(
      <MarketCycleSpreadSection
        positions={[{ ...positions[0], pe: 33.33, dividend_yield: 2 }]}
        dividends={[]}
        macroRates={{ cdiAnnual: 15, selicAnnual: 15, ipcaAnnual: 4 }}
        insights={null}
      />
    );
    expect(screen.getByTestId('risk-premium-grid')).toHaveTextContent('Prêmio Comprimido');

    // No RV
    rerender(
      <MarketCycleSpreadSection
        positions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 }}
        insights={null}
      />
    );
    expect(screen.getByTestId('risk-premium-grid')).toHaveTextContent('Sem posição em RV');
  });
});
