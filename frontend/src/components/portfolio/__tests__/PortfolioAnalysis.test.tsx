import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import PortfolioAnalysis from '../PortfolioAnalysis';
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
    AreaChart: () => <div data-testid="area-chart" />,
    Area: () => <div />,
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

  it('renders consolidated overview, macro indexers, projections, period selector and dividend toggle', async () => {
    const mockPositions = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'STOCK_BR',
        quantity: 100,
        average_price: 20,
        total_cost: 2000,
        current_price: 25,
        current_value: 2500,
        return_percent: 25,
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
        gross_value: 1150,
        net_value: 1100,
        days_to_maturity: 365,
      },
    ];

    const mockDividends = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'DIVIDEND',
        cum_date: '2023-01-01',
        payment_date: '2023-01-15',
        gross_amount: 100,
        net_amount: 100,
        quantity: 100,
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'DIVIDEND',
        cum_date: '2099-01-01',
        payment_date: '2099-01-15', // future dividend ignored in received total
        gross_amount: 50,
        net_amount: 50,
        quantity: 100,
      },
      {
        asset_id: 'fi-1',
        ticker: 'CDB',
        type: 'YIELD',
        cum_date: '2023-02-01',
        payment_date: '2023-02-28',
        gross_amount: 20,
        net_amount: 20,
        is_accrued: true,
      },
    ];

    const mockPerformance = [
      { date: '2023-01-01', total_invested: 3000, value: 3000, return_pct: 0 },
      { date: '2023-02-01', total_invested: 3000, value: 3600, return_pct: 20 },
    ];

    (apiFetch as any).mockImplementation((url: string) => {
      if (url.includes('/fixed-income/performance')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([{ date: '2023-01-01', value: 1000, total_invested: 1000 }]),
        });
      }
      if (url.includes('/treasury/performance')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([{ date: '2023-02-01', value: 500, total_invested: 500 }]),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve(mockPerformance),
      });
    });

    render(
      <PortfolioAnalysis
        portfolioId="p1"
        positions={mockPositions as any}
        dividends={mockDividends as any}
        fiPositions={mockFiPositions as any}
        performanceData={mockPerformance as any}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Visão Consolidada da Carteira/i)).toBeInTheDocument();
    expect(screen.getByText(/Estimativas da Carteira/i)).toBeInTheDocument();
    expect(screen.getByText(/Alocação Estratégica/i)).toBeInTheDocument();
    expect(screen.getByText(/Exposição por Indexador Econômico/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/portfolios/p1/performance?period=ALL', { cache: 'no-store' });
    });

    // Period switching & dividend toggle
    fireEvent.click(screen.getByRole('button', { name: '1A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tudo' }));
    fireEvent.click(screen.getByRole('button', { name: /Retorno Total \(c\/ Proventos\)/i }));
    expect(screen.getByRole('button', { name: /Apenas Cotações/i })).toBeInTheDocument();
  });

  it('renders correctly with treasury positions data and empty currency fallback', () => {
    const mockTreasuryPositions = [
      {
        transaction_id: 't1',
        asset_id: 'a1',
        ticker: 'TESOURO SELIC 2029',
        treasury_type: 'SELIC',
        maturity_date: '2029-03-01',
        has_coupons: false,
        start_date: '2024-01-01',
        quantity: 1.5,
        unit_price: 14000.0,
        contracted_rate: 0.15,
        total_invested: 21000.0,
        gross_value: 22000.0,
        net_value: 21800.0,
        is_matured: false,
        days_to_maturity: 1000,
        taxes_calculated: 200.0,
        b3_fee: 10.0,
        ir_tax: 190.0,
        iof_tax: 0.0,
      },
    ];

    render(
      <PortfolioAnalysis
        positions={[]}
        dividends={[]}
        fiPositions={[]}
        treasuryPositions={mockTreasuryPositions as any}
        performanceData={[]}
        kpiCurrency=""
      />
    );

    expect(screen.getByText(/Alocação Estratégica/i)).toBeInTheDocument();
    expect(screen.getByText(/Liquidez da Renda Fixa/i)).toBeInTheDocument();
  });
});
