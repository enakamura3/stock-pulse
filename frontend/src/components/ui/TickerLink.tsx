import React from 'react';
import Link from 'next/link';

export function buildTickerHref(ticker: string, portfolioId?: string): string {
  const rawTicker = (ticker || '').trim();
  const cleanTicker = rawTicker === '.' || rawTicker === '..' ? '' : rawTicker;
  const base = `/dashboard/assets/${encodeURIComponent(cleanTicker)}`;
  if (portfolioId && portfolioId.trim() !== '') {
    return `${base}?portfolio=${encodeURIComponent(portfolioId.trim())}`;
  }
  return base;
}

export interface TickerLinkProps {
  ticker: string;
  portfolioId?: string;
  showArrow?: boolean;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  ariaLabel?: string;
  stopPropagation?: boolean;
}

export default function TickerLink({
  ticker,
  portfolioId,
  showArrow = false,
  className = 'font-bold font-mono text-accent',
  style,
  title,
  ariaLabel,
  stopPropagation = false,
}: TickerLinkProps) {
  const href = buildTickerHref(ticker, portfolioId);

  return (
    <Link
      href={href}
      title={title ?? `Ver página de detalhes de ${ticker}`}
      aria-label={ariaLabel ?? `Ver detalhes de ${ticker}`}
      className={className}
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
      style={{
        textDecoration: 'none',
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.25rem',
        ...style,
      }}
    >
      <span>{ticker}</span>
      {showArrow && (
        <span aria-hidden="true" className="text-xs text-secondary" style={{ opacity: 0.7 }}>
          ↗
        </span>
      )}
    </Link>
  );
}
