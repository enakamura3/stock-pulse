import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PortfolioHealthScoreSection from '../PortfolioHealthScoreSection';
import ContributionCadenceSection from '../ContributionCadenceSection';
import AssetPerformanceVsCdiSection from '../AssetPerformanceVsCdiSection';
import { Position, UnifiedTransaction } from '../../types';

describe('Phase 4 Analysis Sections', () => {
  it('renders PortfolioHealthScoreSection score bands, tooltips and navigation callback', () => {
    const onNav = vi.fn();
    const { rerender } = render(
      <PortfolioHealthScoreSection
        positions={Array.from({ length: 10 }, (_, i) => ({
          asset_id: `${i}`,
          ticker: `ATIV${i}`,
          name: `Ativo ${i}`,
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10,
          average_price: 100,
          total_cost: 1000,
          current_price: 100,
          current_value: 1000,
        }))}
        fiPositions={[]}
        treasuryPositions={[]}
        performanceData={[]}
        transactions={[]}
        currentTotalValue={10000}
        forwardMonthlyIncome={100}
        forwardYieldPct={12}
        onNavigateToSection={onNav}
      />
    );

    expect(screen.getByTestId('health-score-badge')).toBeInTheDocument();
    expect(screen.getByText(/Saúde da Carteira & Diagnóstico Rápido/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sobre a nota de saúde da carteira' }));
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('health-pillar-diversification'));
    expect(onNav).toHaveBeenCalledWith('section-risk', 'risk_macro');

    // Warning/danger color bands
    rerender(
      <PortfolioHealthScoreSection
        positions={[{
          asset_id: '1',
          ticker: 'PETR4',
          name: 'Petrobras',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10,
          average_price: 10,
          total_cost: 100,
          current_price: 10,
          current_value: 100,
        }]}
        fiPositions={[{
          asset: { id: 'f1', portfolio_id: 'p1', institution: 'Banco A', type: 'CDB', debt_type: 'POS', indexer: 'CDI', rate: 100, maturity_date: '2027-01-01' },
          start_date: '2025-01-01',
          total_invested: 300000,
          gross_value: 300000,
          net_value: 300000,
          net_return_percent: 0,
          days_to_maturity: 20,
          is_matured: false,
        }]}
        treasuryPositions={[]}
        performanceData={Array.from({ length: 12 }, (_, i) => ({
          date: `2025-01-${String(i + 1).padStart(2, '0')}`,
          value: 1000 - i * 30,
          total_invested: 1000,
          return_pct: -i * 3,
        }))}
        transactions={[{
          id: 't1',
          portfolio_id: 'p1',
          module: 'RV',
          date: '2025-01-10',
          asset_name: 'PETR4',
          asset_type: 'STOCK_BR',
          type: 'BUY',
          quantity: 10,
          unit_price: 10,
          exchange_rate: 1,
          total_value: 100,
          currency: 'BRL',
        }]}
        currentTotalValue={300100}
        forwardMonthlyIncome={10}
        forwardYieldPct={1}
        onNavigateToSection={onNav}
      />
    );
    expect(screen.getByText('Crítico')).toBeInTheDocument();

    // Saudável band (score 65-79)
    rerender(
      <PortfolioHealthScoreSection
        positions={Array.from({ length: 5 }, (_, i) => ({
          asset_id: `${i}`,
          ticker: `T${i}`,
          name: `T${i}`,
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10,
          average_price: 100,
          total_cost: 1000,
          current_price: 100,
          current_value: 1000,
        }))}
        fiPositions={[]}
        treasuryPositions={[]}
        performanceData={[]}
        transactions={[]}
        currentTotalValue={5000}
        forwardMonthlyIncome={50}
        forwardYieldPct={8}
        onNavigateToSection={onNav}
      />
    );
    expect(screen.getByText('Saudável')).toBeInTheDocument();

    // Atenção band (score 45-64)
    rerender(
      <PortfolioHealthScoreSection
        positions={[{
          asset_id: '1',
          ticker: 'PETR4',
          name: 'Petrobras',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10,
          average_price: 10,
          total_cost: 100,
          current_price: 10,
          current_value: 100,
        }]}
        fiPositions={[]}
        treasuryPositions={[]}
        performanceData={[]}
        transactions={[]}
        currentTotalValue={100}
        forwardMonthlyIncome={1}
        forwardYieldPct={1}
        onNavigateToSection={onNav}
      />
    );
    expect(screen.getByText('Atenção')).toBeInTheDocument();
  });

  it('renders ContributionCadenceSection empty, active, negative, singular/plural and FIRE quick-action', () => {
    const onGoToFire = vi.fn();
    const { rerender } = render(
      <ContributionCadenceSection transactions={[]} kpiCurrency="" onGoToFire={onGoToFire} />
    );
    expect(screen.getByTestId('cadence-empty-state')).toBeInTheDocument();

    const now = new Date();
    const fmtMonth = (back: number) =>
      new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 10)).toISOString().split('T')[0];

    const txs: UnifiedTransaction[] = [
      {
        id: 't1',
        portfolio_id: 'p1',
        module: 'RV',
        date: fmtMonth(0),
        asset_name: 'PETR4',
        asset_type: 'STOCK_BR',
        type: 'BUY',
        quantity: 100,
        unit_price: 30,
        exchange_rate: 1,
        total_value: 3000,
        currency: 'BRL',
      },
      {
        id: 't2',
        portfolio_id: 'p1',
        module: 'RV',
        date: fmtMonth(2),
        asset_name: 'VALE3',
        asset_type: 'STOCK_BR',
        type: 'SELL',
        quantity: 10,
        unit_price: 50,
        exchange_rate: 1,
        total_value: 500,
        currency: 'BRL',
      },
    ];

    rerender(
      <ContributionCadenceSection transactions={txs} kpiCurrency="BRL" onGoToFire={onGoToFire} />
    );
    expect(screen.getByTestId('cadence-monthly-chart')).toBeInTheDocument();
    expect(screen.getByText('1 mês')).toBeInTheDocument();
    expect(screen.getByText('Continue mantendo aportes mensais')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('cadence-use-in-fire'));
    expect(onGoToFire).toHaveBeenCalledTimes(1);

    // Streak >= 3 and negative-only (bestMonth null)
    const sellOnly: UnifiedTransaction[] = [
      {
        ...txs[1],
        id: 'only-sell',
        total_value: 1000,
      },
    ];
    rerender(<ContributionCadenceSection transactions={sellOnly} kpiCurrency="BRL" />);
    expect(screen.getByText('Sem mês positivo')).toBeInTheDocument();

    const streakTxs: UnifiedTransaction[] = [0, 1, 2].map(b => ({
      ...txs[0],
      id: `st-${b}`,
      date: fmtMonth(b),
    }));
    rerender(<ContributionCadenceSection transactions={streakTxs} kpiCurrency="BRL" />);
    expect(screen.getByText('3 meses')).toBeInTheDocument();
    expect(screen.getByText('Ritmo consistente de DCA')).toBeInTheDocument();
  });

  it('renders AssetPerformanceVsCdiSection null when empty and filters rows correctly', () => {
    const { container, rerender } = render(
      <AssetPerformanceVsCdiSection
        positions={[]}
        dividends={[]}
        transactions={[]}
        performanceData={[]}
        cdiAnnual={10}
        kpiCurrency=""
      />
    );
    expect(container.firstChild).toBeNull();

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
        ticker: 'VALE3',
        name: 'Vale',
        type: 'STOCK_BR',
        currency: 'BRL',
        quantity: 100,
        average_price: 60,
        total_cost: 6000,
        current_price: 50,
        current_value: 5000,
      },
    ];

    rerender(
      <AssetPerformanceVsCdiSection
        portfolioId="p1"
        positions={positions}
        dividends={[]}
        transactions={[]}
        performanceData={[]}
        cdiAnnual={10}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText('PETR4')).toBeInTheDocument();
    expect(screen.getByText('VALE3')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('asset-cdi-filter-beats_cdi'));
    expect(screen.getByText('PETR4')).toBeInTheDocument();
    expect(screen.queryByText('VALE3')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('asset-cdi-filter-lags_cdi'));
    expect(screen.getByText('VALE3')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('asset-cdi-filter-below_avg'));
    expect(screen.getByText('VALE3')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('asset-cdi-filter-stretched'));
    expect(screen.getByText('PETR4')).toBeInTheDocument();

    // Empty filter state
    rerender(
      <AssetPerformanceVsCdiSection
        positions={[positions[0]]}
        dividends={[]}
        transactions={[]}
        performanceData={[]}
        cdiAnnual={10}
        kpiCurrency="BRL"
      />
    );
    fireEvent.click(screen.getByTestId('asset-cdi-filter-below_avg'));
    expect(screen.getByTestId('asset-cdi-empty-filter')).toBeInTheDocument();
  });
});
