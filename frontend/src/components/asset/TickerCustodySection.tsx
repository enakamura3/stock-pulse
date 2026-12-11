'use client';

import React, { useState, useMemo } from 'react';
import {
  formatMoney,
  formatUnitPrice,
  formatPercentage,
  formatQuantity,
} from '@/components/portfolio/helpers';
import { TickerCustodyResponse, TickerPortfolioPosition } from './types';

interface TickerCustodySectionProps {
  custody: TickerCustodyResponse | null;
  isLoading: boolean;
  error: string | null;
  selectedPortfolioId: string;
  onSelectPortfolioId: (portfolioId: string) => void;
  onOpenTransactionModal: (targetPortfolioId?: string) => void;
}

const TX_TYPE_LABELS: Record<string, { text: string; color: string; bg: string }> = {
  BUY: { text: 'Compra', color: 'var(--color-success)', bg: 'var(--color-success-bg)' },
  SELL: { text: 'Venda', color: 'var(--color-danger)', bg: 'var(--color-danger-bg)' },
  BONUS: { text: 'Bonificação', color: 'var(--color-info)', bg: 'var(--color-info-bg)' },
  SPLIT: { text: 'Desdobramento', color: 'var(--accent-color)', bg: 'var(--accent-bg)' },
  REVERSE_SPLIT: { text: 'Grupamento', color: '#e040fb', bg: 'rgba(156, 39, 176, 0.1)' },
  CONVERSION_IN: { text: 'Conversão (+)', color: 'var(--color-info)', bg: 'var(--color-info-bg)' },
  CONVERSION_OUT: { text: 'Conversão (-)', color: 'var(--color-warning)', bg: 'var(--color-warning-bg)' },
};

function formatShortDate(iso?: string): string {
  if (!iso || iso.startsWith('0001')) return '--';
  const [y, m, d] = iso.split('T')[0].split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function isPaidDividend(paymentDate?: string): boolean {
  if (!paymentDate || paymentDate.startsWith('0001')) return false;
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  const [y, m, d] = paymentDate.split('T')[0].split('-').map(Number);
  if (!y || !m || !d) return false;
  return new Date(y, m - 1, d) <= today;
}

export default function TickerCustodySection({
  custody,
  isLoading,
  error,
  selectedPortfolioId,
  onSelectPortfolioId,
  onOpenTransactionModal,
}: TickerCustodySectionProps) {
  const [innerTab, setInnerTab] = useState<'operations' | 'dividends'>('operations');

  const selectedPosition: TickerPortfolioPosition | null = useMemo(() => {
    if (!custody) return null;
    if (selectedPortfolioId === 'CONSOLIDATED') return custody.consolidated;
    return custody.portfolios.find((p) => p.portfolio_id === selectedPortfolioId) || custody.consolidated;
  }, [custody, selectedPortfolioId]);

  const activePortfolios = useMemo(
    () => (custody?.portfolios || []).filter((p) => p.status === 'ACTIVE'),
    [custody]
  );

  const portfoliosWithHistory = useMemo(
    () => (custody?.portfolios || []).filter((p) => p.status !== 'NONE'),
    [custody]
  );

  const isConsolidated = selectedPortfolioId === 'CONSOLIDATED';

  const renderTransactionsAndDividends = (pos: TickerPortfolioPosition) => (
    <div className="flex-col gap-md mt-md">
      <div className="flex-row gap-xs flex-wrap" style={{ borderBottom: '1px solid var(--panel-border)', paddingBottom: '0.5rem' }}>
        <button
          type="button"
          onClick={() => setInnerTab('operations')}
          className="font-mono text-xs font-bold"
          style={{
            padding: '0.35rem 0.85rem',
            borderRadius: '4px',
            border: innerTab === 'operations' ? '1px solid var(--accent-color)' : '1px solid transparent',
            background: innerTab === 'operations' ? 'var(--accent-bg)' : 'transparent',
            color: innerTab === 'operations' ? 'var(--accent-color)' : 'var(--text-secondary)',
            cursor: 'pointer',
          }}
        >
          🧾 Operações ({pos.transactions.length})
        </button>
        <button
          type="button"
          onClick={() => setInnerTab('dividends')}
          className="font-mono text-xs font-bold"
          style={{
            padding: '0.35rem 0.85rem',
            borderRadius: '4px',
            border: innerTab === 'dividends' ? '1px solid var(--accent-color)' : '1px solid transparent',
            background: innerTab === 'dividends' ? 'var(--accent-bg)' : 'transparent',
            color: innerTab === 'dividends' ? 'var(--accent-color)' : 'var(--text-secondary)',
            cursor: 'pointer',
          }}
        >
          💰 Meus Proventos ({pos.dividends.length})
        </button>
      </div>

      {innerTab === 'operations' ? (
        pos.transactions.length > 0 ? (
          <div className="table-container" style={{ overflowX: 'auto' }}>
            <table className="data-table w-full" style={{ fontSize: '0.8rem' }}>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Operação</th>
                  {isConsolidated && <th>Carteira</th>}
                  <th className="text-right">Quantidade</th>
                  <th className="text-right">Preço Unit.</th>
                  <th className="text-right">Taxas</th>
                  <th className="text-right">Valor Total</th>
                </tr>
              </thead>
              <tbody>
                {pos.transactions.map((tx) => {
                  const badge = TX_TYPE_LABELS[tx.type] || {
                    text: tx.type,
                    color: 'var(--text-primary)',
                    bg: 'var(--input-bg)',
                  };
                  const isSplit = tx.type === 'SPLIT' || tx.type === 'REVERSE_SPLIT';
                  const txCurrency = tx.currency || pos.currency || 'BRL';

                  return (
                    <tr key={tx.id}>
                      <td className="font-mono" style={{ whiteSpace: 'nowrap' }}>{formatShortDate(tx.executed_at)}</td>
                      <td>
                        <span
                          className="badge font-mono"
                          style={{ background: badge.bg, color: badge.color, fontSize: '0.68rem', fontWeight: 700 }}
                        >
                          {badge.text}
                        </span>
                      </td>
                      {isConsolidated && (
                        <td className="text-secondary font-mono text-xs">{tx.portfolio_name}</td>
                      )}
                      <td className="text-right font-mono font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {isSplit
                          ? tx.type === 'REVERSE_SPLIT'
                            ? `${formatQuantity(tx.quantity)}:1`
                            : `1:${formatQuantity(tx.quantity)}`
                          : formatQuantity(tx.quantity)}
                      </td>
                      <td className="text-right font-mono" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {isSplit ? '—' : formatUnitPrice(tx.unit_price, txCurrency)}
                      </td>
                      <td className="text-right font-mono text-secondary" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {tx.fee && tx.fee > 1e-6 ? formatMoney(tx.fee, txCurrency) : '—'}
                      </td>
                      <td className="text-right font-mono font-bold" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {isSplit ? '—' : formatMoney(tx.total_cost, txCurrency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-secondary font-mono">Nenhuma operação registrada.</p>
        )
      ) : pos.dividends.length > 0 ? (
        <div className="table-container" style={{ overflowX: 'auto' }}>
          <table className="data-table w-full" style={{ fontSize: '0.8rem' }}>
            <thead>
              <tr>
                <th>Status</th>
                <th>Tipo</th>
                {isConsolidated && <th>Carteira</th>}
                <th>Data Com</th>
                <th>Pagamento</th>
                <th className="text-right">Qtd na Data Com</th>
                <th className="text-right">Líquido</th>
              </tr>
            </thead>
            <tbody>
              {pos.dividends.map((div, idx) => {
                const paid = isPaidDividend(div.payment_date);
                return (
                  <tr key={`${div.portfolio_id}-${div.cum_date}-${div.type}-${idx}`}>
                    <td>
                      <span
                        className="badge font-mono"
                        style={{
                          fontSize: '0.68rem',
                          background: paid ? 'var(--color-success-bg)' : 'var(--color-warning-bg)',
                          color: paid ? 'var(--color-success)' : 'var(--color-warning)',
                        }}
                      >
                        {paid ? '✓ Recebido' : '⏳ Provisionado'}
                      </span>
                    </td>
                    <td className="font-mono font-semibold">{div.type}</td>
                    {isConsolidated && (
                      <td className="text-secondary font-mono text-xs">{div.portfolio_name}</td>
                    )}
                    <td className="font-mono">{formatShortDate(div.cum_date)}</td>
                    <td className="font-mono">{formatShortDate(div.payment_date)}</td>
                    <td className="text-right font-mono" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {formatQuantity(div.quantity)}
                    </td>
                    <td className="text-right font-mono font-bold text-success" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {formatMoney(div.net_amount, div.currency || pos.base_currency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-secondary font-mono">
          Nenhum provento recebido ou provisionado neste ativo para a seleção atual.
        </p>
      )}
    </div>
  );

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div className="terminal-bar">
        <div className="flex-row items-center gap-xs font-mono">
          <span className="text-accent font-bold">▸</span>
          <span style={{ color: 'var(--text-secondary)' }}>portfolio/custody.inspect</span>
        </div>
        {custody && (
          <div className="flex-row items-center gap-xs flex-wrap">
            {activePortfolios.length > 0 && (
              <span className="badge badge-success font-mono" style={{ fontSize: '0.68rem' }}>
                Em {activePortfolios.length} {activePortfolios.length === 1 ? 'carteira' : 'carteiras'}
              </span>
            )}
            {selectedPosition?.status === 'ACTIVE' && (
              <span className="badge badge-success font-mono" style={{ fontSize: '0.68rem' }}>
                🟢 Em Carteira
              </span>
            )}
            {selectedPosition?.status === 'CLOSED' && (
              <span
                className="badge font-mono"
                style={{
                  fontSize: '0.68rem',
                  background: 'rgba(148, 163, 184, 0.15)',
                  color: 'var(--text-secondary)',
                  border: '1px solid var(--panel-border-strong)',
                }}
              >
                ⚪ Posição Encerrada
              </span>
            )}
          </div>
        )}
      </div>

      <div style={{ padding: '1.35rem 1.5rem' }}>
        <div className="flex-row justify-between items-center flex-wrap gap-md mb-md">
          <div>
            <h2 className="card-title font-mono" style={{ fontSize: '1.05rem', margin: 0 }}>
              💼 Na Minha Carteira
            </h2>
            <p className="text-xs text-secondary mt-xs mb-0">
              Posição custodiada, preço médio, compras e retorno considerando proventos
            </p>
          </div>

          {custody && custody.portfolios.length > 0 && (
            <div className="flex-row items-center gap-xs flex-wrap" role="group" aria-label="Selecionar carteira">
              {custody.portfolios.map((p) => {
                const isSelected = selectedPortfolioId === p.portfolio_id;
                const statusMarker = p.status === 'ACTIVE' ? '🟢 ' : p.status === 'CLOSED' ? '⚪ ' : '';
                return (
                  <button
                    key={p.portfolio_id}
                    type="button"
                    onClick={() => onSelectPortfolioId(p.portfolio_id)}
                    className="font-mono text-xs"
                    style={{
                      padding: '0.35rem 0.7rem',
                      borderRadius: '4px',
                      border: isSelected ? '1px solid var(--accent-color)' : '1px solid var(--panel-border)',
                      background: isSelected ? 'var(--accent-bg)' : 'var(--input-bg)',
                      color: isSelected ? 'var(--accent-color)' : 'var(--text-secondary)',
                      fontWeight: isSelected ? 700 : 500,
                      cursor: 'pointer',
                    }}
                  >
                    {statusMarker}
                    {p.portfolio_name}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => onSelectPortfolioId('CONSOLIDATED')}
                className="font-mono text-xs"
                style={{
                  padding: '0.35rem 0.7rem',
                  borderRadius: '4px',
                  border: isConsolidated ? '1px solid var(--accent-color)' : '1px solid var(--panel-border)',
                  background: isConsolidated ? 'var(--accent-bg)' : 'var(--input-bg)',
                  color: isConsolidated ? 'var(--accent-color)' : 'var(--text-secondary)',
                  fontWeight: isConsolidated ? 700 : 500,
                  cursor: 'pointer',
                }}
              >
                Consolidado (Todas)
              </button>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="flex-row items-center justify-center gap-sm" style={{ minHeight: '130px' }}>
            <span className="loading-spinner" style={{ borderTopColor: 'var(--accent-color)', width: 28, height: 28 }} />
            <span className="font-mono text-xs text-secondary">Calculando sua custódia...</span>
          </div>
        ) : error ? (
          <div className="alert-error font-mono" style={{ margin: 0 }}>
            ⚠️ {error}
          </div>
        ) : !selectedPosition || selectedPosition.status === 'NONE' ? (
          <div
            className="flex-col items-center justify-center gap-md text-center"
            style={{
              padding: '2rem 1.25rem',
              border: '1px dashed var(--panel-border)',
              borderRadius: '6px',
            }}
          >
            <p className="font-mono text-sm text-secondary m-0">
              Você não possui posição ou operações para este ativo {isConsolidated ? 'em nenhuma carteira' : 'nesta carteira'}.
            </p>

            {!isConsolidated && portfoliosWithHistory.length > 0 && (
              <div className="flex-row items-center gap-xs flex-wrap justify-center">
                <span className="text-xs text-secondary">Encontrado em:</span>
                {portfoliosWithHistory.map((p) => (
                  <button
                    key={p.portfolio_id}
                    type="button"
                    onClick={() => onSelectPortfolioId(p.portfolio_id)}
                    className="btn-secondary font-mono text-xs"
                    style={{ padding: '0.3rem 0.65rem' }}
                  >
                    {p.portfolio_name} ({p.status === 'ACTIVE' ? `${formatQuantity(p.quantity)} un.` : 'Encerrada'})
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => onOpenTransactionModal(isConsolidated ? undefined : selectedPortfolioId)}
              className="primary-button"
              style={{ padding: '0.5rem 1rem', fontSize: '0.82rem' }}
            >
              + Registrar Primeira Compra
            </button>
          </div>
        ) : selectedPosition.status === 'ACTIVE' ? (
          <div className="flex-col gap-md">
            <div className="ide-matrix" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[QTD]</div>
                <div className="font-mono text-xs text-secondary uppercase">Quantidade</div>
                <div className="font-mono font-bold text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {formatQuantity(selectedPosition.quantity)}
                </div>
                <div className="font-mono text-xs text-muted">
                  {selectedPosition.buy_count} compra(s) · {selectedPosition.sell_count} venda(s)
                </div>
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[PM]</div>
                <div className="font-mono text-xs text-secondary uppercase">Preço Médio</div>
                <div className="font-mono font-bold text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {formatUnitPrice(selectedPosition.average_price, selectedPosition.currency)}
                </div>
                {selectedPosition.current_price > 1e-6 && selectedPosition.average_price > 1e-6 && (
                  <div
                    className="font-mono text-xs font-semibold"
                    style={{
                      color:
                        selectedPosition.current_price >= selectedPosition.average_price
                          ? 'var(--color-success)'
                          : 'var(--color-danger)',
                    }}
                  >
                    {formatPercentage(
                      ((selectedPosition.current_price - selectedPosition.average_price) /
                        selectedPosition.average_price) *
                        100
                    )}{' '}
                    vs PM
                  </div>
                )}
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[INV]</div>
                <div className="font-mono text-xs text-secondary uppercase">Custo Total</div>
                <div className="font-mono font-bold text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(selectedPosition.total_cost, selectedPosition.base_currency)}
                </div>
                {selectedPosition.first_transaction_at && (
                  <div className="font-mono text-xs text-muted">
                    Desde {formatShortDate(selectedPosition.first_transaction_at)}
                  </div>
                )}
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[PAT]</div>
                <div className="font-mono text-xs text-secondary uppercase">Patrimônio Atual</div>
                <div className="font-mono font-bold text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {selectedPosition.current_value > 1e-6
                    ? formatMoney(selectedPosition.current_value, selectedPosition.base_currency)
                    : '—'}
                </div>
                <div className="font-mono text-xs text-secondary">
                  Peso na RV: <strong>{selectedPosition.portfolio_weight_pct.toFixed(1)}%</strong>
                </div>
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[P&amp;L]</div>
                <div className="font-mono text-xs text-secondary uppercase">Lucro / Prejuízo</div>
                <div
                  className="font-mono font-bold text-lg"
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    color: selectedPosition.profit_loss >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
                  }}
                >
                  {selectedPosition.profit_loss >= -1e-6 ? '+' : ''}
                  {formatMoney(selectedPosition.profit_loss, selectedPosition.base_currency)}
                </div>
                <div
                  className="font-mono text-xs font-semibold"
                  style={{
                    color: selectedPosition.return_percent >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
                  }}
                >
                  {formatPercentage(selectedPosition.return_percent)}
                </div>
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[DIV]</div>
                <div className="font-mono text-xs text-secondary uppercase">Proventos Recebidos</div>
                <div className="font-mono font-bold text-lg text-success" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(selectedPosition.dividends_received, selectedPosition.base_currency)}
                </div>
                <div className="font-mono text-xs text-secondary">
                  YoC 12m: <strong>{selectedPosition.yield_on_cost.toFixed(2)}%</strong>
                  {selectedPosition.dividends_provisioned > 1e-6 && (
                    <> · +{formatMoney(selectedPosition.dividends_provisioned, selectedPosition.base_currency)} prov.</>
                  )}
                </div>
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[RET]</div>
                <div className="font-mono text-xs text-secondary uppercase">Retorno Total</div>
                <div
                  className="font-mono font-bold text-lg"
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    color: selectedPosition.total_return >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
                  }}
                >
                  {selectedPosition.total_return >= -1e-6 ? '+' : ''}
                  {formatMoney(selectedPosition.total_return, selectedPosition.base_currency)}
                </div>
                <div className="font-mono text-xs text-secondary">
                  {formatPercentage(selectedPosition.total_return_percent)} (c/ proventos)
                </div>
              </div>
            </div>

            {renderTransactionsAndDividends(selectedPosition)}
          </div>
        ) : (
          /* Estado CLOSED — Posição Encerrada */
          <div className="flex-col gap-md">
            <div
              className="flex-row justify-between items-center flex-wrap gap-sm"
              style={{
                padding: '0.75rem 1rem',
                background: 'var(--input-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '6px',
              }}
            >
              <div className="font-mono text-xs text-secondary">
                <strong style={{ color: 'var(--text-primary)' }}>Posição Encerrada</strong> — você já zerou a custódia deste ativo{' '}
                ({selectedPosition.first_transaction_at ? formatShortDate(selectedPosition.first_transaction_at) : '--'} até{' '}
                {selectedPosition.last_transaction_at ? formatShortDate(selectedPosition.last_transaction_at) : '--'}).
              </div>
              <button
                type="button"
                onClick={() => onOpenTransactionModal(isConsolidated ? undefined : selectedPortfolioId)}
                className="btn-secondary font-mono text-xs"
                style={{ padding: '0.35rem 0.75rem' }}
              >
                + Comprar Novamente
              </button>
            </div>

            <div className="ide-matrix" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[HIST]</div>
                <div className="font-mono text-xs text-secondary uppercase">Ciclo Operado</div>
                <div className="font-mono font-bold text-base">
                  {selectedPosition.buy_count} compra(s) · {selectedPosition.sell_count} venda(s)
                </div>
                <div className="font-mono text-xs text-muted">
                  {formatQuantity(selectedPosition.total_bought_qty)} compradas / {formatQuantity(selectedPosition.total_sold_qty)} vendidas
                </div>
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[REAL]</div>
                <div className="font-mono text-xs text-secondary uppercase">Resultado nas Vendas</div>
                <div
                  className="font-mono font-bold text-lg"
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    color: selectedPosition.realized_pnl >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
                  }}
                >
                  {selectedPosition.realized_pnl >= -1e-6 ? '+' : ''}
                  {formatMoney(selectedPosition.realized_pnl, selectedPosition.base_currency)}
                </div>
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[DIV]</div>
                <div className="font-mono text-xs text-secondary uppercase">Proventos Recebidos</div>
                <div className="font-mono font-bold text-lg text-success" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(selectedPosition.dividends_received, selectedPosition.base_currency)}
                </div>
              </div>

              <div className="ide-cell">
                <div className="font-mono text-accent text-xs font-bold">[TOTAL]</div>
                <div className="font-mono text-xs text-secondary uppercase">Retorno do Ciclo</div>
                <div
                  className="font-mono font-bold text-lg"
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    color: selectedPosition.total_return >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
                  }}
                >
                  {selectedPosition.total_return >= -1e-6 ? '+' : ''}
                  {formatMoney(selectedPosition.total_return, selectedPosition.base_currency)}
                </div>
                <div className="font-mono text-xs text-secondary">
                  {formatPercentage(selectedPosition.total_return_percent)}
                </div>
              </div>
            </div>

            {renderTransactionsAndDividends(selectedPosition)}
          </div>
        )}
      </div>
    </div>
  );
}
