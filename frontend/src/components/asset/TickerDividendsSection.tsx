'use client';

import React, { useMemo, useState } from 'react';
import { formatMoney, formatUnitPrice } from '@/components/portfolio/helpers';
import { AssetDividendItem, TickerDividendItem } from './types';

interface TickerDividendsSectionProps {
  dividends: AssetDividendItem[];
  isLoading: boolean;
  currency: string;
  currentPrice?: number;
  userDividends?: TickerDividendItem[];
}

const PAGE_SIZE = 10;

function formatShortDate(iso?: string): string {
  if (!iso || iso.startsWith('0001')) return '--';
  const [y, m, d] = iso.split('T')[0].split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function normalizeDividendKey(cumDate: string, type: string): string {
  const datePart = (cumDate || '').split('T')[0];
  const typeNorm = (type || 'Dividendo').trim().toUpperCase();
  return `${datePart}|${typeNorm}`;
}

function isPaidEvent(paymentDate?: string): boolean {
  if (!paymentDate || paymentDate.startsWith('0001')) return false;
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  const [y, m, d] = paymentDate.split('T')[0].split('-').map(Number);
  if (!y || !m || !d) return false;
  return new Date(y, m - 1, d) <= today;
}

export default function TickerDividendsSection({
  dividends,
  isLoading,
  currency,
  currentPrice,
  userDividends = [],
}: TickerDividendsSectionProps) {
  const [page, setPage] = useState(1);

  const summary12m = useMemo(() => {
    const now = new Date();
    const twelveMonthsAgo = new Date(now);
    twelveMonthsAgo.setFullYear(now.getFullYear() - 1);

    let totalGross12m = 0;
    let count12m = 0;

    dividends.forEach((d) => {
      const refStr = d.payment_date && !d.payment_date.startsWith('0001') ? d.payment_date : d.cum_date;
      if (!refStr) return;
      const dt = new Date(refStr);
      if (!Number.isNaN(dt.getTime()) && dt >= twelveMonthsAgo && dt <= now) {
        totalGross12m += d.gross_amount || 0;
        count12m++;
      }
    });

    const dy12m = currentPrice && currentPrice > 1e-6 && totalGross12m > 1e-6 ? (totalGross12m / currentPrice) * 100 : 0;
    return { totalGross12m, count12m, dy12m };
  }, [dividends, currentPrice]);

  const userDivLookup = useMemo(() => {
    const map = new Map<string, { net: number; currency: string; paid: boolean }>();
    userDividends.forEach((ud) => {
      const exactKey = normalizeDividendKey(ud.cum_date, ud.type);
      const dateOnlyKey = (ud.cum_date || '').split('T')[0];
      const paid = isPaidEvent(ud.payment_date);
      const prevExact = map.get(exactKey);
      map.set(exactKey, {
        net: (prevExact?.net || 0) + (ud.net_amount || 0),
        currency: ud.currency || 'BRL',
        paid,
      });
      if (dateOnlyKey) {
        const prevDate = map.get(dateOnlyKey);
        map.set(dateOnlyKey, {
          net: (prevDate?.net || 0) + (ud.net_amount || 0),
          currency: ud.currency || 'BRL',
          paid,
        });
      }
    });
    return map;
  }, [userDividends]);

  const totalPages = Math.max(1, Math.ceil(dividends.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedDividends = dividends.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden', flex: '1 1 460px' }}>
      <div className="terminal-bar">
        <div className="flex-row items-center gap-xs font-mono">
          <span className="text-accent font-bold">▸</span>
          <span style={{ color: 'var(--text-secondary)' }}>market/dividends.history</span>
        </div>
        <span className="badge badge-neutral font-mono" style={{ fontSize: '0.68rem' }}>
          [ {dividends.length} EVENTOS ]
        </span>
      </div>

      <div style={{ padding: '1.35rem 1.5rem' }}>
        <div className="flex-row justify-between items-center flex-wrap gap-sm mb-md">
          <h2 className="card-title font-mono m-0" style={{ fontSize: '1rem' }}>
            💸 Histórico de Proventos do Ativo
          </h2>
        </div>

        {isLoading ? (
          <div className="flex-row items-center justify-center gap-sm" style={{ minHeight: '140px' }}>
            <span className="loading-spinner" style={{ borderTopColor: 'var(--accent-color)', width: 26, height: 26 }} />
            <span className="font-mono text-xs text-secondary">Carregando histórico de proventos...</span>
          </div>
        ) : dividends.length === 0 ? (
          <div
            className="flex-col items-center justify-center text-center text-secondary font-mono"
            style={{ minHeight: '140px', padding: '1.5rem', border: '1px dashed var(--panel-border)', borderRadius: '6px' }}
          >
            <span className="text-sm">Nenhum provento registrado para este ativo.</span>
          </div>
        ) : (
          <div className="flex-col gap-md">
            {/* Resumo 12m */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
              <div style={{ background: 'var(--input-bg)', padding: '0.7rem 0.85rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-muted block">Pago / Cota (12m)</span>
                <span className="font-mono font-bold text-base text-success" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {formatUnitPrice(summary12m.totalGross12m, dividends[0]?.currency || currency)}
                </span>
              </div>
              <div style={{ background: 'var(--input-bg)', padding: '0.7rem 0.85rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-muted block">DY Calculado (12m)</span>
                <span className="font-mono font-bold text-base" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {summary12m.dy12m > 1e-6 ? `${summary12m.dy12m.toFixed(2)}%` : '—'}
                </span>
              </div>
              <div style={{ background: 'var(--input-bg)', padding: '0.7rem 0.85rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-muted block">Pagamentos (12m)</span>
                <span className="font-mono font-bold text-base" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {summary12m.count12m}
                </span>
              </div>
            </div>

            <div className="table-container" style={{ overflowX: 'auto' }}>
              <table className="data-table w-full" style={{ fontSize: '0.78rem' }}>
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Data Com</th>
                    <th>Pagamento</th>
                    <th className="text-right">Bruto / Cota</th>
                    <th className="text-right">Líquido Est.</th>
                    <th className="text-right">Na Carteira</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedDividends.map((div, idx) => {
                    const exactMatch = userDivLookup.get(normalizeDividendKey(div.cum_date, div.type));
                    const match = exactMatch || userDivLookup.get((div.cum_date || '').split('T')[0]);
                    const divCurr = div.currency || currency;

                    return (
                      <tr key={`${div.cum_date}-${div.type}-${idx}`}>
                        <td>
                          <span
                            className="badge font-mono"
                            style={{
                              fontSize: '0.68rem',
                              background: div.type === 'JCP' ? 'var(--color-warning-bg)' : 'var(--color-success-bg)',
                              color: div.type === 'JCP' ? 'var(--color-warning)' : 'var(--color-success)',
                            }}
                          >
                            {div.type}
                          </span>
                        </td>
                        <td className="font-mono">{formatShortDate(div.cum_date)}</td>
                        <td className="font-mono">{formatShortDate(div.payment_date)}</td>
                        <td className="text-right font-mono" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {formatUnitPrice(div.gross_amount, divCurr)}
                        </td>
                        <td className="text-right font-mono font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {formatUnitPrice(div.net_amount, divCurr)}
                        </td>
                        <td className="text-right font-mono">
                          {match ? (
                            <span
                              className="badge font-mono"
                              style={{
                                fontSize: '0.68rem',
                                background: match.paid ? 'var(--color-success-bg)' : 'var(--color-warning-bg)',
                                color: match.paid ? 'var(--color-success)' : 'var(--color-warning)',
                              }}
                            >
                              {match.paid ? '✓ Recebido ' : '⏳ A receber '}
                              {formatMoney(match.net, match.currency)}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex-row justify-between items-center pt-sm" style={{ borderTop: '1px solid var(--panel-border)' }}>
                <span className="font-mono text-xs text-secondary">
                  Página {safePage} de {totalPages}
                </span>
                <div className="flex-row gap-xs">
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={safePage === 1}
                    className="btn-secondary font-mono text-xs"
                    style={{ padding: '0.25rem 0.65rem', opacity: safePage === 1 ? 0.5 : 1 }}
                  >
                    ← Anterior
                  </button>
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={safePage === totalPages}
                    className="btn-secondary font-mono text-xs"
                    style={{ padding: '0.25rem 0.65rem', opacity: safePage === totalPages ? 0.5 : 1 }}
                  >
                    Próxima →
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
