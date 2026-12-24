import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import PerformanceBenchmarkSection from '../PerformanceBenchmarkSection';
import { ThemeProvider } from '@/components/ThemeProvider';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
    LineChart: ({ children }: any) => <div data-testid="line-chart">{children}</div>,
    BarChart: ({ children }: any) => <div data-testid="bar-chart">{children}</div>,
    AreaChart: ({ children }: any) => <div data-testid="area-chart">{children}</div>,
    ScatterChart: ({ children }: any) => <div data-testid="scatter-chart">{children}</div>,
    Line: ({ dataKey, name }: any) => <div data-testid={`line-${dataKey}`} data-name={name} />,
    Bar: ({ dataKey, name }: any) => <div data-testid={`bar-${dataKey}`} data-name={name} />,
    Area: ({ dataKey, name }: any) => <div data-testid={`area-${dataKey}`} data-name={name} />,
    Scatter: ({ name }: any) => <div data-testid={`scatter-${name}`} />,
    ReferenceLine: () => <div data-testid="ref-line" />,
    XAxis: () => <div />,
    YAxis: ({ tickFormatter }: any) => <div>{tickFormatter ? tickFormatter(10) : ''}</div>,
    CartesianGrid: () => <div />,
    Tooltip: ({ content }: any) => (
      <div data-testid="tooltip-mock">
        {content && React.isValidElement(content)
          ? React.cloneElement(content as any, {
              active: true,
              label: 'Jan 24',
              payload: [
                {
                  dataKey: 'portfolio',
                  name: 'Carteira',
                  value: 12.34,
                  color: '#00ffff',
                  payload: {
                    fullDate: '15/01/2024',
                    name: 'Carteira',
                    color: '#00ffff',
                    volatilityPct: 12.5,
                    returnPct: 15.2,
                    returnIsAnnualized: true,
                    sharpeRatio: 1.1,
                    sortinoRatio: 1.4,
                    maxDrawdownPct: -8.3,
                    isPortfolio: true,
                  },
                },
                { dataKey: 'cdi', name: 'CDI', value: 10.5, color: '#ffaa00', payload: { fullDate: '15/01/2024' } },
              ],
            })
          : null}
      </div>
    ),
    Legend: () => <div />,
  };
});

describe('PerformanceBenchmarkSection', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders empty state when performanceData is empty', () => {
    render(<PerformanceBenchmarkSection performanceData={[]} />);
    expect(screen.getByText('Dados de performance insuficientes para gerar a comparação.')).toBeInTheDocument();
  });

  it('renders benchmark chart, handles real/nominal toggle, chips, sub-tabs, scorecard and synced controls', () => {
    const mockData = [
      {
        date: '2024-01-01',
        return_pct: 5,
        cdi_return_pct: 4,
        ipca_return_pct: 1,
        ifix_return_pct: 3,
        ibov_return_pct: 2,
        idiv_return_pct: 2.5,
        sp500_return_pct: 6,
        sp500_tr_return_pct: 7,
        usd_return_pct: 1.5,
      },
      {
        date: '2024-02-01',
        return_pct: 10,
        cdi_return_pct: 8,
        ipca_return_pct: 2,
        ifix_return_pct: 7,
        ibov_return_pct: 5,
        idiv_return_pct: 6,
        sp500_return_pct: 12,
        sp500_tr_return_pct: 13.5,
        usd_return_pct: 3,
      },
      {
        date: '2024-06-01',
        return_pct: 15,
        cdi_return_pct: 12,
        ipca_return_pct: -100, // triggers Math.abs(ipcaFactor) < 1e-6
        ifix_return_pct: 9,
        ibov_return_pct: 8,
        idiv_return_pct: 10,
        sp500_return_pct: 15,
        sp500_tr_return_pct: 17,
        usd_return_pct: 4.5,
      },
      {
        date: '2024-09-01',
        return_pct: 12,
        cdi_return_pct: 15,
        ipca_return_pct: 4,
        ifix_return_pct: 10,
        ibov_return_pct: 11,
        idiv_return_pct: 12,
        sp500_return_pct: 18,
        sp500_tr_return_pct: 20,
        usd_return_pct: 5,
      },
    ];

    const onPeriodChange = vi.fn();
    const onToggleDividends = vi.fn();

    render(
      <PerformanceBenchmarkSection
        performanceData={mockData as any}
        periodLabel="6M"
        activePeriod="6M"
        onPeriodChange={onPeriodChange}
        includeDividends={true}
        onToggleDividends={onToggleDividends}
        positions={[
          { asset_id: '1', ticker: 'PETR4', name: 'Petro', type: 'STOCK_BR', currency: 'BRL', quantity: 10, average_price: 20, total_cost: 200, current_value: 500 },
        ]}
        fiPositions={[
          { asset: { id: 'f1', portfolio_id: 'p1', institution: 'B1', type: 'CDB', debt_type: 'POS', indexer: 'CDI', rate: 100, maturity_date: '' }, start_date: '', total_invested: 500, gross_value: 550, net_value: 500, net_return_percent: 0, days_to_maturity: 100, is_matured: false },
        ]}
      />
    );

    expect(screen.getByText(/Comparação com Benchmarks/)).toBeInTheDocument();
    expect(screen.getByText(/Janela: 6M/)).toBeInTheDocument();
    expect(screen.getByText('📊 Retorno Nominal')).toBeInTheDocument();
    expect(screen.getByText('12.34%')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-scorecard-table')).toBeInTheDocument();

    // Synced period & dividend toggle
    fireEvent.click(screen.getByRole('button', { name: 'Janela benchmarks 1A' }));
    expect(onPeriodChange).toHaveBeenCalledWith('1Y');

    fireEvent.click(screen.getByRole('button', { name: 'Alternar proventos nos benchmarks' }));
    expect(onToggleDividends).toHaveBeenCalled();

    // Toggle IPCA + 6% chip and change spread to +8%
    fireEvent.click(screen.getByRole('button', { name: /IPCA \+ 6%/i }));
    expect(screen.getByTestId('line-ipcaPlus')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Meta IPCA + 8%' }));
    expect(screen.getByRole('button', { name: 'IPCA + 8%' })).toBeInTheDocument();

    // Toggle Mix da Carteira, IDIV and Dólar chips
    fireEvent.click(screen.getByRole('button', { name: /Mix da Carteira/i }));
    expect(screen.getByTestId('line-mix')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /IDIV/i }));
    expect(screen.getByTestId('line-idiv')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Dólar/i }));
    expect(screen.getByTestId('line-usd')).toBeInTheDocument();

    // Uses S&P 500 Total Return consistently across chip, line, scorecard and footer note
    expect(screen.getByRole('button', { name: 'S&P 500 TR' })).toBeInTheDocument();
    expect(screen.getByTestId('line-sp500')).toHaveAttribute('data-name', 'S&P 500 TR');
    expect(within(screen.getByTestId('benchmark-scorecard-table')).getByText('S&P 500 TR')).toBeInTheDocument();
    expect(screen.getByText(/S&P 500 Total Return \(\^SP500TR/)).toBeInTheDocument();

    // Toggle to real return
    fireEvent.click(screen.getByText('📊 Retorno Nominal'));
    expect(screen.getByText('📊 Retorno Real (IPCA)')).toBeInTheDocument();
    expect(screen.getByText('Spread vs CDI Real')).toBeInTheDocument();
    expect(screen.getByText(/Rentabilidade real acumulada/)).toBeInTheDocument();

    // Toggle back to nominal
    fireEvent.click(screen.getByText('📊 Retorno Real (IPCA)'));
    expect(screen.getByText('📊 Retorno Nominal')).toBeInTheDocument();

    // Switch sub-tabs: Mensal (Barras & Heatmap) -> Alpha Relativo (Acumulado & Móvel) -> Drawdown
    fireEvent.click(screen.getByRole('tab', { name: /Mensal/i }));
    expect(screen.getByTestId('bar-chart')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-winrate-badge')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ibovespa' }));
    fireEvent.click(screen.getByRole('button', { name: 'S&P 500 TR' }));
    expect(screen.getByTestId('benchmark-winrate-badge')).toHaveTextContent(/Bateu S&P 500 TR/);
    expect(screen.getByTestId('bar-benchmark')).toHaveAttribute('data-name', 'S&P 500 TR');
    fireEvent.click(screen.getByRole('button', { name: /Heatmap/i }));
    const heatmap = screen.getByTestId('benchmark-monthly-heatmap');
    expect(heatmap).toBeInTheDocument();
    expect(heatmap.querySelector('td[title*="vs S&P 500 TR"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Barras/i }));
    expect(screen.getByTestId('bar-chart')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Alpha Relativo/i }));
    expect(screen.getByTestId('area-alphaPos')).toBeInTheDocument();
    expect(screen.getByTestId('area-alphaNeg')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Móvel 3M/i }));
    expect(screen.getByTestId('area-alphaPos')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Móvel 12M/i }));
    expect(screen.getByTestId('rolling-alpha-empty')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Drawdown/i }));
    expect(screen.getByTestId('area-portfolioDD')).toBeInTheDocument();
    expect(screen.getByTestId('area-benchmarkDD')).toHaveAttribute('data-name', 'Drawdown S&P 500 TR');

    fireEvent.click(screen.getByRole('tab', { name: /Risco × Retorno/i }));
    expect(screen.getByTestId('risk-return-empty')).toBeInTheDocument();

    // Switch scorecard to Risk & Capture mode and back
    fireEvent.click(screen.getByRole('button', { name: /Risco & Captura/i }));
    const scorecardTable = screen.getByTestId('benchmark-scorecard-table');
    expect(within(scorecardTable).getByText('Sharpe')).toBeInTheDocument();
    expect(within(scorecardTable).getAllByText('—').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Retorno & Risco/i }));
    expect(within(scorecardTable).getByText('Acumulado')).toBeInTheDocument();
  });

  it('renders Risk x Return scatter plot and populated Risk & Capture scorecard for 8-point series', () => {
    const richData = [
      { date: '2025-11-05', return_pct: 0, cdi_return_pct: 0, ipca_return_pct: 0, ibov_return_pct: 0, idiv_return_pct: 0, ifix_return_pct: 0, sp500_return_pct: 0, usd_return_pct: 0 },
      { date: '2025-12-15', return_pct: 5, cdi_return_pct: 0.5, ipca_return_pct: 0.2, ibov_return_pct: 3, idiv_return_pct: 4, ifix_return_pct: 1, sp500_return_pct: 2, usd_return_pct: 1 },
      { date: '2026-01-15', return_pct: 10, cdi_return_pct: 1.0, ipca_return_pct: 0.4, ibov_return_pct: 5, idiv_return_pct: 6, ifix_return_pct: 2, sp500_return_pct: 4, usd_return_pct: 1.5 },
      { date: '2026-02-10', return_pct: -1, cdi_return_pct: 1.6, ipca_return_pct: 0.6, ibov_return_pct: 8, idiv_return_pct: 7, ifix_return_pct: 3, sp500_return_pct: 6, usd_return_pct: 2 },
      { date: '2026-03-10', return_pct: 8, cdi_return_pct: 2.2, ipca_return_pct: 0.9, ibov_return_pct: 6, idiv_return_pct: 8, ifix_return_pct: 4, sp500_return_pct: 7, usd_return_pct: 2.5 },
      { date: '2026-04-10', return_pct: 15, cdi_return_pct: 2.9, ipca_return_pct: 1.2, ibov_return_pct: 10, idiv_return_pct: 11, ifix_return_pct: 5, sp500_return_pct: 9, usd_return_pct: 3 },
      { date: '2026-05-10', return_pct: 12, cdi_return_pct: 3.6, ipca_return_pct: 1.5, ibov_return_pct: 11, idiv_return_pct: 10, ifix_return_pct: 6, sp500_return_pct: 10, usd_return_pct: 3.5 },
      { date: '2026-06-10', return_pct: 20, cdi_return_pct: 4.3, ipca_return_pct: 1.8, ibov_return_pct: 12, idiv_return_pct: 13, ifix_return_pct: 7, sp500_return_pct: 11, usd_return_pct: 4 },
    ];

    render(<PerformanceBenchmarkSection performanceData={richData as any} />);

    fireEvent.click(screen.getByRole('tab', { name: /Risco × Retorno/i }));
    expect(screen.getByTestId('scatter-chart')).toBeInTheDocument();
    expect(screen.getByTestId('scatter-Carteira')).toBeInTheDocument();
    expect(screen.getByTestId('scatter-Ibovespa')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Risco & Captura/i }));
    const table = screen.getByTestId('benchmark-scorecard-table');
    expect(within(table).getByText('Sharpe')).toBeInTheDocument();
    expect(within(table).getByText('Sortino')).toBeInTheDocument();
    expect(within(table).getByText('Beta')).toBeInTheDocument();
    expect(within(table).getByText('Corr (r)')).toBeInTheDocument();
    expect(within(table).getByText('Up Capture')).toBeInTheDocument();
    expect(within(table).getByText('Down Capture')).toBeInTheDocument();
    expect(within(table).getAllByText(/%$/).length).toBeGreaterThanOrEqual(2);
  });

  it('renders with light theme, multi-year span labels and handles corrupted localStorage', () => {
    localStorage.setItem('stockpulse_theme', 'light');
    localStorage.setItem('stockpulse_benchmark_visibility', '{bad-json');

    const mockData = [
      {
        date: '2024-01-01',
        return_pct: -2,
      },
      {
        date: '2025-02-01',
        return_pct: 18,
      },
    ];

    render(
      <ThemeProvider>
        <PerformanceBenchmarkSection performanceData={mockData as any} includeDividends={false} />
      </ThemeProvider>
    );

    expect(screen.getByText(/Comparação com Benchmarks/)).toBeInTheDocument();
    expect(screen.getByText('📈 Apenas Cotações')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /S&P 500/i })).toHaveTextContent('S&P 500');
    expect(screen.getByRole('button', { name: /S&P 500/i })).not.toHaveTextContent('S&P 500 TR');
    expect(screen.getByTestId('line-sp500')).toHaveAttribute('data-name', 'S&P 500');
  });

  it('loads valid stored visibility and handles localStorage.setItem error gracefully', () => {
    localStorage.setItem('stockpulse_benchmark_visibility', JSON.stringify({ cdi: false }));
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });

    render(
      <PerformanceBenchmarkSection
        performanceData={[
          { date: '2024-01-01', return_pct: 2, cdi_return_pct: 1 },
          { date: '2024-02-01', return_pct: 4, cdi_return_pct: 2 },
        ] as any}
      />
    );

    const cdiChip = screen.getByRole('button', { name: 'CDI' });
    expect(cdiChip).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(cdiChip);
    expect(cdiChip).toHaveAttribute('aria-pressed', 'true');

    setItemSpy.mockRestore();
  });
});
