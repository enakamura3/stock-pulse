import React, { useState } from 'react';
import Link from 'next/link';
import { formatMoney, formatPercentage } from '../helpers';
import { EnrichedPosition, AssetTypeBadge } from './types';
import { Position } from '../types';

export interface DailyReportTopMoversProps {
  topRisers: EnrichedPosition[];
  topFallers: EnrichedPosition[];
  topRisersByImpact?: EnrichedPosition[];
  topFallersByImpact?: EnrichedPosition[];
  kpiCurrency: string;
  getAssetTypeBadge: (pos: Position) => AssetTypeBadge | null;
}

export default function DailyReportTopMovers({
  topRisers,
  topFallers,
  topRisersByImpact,
  topFallersByImpact,
  kpiCurrency,
  getAssetTypeBadge,
}: DailyReportTopMoversProps) {
  const [sortBy, setSortBy] = useState<'impact' | 'percent'>('impact');

  const activeRisers = sortBy === 'impact' ? (topRisersByImpact ?? topRisers) : topRisers;
  const activeFallers = sortBy === 'impact' ? (topFallersByImpact ?? topFallers) : topFallers;

  const renderMoverCard = (
    item: EnrichedPosition,
    variant: 'up' | 'down'
  ) => {
    const { pos, percent, impact, portfolioWeight } = item;
    const badge = getAssetTypeBadge(pos);
    const isUp = variant === 'up';
    const bg = isUp ? 'var(--color-success-bg)' : 'var(--color-danger-bg)';
    const borderColor = isUp ? 'var(--color-success)' : 'var(--color-danger)';
    const textClass = isUp ? 'text-success' : 'text-danger';

    return (
      <div
        key={pos.asset_id || pos.ticker}
        className="flex-row justify-between items-center"
        style={{
          padding: '0.5rem 0.75rem',
          background: bg,
          borderRadius: '8px',
          borderLeft: `3px solid ${borderColor}`,
        }}
      >
        <div className="flex-col" style={{ gap: '2px' }}>
          <div className="flex-row items-center gap-sm">
            <Link
              href={`/dashboard?ticker=${encodeURIComponent(pos.ticker)}`}
              aria-label={`Ver ${pos.ticker} no Monitoramento`}
              title={`Ver ${pos.ticker} no Monitoramento`}
              className="flex-row items-center gap-xs font-bold text-accent"
              style={{ textDecoration: 'none', cursor: 'pointer' }}
            >
              <span>{pos.ticker}</span>
              <span className="text-xs text-secondary" style={{ opacity: 0.7 }}>↗</span>
            </Link>
            {badge && (
              <span
                style={{
                  fontSize: '0.65rem',
                  fontWeight: 700,
                  color: badge.color,
                  border: `1px solid ${badge.color}`,
                  borderRadius: '4px',
                  padding: '1px 5px',
                  lineHeight: 1.4,
                }}
              >
                {badge.label}
              </span>
            )}
          </div>
          <span className="text-xs text-secondary">{portfolioWeight.toFixed(1)}% do portfólio</span>
        </div>
        <div className="flex-col items-end font-mono">
          {sortBy === 'impact' ? (
            <>
              <span className={`${textClass} font-bold`}>
                {impact >= 0 ? '+' : ''}{formatMoney(impact, kpiCurrency)}
              </span>
              <span className="text-xs text-secondary">{formatPercentage(percent)}</span>
            </>
          ) : (
            <>
              <span className={`${textClass} font-bold`}>{formatPercentage(percent)}</span>
              <span className="text-xs text-secondary">
                Impacto: {impact >= 0 ? '+' : ''}{formatMoney(impact, kpiCurrency)}
              </span>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-col gap-sm w-full">
      <div className="flex-row justify-between items-center flex-wrap gap-sm px-xs">
        <span className="text-xs font-mono font-semibold text-secondary" style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          ⚡ Motores do Pregão
        </span>
        <div
          className="flex-row gap-xs"
          style={{ background: 'var(--input-bg)', padding: '0.2rem', borderRadius: '4px', border: '1px solid var(--panel-border)' }}
        >
          <button
            type="button"
            onClick={() => setSortBy('impact')}
            className="text-xs font-mono font-semibold"
            style={{
              padding: '0.2rem 0.55rem',
              border: 'none',
              borderRadius: '2px',
              cursor: 'pointer',
              background: sortBy === 'impact' ? 'var(--accent-gradient)' : 'transparent',
              color: sortBy === 'impact' ? 'var(--accent-foreground)' : 'var(--text-secondary)',
            }}
          >
            Por Impacto (R$)
          </button>
          <button
            type="button"
            onClick={() => setSortBy('percent')}
            className="text-xs font-mono font-semibold"
            style={{
              padding: '0.2rem 0.55rem',
              border: 'none',
              borderRadius: '2px',
              cursor: 'pointer',
              background: sortBy === 'percent' ? 'var(--accent-gradient)' : 'transparent',
              color: sortBy === 'percent' ? 'var(--accent-foreground)' : 'var(--text-secondary)',
            }}
          >
            Por Variação (%)
          </button>
        </div>
      </div>

      <div className="flex-row gap-lg flex-wrap">
        {/* Maiores Altas */}
        <div className="card flex-col gap-md" style={{ flex: '1 1 300px' }}>
          <h3 className="card-title text-success">🚀 Maiores Altas do Dia</h3>
          {activeRisers.length > 0 ? (
            <div className="flex-col gap-sm">
              {activeRisers.map(item => renderMoverCard(item, 'up'))}
            </div>
          ) : (
            <span className="text-sm text-secondary">Nenhuma alta registrada hoje.</span>
          )}
        </div>

        {/* Maiores Baixas */}
        <div className="card flex-col gap-md" style={{ flex: '1 1 300px' }}>
          <h3 className="card-title text-danger">📉 Maiores Baixas do Dia</h3>
          {activeFallers.length > 0 ? (
            <div className="flex-col gap-sm">
              {activeFallers.map(item => renderMoverCard(item, 'down'))}
            </div>
          ) : (
            <span className="text-sm text-secondary">Nenhuma baixa registrada hoje.</span>
          )}
        </div>
      </div>
    </div>
  );
}
