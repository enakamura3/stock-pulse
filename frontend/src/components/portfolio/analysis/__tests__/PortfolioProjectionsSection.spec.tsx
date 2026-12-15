import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import PortfolioProjectionsSection from '../PortfolioProjectionsSection';
import { Position, FixedIncomePosition, TreasuryPosition, CalculatedDividend } from '../../types';

let mockTheme = 'dark';
vi.mock('@/components/ThemeProvider', () => ({
  useThemeOptional: () => ({ theme: mockTheme }),
}));

vi.mock('recharts', async () => {
  const original = await vi.importActual<any>('recharts');
  return {
    ...original,
    ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
    AreaChart: ({ children }: any) => <div data-testid="projections-area-chart">{children}</div>,
    Area: ({ dataKey, name }: any) => <div data-testid={`area-${dataKey}`}>{name}</div>,
    XAxis: () => <div />,
    YAxis: ({ tickFormatter }: any) => (
      <div>
        {tickFormatter ? tickFormatter(500) : null}
        {tickFormatter ? tickFormatter(50000) : null}
      </div>
    ),
    CartesianGrid: () => <div />,
    Legend: () => <div />,
    Tooltip: ({ content }: any) => {
      if (content && React.isValidElement(content)) {
        return (
          <div>
            {React.cloneElement(content as any, { active: false, payload: [] })}
            {React.cloneElement(content as any, {
              active: true,
              label: '1 ano',
              payload: [
                { name: 'Montante Projetado (Base)', value: 55000, color: '#4ade80' },
                { name: 'Capital + Aportes', value: 42000, color: '#00f2fe' },
              ],
            })}
          </div>
        );
      }
      return null;
    },
  };
});

describe('PortfolioProjectionsSection', () => {
  const mockPositions: Position[] = [
    {
      asset_id: '1',
      ticker: 'PETR4',
      name: 'Petrobras',
      type: 'STOCK_BR',
      currency: 'BRL',
      quantity: 500,
      average_price: 25,
      total_cost: 12500,
      current_price: 30,
      current_value: 15000,
      dividend_yield: 10,
    },
  ];

  const mockFI: FixedIncomePosition[] = [
    {
      asset: {
        id: 'fi1',
        portfolio_id: 'p1',
        institution: 'Banco Exemplo',
        type: 'CDB',
        debt_type: 'POS',
        indexer: 'CDI',
        rate: 110,
        maturity_date: '2027-06-01',
      },
      start_date: '2025-01-01',
      total_invested: 10000,
      gross_value: 11000,
      net_value: 10800,
      net_return_percent: 8,
      days_to_maturity: 120,
      is_matured: false,
    },
  ];

  const mockTreasury: TreasuryPosition[] = [
    {
      transaction_id: 't1',
      asset_id: 't1',
      ticker: 'Tesouro Selic 2029',
      treasury_type: 'SELIC',
      maturity_date: '2029-03-01',
      has_coupons: false,
      start_date: '2025-01-01',
      quantity: 1,
      unit_price: 10000,
      contracted_rate: 0.15,
      total_invested: 10000,
      gross_value: 10500,
      net_value: 10400,
      is_matured: false,
      days_to_maturity: 800,
      taxes_calculated: 100,
      b3_fee: 5,
      ir_tax: 95,
      iof_tax: 0,
    },
  ];

  const mockDividends: CalculatedDividend[] = [];

  beforeEach(() => {
    localStorage.clear();
    mockTheme = 'dark';
    vi.restoreAllMocks();
  });

  it('renders short, medium, and long term horizons, toggles chart metric, real/nominal, reinvest, and assumptions', () => {
    localStorage.setItem('stockpulse_monthly_contribution', '2000');
    localStorage.setItem('stockpulse_monthly_goal', '1500');

    render(
      <PortfolioProjectionsSection
        positions={mockPositions}
        fiPositions={mockFI}
        treasuryPositions={mockTreasury}
        dividends={mockDividends}
        macroRates={{ cdiAnnual: 11.0, selicAnnual: 11.1, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Estimativas da Carteira/i)).toBeInTheDocument();
    expect(screen.getByText('Proventos Provisionados')).toBeInTheDocument();
    expect(screen.getByText('Proventos Est. (12m Cotas)')).toBeInTheDocument();
    expect(screen.getByText(/Meta Mensal/i)).toBeInTheDocument();

    // Short horizon already renders 3-scenario cone & card scenario range
    expect(screen.getByTestId('area-optimisticPortfolio')).toBeInTheDocument();
    expect(screen.getByTestId('area-basePortfolio')).toBeInTheDocument();
    expect(screen.getByTestId('area-conservativePortfolio')).toBeInTheDocument();
    expect(screen.getByTestId('area-investedCapital')).toBeInTheDocument();
    expect(screen.getAllByText(/Cons\.:/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText(/Otim\.:/).length).toBeGreaterThanOrEqual(3);

    // Switch to Medium horizon & Income chart metric (also shows 3 scenarios)
    fireEvent.click(screen.getByRole('tab', { name: /Médio Prazo/i }));
    expect(screen.getByText('Em 2 anos')).toBeInTheDocument();
    expect(screen.getByText('Em 5 anos')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Renda Passiva / Mês' }));
    expect(screen.getByTestId('area-optimisticMonthlyIncome')).toBeInTheDocument();
    expect(screen.getByTestId('area-baseMonthlyIncome')).toBeInTheDocument();
    expect(screen.getByTestId('area-conservativeMonthlyIncome')).toBeInTheDocument();

    // Switch to Long horizon (3-scenario cone) in both income and portfolio modes
    fireEvent.click(screen.getByRole('tab', { name: /Longo Prazo/i }));
    expect(screen.getByText('Em 10 anos')).toBeInTheDocument();
    expect(screen.getByText('Em 20 anos')).toBeInTheDocument();
    expect(screen.getByTestId('area-optimisticMonthlyIncome')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Montante Total' }));
    expect(screen.getByTestId('area-optimisticPortfolio')).toBeInTheDocument();

    // Toggle real/nominal and dividend reinvestment
    fireEvent.click(screen.getByRole('button', { name: /Poder de Compra \(Real\)/i }));
    expect(screen.getByRole('button', { name: /Valores Nominais/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reinvestir Proventos: ON/i }));
    expect(screen.getByRole('button', { name: /Reinvestir Proventos: OFF/i })).toBeInTheDocument();

    // Open assumptions panel and edit values
    fireEvent.click(screen.getByRole('button', { name: /Premissas/i }));
    fireEvent.change(screen.getByLabelText(/CDI Base/i), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText(/IPCA Projetado/i), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText(/Valorização Real RV/i), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText(/DY RV/i), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText(/DY RV/i), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText(/Corrigir aporte mensal/i));

    // Change monthly contribution to 0 -> shows "Informe um aporte > 0"
    const contribInput = screen.getByLabelText(/Aporte Mensal:/i);
    fireEvent.change(contribInput, { target: { value: '0' } });
    expect(screen.getByText('Informe um aporte > 0')).toBeInTheDocument();
  });

  it('handles light theme, already reached crossover/goal milestones, and unreached >20y milestones', () => {
    mockTheme = 'light';
    localStorage.setItem('stockpulse_monthly_goal', '100');
    localStorage.setItem('stockpulse_monthly_contribution', '500');

    const { rerender } = render(
      <PortfolioProjectionsSection
        positions={[{
          asset_id: 'big1',
          ticker: 'PETR4',
          name: 'Petrobras',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10000,
          average_price: 40,
          total_cost: 400000,
          current_price: 50,
          current_value: 500000,
          dividend_yield: 12,
        }]}
        fiPositions={[]}
        treasuryPositions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 10.75, selicAnnual: 10.75, ipcaAnnual: 4.5 }}
        kpiCurrency=""
      />
    );

    expect(screen.getByText('Já atingido')).toBeInTheDocument();
    expect(screen.getByText('Já atingida')).toBeInTheDocument();

    // Small portfolio with high goal -> '> 20 anos' for goal and next wealth target
    localStorage.setItem('stockpulse_monthly_goal', '500000');
    localStorage.setItem('stockpulse_monthly_contribution', '10');
    rerender(
      <PortfolioProjectionsSection
        positions={[{
          asset_id: 'sm1',
          ticker: 'VALE3',
          name: 'Vale',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10,
          average_price: 50,
          total_cost: 500,
          current_price: 50,
          current_value: 500,
        }]}
        fiPositions={[]}
        treasuryPositions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 10.75, selicAnnual: 10.75, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
      />
    );
    // Unmount and remount so localStorage goal is loaded cleanly
    render(
      <PortfolioProjectionsSection
        positions={[{
          asset_id: 'sm1',
          ticker: 'VALE3',
          name: 'Vale',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10,
          average_price: 50,
          total_cost: 500,
          current_price: 50,
          current_value: 500,
        }]}
        fiPositions={[]}
        treasuryPositions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 10.75, selicAnnual: 10.75, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
      />
    );
    expect(screen.getAllByText('> 20 anos').length).toBeGreaterThanOrEqual(2);
  });

  it('supports historical backtest simulation across presets, custom date, contribution modes, and elapsed vs in-progress cards', () => {
    const rvPerf = [
      { date: '2025-12-14', value: 10000, total_invested: 10000, cdi_return_pct: 0, ipca_return_pct: 0 },
      { date: '2026-06-14', value: 15000, total_invested: 13000, cdi_return_pct: 5, ipca_return_pct: 2 },
      { date: '2026-09-14', value: 17000, total_invested: 15000, cdi_return_pct: 8, ipca_return_pct: 3 },
      { date: '2026-11-14', value: 18500, total_invested: 16000, cdi_return_pct: 10, ipca_return_pct: 4 },
      { date: '2026-12-14', value: 25000, total_invested: 16000, cdi_return_pct: 11, ipca_return_pct: 4.5 },
    ];
    const fiPerf = [
      { date: '2025-12-14', value: 10000, total_invested: 10000 },
      { date: '2026-12-14', value: 10800, total_invested: 10000 },
    ];
    const tdPerf = [
      { date: '2025-12-14', value: 10000, total_invested: 10000 },
      { date: '2026-12-14', value: 10400, total_invested: 10000 },
    ];

    render(
      <PortfolioProjectionsSection
        positions={mockPositions}
        fiPositions={mockFI}
        treasuryPositions={mockTreasury}
        dividends={mockDividends}
        macroRates={{ cdiAnnual: 11.0, selicAnnual: 11.1, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
        rvPerf={rvPerf}
        fiPerf={fiPerf}
        tdPerf={tdPerf}
      />
    );

    expect(screen.getByTestId('projection-backtest-panel')).toBeInTheDocument();

    // Activate 3M backtest -> 3m card shows Realizado na data, 6m/12m show Em andamento, chart renders actualPortfolio
    fireEvent.click(screen.getByRole('button', { name: 'Há 3m' }));
    expect(screen.getByTestId('backtest-today-summary')).toBeInTheDocument();
    expect(screen.getByTestId('area-actualPortfolio')).toBeInTheDocument();
    expect(screen.getByTestId('snapshot-comparison-3')).toHaveTextContent('Realizado na data:');
    expect(screen.getByTestId('snapshot-comparison-6')).toHaveTextContent('Em andamento');
    expect(screen.getByRole('button', { name: /Base Nominal \(Comparação\)/i })).toBeDisabled();

    // Toggle contribution mode: Aportes Reais vs Aporte Planejado
    fireEvent.click(screen.getByRole('button', { name: /Aportes Reais/i }));
    fireEvent.click(screen.getByRole('button', { name: /Aporte Planejado/i }));

    // Test Medium and Long timelines in backtest mode
    fireEvent.click(screen.getByRole('tab', { name: /Médio Prazo/i }));
    fireEvent.click(screen.getByRole('tab', { name: /Longo Prazo/i }));
    fireEvent.click(screen.getByRole('tab', { name: /Curto Prazo/i }));

    // Switch to custom date and change date input (including clamped date before inception)
    fireEvent.click(screen.getByRole('button', { name: 'Data...' }));
    const dateInput = screen.getByLabelText('Data base personalizada');
    fireEvent.change(dateInput, { target: { value: '2025-01-01' } });
    expect(screen.getByTestId('backtest-clamped-notice')).toBeInTheDocument();

    // Return to LIVE mode
    fireEvent.click(screen.getByRole('button', { name: 'Hoje (Atual)' }));
    expect(screen.queryByTestId('backtest-today-summary')).not.toBeInTheDocument();
    expect(screen.queryByTestId('area-actualPortfolio')).not.toBeInTheDocument();

    // Render dropping portfolio to cover below-conservative banner and negative snapshot diff
    render(
      <PortfolioProjectionsSection
        positions={mockPositions}
        fiPositions={[]}
        treasuryPositions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 11.0, selicAnnual: 11.1, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
        rvPerf={[
          { date: '2026-09-14', value: 50000, total_invested: 50000 },
          { date: '2026-12-14', value: 10000, total_invested: 50000 },
        ]}
      />
    );
    const buttons3m = screen.getAllByRole('button', { name: 'Há 3m' });
    fireEvent.click(buttons3m[buttons3m.length - 1]);
    expect(screen.getByText(/Abaixo do conservador/i)).toBeInTheDocument();
  });
});
