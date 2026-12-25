import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import PassiveIncomeSection from '../analysis/PassiveIncomeSection';
import { Position, CalculatedDividend } from '../types';

let mockTheme = 'light';
vi.mock('@/components/ThemeProvider', () => ({
  useThemeOptional: () => ({ theme: mockTheme }),
}));

vi.mock('recharts', async () => {
  const original = await vi.importActual<any>('recharts');
  return {
    ...original,
    ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
    BarChart: ({ children }: any) => <div data-testid="unified-bar-chart">{children}</div>,
    Bar: ({ dataKey }: any) => <div data-testid={`bar-${dataKey}`} />,
    Tooltip: ({ content }: any) => {
      if (content && React.isValidElement(content)) {
        return (
          <div>
            {React.cloneElement(content as any, { active: false, payload: [] })}
            {React.cloneElement(content as any, { active: true, payload: [] })}
            {React.cloneElement(content as any, {
              active: true,
              label: 'Jun/26',
              payload: [
                { name: 'Nacionais (R$)', value: 100, color: '#4ade80' },
                { name: 'Internacionais (R$)', value: 50, color: '#00f2fe' },
              ],
            })}
          </div>
        );
      }
      return null;
    },
    XAxis: () => <div />,
    YAxis: ({ tickFormatter }: any) => <div>{tickFormatter ? tickFormatter(100) : null}</div>,
    CartesianGrid: () => <div />,
    Legend: () => <div />,
  };
});

describe('PassiveIncomeSection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-25T12:00:00Z'));
    localStorage.clear();
    mockTheme = 'light';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const curY = 2026;
  const curM = '06';
  const pastDate = `${curY}-${curM}-01`;
  const prevYearDate = `${curY - 1}-09-10`;
  const futureYear = curY + 1;
  const farFutureDate = `${curY + 3}-01-01`;

  const mockPositions: Position[] = [
    {
      asset_id: '1',
      ticker: 'PETR4',
      name: 'Petrobras',
      type: 'STOCK_BR',
      currency: 'BRL',
      quantity: 1000,
      average_price: 20,
      total_cost: 20000,
      current_price: 30,
      current_value: 30000,
    },
  ];

  const mockDividends: CalculatedDividend[] = [
    {
      asset_id: '1',
      ticker: 'PETR4',
      cum_date: pastDate,
      payment_date: `${curY}-${curM}-10`,
      gross_amount: 3000,
      net_amount: 3000,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 1000,
      per_share_amount: 3,
      asset_type: 'STOCK_BR',
      asset_name: 'Petrobras',
    },
    {
      asset_id: '2',
      ticker: 'AAPL',
      cum_date: pastDate,
      payment_date: `${curY}-${curM}-15`,
      gross_amount: 500,
      net_amount: 500,
      original_net_amount: 100,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 50,
      per_share_amount: 10,
      asset_type: 'BDR',
      asset_name: 'Apple',
    },
    {
      asset_id: '3',
      ticker: 'CDB',
      cum_date: pastDate,
      payment_date: `${curY}-${curM}-15`,
      gross_amount: 200,
      net_amount: 200,
      is_accrued: true,
      currency: 'BRL',
      type: 'Rendimento',
      quantity: 1,
      per_share_amount: 200,
      asset_type: 'RF',
      asset_name: 'CDB Inter',
    },
    {
      asset_id: '1',
      ticker: 'PETR4',
      cum_date: `${futureYear}-02-01`,
      payment_date: `${futureYear}-02-15`,
      gross_amount: 1500,
      net_amount: 1500,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 1000,
      per_share_amount: 1.5,
      asset_type: 'STOCK_BR',
      asset_name: 'Petrobras',
    },
    {
      asset_id: '1',
      ticker: 'PETR4',
      cum_date: '2024-09-01',
      payment_date: '2024-09-15', // between 12m and 24m ago (YoY baseline)
      gross_amount: 2000,
      net_amount: 2000,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 1000,
      per_share_amount: 2,
      asset_type: 'STOCK_BR',
      asset_name: 'Petrobras',
    },
    {
      asset_id: '4',
      ticker: 'VALE3',
      cum_date: '0001-01-01',
      payment_date: '',
      gross_amount: 100,
      net_amount: 100,
      currency: 'BRL',
      type: 'Dividendo',
      quantity: 10,
      per_share_amount: 10,
      asset_type: 'STOCK_BR',
      asset_name: 'Vale',
    },
    {
      asset_id: '5',
      ticker: 'ITUB4',
      cum_date: farFutureDate,
      payment_date: farFutureDate,
      gross_amount: 2000,
      net_amount: 2000,
      currency: 'BRL',
      type: 'JCP',
      quantity: 100,
      per_share_amount: 20,
      asset_type: 'STOCK_BR',
      asset_name: 'Itaú',
    },
    {
      asset_id: '6',
      ticker: 'HGLG11',
      cum_date: prevYearDate,
      payment_date: prevYearDate,
      gross_amount: 100,
      net_amount: 100,
      currency: 'BRL',
      type: 'Rendimento',
      quantity: 10,
      per_share_amount: 10,
      asset_type: 'FII',
      asset_name: 'CSHG Logística',
    },
  ];

  it('renders empty state in dark theme when no dividends exist', () => {
    mockTheme = 'dark';
    render(
      <PassiveIncomeSection
        positions={[]}
        dividends={[]}
        kpiCurrency=""
      />
    );

    expect(screen.getByText('Nenhum provento registrado nos últimos 12 meses.')).toBeInTheDocument();
    expect(screen.getByText('Defina uma meta mensal de renda passiva para acompanhar seu progresso.')).toBeInTheDocument();
  });

  it('renders unified income flow, YoY growth, concentration warning and upcoming dividends', () => {
    localStorage.setItem('stockpulse_monthly_goal', '2500');

    render(
      <PassiveIncomeSection
        positions={mockPositions}
        dividends={mockDividends}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Geração & Fluxo de Renda Passiva/i)).toBeInTheDocument();
    expect(screen.getByTestId('unified-bar-chart')).toBeInTheDocument();
    expect(screen.getByText('Crescimento YoY')).toBeInTheDocument();
    expect(screen.getByText(/Concentração de Renda:/i)).toBeInTheDocument();
    expect(screen.getByText(/💰 Proventos a Receber/i)).toBeInTheDocument();
  });

  it('allows editing monthly goal, handles Enter keydown, invalid input, and negative YoY', () => {
    const decliningDividends: CalculatedDividend[] = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: pastDate,
        payment_date: `${curY}-${curM}-10`,
        gross_amount: 1200,
        net_amount: 1200,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 1000,
        per_share_amount: 1.2,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
      {
        asset_id: '1',
        ticker: 'PETR4',
        cum_date: '2024-09-01',
        payment_date: '2024-09-10',
        gross_amount: 2400,
        net_amount: 2400,
        currency: 'BRL',
        type: 'Dividendo',
        quantity: 1000,
        per_share_amount: 2.4,
        asset_type: 'STOCK_BR',
        asset_name: 'Petrobras',
      },
    ];

    render(
      <PassiveIncomeSection
        positions={mockPositions}
        dividends={decliningDividends}
        kpiCurrency="BRL"
      />
    );

    // Negative YoY: (1200 - 2400) / 2400 = -50.0%
    expect(screen.getByText('-50.0%')).toBeInTheDocument();

    const setGoalBtn = screen.getByRole('button', { name: /Definir/i });
    fireEvent.click(setGoalBtn);

    const goalInput = screen.getByPlaceholderText('Ex: 1.000,00');
    fireEvent.change(goalInput, { target: { value: 'invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(screen.getByText('Defina uma meta mensal de renda passiva para acompanhar seu progresso.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Definir/i }));
    const goalInput2 = screen.getByPlaceholderText('Ex: 1.000,00');
    fireEvent.change(goalInput2, { target: { value: '50,00' } });
    fireEvent.keyDown(goalInput2, { key: 'Enter' });
    expect(screen.getByText(/Parabéns! Sua renda passiva já cobre 100% da sua meta mensal!/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Editar/i }));
    const goalInput3 = screen.getByPlaceholderText('Ex: 1.000,00');
    fireEvent.change(goalInput3, { target: { value: '150,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(screen.getByText(/Faltam/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Editar/i }));
    const goalInput4 = screen.getByPlaceholderText('Ex: 1.000,00');
    fireEvent.change(goalInput4, { target: { value: '1.000,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(screen.getByText(/Faltam/i)).toBeInTheDocument();

    // Toggle individual payback and YoC ranking
    const paybackBtn = screen.getByTestId('toggle-dividend-payback');
    fireEvent.click(paybackBtn);
    const paybackPanel = screen.getByTestId('dividend-payback-panel');
    expect(paybackPanel).toHaveTextContent('PETR4');
    expect(paybackPanel).toHaveTextContent(/YoC \(12m\):/);
    fireEvent.click(paybackBtn);
    expect(screen.queryByTestId('dividend-payback-panel')).not.toBeInTheDocument();

    // Toggle calendar seasonality and per-asset YoY growth panel
    const seasonalityBtn = screen.getByTestId('toggle-dividend-seasonality');
    fireEvent.click(seasonalityBtn);
    const seasonalityPanel = screen.getByTestId('dividend-seasonality-panel');
    expect(seasonalityPanel).toHaveTextContent(/Mapa de Sazonalidade/);
    expect(seasonalityPanel).toHaveTextContent(/Estabilidade:/);
    expect(seasonalityPanel).toHaveTextContent('PETR4');
    expect(seasonalityPanel).toHaveTextContent('↓ Corte');
    fireEvent.click(seasonalityBtn);
    expect(screen.queryByTestId('dividend-seasonality-panel')).not.toBeInTheDocument();
  });

  it('renders seasonality panel with new growth badge and no payback button when positions empty', () => {
    render(
      <PassiveIncomeSection
        positions={[]}
        dividends={[
          {
            asset_id: '1',
            ticker: 'VALE3',
            cum_date: pastDate,
            payment_date: pastDate,
            gross_amount: 100,
            net_amount: 100,
            currency: 'BRL',
            type: 'Dividendo',
            quantity: 10,
            per_share_amount: 10,
            asset_type: 'STOCK_BR',
            asset_name: 'Vale',
          },
        ]}
        kpiCurrency="BRL"
      />
    );
    expect(screen.queryByTestId('toggle-dividend-payback')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('toggle-dividend-seasonality'));
    expect(screen.getByTestId('dividend-seasonality-panel')).toHaveTextContent('Novo');
  });
});
