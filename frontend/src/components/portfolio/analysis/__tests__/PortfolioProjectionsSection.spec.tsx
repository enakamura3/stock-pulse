import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiFetch } from '@/lib/api';
import PortfolioProjectionsSection from '../PortfolioProjectionsSection';
import { Position, FixedIncomePosition, TreasuryPosition, CalculatedDividend } from '../../types';

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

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
    expect(screen.queryByText('Proventos Provisionados')).not.toBeInTheDocument();
    expect(screen.queryByText('Proventos Est. (12m Cotas)')).not.toBeInTheDocument();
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
    const dyInput = screen.getByLabelText(/DY RV/i) as HTMLInputElement;
    fireEvent.change(dyInput, { target: { value: '9' } });
    fireEvent.change(dyInput, { target: { value: '' } });
    expect(dyInput.value).toBe('');
    fireEvent.blur(dyInput);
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
    expect(screen.getByTestId('backtest-contributions-comparison')).toHaveTextContent('Planejado:');
    expect(screen.getByTestId('backtest-dividends-comparison')).toHaveTextContent('Proventos RV:');
    expect(screen.getByTestId('area-actualPortfolio')).toBeInTheDocument();
    expect(screen.getByTestId('snapshot-comparison-3')).toHaveTextContent('Realizado na data:');
    expect(screen.getByTestId('snapshot-comparison-3')).toHaveTextContent('Proventos reais (RV):');
    expect(screen.getByTestId('snapshot-comparison-3')).toHaveTextContent('vs. Est. RV:');
    expect(screen.getByTestId('snapshot-comparison-3')).toHaveTextContent('Média RV real:');
    expect(screen.getByTestId('snapshot-comparison-6')).toHaveTextContent('Em andamento');
    expect(screen.getByTestId('snapshot-comparison-6')).toHaveTextContent('Hoje (Nom.) p/ data:');
    expect(screen.getByTestId('snapshot-comparison-6')).toHaveTextContent('Renda Hoje p/ data:');
    expect(screen.getByRole('button', { name: /Base Nominal \(Comparação\)/i })).toBeDisabled();

    // Banner & backtest tooltips
    expect(screen.getByRole('button', { name: 'Explicação Data Base da Simulação' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explicação Modo de Aportes no Backtest' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explicação Base Nominal no Backtest' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explicação Patrimônio na Data Base' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explicação Estimado para Hoje' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explicação Patrimônio Real Hoje' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explicação Aderência até Hoje' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explicação Gráfico no Backtest' })).toBeInTheDocument();

    // Income chart in backtest mode renders actualMonthlyIncome & baseMonthlyDividends and filters month 0
    fireEvent.click(screen.getByRole('button', { name: 'Renda Passiva / Mês' }));
    expect(screen.getByTestId('area-baseMonthlyDividends')).toBeInTheDocument();
    expect(screen.getByTestId('area-actualMonthlyIncome')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Montante Total' }));

    // Toggle contribution mode: Aportes Reais vs Aporte Planejado (shows tooltip on Aporte Mensal)
    fireEvent.click(screen.getByRole('button', { name: /Aportes Reais/i }));
    expect(screen.getByRole('button', { name: 'Explicação Aporte Mensal em Aportes Reais' })).toBeInTheDocument();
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
    expect(screen.getAllByText(/🟡 Abaixo/).length).toBeGreaterThanOrEqual(1);
  });

  it('covers backtest guide card, nominal live reuse, zero-DY branches, within-cone badge, and milestone comparisons', () => {
    localStorage.setItem('stockpulse_monthly_goal', '500');
    localStorage.setItem('stockpulse_monthly_contribution', '1000');

    const zeroDyPositions: Position[] = [
      {
        asset_id: 'z1',
        ticker: 'ABCD11',
        name: 'FII Exemplo',
        type: 'FII',
        currency: 'BRL',
        quantity: 100,
        average_price: 100,
        total_cost: 10000,
        current_price: 100,
        current_value: 10000,
      },
    ];

    const rvPerf = [
      { date: '2026-09-14', value: 10000, total_invested: 10000 },
      { date: '2026-12-14', value: 13200, total_invested: 13000 },
    ];

    render(
      <PortfolioProjectionsSection
        positions={zeroDyPositions}
        fiPositions={[]}
        treasuryPositions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 11.0, selicAnnual: 11.1, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
        rvPerf={rvPerf}
      />
    );

    // Toggle to Nominal before entering backtest to cover !assumptions.showRealValues branch
    fireEvent.click(screen.getByRole('button', { name: /Poder de Compra \(Real\)/i }));

    // Open reading guide and verify 5th backtest card
    fireEvent.click(screen.getByRole('button', { name: /Como ler/i }));
    expect(screen.getByTestId('projections-guide-panel')).toHaveTextContent(
      '🕰️ Data Base (Backtest) & Comparativos'
    );

    // Enter 3M backtest with zero DY and within-cone performance
    fireEvent.click(screen.getByRole('button', { name: 'Há 3m' }));
    expect(screen.getByTestId('snapshot-comparison-3')).toHaveTextContent('🎯 Na faixa');
    expect(screen.getAllByText(/Hoje \(Nom\.\):/).length).toBeGreaterThanOrEqual(3);
  });

  it('fetches 5y/10y historical assumptions, applies presets with backtest as_of caching, and shows divergence and short-horizon notices', async () => {
    const mockLiveAssumptions = {
      as_of_date: '2026-12-14',
      recommended: '10Y',
      window_5y: {
        years: 5,
        start_date: '2021-12-14',
        end_date: '2026-12-14',
        cdi_annual: { value: 11.4, has_data: true, source: 'BCB (CDI)', sample_size: 1260 },
        ipca_annual: { value: 5.9, has_data: true, source: 'BCB (IPCA)', sample_size: 60 },
        rv_appreciation_real_annual: { value: -0.5, has_data: false, source: 'IBOV / IPCA', sample_size: 0 },
        rv_dy_annual: { value: 9.2, has_data: false, source: 'Carteira', sample_size: 0 },
      },
      window_10y: {
        years: 10,
        start_date: '2016-12-14',
        end_date: '2026-12-14',
        cdi_annual: { value: 9.8, has_data: true, source: 'BCB (CDI)', sample_size: 2520 },
        ipca_annual: { value: 5.4, has_data: true, source: 'BCB (IPCA)', sample_size: 120 },
        rv_appreciation_real_annual: { value: 6.5, has_data: true, source: 'IBOV / IPCA', sample_size: 2450 },
        rv_dy_annual: { value: 8.5, has_data: true, source: 'Carteira', sample_size: 10 },
      },
    };

    const mockBacktestAssumptions = {
      ...mockLiveAssumptions,
      as_of_date: '2026-09-14',
      window_5y: {
        ...mockLiveAssumptions.window_5y,
        cdi_annual: { value: 10.1, has_data: true, source: 'BCB (CDI)', sample_size: 1260 },
      },
      window_10y: {
        ...mockLiveAssumptions.window_10y,
        cdi_annual: { value: 9.2, has_data: true, source: 'BCB (CDI)', sample_size: 2520 },
      },
    };

    (apiFetch as any).mockImplementation((url: string) => {
      if (url.includes('as_of=')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockBacktestAssumptions) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve(mockLiveAssumptions) });
    });

    const rvPerf = [
      { date: '2026-09-14', value: 15000, total_invested: 12500 },
      { date: '2026-12-14', value: 16500, total_invested: 13500 },
    ];

    const { rerender, unmount } = render(
      <PortfolioProjectionsSection
        portfolioId="p1"
        positions={mockPositions}
        fiPositions={mockFI}
        treasuryPositions={mockTreasury}
        dividends={mockDividends}
        macroRates={{ cdiAnnual: 13.5, selicAnnual: 13.75, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
        rvPerf={rvPerf}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Premissas/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Média 10a (Rec.)' })).toBeInTheDocument();
    });

    expect(screen.getByText(/Ref\. 10a: 9\.80% · BCB \(CDI\)/i)).toBeInTheDocument();

    // Apply 10y preset -> updates inputs and triggers short-horizon & divergence hints (>= 2 p.p.)
    fireEvent.click(screen.getByRole('button', { name: 'Média 10a (Rec.)' }));
    expect((screen.getByLabelText(/CDI Base/i) as HTMLInputElement).value).toBe('9.8');
    expect((screen.getByLabelText(/IPCA Projetado/i) as HTMLInputElement).value).toBe('5.4');
    expect((screen.getByLabelText(/Valorização Real RV/i) as HTMLInputElement).value).toBe('6.5');
    expect((screen.getByLabelText(/DY RV/i) as HTMLInputElement).value).toBe('8.5');
    expect(screen.getByText(/para curto prazo \(3m–12m\), taxas atuais costumam refletir melhor/i)).toBeInTheDocument();
    expect(screen.getByText(/diverge em pelo menos 2 p\.p\./i)).toBeInTheDocument();

    // Rerender with updated macroRates while NOT in 'current' -> preserves selected 10Y values
    rerender(
      <PortfolioProjectionsSection
        portfolioId="p1"
        positions={mockPositions}
        fiPositions={mockFI}
        treasuryPositions={mockTreasury}
        dividends={mockDividends}
        macroRates={{ cdiAnnual: 14.0, selicAnnual: 14.25, ipcaAnnual: 4.8 }}
        kpiCurrency="BRL"
        rvPerf={rvPerf}
      />
    );
    expect((screen.getByLabelText(/CDI Base/i) as HTMLInputElement).value).toBe('9.8');

    // Backtest 3M while on avg10y -> fetches ?as_of=2026-09-14 and re-applies window_10y
    fireEvent.click(screen.getByRole('button', { name: 'Há 3m' }));
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/portfolios/p1/projection-assumptions?as_of=2026-09-14');
      expect((screen.getByLabelText(/CDI Base/i) as HTMLInputElement).value).toBe('9.2');
    });

    // Switch back to LIVE (cache hit for p1:LIVE) and test avg5y partial has_data
    fireEvent.click(screen.getByRole('button', { name: 'Hoje (Atual)' }));
    await waitFor(() => {
      expect((screen.getByLabelText(/CDI Base/i) as HTMLInputElement).value).toBe('9.8');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Média 5a' }));
    expect((screen.getByLabelText(/CDI Base/i) as HTMLInputElement).value).toBe('11.4');
    // Switch to Há 3m again (cache hit for avg5y branch)
    fireEvent.click(screen.getByRole('button', { name: 'Há 3m' }));
    await waitFor(() => {
      expect((screen.getByLabelText(/CDI Base/i) as HTMLInputElement).value).toBe('10.1');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hoje (Atual)' }));

    // Edit inputs manually -> sets preset to 'custom'
    fireEvent.change(screen.getByLabelText(/CDI Base/i), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText(/IPCA Projetado/i), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText(/Valorização Real RV/i), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(/DY RV/i), { target: { value: '7' } });

    // Click 'Atual' -> restores macroRates & defaults
    fireEvent.click(screen.getByRole('button', { name: 'Atual' }));
    expect((screen.getByLabelText(/CDI Base/i) as HTMLInputElement).value).toBe('14');
    expect((screen.getByLabelText(/Valorização Real RV/i) as HTMLInputElement).value).toBe('4');

    unmount();

    // Cover !res.ok and network rejection safely
    (apiFetch as any).mockResolvedValueOnce({ ok: false });
    const firstRender = render(
      <PortfolioProjectionsSection
        portfolioId="p-fail"
        positions={mockPositions}
        fiPositions={[]}
        treasuryPositions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
      />
    );
    firstRender.unmount();

    (apiFetch as any).mockRejectedValueOnce(new Error('offline'));
    const secondRender = render(
      <PortfolioProjectionsSection
        portfolioId="p-err"
        positions={mockPositions}
        fiPositions={[]}
        treasuryPositions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
      />
    );
    secondRender.unmount();

    // Cover unmount cancellation branch while pending request resolves
    let resolveSlow!: (v: any) => void;
    (apiFetch as any).mockReturnValueOnce(
      new Promise((res) => {
        resolveSlow = res;
      })
    );
    const pendingRender = render(
      <PortfolioProjectionsSection
        portfolioId="p-cancel"
        positions={mockPositions}
        fiPositions={[]}
        treasuryPositions={[]}
        dividends={[]}
        macroRates={{ cdiAnnual: 11, selicAnnual: 11, ipcaAnnual: 4.5 }}
        kpiCurrency="BRL"
      />
    );
    pendingRender.unmount();
    resolveSlow({ ok: true, json: () => Promise.resolve(mockLiveAssumptions) });
  });

  it('displays clear income labels, toggles the reading guide panel, and opens indicator tooltips', () => {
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

    // Novos rótulos autoexplicativos nos 3 cards
    expect(screen.getAllByText('Renda Total (RV + RF):').length).toBe(3);
    expect(screen.getAllByText('Faixa (Cons. – Otim.):').length).toBe(3);
    expect(screen.getAllByText('Só Proventos de RV:').length).toBe(3);
    expect(screen.getAllByText('Renda Acum. no Prazo:').length).toBe(3);

    // Toggle do painel guia "❓ Como ler"
    expect(screen.queryByTestId('projections-guide-panel')).not.toBeInTheDocument();
    const guideBtn = screen.getByRole('button', { name: /Como ler/i });
    fireEvent.click(guideBtn);
    const guidePanel = screen.getByTestId('projections-guide-panel');
    expect(guidePanel).toBeInTheDocument();
    expect(guidePanel).toHaveTextContent('📊 3 Cenários (Cons. · Base · Otim.)');
    expect(guidePanel).toHaveTextContent('💰 Renda Total vs. Só Proventos de RV');
    expect(guidePanel).toHaveTextContent('🛡️ Poder de Compra (Real) vs. 💵 Nominal');
    expect(guidePanel).toHaveTextContent('♻️ Reinvestimento & Marcos (até 20 anos)');

    fireEvent.click(guideBtn);
    expect(screen.queryByTestId('projections-guide-panel')).not.toBeInTheDocument();

    // Abertura de tooltip ⓘ de indicador na seção
    const rangeTooltipBtn = screen.getAllByRole('button', { name: 'Explicação Faixa Conservador a Otimista' })[0];
    fireEvent.click(rangeTooltipBtn);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/cenário Conservador/i);
  });
});
