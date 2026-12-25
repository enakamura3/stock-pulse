import React, { useMemo, useState } from 'react';
import { CalculatedDividend, PerformancePoint, Position, UnifiedTransaction } from '../types';
import { formatMoney } from '../helpers';
import { AnalysisCard, InfoTooltip, SectionTitle } from './sharedComponents';
import TickerLink from '@/components/ui/TickerLink';
import { computeAssetTotalReturnVsCdi, PriceZone } from './phase4Analytics';

export interface AssetPerformanceVsCdiSectionProps {
  portfolioId?: string;
  positions: Position[];
  dividends: CalculatedDividend[];
  transactions: UnifiedTransaction[];
  performanceData: PerformancePoint[];
  cdiAnnual: number;
  kpiCurrency: string;
}

type AssetFilter = 'all' | 'beats_cdi' | 'lags_cdi' | 'below_avg' | 'stretched';

const FILTER_OPTIONS: { id: AssetFilter; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'beats_cdi', label: 'Superam CDI' },
  { id: 'lags_cdi', label: 'Abaixo do CDI' },
  { id: 'below_avg', label: 'Abaixo do PM' },
  { id: 'stretched', label: 'Esticados' },
];

const ZONE_META: Record<PriceZone, { label: string; color: string }> = {
  below_avg: { label: 'Abaixo PM', color: 'var(--color-info)' },
  near_avg: { label: 'Perto do PM', color: 'var(--text-secondary)' },
  stretched: { label: 'Esticado', color: 'var(--color-warning)' },
};

export default function AssetPerformanceVsCdiSection({
  portfolioId,
  positions,
  dividends,
  transactions,
  performanceData,
  cdiAnnual,
  kpiCurrency,
}: AssetPerformanceVsCdiSectionProps) {
  const [filter, setFilter] = useState<AssetFilter>('all');
  const currency = kpiCurrency || 'BRL';

  const result = useMemo(
    () =>
      computeAssetTotalReturnVsCdi({
        positions,
        dividends,
        transactions,
        performanceData,
        cdiAnnual,
      }),
    [positions, dividends, transactions, performanceData, cdiAnnual]
  );

  const filteredItems = useMemo(() => {
    if (filter === 'beats_cdi') return result.items.filter(i => i.beatsCdi);
    if (filter === 'lags_cdi') return result.items.filter(i => !i.beatsCdi);
    if (filter === 'below_avg') return result.items.filter(i => i.priceZone === 'below_avg');
    if (filter === 'stretched') return result.items.filter(i => i.priceZone === 'stretched');
    return result.items;
  }, [result.items, filter]);

  if (result.items.length === 0) return null;

  return (
    <AnalysisCard id="section-asset-vs-cdi">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
          marginBottom: '0.85rem',
        }}
      >
        <SectionTitle
          emoji="🏆"
          title="Retorno Total por Ativo vs. CDI & Distância do PM"
          subtitle="Valorização somada a dividendos recebidos frente ao CDI estimado no período de posse e distância da cotação ao preço médio"
        />
        <InfoTooltip
          ariaLabel="Sobre retorno total vs CDI"
          text="Soma o ganho/perda de capital da posição aos proventos já pagos e compara contra o CDI acumulado desde a primeira compra do ativo (ou início da série de performance)."
        />
      </div>

      {/* Resumo rápido */}
      <div className="flex-row gap-sm flex-wrap mb-sm font-mono text-xs">
        <span
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '999px',
            padding: '0.28rem 0.7rem',
            color: 'var(--color-success)',
          }}
        >
          {result.beatingCdiCount}/{result.items.length} superam o CDI
        </span>
        <span
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '999px',
            padding: '0.28rem 0.7rem',
            color: 'var(--color-info)',
          }}
        >
          {result.belowAvgPriceCount} abaixo do preço médio
        </span>
        <span
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '999px',
            padding: '0.28rem 0.7rem',
            color: 'var(--color-warning)',
          }}
        >
          {result.stretchedCount} esticados (&gt; +15% do PM)
        </span>
      </div>

      {/* Filtros */}
      <div className="flex-row gap-xs flex-wrap mb-md">
        {FILTER_OPTIONS.map(opt => (
          <button
            key={opt.id}
            type="button"
            data-testid={`asset-cdi-filter-${opt.id}`}
            onClick={() => setFilter(opt.id)}
            className="text-xs font-mono font-bold"
            style={{
              padding: '0.3rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--panel-border)',
              cursor: 'pointer',
              background: filter === opt.id ? 'var(--accent-gradient)' : 'var(--input-bg)',
              color: filter === opt.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {filteredItems.length === 0 ? (
        <div
          data-testid="asset-cdi-empty-filter"
          className="text-xs font-mono text-secondary"
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '10px',
            padding: '0.9rem 1rem',
          }}
        >
          Nenhum ativo encontrado para este filtro.
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.76rem',
            }}
          >
            <thead>
              <tr style={{ borderBottom: '1px solid var(--panel-border)', color: 'var(--text-secondary)', textAlign: 'right' }}>
                <th style={{ textAlign: 'left', padding: '0.45rem 0.5rem' }}>Ativo</th>
                <th style={{ padding: '0.45rem 0.5rem' }}>Preço vs. PM</th>
                <th style={{ padding: '0.45rem 0.5rem' }}>Valorização</th>
                <th style={{ padding: '0.45rem 0.5rem' }}>Proventos</th>
                <th style={{ padding: '0.45rem 0.5rem' }}>Retorno Total</th>
                <th style={{ padding: '0.45rem 0.5rem' }}>CDI Período</th>
                <th style={{ padding: '0.45rem 0.5rem' }}>Alpha vs. CDI</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map(item => {
                const zone = ZONE_META[item.priceZone];
                return (
                  <tr
                    key={item.ticker}
                    style={{ borderBottom: '1px solid var(--panel-border)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                  >
                    <td style={{ textAlign: 'left', padding: '0.5rem' }}>
                      <TickerLink ticker={item.ticker} portfolioId={portfolioId} style={{ fontWeight: 700 }} />
                    </td>
                    <td style={{ padding: '0.5rem' }}>
                      <span style={{ color: zone.color, fontWeight: 700 }}>
                        {item.distanceFromAvgPricePct >= -1e-6 ? '+' : ''}
                        {item.distanceFromAvgPricePct.toFixed(1)}%
                      </span>
                      <span className="text-secondary" style={{ display: 'block', fontSize: '0.66rem' }}>
                        {zone.label}
                      </span>
                    </td>
                    <td
                      style={{
                        padding: '0.5rem',
                        color: item.capitalGainPct >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
                      }}
                    >
                      {item.capitalGainPct >= -1e-6 ? '+' : ''}
                      {item.capitalGainPct.toFixed(1)}%
                    </td>
                    <td style={{ padding: '0.5rem', color: 'var(--color-info)' }}>
                      {formatMoney(item.dividendsReceived, currency)}
                    </td>
                    <td
                      style={{
                        padding: '0.5rem',
                        fontWeight: 700,
                        color: item.totalReturnPct >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
                      }}
                    >
                      {item.totalReturnPct >= -1e-6 ? '+' : ''}
                      {item.totalReturnPct.toFixed(1)}%
                    </td>
                    <td style={{ padding: '0.5rem', color: 'var(--text-secondary)' }}>
                      {item.cdiReturnPct.toFixed(1)}%
                    </td>
                    <td
                      style={{
                        padding: '0.5rem',
                        fontWeight: 700,
                        color: item.beatsCdi ? 'var(--color-success)' : 'var(--color-danger)',
                      }}
                    >
                      {item.alphaVsCdiPct >= -1e-6 ? '+' : ''}
                      {item.alphaVsCdiPct.toFixed(1)} p.p.
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AnalysisCard>
  );
}
