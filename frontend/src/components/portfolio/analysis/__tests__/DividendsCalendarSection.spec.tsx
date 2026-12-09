import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import DividendsCalendarSection from '../DividendsCalendarSection';

describe('DividendsCalendarSection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders calendar with past, future and mixed dividend events, handles day click and navigation', () => {
    const today = new Date();
    const curYear = today.getFullYear();
    const curMonth = today.getMonth(); // 0-indexed (5 for June)
    const curMonthStr = String(curMonth + 1).padStart(2, '0');

    const mockDividends = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'Dividendo',
        payment_date: `${curYear}-${curMonthStr}-10T00:00:00Z`, // Past (June 10 <= June 15) -> Received
        net_amount: 1500, // >= 1000 => '1.5k'
      },
      {
        asset_id: '2',
        ticker: 'VALE3',
        type: 'JCP',
        payment_date: `${curYear}-${curMonthStr}-20T00:00:00Z`, // Future (June 20 > June 15) -> Upcoming
        net_amount: 500,
      },
      {
        asset_id: '3',
        ticker: 'MXRF11',
        payment_date: '0001-01-01',
        cum_date: `${curYear}-${curMonthStr}-15T00:00:00Z`, // fallback to cum_date
        net_amount: 250, // < 1000
      },
      {
        asset_id: '4',
        ticker: 'INVALID',
        payment_date: '0001-01-01',
        cum_date: '', // null date
        net_amount: 10,
      },
      {
        asset_id: '5',
        ticker: 'BAD_DATE',
        payment_date: 'invalid-date',
        net_amount: 10,
      },
      {
        asset_id: '6',
        ticker: 'FUT1',
        payment_date: new Date(today.getFullYear(), today.getMonth() + 1, 12).toISOString(),
        net_amount: 600,
      },
    ];

    render(
      <DividendsCalendarSection
        dividends={mockDividends as any}
        kpiCurrency="BRL"
      />
    );

    expect(screen.getByText(/Calendário de Proventos Diário/)).toBeInTheDocument();
    expect(screen.getByText('Total do Mês')).toBeInTheDocument();

    // Click on day 10 cell (which has events)
    const day10Text = screen.getByText('10');
    const day10Cell = day10Text.closest('div')!;
    fireEvent.click(day10Cell);

    // Selected day panel should appear
    expect(screen.getByText(/Proventos do dia 10 de/)).toBeInTheDocument();
    expect(screen.getByText('PETR4')).toBeInTheDocument();

    // Click Close button in details panel
    const closeBtn = screen.getByText('✖ Fechar');
    fireEvent.click(closeBtn);
    expect(screen.queryByText(/Proventos do dia 10 de/)).not.toBeInTheDocument();

    // Click day 10 again to select, then click it again to toggle off
    fireEvent.click(day10Cell);
    expect(screen.getByText(/Proventos do dia 10 de/)).toBeInTheDocument();
    fireEvent.click(day10Cell);
    expect(screen.queryByText(/Proventos do dia 10 de/)).not.toBeInTheDocument();

    // Test month navigation: Next (future month with upcoming events), Prev, Today
    const prevBtn = screen.getByTitle('Mês anterior');
    const nextBtn = screen.getByTitle('Próximo mês');
    const todayBtn = screen.getByText('Hoje');

    // Go to next month (has upcoming event FUT1)
    fireEvent.click(nextBtn);
    expect(screen.getAllByText(/600,00/)[0]).toBeInTheDocument();

    // Go back two months (previous month)
    fireEvent.click(prevBtn);
    fireEvent.click(prevBtn);

    // Reset with today button
    fireEvent.click(todayBtn);
  });

  it('renders empty month placeholder when no events exist in visible month', () => {
    render(
      <DividendsCalendarSection
        dividends={[]}
        kpiCurrency=""
      />
    );

    expect(screen.getByText(/Nenhum provento registrado ou previsto para o mês/)).toBeInTheDocument();
  });

  it('supports embedded mode with compact toolbar and bidirectional year/month synchronization', () => {
    const onMonthChange = vi.fn();
    const multiYearDividends = [
      {
        asset_id: '1',
        ticker: 'PETR4',
        type: 'Dividendo',
        payment_date: '2026-06-10T00:00:00Z',
        net_amount: 150,
      },
      {
        asset_id: '2',
        ticker: 'VALE3',
        type: 'JCP',
        payment_date: '2025-11-18T00:00:00Z',
        net_amount: 200,
      },
    ];

    const { rerender } = render(
      <DividendsCalendarSection
        embedded
        dividends={multiYearDividends as any}
        kpiCurrency="BRL"
        activeYear="2026"
        activeMonth="06"
        onMonthChange={onMonthChange}
      />
    );

    // Embedded mode omits standalone card title & duplicate KPI StatPills
    expect(screen.getByTestId('calendar-embedded-toolbar')).toBeInTheDocument();
    expect(screen.queryByText(/Calendário de Proventos Diário/)).not.toBeInTheDocument();
    expect(screen.queryByText('Total do Mês')).not.toBeInTheDocument();
    expect(screen.getByText('Junho 2026')).toBeInTheDocument();

    // Navigation callbacks emit (year, month)
    fireEvent.click(screen.getByTitle('Próximo mês'));
    expect(onMonthChange).toHaveBeenCalledWith('2026', '07');
    fireEvent.click(screen.getByTitle('Mês anterior'));
    expect(onMonthChange).toHaveBeenCalledWith('2026', '05');
    fireEvent.click(screen.getByText('Hoje'));
    expect(onMonthChange).toHaveBeenCalledWith('2026', '06');

    // Active year only ('Todos') with currentDate already in same year uses currentDate month
    rerender(
      <DividendsCalendarSection
        embedded
        dividends={multiYearDividends as any}
        kpiCurrency="BRL"
        activeYear="2026"
        activeMonth="Todos"
        onMonthChange={onMonthChange}
      />
    );
    expect(screen.getByText('Junho 2026')).toBeInTheDocument();

    // Active year only ('Todos') for another year jumps to latest month with events
    rerender(
      <DividendsCalendarSection
        embedded
        dividends={multiYearDividends as any}
        kpiCurrency="BRL"
        activeYear="2025"
        activeMonth="Todos"
        onMonthChange={onMonthChange}
      />
    );
    expect(screen.getByText('Novembro 2025')).toBeInTheDocument();

    // Active year without any events falls back to Janeiro
    rerender(
      <DividendsCalendarSection
        embedded
        dividends={multiYearDividends as any}
        kpiCurrency="BRL"
        activeYear="2024"
        activeMonth="Todos"
        onMonthChange={onMonthChange}
      />
    );
    expect(screen.getByText('Janeiro 2024')).toBeInTheDocument();
  });
});
