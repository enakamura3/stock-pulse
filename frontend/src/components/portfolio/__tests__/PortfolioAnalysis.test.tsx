import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import PortfolioAnalysis, {
  ConsolidatedOverviewTooltip,
  formatCompactAxisMoney,
} from '../PortfolioAnalysis';
import { apiFetch } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

// Mock Recharts so we don't have issues with SVG rendering in jsdom
vi.mock('recharts', async () => {
  const OriginalRecharts = await vi.importActual<any>('recharts');
  return {
    ...OriginalRecharts,
    ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
    PieChart: () => <div data-testid="pie-chart" />,
    Pie: () => <div />,
    LineChart: () => <div data-testid="line-chart" />,
    Line: () => <div />,
    BarChart: () => <div data-testid="bar-chart" />,
    Bar: () => <div />,
    XAxis: () => <div />,
    YAxis: ({ tickFormatter }: any) => (
      <div data-testid="yaxis-mock">{tickFormatter ? tickFormatter(1500) : ''}</div>
    ),
    CartesianGrid: () => <div />,
    ReferenceLine: () => <div data-testid="ref-line" />,
    Tooltip: () => <div />,
    AreaChart: ({ children, data }: any) => (
      <div data-testid="area-chart" data-points={JSON.stringify(data || [])}>
        {children}
      </div>
    ),
    Area: ({ dataKey }: any) => <div data-testid={`area-${dataKey}`} />,
  };
});

describe('PortfolioAnalysis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders without crashing when empty', () => {
    render(
      <PortfolioAnalysis
        positions={[]}
        dividends={[]}
        fiPositions={[]}
        performanceData={[]}
        kpiCurrency="BRL"
      />
    );
    expect(screen.getByText(/Adicione ativos à carteira para visualizar a análise completa/i)).toBeInTheDocument();
  });

  it('formats compact axis labels and renders consolidated evolution tooltip branches', () => {
    expect(formatCompactAxisMoney(500)).toBe('500');
    expect(formatCompactAxisMoney(15000)).toBe('15k');
    expect(formatCompactAxisMoney(2500000)).toBe('2.5M');

    const { container, rerender } = render(
      <ConsolidatedOverviewTooltip active={false} payload={[]} currency="BRL" includeDividends={true} />
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <ConsolidatedOverviewTooltip
        active={true}
        currency="BRL"
        includeDividends={true}
        payload={[
          {
            payload: {
              date: '2026-12-08',
              label: '08/12',
              fullDateLabel: '08/12/2026',
              value: 11000,
              displayValue: 11250,
              totalInvested: 10000,
              returnPct: 12.5,
              cumulativeDividends: 250,
            },
          },
        ]}
      />
    );
    expect(screen.getByText('08/12/2026')).toBeInTheDocument();
    expect(screen.getByText('Patrimônio + Proventos:')).toBeInTheDocument();
    expect(screen.getByText('Proventos acumulados:')).toBeInTheDocument();

    rerender(
      <ConsolidatedOverviewTooltip
        active={true}
        currency="BRL"
        includeDividends={false}
        payload={[
          {
            payload: {
              date: '2026-12-08',
              label: '08/12',
              fullDateLabel: '08/12/2026',
              value: 9000,
              displayValue: 9000,
              totalInvested: 10000,
              returnPct: -10,
              cumulativeDividends: 0,
            },
          },
        ]}
      />
    );
    expect(screen.getByText('Patrimônio Consolidado:')).toBeInTheDocument();
    expect(screen.getByText(/-10\.00%/)).toBeInTheDocument();
  });

  it('updates KPIs, date window badge and consolidated chart dynamically across periods and dividend toggle', async () => {
    const mockPositions = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'STOCK_BR',
        quantity: 100,
        average_price: 20,
        total_cost: 2000,
        current_price: 30,
        current_value: 3000,
        return_percent: 50,
        dividend_yield: 10,
        pe: 5,
        pvp: 1.2,
      },
    ];

    const mockFiPositions = [
      {
        id: 'fi-1',
        asset: { id: 'fi-1', portfolio_id: 'p1', institution: 'Banco A', type: 'CDB', debt_type: 'POS', indexer: 'CDI', rate: 110, maturity_date: '2027-01-01' },
        total_invested: 1000,
        gross_value: 1200,
        net_value: 1150,
        days_to_maturity: 365,
      },
    ];

    const mockDividends = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'DIVIDEND',
        cum_date: '2024-02-01',
        payment_date: '2024-02-15',
        gross_amount: 100,
        net_amount: 100,
        quantity: 100,
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'DIVIDEND',
        cum_date: '2026-03-01',
        payment_date: '2026-03-15',
        gross_amount: 200,
        net_amount: 200,
        quantity: 100,
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'DIVIDEND',
        cum_date: '2026-11-01',
        payment_date: '2026-11-15',
        gross_amount: 50,
        net_amount: 50,
        quantity: 100,
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'DIVIDEND',
        cum_date: '2099-01-01',
        payment_date: '2099-01-15',
        gross_amount: 500,
        net_amount: 500,
        quantity: 100,
      },
      {
        asset_id: 'fi-1',
        ticker: 'CDB',
        type: 'YIELD',
        cum_date: '2026-02-01',
        payment_date: '2026-02-28',
        gross_amount: 20,
        net_amount: 20,
        is_accrued: true,
      },
    ];

    const mockPerformance = [
      { date: '2024-01-01', total_invested: 2000, value: 2000, return_pct: 0 },
      { date: '2025-12-01', total_invested: 2000, value: 2400, return_pct: 20 },
      { date: '2026-03-15', total_invested: 2000, value: 2600, return_pct: 30 },
      { date: '2026-06-15', total_invested: 2000, value: 2700, return_pct: 35 },
      { date: '2026-11-15', total_invested: 2000, value: 2900, return_pct: 45 },
      { date: '2026-12-08', total_invested: 2000, value: 3000, return_pct: 50 },
    ];

    (apiFetch as any).mockImplementation((url: string) => {
      if (url.includes('/p2/')) {
        return Promise.reject(new Error('network error'));
      }
      if (url.includes('/fixed-income/performance')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([
            { date: '2024-01-01', value: 1000, total_invested: 1000 },
            { date: '2026-12-08', value: 1150, total_invested: 1000 },
          ]),
        });
      }
      if (url.includes('/treasury/performance')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([{ date: '2026-03-15', value: 0, total_invested: 0 }]),
        });
      }
      if (url.includes('/tax-preview')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              years: [2026],
              by_year: {
                '2026': {
                  year: 2026,
                  exempt_dividends: 120,
                  fii_yields: 50,
                  jcp_net: 85,
                  jcp_ir_withheld: 15,
                  rf_accrued_yields: 0,
                  classes: [
                    {
                      tax_class: 'Ações B3',
                      sales_volume: 1000,
                      realized_gain: 200,
                      realized_loss: 0,
                      net_realized: 200,
                      accumulated_loss_end_of_year: 0,
                    },
                  ],
                },
              },
              bens_e_direitos: [
                {
                  id: 'rv-a1',
                  category: 'STOCK_BR',
                  ticker: 'PETR4',
                  label: 'Petrobras',
                  quantity: 100,
                  avg_price: 25,
                  total_cost: 2500,
                  current_value: 3000,
                },
              ],
              total_cost_basis: 2500,
              has_any_data: true,
            }),
        });
      }
      if (url.includes('/market-insights')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              as_of_date: '2026-12-08',
              range_52w: [
                {
                  ticker: 'PETR4',
                  asset_type: 'STOCK_BR',
                  currency: 'BRL',
                  current_price: 30,
                  low_52w: 22,
                  high_52w: 34,
                  range_position_pct: 66.67,
                  drawdown_from_high_pct: -11.76,
                  weight_pct: 100,
                  sample_days: 200,
                },
              ],
              has_correlation_data: false,
              avg_pair_correlation: 0,
              false_diversification_alert: false,
              high_correlation_pairs: [],
              diversifier_pairs: [],
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve(mockPerformance),
      });
    });

    const now = new Date();
    const recentBuyDate = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 5)).toISOString().split('T')[0];

    const { rerender } = render(
      <PortfolioAnalysis
        portfolioId="p1"
        positions={mockPositions as any}
        dividends={mockDividends as any}
        fiPositions={mockFiPositions as any}
        transactions={[
          {
            id: 'tx-recent',
            portfolio_id: 'p1',
            module: 'RV',
            date: recentBuyDate,
            asset_name: 'PETR4',
            asset_type: 'STOCK_BR',
            type: 'BUY',
            quantity: 100,
            unit_price: 30,
            exchange_rate: 1,
            total_value: 3000,
            currency: 'BRL',
          },
        ] as any}
        performanceData={mockPerformance as any}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Visão Consolidada da Carteira/i)).toBeInTheDocument();
    expect(screen.getByTestId('health-score-badge')).toBeInTheDocument();
    expect(screen.getByText(/Construção Patrimonial & TIR Pessoal/i)).toBeInTheDocument();
    expect(screen.getByText(/Disciplina & Cadência de Aportes/i)).toBeInTheDocument();
    expect(screen.getByText(/Estimativas da Carteira/i)).toBeInTheDocument();
    expect(screen.getByText(/Teste de Estresse, Indexadores Macro & Liquidez RF/i)).toBeInTheDocument();
    expect(screen.getByText(/Alocação Estratégica/i)).toBeInTheDocument();
    expect(screen.getByTestId('macro-indexer-exposure')).toBeInTheDocument();
    expect(screen.getByTestId('consolidated-overview-chart')).toBeInTheDocument();

    // Switch themes via top filter bar (exclusive 4-4-4 split)
    fireEvent.click(screen.getByRole('tab', { name: /Alocação, Risco & Macro/i }));
    expect(screen.getByText(/Correlação Real & Qualidade da Diversificação/i)).toBeInTheDocument();
    expect(screen.getByText(/Teste de Estresse, Indexadores Macro & Liquidez RF/i)).toBeInTheDocument();
    expect(screen.queryByText(/Visão Consolidada da Carteira/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Prêmio de Risco vs\. Renda Fixa/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Eficiência Tributária/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Renda, Valuation & Impostos/i }));
    expect(screen.getByText(/Geração & Fluxo de Renda Passiva/i)).toBeInTheDocument();
    expect(screen.getByText(/Fundamentos da Carteira/i)).toBeInTheDocument();
    expect(screen.getByText(/Prêmio de Risco vs\. Renda Fixa/i)).toBeInTheDocument();
    expect(screen.getByText(/Eficiência Tributária/i)).toBeInTheDocument();
    expect(screen.queryByText(/Correlação Real & Qualidade da Diversificação/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Teste de Estresse, Indexadores Macro & Liquidez RF/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Patrimônio & Projeções/i }));
    expect(screen.getByText(/Visão Consolidada da Carteira/i)).toBeInTheDocument();
    expect(screen.getByTestId('health-score-badge')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cadence-use-in-fire'));
    expect(screen.getByText(/Independência Financeira \(FIRE\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Patrimônio & Projeções/i }));
    fireEvent.click(screen.getByTestId('health-pillar-diversification'));
    expect(screen.getByText(/Alocação Estratégica/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Patrimônio & Projeções/i }));
    expect(screen.getByText(/Construção Patrimonial & TIR Pessoal/i)).toBeInTheDocument();
    expect(screen.getByText(/Disciplina & Cadência de Aportes/i)).toBeInTheDocument();
    expect(screen.getByText(/Estimativas da Carteira/i)).toBeInTheDocument();
    expect(screen.getByText(/Independência Financeira \(FIRE\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Comparação com Benchmarks/i)).toBeInTheDocument();
    expect(screen.queryByText(/Alocação Estratégica/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Prêmio de Risco vs\. Renda Fixa/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Independência \(FIRE\)/i }));
    expect(screen.getByText(/Independência Financeira \(FIRE\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/Visão Consolidada da Carteira/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Prêmio de Risco vs\. Renda Fixa/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Visão Completa/i }));
    expect(screen.getByText(/Visão Consolidada da Carteira/i)).toBeInTheDocument();
    // Navigate within 'all' view (direct scrollIntoView branch)
    fireEvent.click(screen.getByTestId('health-pillar-diversification'));

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/portfolios/p1/performance?period=ALL', { cache: 'no-store' });
      expect(apiFetch).toHaveBeenCalledWith('/portfolios/p1/market-insights', { cache: 'no-store' });
      expect(apiFetch).toHaveBeenCalledWith('/portfolios/p1/tax-preview', { cache: 'no-store' });
      expect(screen.getByTestId('range-52w-panel')).toBeInTheDocument();
      expect(screen.getByTestId('irpf-annual-preview')).toBeInTheDocument();
    });

    // All-time dividends = 100 + 200 + 50 = R$ 350,00
    expect(screen.getByTestId('overview-period-dividends')).toHaveTextContent('350,00');
    const allReturnText = screen.getByTestId('overview-period-return-money').textContent;

    // Switch to 6M -> dividends drop to R$ 50,00 and date range changes
    fireEvent.click(screen.getByRole('button', { name: '6M' }));
    expect(screen.getByText('Retorno Total (6M)')).toBeInTheDocument();
    expect(screen.getByText('Proventos RV (6M)')).toBeInTheDocument();
    expect(screen.getByTestId('overview-period-dividends')).toHaveTextContent('50,00');
    expect(screen.getByTestId('overview-period-return-money').textContent).not.toBe(allReturnText);
    expect(screen.getByTestId('overview-total-sub')).toHaveTextContent(/Início \(6M\):/);
    expect(screen.getByTestId('consolidated-period-range')).toHaveTextContent('15/06/2026 → 08/12/2026');

    // Switch to 1M and YTD and 2A and 3M and 1A
    fireEvent.click(screen.getByRole('button', { name: '1A' }));
    expect(screen.getByTestId('overview-period-dividends')).toHaveTextContent('250,00');

    fireEvent.click(screen.getByRole('button', { name: '1M' }));
    expect(screen.getByText('Retorno Total (1M)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '3M' }));
    expect(screen.getByText('Retorno Total (3M)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '2A' }));
    expect(screen.getByText('Retorno Total (2A)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'YTD' }));
    expect(screen.getByText('Retorno Total (YTD)')).toBeInTheDocument();

    // Toggle dividend exclusion -> switches title & subtext
    const divReturnMoney = screen.getByTestId('overview-period-return-money').textContent;
    fireEvent.click(screen.getByRole('button', { name: /Retorno Total \(c\/ Proventos\)/i }));
    expect(screen.getByRole('button', { name: /Apenas Cotações/i })).toBeInTheDocument();
    expect(screen.getByText('Valorização (YTD)')).toBeInTheDocument();
    expect(screen.getByTestId('overview-period-return-pct')).toHaveTextContent(/Sem proventos/);
    expect(screen.getByTestId('overview-period-return-money').textContent).not.toBe(divReturnMoney);

    // Switching portfolio clears old fetched state and fetches p2
    rerender(
      <PortfolioAnalysis
        portfolioId="p2"
        positions={mockPositions as any}
        dividends={mockDividends as any}
        fiPositions={[]}
        performanceData={mockPerformance as any}
        kpiCurrency="BRL"
      />
    );
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/portfolios/p2/performance?period=ALL', { cache: 'no-store' });
    });
  });

  it('shows truncated-history badge for young portfolios, handles negative returns and treasury fallback', () => {
    const youngPositions = [
      {
        asset_id: '1',
        ticker: 'VALE3',
        type: 'STOCK_BR',
        quantity: 100,
        average_price: 60,
        total_cost: 6000,
        current_price: 50,
        current_value: 5000,
        return_percent: -16.67,
        dividend_yield: 6,
      },
    ];
    const youngPerformance = [
      { date: '2026-10-15', total_invested: 6000, value: 6000, return_pct: 0 },
      { date: '2026-12-08', total_invested: 6000, value: 5000, return_pct: -16.67 },
    ];

    render(
      <PortfolioAnalysis
        positions={youngPositions as any}
        dividends={[]}
        fiPositions={[]}
        treasuryPositions={[
          {
            transaction_id: 't1',
            asset_id: 'a1',
            ticker: 'TESOURO SELIC 2029',
            treasury_type: 'SELIC',
            maturity_date: '2029-03-01',
            has_coupons: false,
            start_date: '2024-01-01',
            quantity: 1,
            unit_price: 1000,
            contracted_rate: 0.15,
            total_invested: 1000,
            gross_value: 1000,
            net_value: 1000,
            is_matured: false,
            days_to_maturity: 1000,
            taxes_calculated: 0,
            b3_fee: 0,
            ir_tax: 0,
            iof_tax: 0,
          },
        ] as any}
        performanceData={youngPerformance as any}
        kpiCurrency=""
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '1A' }));
    expect(screen.getByTestId('consolidated-period-range')).toHaveTextContent(/Desde o início da carteira/);
    expect(screen.getByTestId('overview-period-return-money')).toHaveClass('text-danger');
    expect(screen.getByText(/Alocação Estratégica/i)).toBeInTheDocument();
  });

  it('refetches tax-preview when portfolio inputs change and falls back on non-ok or network errors', async () => {
    let taxCall = 0;
    (apiFetch as any).mockImplementation((url: string) => {
      if (url.includes('/tax-preview')) {
        taxCall += 1;
        if (taxCall === 1) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                years: [2026],
                by_year: {
                  '2026': {
                    year: 2026,
                    exempt_dividends: 777,
                    fii_yields: 0,
                    jcp_net: 0,
                    jcp_ir_withheld: 0,
                    rf_accrued_yields: 0,
                    classes: [],
                  },
                },
                bens_e_direitos: [],
                total_cost_basis: 0,
                has_any_data: true,
              }),
          });
        }
        if (taxCall === 2) {
          return Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
        }
        return Promise.reject(new Error('network error'));
      }
      if (url.includes('/market-insights')) {
        return Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    const baseProps = {
      portfolioId: 'p1',
      positions: [
        {
          asset_id: 'a1',
          ticker: 'PETR4',
          name: 'Petrobras',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 10,
          average_price: 30,
          total_cost: 300,
          current_price: 35,
          current_value: 350,
        },
      ] as any[],
      dividends: [] as any[],
      fiPositions: [] as any[],
      treasuryPositions: [] as any[],
      performanceData: [] as any[],
      kpiCurrency: 'BRL',
    };

    const { rerender } = render(<PortfolioAnalysis {...baseProps} transactions={[]} />);
    await waitFor(() => {
      expect(screen.getByTestId('irpf-annual-preview')).toHaveTextContent(/777,00/);
    });

    rerender(
      <PortfolioAnalysis
        {...baseProps}
        transactions={[
          {
            id: 'tx-1',
            portfolio_id: 'p1',
            module: 'RV',
            date: '2026-05-10',
            asset_name: 'PETR4',
            asset_type: 'STOCK_BR',
            type: 'BUY',
            quantity: 10,
            unit_price: 30,
            exchange_rate: 1,
            total_value: 300,
            currency: 'BRL',
          },
        ] as any}
      />
    );
    await waitFor(() => {
      expect(taxCall).toBe(2);
    });

    rerender(
      <PortfolioAnalysis
        {...baseProps}
        transactions={[
          {
            id: 'tx-1',
            portfolio_id: 'p1',
            module: 'RV',
            date: '2026-05-10',
            asset_name: 'PETR4',
            asset_type: 'STOCK_BR',
            type: 'BUY',
            quantity: 10,
            unit_price: 30,
            exchange_rate: 1,
            total_value: 300,
            currency: 'BRL',
          },
          {
            id: 'tx-2',
            portfolio_id: 'p1',
            module: 'RV',
            date: '2026-06-10',
            asset_name: 'PETR4',
            asset_type: 'STOCK_BR',
            type: 'BUY',
            quantity: 5,
            unit_price: 32,
            exchange_rate: 1,
            total_value: 160,
            currency: 'BRL',
          },
        ] as any}
      />
    );
    await waitFor(() => {
      expect(taxCall).toBe(3);
    });
  });
});
