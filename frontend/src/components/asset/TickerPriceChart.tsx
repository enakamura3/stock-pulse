'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, ColorType, IChartApi, AreaSeries, LineStyle } from 'lightweight-charts';
import { useTheme } from '@/components/ThemeProvider';
import { useThemeColors } from '@/hooks/useThemeColors';
import { toRgba } from '@/components/PortfolioChart';
import { formatMoney, formatPercentage } from '@/components/portfolio/helpers';
import { HistoricalPricePoint } from './types';

const PERIOD_OPTIONS = [
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: '1Y', label: '1A' },
  { id: '5Y', label: '5A' },
  { id: 'MAX', label: 'MÁX' },
] as const;

interface TickerPriceChartProps {
  data: HistoricalPricePoint[];
  currency: string;
  period: string;
  onPeriodChange: (period: string) => void;
  isLoading: boolean;
  averagePrice?: number;
  grahamValue?: number;
  bazinValue?: number;
}

export default function TickerPriceChart({
  data,
  currency,
  period,
  onPeriodChange,
  isLoading,
  averagePrice,
  grahamValue,
  bazinValue,
}: TickerPriceChartProps) {
  const { theme } = useTheme();
  const colors = useThemeColors();
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const hasAvgPrice = Boolean(averagePrice && averagePrice > 1e-6);
  const hasGraham = Boolean(grahamValue && grahamValue > 1e-6);
  const hasBazin = Boolean(bazinValue && bazinValue > 1e-6);

  const [showAvgPrice, setShowAvgPrice] = useState(true);
  const [showGraham, setShowGraham] = useState(false);
  const [showBazin, setShowBazin] = useState(false);
  const [hoveredPoint, setHoveredPoint] = useState<{ date: string; close: number } | null>(null);

  const normalizedData = useMemo(() => {
    const byDate = new Map<string, { time: string; value: number }>();
    data.forEach((pt) => {
      if (!pt.date || typeof pt.close !== 'number' || Number.isNaN(pt.close)) return;
      const dateStr = pt.date.split('T')[0];
      byDate.set(dateStr, { time: dateStr, value: pt.close });
    });
    return Array.from(byDate.values()).sort((a, b) => a.time.localeCompare(b.time));
  }, [data]);

  const periodStats = useMemo(() => {
    if (normalizedData.length === 0) return null;
    const first = normalizedData[0];
    const last = normalizedData[normalizedData.length - 1];
    let min = normalizedData[0].value;
    let max = normalizedData[0].value;
    normalizedData.forEach((pt) => {
      if (pt.value < min) min = pt.value;
      if (pt.value > max) max = pt.value;
    });
    const changePct = first.value > 1e-6 ? ((last.value - first.value) / first.value) * 100 : 0;
    return { first, last, min, max, changePct };
  }, [normalizedData]);

  useEffect(() => {
    if (!containerRef.current || normalizedData.length === 0) return;

    const isLight = theme === 'light';
    const textColor = isLight ? 'rgba(24, 24, 27, 0.65)' : 'rgba(250, 250, 250, 0.45)';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.02)';

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor,
        fontSize: 10,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        vertLine: {
          color: isLight ? 'rgba(0, 0, 0, 0.25)' : 'rgba(255, 255, 255, 0.2)',
          width: 1,
          style: LineStyle.LargeDashed,
        },
        horzLine: {
          color: isLight ? 'rgba(0, 0, 0, 0.25)' : 'rgba(255, 255, 255, 0.2)',
          width: 1,
          style: LineStyle.LargeDashed,
        },
      },
      width: containerRef.current.clientWidth,
      height: 300,
      timeScale: {
        borderVisible: false,
        timeVisible: false,
      },
      rightPriceScale: {
        borderVisible: false,
      },
    });

    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: colors.accent,
      topColor: toRgba(colors.accent, 0.25),
      bottomColor: toRgba(colors.accent, 0.0),
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      lastValueVisible: true,
      priceLineVisible: true,
      priceFormat: { type: 'price' as const, precision: 2, minMove: 0.01 },
    });

    areaSeries.setData(normalizedData);

    if (typeof areaSeries.createPriceLine === 'function') {
      if (hasAvgPrice && showAvgPrice && averagePrice) {
        areaSeries.createPriceLine({
          price: averagePrice,
          color: colors.info || '#38bdf8',
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'Seu PM',
        });
      }
      if (hasGraham && showGraham && grahamValue) {
        areaSeries.createPriceLine({
          price: grahamValue,
          color: colors.success || '#4ade80',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'Graham',
        });
      }
      if (hasBazin && showBazin && bazinValue) {
        areaSeries.createPriceLine({
          price: bazinValue,
          color: colors.warning || '#fbbf24',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'Bazin 6%',
        });
      }
    }

    const pointMap = new Map<string, number>();
    normalizedData.forEach((pt) => pointMap.set(pt.time, pt.value));

    const handleCrosshairMove = (param: any) => {
      if (!param || !param.time || param.point === undefined) {
        setHoveredPoint(null);
        return;
      }
      const timeStr =
        typeof param.time === 'string'
          ? param.time
          : param.time?.year
            ? `${param.time.year}-${String(param.time.month).padStart(2, '0')}-${String(param.time.day).padStart(2, '0')}`
            : String(param.time);
      const val = pointMap.get(timeStr);
      setHoveredPoint(val !== undefined ? { date: timeStr, close: val } : null);
    };

    chart.subscribeCrosshairMove(handleCrosshairMove);
    chart.timeScale().fitContent();
    chartRef.current = chart;

    const handleResize = () => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
      }
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      chart.remove();
      chartRef.current = null;
    };
  }, [
    normalizedData,
    theme,
    colors,
    hasAvgPrice,
    showAvgPrice,
    averagePrice,
    hasGraham,
    showGraham,
    grahamValue,
    hasBazin,
    showBazin,
    bazinValue,
  ]);

  const activeDisplay = hoveredPoint || (periodStats ? { date: periodStats.last.time, close: periodStats.last.value } : null);

  return (
    <div className="card ticker-price-chart-container" style={{ padding: 0, overflow: 'hidden' }}>
      <style>{`
        .ticker-price-chart-container a#tv-attr-logo,
        a#tv-attr-logo {
          display: none !important;
          visibility: hidden !important;
          pointer-events: none !important;
        }
      `}</style>

      <div className="terminal-bar">
        <div className="flex-row items-center gap-xs font-mono">
          <span className="text-accent font-bold">▸</span>
          <span style={{ color: 'var(--text-secondary)' }}>market/history.chart</span>
        </div>
        <div className="flex-row gap-xs" style={{ background: 'var(--input-bg)', padding: '0.15rem', borderRadius: '2px', border: '1px solid var(--panel-border)' }}>
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onPeriodChange(opt.id)}
              className="font-mono"
              style={{
                padding: '0.2rem 0.6rem',
                fontSize: '0.7rem',
                borderRadius: '2px',
                border: 'none',
                background: period === opt.id ? 'var(--accent-gradient)' : 'transparent',
                color: period === opt.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                cursor: 'pointer',
                fontWeight: 700,
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div style={{ padding: '1.25rem 1.5rem' }}>
        {/* Toggles de linhas de referência */}
        {(hasAvgPrice || hasGraham || hasBazin) && (
          <div className="flex-row items-center flex-wrap gap-md mb-sm font-mono" style={{ fontSize: '0.74rem' }}>
            {hasAvgPrice && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', userSelect: 'none' }}>
                <input
                  type="checkbox"
                  checked={showAvgPrice}
                  onChange={(e) => setShowAvgPrice(e.target.checked)}
                  style={{ accentColor: colors.info || '#38bdf8' }}
                />
                <span style={{ color: colors.info || '#38bdf8', fontWeight: 700 }}>╌╌</span>
                <span style={{ color: 'var(--text-primary)' }}>
                  Seu Preço Médio ({formatMoney(averagePrice!, currency)})
                </span>
              </label>
            )}
            {hasGraham && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', userSelect: 'none' }}>
                <input
                  type="checkbox"
                  checked={showGraham}
                  onChange={(e) => setShowGraham(e.target.checked)}
                  style={{ accentColor: colors.success || '#4ade80' }}
                />
                <span style={{ color: colors.success || '#4ade80', fontWeight: 700 }}>┈┈</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  Graham ({formatMoney(grahamValue!, currency)})
                </span>
              </label>
            )}
            {hasBazin && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', userSelect: 'none' }}>
                <input
                  type="checkbox"
                  checked={showBazin}
                  onChange={(e) => setShowBazin(e.target.checked)}
                  style={{ accentColor: colors.warning || '#fbbf24' }}
                />
                <span style={{ color: colors.warning || '#fbbf24', fontWeight: 700 }}>┈┈</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  Bazin 6% ({formatMoney(bazinValue!, currency)})
                </span>
              </label>
            )}
          </div>
        )}

        {/* Telemetry HUD */}
        {activeDisplay && periodStats && (
          <div
            data-testid="ticker-chart-hud"
            className="font-mono"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '0.45rem 0.75rem',
              marginBottom: '0.65rem',
              background: 'var(--panel-bg)',
              border: '1px solid var(--panel-border)',
              fontSize: '0.72rem',
            }}
          >
            <div className="flex-row items-center gap-xs">
              <span className="text-secondary" style={{ opacity: 0.7 }}>[DATA]</span>
              <strong style={{ color: 'var(--text-primary)' }}>{activeDisplay.date}</strong>
            </div>
            <div className="flex-row items-center gap-md flex-wrap">
              <div className="flex-row items-center gap-xs">
                <span style={{ color: colors.accent, fontWeight: 700 }}>[COTAÇÃO]</span>
                <strong style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(activeDisplay.close, currency)}
                </strong>
              </div>
              <div className="flex-row items-center gap-xs">
                <span className="text-secondary" style={{ opacity: 0.7 }}>[VAR. PERÍODO]</span>
                <strong
                  style={{
                    color: periodStats.changePct >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {formatPercentage(periodStats.changePct)}
                </strong>
              </div>
              <div className="flex-row items-center gap-xs">
                <span className="text-secondary" style={{ opacity: 0.7 }}>[MÍN / MÁX]</span>
                <strong style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(periodStats.min, currency)} / {formatMoney(periodStats.max, currency)}
                </strong>
              </div>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="flex-row items-center justify-center" style={{ height: '300px' }}>
            <span className="loading-spinner" style={{ borderTopColor: 'var(--accent-color)', width: 32, height: 32 }} />
          </div>
        ) : normalizedData.length > 0 ? (
          <div ref={containerRef} style={{ width: '100%', minHeight: '300px' }} />
        ) : (
          <div
            className="flex-col items-center justify-center text-secondary font-mono"
            style={{ height: '240px', border: '1px dashed var(--panel-border)' }}
          >
            <span>[SEM DADOS HISTÓRICOS]</span>
            <p className="text-xs text-muted mt-xs">Não há cotações históricas disponíveis para este período.</p>
          </div>
        )}
      </div>
    </div>
  );
}
