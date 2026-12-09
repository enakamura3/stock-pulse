import React from 'react';
import { formatMoney } from '../helpers';
import { MarketStatus } from '@/lib/marketHours';
import { DailyBreadth } from './types';

export interface DailyReportHeroProps {
  marketStatus: MarketStatus;
  equityDailyChange: number;
  totalDailyChange: number;
  totalDailyPercent: number;
  isDailyPos: boolean;
  kpiCurrency: string;
  lastUpdateStr: string;
  isRefreshing?: boolean;
  onRefresh?: () => Promise<void> | void;
  totalEstimatedFixedIncomeGain: number;
  breadth: DailyBreadth;
  alphaVsIbovPp: number | null;
  fxEffectToday: number | null;
}

export default function DailyReportHero({
  marketStatus,
  equityDailyChange,
  totalDailyChange,
  totalDailyPercent,
  isDailyPos,
  kpiCurrency,
  lastUpdateStr,
  isRefreshing = false,
  onRefresh,
  totalEstimatedFixedIncomeGain,
  breadth,
  alphaVsIbovPp,
  fxEffectToday,
}: DailyReportHeroProps) {
  const totalWithQuote = breadth.up + breadth.down + breadth.flat;
  const formattedTotalDaily = Math.abs(totalDailyChange) < 1e-6 ? 0 : totalDailyChange;
  const formattedEquityDaily = Math.abs(equityDailyChange) < 1e-6 ? 0 : equityDailyChange;

  return (
    <div
      className="card flex-col items-center justify-center text-center w-full"
      style={{ padding: '1.75rem', gap: '0.45rem', border: '1px solid var(--panel-border)' }}
    >
      <div className="flex-row items-center gap-sm mb-xs flex-wrap justify-center">
        <span
          style={{
            background: marketStatus.badgeBg,
            color: marketStatus.color,
            border: `1px solid ${marketStatus.color}`,
            fontSize: '0.7rem',
            padding: '0.15rem 0.55rem',
            borderRadius: '12px',
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
          }}
          title={marketStatus.description}
        >
          ● {marketStatus.label}
        </span>
        <span
          className="text-secondary text-xs font-semibold"
          style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}
        >
          Variação Diária Consolidada
        </span>
      </div>

      <span
        className="text-3xl sm:text-4xl font-mono font-bold mt-xs"
        style={{
          color: isDailyPos ? 'var(--color-success)' : 'var(--color-danger)',
          letterSpacing: '-0.02em',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {isDailyPos ? '▲ +' : '▼ '}{formatMoney(formattedTotalDaily, kpiCurrency)}
      </span>
      <span
        className="text-lg font-mono font-bold"
        style={{ color: isDailyPos ? 'var(--color-success)' : 'var(--color-danger)', fontVariantNumeric: 'tabular-nums' }}
      >
        ({isDailyPos ? '+' : ''}{totalDailyPercent.toFixed(2)}%)
      </span>

      <div
        className="flex-row items-center gap-md mt-sm flex-wrap justify-center text-xs text-secondary"
        aria-live="polite"
      >
        <span>{'//'} Cotações em: <strong>{lastUpdateStr}</strong></span>
        {onRefresh && (
          <button
            onClick={() => onRefresh()}
            disabled={isRefreshing}
            aria-label="Atualizar cotações e resumo do portfólio"
            className="btn-secondary font-bold"
            style={{
              padding: '0.25rem 0.7rem',
              fontSize: '0.75rem',
              cursor: isRefreshing ? 'not-allowed' : 'pointer',
            }}
            title="Atualizar cotações e resumo do portfólio"
          >
            {isRefreshing ? '⏳ Atualizando...' : '🔄 Atualizar Cotações'}
          </button>
        )}
      </div>

      <div className="flex-row items-center gap-sm mt-xs flex-wrap justify-center text-xs font-mono">
        {totalEstimatedFixedIncomeGain > 1e-6 && (
          <div
            className="flex-row items-center gap-xs"
            style={{
              background: 'var(--card-bg)',
              padding: '4px 10px',
              border: '1px solid var(--panel-border)',
              borderRadius: '4px',
            }}
          >
            <span className="text-secondary">RV:</span>
            <strong className={formattedEquityDaily >= 0 ? 'text-success' : 'text-danger'}>
              {formattedEquityDaily >= 0 ? '+' : ''}{formatMoney(formattedEquityDaily, kpiCurrency)}
            </strong>
            <span className="text-muted">|</span>
            <span className="text-secondary">RF+TD:</span>
            <strong className="text-success">+{formatMoney(totalEstimatedFixedIncomeGain, kpiCurrency)}/dia</strong>
          </div>
        )}

        {totalWithQuote > 0 && (
          <div
            className="flex-row items-center gap-xs"
            style={{
              background: 'var(--card-bg)',
              padding: '4px 10px',
              border: '1px solid var(--panel-border)',
              borderRadius: '4px',
            }}
          >
            <span className="text-success font-bold">▲ {breadth.up}</span>
            <span className="text-secondary">em alta ·</span>
            <span className="text-secondary font-bold">● {breadth.flat}</span>
            <span className="text-secondary">estáveis ·</span>
            <span className="text-danger font-bold">▼ {breadth.down}</span>
            <span className="text-secondary">em baixa</span>
          </div>
        )}

        {alphaVsIbovPp !== null && (
          <div
            className="flex-row items-center gap-xs"
            style={{
              background: 'var(--card-bg)',
              padding: '4px 10px',
              border: '1px solid var(--panel-border)',
              borderRadius: '4px',
            }}
          >
            <span className="text-secondary">Alpha vs Ibov:</span>
            <strong className={alphaVsIbovPp >= 0 ? 'text-success' : 'text-danger'}>
              {alphaVsIbovPp >= 0 ? '+' : ''}{alphaVsIbovPp.toFixed(2)} pp
            </strong>
          </div>
        )}

        {fxEffectToday !== null && (
          <div
            className="flex-row items-center gap-xs"
            style={{
              background: 'var(--card-bg)',
              padding: '4px 10px',
              border: '1px solid var(--panel-border)',
              borderRadius: '4px',
            }}
          >
            <span className="text-secondary">Efeito Dólar:</span>
            <strong className={fxEffectToday >= 0 ? 'text-success' : 'text-danger'}>
              {fxEffectToday >= 0 ? '+' : ''}{formatMoney(fxEffectToday, kpiCurrency)}
            </strong>
          </div>
        )}
      </div>
    </div>
  );
}
