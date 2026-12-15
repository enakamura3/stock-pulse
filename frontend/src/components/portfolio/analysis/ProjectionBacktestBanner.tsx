import React from 'react';
import { formatMoney } from '../helpers';
import { formatIsoDateBr } from './consolidatedPerformance';
import {
  BacktestContributionMode,
  BacktestPreset,
  BacktestTodaySummary,
} from './projectionBacktest';

export interface ProjectionBacktestBannerProps {
  preset: BacktestPreset;
  onPresetChange: (preset: BacktestPreset) => void;
  customDate: string;
  onCustomDateChange: (date: string) => void;
  minDate: string;
  maxDate: string;
  contributionMode: BacktestContributionMode;
  onContributionModeChange: (mode: BacktestContributionMode) => void;
  summary: BacktestTodaySummary | null;
  currency: string;
}

const PRESET_OPTIONS: { id: BacktestPreset; label: string }[] = [
  { id: 'LIVE', label: 'Hoje (Atual)' },
  { id: '1M', label: 'Há 1m' },
  { id: '3M', label: 'Há 3m' },
  { id: '6M', label: 'Há 6m' },
  { id: '1Y', label: 'Há 1a' },
  { id: 'CUSTOM', label: 'Data...' },
];

export default function ProjectionBacktestBanner({
  preset,
  onPresetChange,
  customDate,
  onCustomDateChange,
  minDate,
  maxDate,
  contributionMode,
  onContributionModeChange,
  summary,
  currency,
}: ProjectionBacktestBannerProps) {
  const isBacktest = preset !== 'LIVE';

  return (
    <div
      data-testid="projection-backtest-panel"
      style={{
        background: 'var(--input-bg)',
        border: `1px solid ${isBacktest ? 'var(--accent-color)' : 'var(--panel-border)'}`,
        borderRadius: '10px',
        padding: '0.75rem 1rem',
        marginBottom: '1rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.75rem',
      }}
    >
      <div className="flex-row justify-between items-center flex-wrap gap-sm">
        <div className="flex-row items-center gap-xs flex-wrap">
          <span className="text-xs font-mono text-secondary font-bold">
            🕰️ Data Base da Simulação:
          </span>
          <div
            className="flex-row gap-xs flex-wrap"
            role="group"
            aria-label="Data base da simulação"
          >
            {PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onPresetChange(opt.id)}
                className="font-mono text-xs font-bold"
                style={{
                  padding: '0.28rem 0.6rem',
                  borderRadius: '5px',
                  border: '1px solid var(--panel-border)',
                  cursor: 'pointer',
                  background: preset === opt.id ? 'var(--accent-gradient)' : 'var(--panel-bg)',
                  color: preset === opt.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {preset === 'CUSTOM' && (
            <input
              type="date"
              aria-label="Data base personalizada"
              min={minDate}
              max={maxDate}
              value={customDate}
              onChange={(e) => onCustomDateChange(e.target.value)}
              className="font-mono text-xs"
              style={{
                background: 'var(--panel-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '5px',
                padding: '0.24rem 0.5rem',
                color: 'var(--text-primary)',
              }}
            />
          )}
        </div>

        {isBacktest && (
          <div className="flex-row items-center gap-xs flex-wrap">
            <div
              className="flex-row gap-xs"
              style={{
                background: 'var(--panel-bg)',
                padding: '0.18rem',
                borderRadius: '6px',
                border: '1px solid var(--panel-border)',
              }}
            >
              <button
                type="button"
                onClick={() => onContributionModeChange('planned')}
                className="font-mono text-xs font-bold"
                style={{
                  padding: '0.22rem 0.55rem',
                  borderRadius: '4px',
                  border: 'none',
                  cursor: 'pointer',
                  background:
                    contributionMode === 'planned' ? 'var(--accent-gradient)' : 'transparent',
                  color:
                    contributionMode === 'planned'
                      ? 'var(--accent-foreground)'
                      : 'var(--text-secondary)',
                }}
              >
                📋 Aporte Planejado
              </button>
              <button
                type="button"
                onClick={() => onContributionModeChange('actual')}
                className="font-mono text-xs font-bold"
                style={{
                  padding: '0.22rem 0.55rem',
                  borderRadius: '4px',
                  border: 'none',
                  cursor: 'pointer',
                  background:
                    contributionMode === 'actual' ? 'var(--accent-gradient)' : 'transparent',
                  color:
                    contributionMode === 'actual'
                      ? 'var(--accent-foreground)'
                      : 'var(--text-secondary)',
                }}
              >
                💸 Aportes Reais
              </button>
            </div>
            <span
              className="font-mono text-xs"
              style={{
                padding: '0.22rem 0.5rem',
                borderRadius: '5px',
                background: 'var(--panel-bg)',
                border: '1px solid var(--panel-border)',
                color: 'var(--text-secondary)',
              }}
            >
              💵 Base Nominal
            </span>
          </div>
        )}
      </div>

      {isBacktest && summary && (
        <>
          {summary.isClampedToInception && (
            <div
              data-testid="backtest-clamped-notice"
              className="font-mono text-xs"
              style={{ color: 'var(--accent-color)' }}
            >
              ℹ️ Histórico limitado ao início da carteira em{' '}
              <strong>{formatIsoDateBr(summary.startDateIso)}</strong>.
            </div>
          )}

          <div
            data-testid="backtest-today-summary"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
              gap: '0.7rem',
            }}
          >
            <div
              style={{
                background: 'var(--panel-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '8px',
                padding: '0.65rem 0.8rem',
              }}
            >
              <div className="text-xs text-secondary font-mono">
                Na Data Base ({formatIsoDateBr(summary.startDateIso)})
              </div>
              <div className="text-base font-extrabold font-mono mt-xs" style={{ color: 'var(--text-primary)' }}>
                {formatMoney(summary.startPortfolioValue, currency)}
              </div>
              <div className="text-xs text-secondary font-mono mt-xs">
                {summary.elapsedDays} dias até {formatIsoDateBr(summary.endDateIso)}
              </div>
            </div>

            <div
              style={{
                background: 'var(--panel-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '8px',
                padding: '0.65rem 0.8rem',
              }}
            >
              <div className="text-xs text-secondary font-mono">Estimado p/ Hoje (Base)</div>
              <div className="text-base font-extrabold font-mono mt-xs" style={{ color: 'var(--text-primary)' }}>
                {formatMoney(summary.projectedTodayBase, currency)}
              </div>
              <div className="text-xs text-secondary font-mono mt-xs">
                Faixa: {formatMoney(summary.projectedTodayConservative, currency)} –{' '}
                {formatMoney(summary.projectedTodayOptimistic, currency)}
              </div>
            </div>

            <div
              style={{
                background: 'var(--panel-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '8px',
                padding: '0.65rem 0.8rem',
              }}
            >
              <div className="text-xs text-secondary font-mono">Patrimônio Real Hoje</div>
              <div className="text-base font-extrabold font-mono mt-xs" style={{ color: '#38bdf8' }}>
                {formatMoney(summary.actualTodayValue, currency)}
              </div>
              <div className="text-xs text-secondary font-mono mt-xs">
                Aportes reais: {summary.actualNetContributions >= -1e-6 ? '+' : ''}
                {formatMoney(summary.actualNetContributions, currency)}
              </div>
            </div>

            <div
              style={{
                background: 'var(--panel-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '8px',
                padding: '0.65rem 0.8rem',
              }}
            >
              <div className="text-xs text-secondary font-mono">Aderência até Hoje</div>
              <div
                data-testid="backtest-today-diff"
                className={`text-base font-extrabold font-mono mt-xs ${
                  summary.diffMoney >= -1e-6 ? 'text-success' : 'text-danger'
                }`}
              >
                {summary.diffMoney >= -1e-6 ? '+' : ''}
                {formatMoney(summary.diffMoney, currency)} ({summary.diffPct >= -1e-6 ? '+' : ''}
                {summary.diffPct.toFixed(2)}%)
              </div>
              <div className="text-xs text-secondary font-mono mt-xs">
                {summary.withinScenarioCone
                  ? '🎯 Dentro da faixa esperada'
                  : summary.diffMoney > 1e-6
                    ? '🟢 Acima do cenário otimista'
                    : '🟡 Abaixo do conservador'}
                {' · '}Proventos: {formatMoney(summary.actualDividendsReceived, currency)}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
