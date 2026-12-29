import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import FirePlanningSection, { FireTrajectoryTooltip } from '../FirePlanningSection';
import { ThemeProvider } from '@/components/ThemeProvider';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
    AreaChart: ({ children }: any) => <div data-testid="fire-area-chart">{children}</div>,
    Area: ({ dataKey }: any) => <div data-testid={`fire-area-${dataKey}`} />,
    ReferenceLine: () => <div data-testid="fire-ref-line" />,
    XAxis: () => <div />,
    YAxis: ({ tickFormatter }: any) => (
      <div>
        {tickFormatter ? tickFormatter(500) : ''}
        {tickFormatter ? tickFormatter(50000) : ''}
        {tickFormatter ? tickFormatter(2500000) : ''}
      </div>
    ),
    CartesianGrid: () => <div />,
    Tooltip: ({ content }: any) => (
      <div data-testid="fire-tooltip-mock">
        {content && React.isValidElement(content)
          ? React.cloneElement(content as any, {
              active: true,
              payload: [
                {
                  payload: {
                    year: 5,
                    label: '5a',
                    baseWealth: 350000,
                    conservativeWealth: 310000,
                    optimisticWealth: 400000,
                  },
                },
              ],
            })
          : null}
      </div>
    ),
  };
});

describe('FirePlanningSection', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders FireTrajectoryTooltip empty and populated states', () => {
    const { container, rerender } = render(
      <FireTrajectoryTooltip active={false} payload={[]} currency="BRL" />
    );
    expect(container.firstChild).toBeNull();

    rerender(<FireTrajectoryTooltip active={true} payload={[{}]} currency="BRL" />);
    expect(container.firstChild).toBeNull();

    rerender(
      <FireTrajectoryTooltip
        active={true}
        currency="BRL"
        payload={[
          {
            payload: {
              year: 2,
              label: '2a',
              baseWealth: 200000,
              conservativeWealth: 180000,
              optimisticWealth: 230000,
            },
          },
        ]}
      />
    );
    expect(screen.getByText('2a')).toBeInTheDocument();
    expect(screen.getByText(/Otimista:/)).toBeInTheDocument();
  });

  it('seeds from stockpulse_monthly_goal, updates all controls and handles SWR presets', () => {
    localStorage.setItem('stockpulse_monthly_goal', '8000');

    render(
      <ThemeProvider>
        <FirePlanningSection
          currentTotalValue={250000}
          forwardMonthlyIncome={1800}
          forwardYieldPct={8.6}
          estimatedRealReturnPct={6.2}
          suggestedMonthlyContribution={2400}
          kpiCurrency="BRL"
        />
      </ThemeProvider>
    );

    expect(screen.getByText(/Independência Financeira \(FIRE\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('fire-use-avg-contribution'));
    expect((screen.getByLabelText('Aporte mensal FIRE') as HTMLInputElement).value).toBe('2400');
    expect(screen.getByTestId('fire-variants-grid')).toBeInTheDocument();
    expect(screen.getByTestId('fire-trajectory-chart')).toBeInTheDocument();
    expect(screen.getByTestId('fire-sensitivity-panel')).toBeInTheDocument();

    // Open and close collapsible FIRE reading guide
    expect(screen.queryByTestId('fire-reading-guide')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Guia FIRE/i }));
    const guide = screen.getByTestId('fire-reading-guide');
    expect(guide).toBeInTheDocument();
    expect(guide).toHaveTextContent(/O que é o Movimento FIRE:/);
    expect(guide).toHaveTextContent(/SWR vs\. Renda Passiva Pura:/);
    expect(guide).toHaveTextContent(/Lean FIRE:/);
    expect(guide).toHaveTextContent(/Coast FIRE:/);
    fireEvent.click(screen.getByRole('button', { name: /Ocultar Guia FIRE/i }));
    expect(screen.queryByTestId('fire-reading-guide')).not.toBeInTheDocument();

    const expInput = screen.getByLabelText('Custo de vida mensal FIRE') as HTMLInputElement;
    expect(expInput.value).toBe('8000');

    fireEvent.change(expInput, { target: { value: '7000' } });
    fireEvent.change(screen.getByLabelText('Aporte mensal FIRE'), { target: { value: '2500' } });
    fireEvent.change(screen.getByLabelText('Retorno real anual FIRE'), { target: { value: '7.5' } });
    expect(screen.getByRole('button', { name: 'Usar carteira' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Usar carteira' }));

    fireEvent.change(screen.getByLabelText('Renda complementar Barista'), { target: { value: '2000' } });
    fireEvent.change(screen.getByLabelText('Idade atual FIRE'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Idade alvo aposentadoria FIRE'), { target: { value: '55' } });

    fireEvent.click(screen.getByRole('button', { name: '3.5%' }));
    fireEvent.click(screen.getByRole('button', { name: '5.0%' }));

    expect(screen.getByText(/20\.0×/)).toBeInTheDocument();
  });

  it('loads valid prefs, handles corrupted storage, storage errors and zero contribution', () => {
    localStorage.setItem(
      'stockpulse_fire_prefs',
      JSON.stringify({
        monthlyExpenses: 4000,
        monthlyContribution: 0,
        swrAnnualPct: 4.0,
        currentAge: 40,
        targetRetirementAge: 65,
        baristaMonthlyIncome: 1000,
        realReturnOverride: null,
      })
    );
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    const { unmount } = render(
      <FirePlanningSection
        currentTotalValue={50000}
        forwardMonthlyIncome={300}
        forwardYieldPct={0}
        estimatedRealReturnPct={6.0}
        kpiCurrency=""
      />
    );

    expect(
      screen.getByText(/Informe um aporte mensal maior que zero para simular ganhos de prazo\./)
    ).toBeInTheDocument();

    const ageInput = screen.getByLabelText('Idade atual FIRE') as HTMLInputElement;
    fireEvent.change(ageInput, { target: { value: '4' } });
    expect(ageInput.value).toBe('4');
    fireEvent.change(ageInput, { target: { value: '42' } });
    expect(ageInput.value).toBe('42');
    fireEvent.blur(ageInput);

    const expInput = screen.getByLabelText('Custo de vida mensal FIRE') as HTMLInputElement;
    const contribInput = screen.getByLabelText('Aporte mensal FIRE') as HTMLInputElement;
    const retInput = screen.getByLabelText('Retorno real anual FIRE') as HTMLInputElement;
    const baristaInput = screen.getByLabelText('Renda complementar Barista') as HTMLInputElement;
    const targetAgeInput = screen.getByLabelText('Idade alvo aposentadoria FIRE') as HTMLInputElement;

    for (const el of [expInput, contribInput, retInput, baristaInput, ageInput, targetAgeInput]) {
      fireEvent.change(el, { target: { value: '' } });
      expect(el.value).toBe('');
      fireEvent.blur(el);
    }
    unmount();
    setItemSpy.mockRestore();

    localStorage.setItem('stockpulse_fire_prefs', '{invalid-json');
    render(
      <FirePlanningSection
        currentTotalValue={3000000}
        forwardMonthlyIncome={20000}
        forwardYieldPct={8}
        estimatedRealReturnPct={6.0}
        kpiCurrency="BRL"
      />
    );
    expect(screen.getAllByText('✅ Atingido').length).toBeGreaterThanOrEqual(4);
  });
});
