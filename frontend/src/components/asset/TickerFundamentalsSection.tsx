'use client';

import React from 'react';
import { formatMoney } from '@/components/portfolio/helpers';
import { FundamentalsDTO } from './types';

interface TickerFundamentalsSectionProps {
  fundamentals: FundamentalsDTO | null;
  isLoading: boolean;
  assetType?: string;
  currentPrice?: number;
  currency?: string;
}

export default function TickerFundamentalsSection({
  fundamentals,
  isLoading,
  assetType,
  currentPrice,
  currency = 'BRL',
}: TickerFundamentalsSectionProps) {
  const effectivePrice = currentPrice && currentPrice > 1e-6 ? currentPrice : fundamentals?.current_price || 0;
  const effectiveCurrency = fundamentals?.currency || currency;
  const isCrypto = assetType?.toUpperCase() === 'CRYPTO';

  const renderValuationCard = (title: string, targetPrice: number, formulaHint: string) => {
    const hasTarget = targetPrice > 1e-6;
    const hasPrice = effectivePrice > 1e-6;
    let marginPct = 0;
    let isDiscounted = false;
    if (hasTarget && hasPrice) {
      marginPct = ((targetPrice - effectivePrice) / targetPrice) * 100;
      isDiscounted = effectivePrice < targetPrice - 1e-6;
    }

    return (
      <div
        style={{
          background: 'var(--input-bg)',
          border: `1px solid ${hasTarget && hasPrice ? (isDiscounted ? 'rgba(var(--success-rgb), 0.35)' : 'rgba(var(--danger-rgb), 0.25)') : 'var(--panel-border)'}`,
          borderRadius: '8px',
          padding: '1rem 1.15rem',
        }}
      >
        <div className="flex-row justify-between items-center mb-xs">
          <span className="font-mono text-xs font-bold uppercase text-secondary">{title}</span>
          {hasTarget && hasPrice && (
            <span className={`badge ${isDiscounted ? 'badge-success' : 'badge-danger'} font-mono`} style={{ fontSize: '0.68rem' }}>
              {isDiscounted ? `Desconto de ${Math.abs(marginPct).toFixed(1)}%` : `${Math.abs(marginPct).toFixed(1)}% acima do teto`}
            </span>
          )}
        </div>
        <div className="font-mono font-bold text-xl" style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
          {hasTarget ? formatMoney(targetPrice, effectiveCurrency) : '—'}
        </div>
        <div className="text-xs text-muted mt-xs">{formulaHint}</div>
      </div>
    );
  };

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden', flex: '1 1 360px' }}>
      <div className="terminal-bar">
        <div className="flex-row items-center gap-xs font-mono">
          <span className="text-accent font-bold">▸</span>
          <span style={{ color: 'var(--text-secondary)' }}>market/fundamentals.metrics</span>
        </div>
      </div>

      <div style={{ padding: '1.35rem 1.5rem' }}>
        <h2 className="card-title font-mono mb-md" style={{ fontSize: '1rem' }}>
          🏛️ Fundamentos &amp; Valuation
        </h2>

        {isLoading ? (
          <div className="flex-row items-center justify-center gap-sm" style={{ minHeight: '140px' }}>
            <span className="loading-spinner" style={{ borderTopColor: 'var(--accent-color)', width: 26, height: 26 }} />
            <span className="font-mono text-xs text-secondary">Carregando indicadores fundamentalistas...</span>
          </div>
        ) : isCrypto || !fundamentals ? (
          <div
            className="flex-col items-center justify-center text-center text-secondary font-mono"
            style={{ minHeight: '140px', padding: '1.5rem', border: '1px dashed var(--panel-border)', borderRadius: '6px' }}
          >
            <span className="text-sm">Indicadores fundamentalistas indisponíveis para este ativo.</span>
            <span className="text-xs text-muted mt-xs">
              {isCrypto ? 'Criptoativos não possuem múltiplos contábeis tradicionais.' : 'Consulte ativos de ações ou FIIs listados na B3 ou EUA.'}
            </span>
          </div>
        ) : (
          <div className="flex-col gap-md">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: '0.75rem' }}>
              <div style={{ background: 'var(--input-bg)', padding: '0.75rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-muted block">P/L</span>
                <span className="font-mono font-bold text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fundamentals.pe > 1e-6 ? `${fundamentals.pe.toFixed(2)}x` : '—'}
                </span>
              </div>
              <div style={{ background: 'var(--input-bg)', padding: '0.75rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-muted block">P/VP</span>
                <span
                  className="font-mono font-bold text-lg"
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    color: fundamentals.pvp > 1e-6 && fundamentals.pvp < 1.0 - 1e-6 ? 'var(--color-success)' : 'var(--text-primary)',
                  }}
                >
                  {fundamentals.pvp > 1e-6 ? fundamentals.pvp.toFixed(2) : '—'}
                </span>
              </div>
              <div style={{ background: 'var(--input-bg)', padding: '0.75rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-muted block">Div. Yield</span>
                <span className="font-mono font-bold text-lg text-success" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fundamentals.dividend_yield > 1e-6 ? `${fundamentals.dividend_yield.toFixed(2)}%` : '—'}
                </span>
              </div>
              <div style={{ background: 'var(--input-bg)', padding: '0.75rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-muted block">LPA</span>
                <span className="font-mono font-bold text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {Math.abs(fundamentals.eps) > 1e-6 ? formatMoney(fundamentals.eps, effectiveCurrency) : '—'}
                </span>
              </div>
              <div style={{ background: 'var(--input-bg)', padding: '0.75rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-muted block">VPA</span>
                <span className="font-mono font-bold text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fundamentals.book_value > 1e-6 ? formatMoney(fundamentals.book_value, effectiveCurrency) : '—'}
                </span>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.75rem' }}>
              {renderValuationCard('Preço Justo (Graham)', fundamentals.graham_value, '√(22,5 × LPA × VPA)')}
              {renderValuationCard('Preço Teto (Bazin 6%)', fundamentals.bazin_value, 'Provento Anual ÷ 6% a.a.')}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
