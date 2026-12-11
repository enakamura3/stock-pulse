import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import TickerPriceChart from '../TickerPriceChart';
import { ThemeProvider } from '@/components/ThemeProvider';

const createPriceLineMock = vi.fn();
const setDataMock = vi.fn();
const applyOptionsMock = vi.fn();
let crosshairHandler: ((param: any) => void) | null = null;
const subscribeCrosshairMoveMock = vi.fn().mockImplementation((cb: (param: any) => void) => {
  crosshairHandler = cb;
});
const addSeriesMock = vi.fn().mockImplementation(() => ({
  setData: setDataMock,
  createPriceLine: createPriceLineMock,
}));
const createChartMock = vi.fn().mockImplementation(() => ({
  addSeries: addSeriesMock,
  timeScale: vi.fn().mockReturnValue({ fitContent: vi.fn() }),
  remove: vi.fn(),
  applyOptions: applyOptionsMock,
  subscribeCrosshairMove: subscribeCrosshairMoveMock,
  unsubscribeCrosshairMove: vi.fn(),
}));

vi.mock('lightweight-charts', () => ({
  AreaSeries: 'AreaSeries',
  LineStyle: { Solid: 0, Dotted: 1, Dashed: 2, LargeDashed: 3 },
  ColorType: { Solid: 'Solid' },
  createChart: (...args: any[]) => createChartMock(...args),
}));

describe('TickerPriceChart', () => {
  afterEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    crosshairHandler = null;
  });

  it('renders chart with period buttons, telemetry HUD, toggles, crosshair move, resize and light theme', () => {
    localStorage.setItem('stockpulse_theme', 'light');
    const onPeriodChange = vi.fn();
    render(
      <ThemeProvider>
        <TickerPriceChart
          data={[
            { timestamp: 1700000000, date: '', close: 10.0 },
            { timestamp: 1700000000, date: '2025-01-01T00:00:00Z', close: 30.0 },
            { timestamp: 1700086400, date: '2025-01-02T00:00:00Z', close: 36.0 },
            { timestamp: 1700172800, date: '2025-01-03T00:00:00Z', close: Number.NaN },
          ]}
          currency="BRL"
          period="1Y"
          onPeriodChange={onPeriodChange}
          isLoading={false}
          averagePrice={32.0}
          grahamValue={45.0}
          bazinValue={40.0}
        />
      </ThemeProvider>
    );

    const hud = screen.getByTestId('ticker-chart-hud');
    expect(hud).toHaveTextContent('2025-01-02');
    expect(hud).toHaveTextContent('+20.00%');

    expect(createPriceLineMock).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 32.0,
        title: 'Seu PM',
      })
    );

    fireEvent.click(screen.getByRole('button', { name: '5A' }));
    expect(onPeriodChange).toHaveBeenCalledWith('5Y');

    // Toggle PM off, Graham on, Bazin on
    fireEvent.click(screen.getByLabelText(/Seu Preço Médio/i));
    fireEvent.click(screen.getByLabelText(/Graham/i));
    fireEvent.click(screen.getByLabelText(/Bazin 6%/i));
    expect(createPriceLineMock).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 45.0,
        title: 'Graham',
      })
    );
    expect(createPriceLineMock).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 40.0,
        title: 'Bazin 6%',
      })
    );

    // Trigger crosshair callbacks: string time, object time, numeric unknown time, empty
    expect(crosshairHandler).not.toBeNull();
    React.act(() => {
      crosshairHandler?.({ time: '2025-01-01', point: { x: 10, y: 10 } });
    });
    expect(screen.getByTestId('ticker-chart-hud')).toHaveTextContent('2025-01-01');

    React.act(() => {
      crosshairHandler?.({ time: { year: 2025, month: 1, day: 2 }, point: { x: 20, y: 20 } });
    });
    expect(screen.getByTestId('ticker-chart-hud')).toHaveTextContent('2025-01-02');

    React.act(() => {
      crosshairHandler?.({ time: 1700000000, point: { x: 30, y: 30 } });
    });
    React.act(() => {
      crosshairHandler?.({});
    });

    // Trigger resize listener
    window.dispatchEvent(new Event('resize'));
    expect(applyOptionsMock).toHaveBeenCalled();
  });

  it('renders loading spinner and negative change / zero start edge case and empty state', () => {
    const { rerender } = render(
      <ThemeProvider>
        <TickerPriceChart
          data={[]}
          currency="BRL"
          period="1Y"
          onPeriodChange={vi.fn()}
          isLoading={true}
        />
      </ThemeProvider>
    );
    expect(document.querySelector('.loading-spinner')).toBeInTheDocument();

    rerender(
      <ThemeProvider>
        <TickerPriceChart
          data={[
            { timestamp: 1700000000, date: '2025-01-01T00:00:00Z', close: 0.0 },
            { timestamp: 1700086400, date: '2025-01-02T00:00:00Z', close: 10.0 },
          ]}
          currency="BRL"
          period="1M"
          onPeriodChange={vi.fn()}
          isLoading={false}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('ticker-chart-hud')).toHaveTextContent('0.00%');

    rerender(
      <ThemeProvider>
        <TickerPriceChart
          data={[
            { timestamp: 1700000000, date: '2025-01-01T00:00:00Z', close: 50.0 },
            { timestamp: 1700086400, date: '2025-01-02T00:00:00Z', close: 40.0 },
          ]}
          currency="BRL"
          period="1M"
          onPeriodChange={vi.fn()}
          isLoading={false}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('ticker-chart-hud')).toHaveTextContent('-20.00%');

    rerender(
      <ThemeProvider>
        <TickerPriceChart
          data={[]}
          currency="BRL"
          period="1Y"
          onPeriodChange={vi.fn()}
          isLoading={false}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('[SEM DADOS HISTÓRICOS]')).toBeInTheDocument();
  });
});
