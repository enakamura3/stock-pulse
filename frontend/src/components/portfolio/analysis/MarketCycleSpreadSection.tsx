import React, { useMemo } from 'react';
import TickerLink from '@/components/ui/TickerLink';
import { CalculatedDividend, Position } from '../types';
import { formatMoney, MacroRates } from '../helpers';
import { AnalysisCard, InfoTooltip, SectionTitle } from './sharedComponents';
import {
  classify52WZone,
  computeEquityRiskPremium,
  PortfolioMarketInsightsResponse,
} from './phase2Analytics';

export interface MarketCycleSpreadSectionProps {
  portfolioId?: string;
  positions: Position[];
  dividends: CalculatedDividend[];
  macroRates: MacroRates;
  insights: PortfolioMarketInsightsResponse | null;
}

export default function MarketCycleSpreadSection({
  portfolioId,
  positions,
  dividends,
  macroRates,
  insights,
}: MarketCycleSpreadSectionProps) {
  const premium = useMemo(
    () => computeEquityRiskPremium({ positions, dividends, macroRates }),
    [positions, dividends, macroRates]
  );

  const rangeItems = insights?.range_52w ?? [];
  const nearLowCount = rangeItems.filter(item => classify52WZone(item.range_position_pct) === 'near_low').length;
  const nearHighCount = rangeItems.filter(item => classify52WZone(item.range_position_pct) === 'near_high').length;

  const verdictStyle =
    premium.verdict === 'attractive'
      ? { label: 'Atrativo vs. Renda Fixa', color: 'var(--color-success)' }
      : premium.verdict === 'neutral'
        ? { label: 'Equilibrado / Neutro', color: 'var(--color-warning)' }
        : premium.verdict === 'compressed'
          ? { label: 'Prêmio Comprimido', color: 'var(--color-danger)' }
          : { label: 'Sem posição em RV', color: 'var(--text-secondary)' };

  return (
    <AnalysisCard id="section-market-cycle">
      <SectionTitle
        emoji="📡"
        title="Prêmio de Risco vs. Renda Fixa & Ciclo de 52 Semanas"
        subtitle="Comparação entre o retorno implícito da Renda Variável e os juros livres de risco, além da posição de cada ativo entre mínima e máxima anual"
      />

      {/* Bloco 1: Prêmio de Risco */}
      <div
        data-testid="risk-premium-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.85rem',
          marginBottom: rangeItems.length > 0 ? '1.15rem' : 0,
        }}
      >
        <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.05rem' }}>
          <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
            <span>EARNINGS YIELD vs. CDI LÍQUIDO</span>
            <InfoTooltip
              ariaLabel="Ajuda Earnings Yield"
              text="Inverso do P/L médio ponderado da carteira (1 ÷ P/L) comparado ao CDI líquido de 15% de IR. Indica se o lucro das empresas remunera acima do juro básico."
            />
          </div>
          <div className="text-xl font-extrabold font-mono mt-xs" style={{ color: 'var(--color-info)' }}>
            {premium.eySpreadVsCdiNetPp !== null
              ? `${premium.eySpreadVsCdiNetPp >= -1e-6 ? '+' : ''}${premium.eySpreadVsCdiNetPp.toFixed(2)} p.p.`
              : '—'}
          </div>
          <div className="text-xs text-secondary font-mono mt-xs">
            {premium.earningsYieldPct !== null
              ? `EY ${premium.earningsYieldPct.toFixed(2)}% vs. CDI líq. ${premium.cdiNetPct.toFixed(2)}%`
              : `Sem P/L disponível · CDI líq. ${premium.cdiNetPct.toFixed(2)}%`}
          </div>
        </div>

        <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.05rem' }}>
          <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
            <span>DY RV vs. JURO REAL LÍQUIDO</span>
            <InfoTooltip
              ariaLabel="Ajuda DY vs Juro Real"
              text="Compara o Dividend Yield dos últimos 12 meses da sua carteira de RV com o juro real líquido estimado (CDI líquido descontando IPCA)."
            />
          </div>
          <div
            className={`text-xl font-extrabold font-mono mt-xs ${premium.dySpreadVsRealRfPp >= -1e-6 ? 'text-success' : 'text-danger'}`}
          >
            {premium.dySpreadVsRealRfPp >= -1e-6 ? '+' : ''}
            {premium.dySpreadVsRealRfPp.toFixed(2)} p.p.
          </div>
          <div className="text-xs text-secondary font-mono mt-xs">
            DY RV {premium.rvDyPct.toFixed(2)}% vs. Juro real {premium.cdiRealNetPct.toFixed(2)}%
          </div>
        </div>

        <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.05rem' }}>
          <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
            <span>DIAGNÓSTICO DO PRÊMIO</span>
            <InfoTooltip
              ariaLabel="Ajuda Diagnóstico do Prêmio"
              text="Resume se a remuneração implícita da Renda Variável oferece folga (≥ +2 p.p.), equilíbrio (−1 a +2 p.p.) ou prêmio comprimido (< −1 p.p.) frente à Renda Fixa."
            />
          </div>
          <div className="text-lg font-extrabold font-mono mt-xs" style={{ color: verdictStyle.color }}>
            {verdictStyle.label}
          </div>
          <div className="text-xs text-secondary font-mono mt-xs">
            Referência macro: CDI {macroRates.cdiAnnual.toFixed(2)}% · IPCA {macroRates.ipcaAnnual.toFixed(2)}%
          </div>
        </div>
      </div>

      {/* Bloco 2: Termômetro de 52 Semanas */}
      {rangeItems.length > 0 && (
        <div
          data-testid="range-52w-panel"
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '12px',
            padding: '0.95rem 1.1rem',
          }}
        >
          <div className="flex-row justify-between items-center flex-wrap gap-sm mb-sm">
            <span className="text-xs font-mono uppercase text-secondary font-bold">
              Termômetro de 52 Semanas por Ativo
            </span>
            <span className="text-xs font-mono text-secondary">
              <strong style={{ color: 'var(--color-info)' }}>{nearLowCount}</strong> próx. da mínima (≤ 25%) ·{' '}
              <strong style={{ color: 'var(--color-warning)' }}>{nearHighCount}</strong> próx. do topo (≥ 75%)
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
            {rangeItems.map(item => {
              const zone = classify52WZone(item.range_position_pct);
              const barColor =
                zone === 'near_low'
                  ? 'var(--color-info)'
                  : zone === 'near_high'
                    ? 'var(--color-warning)'
                    : 'var(--color-success)';
              const clampedPos = Math.max(0, Math.min(100, item.range_position_pct));
              const currCode = item.currency || 'BRL';

              return (
                <div key={item.ticker} className="flex-col gap-xs text-xs font-mono">
                  <div className="flex-row justify-between items-center flex-wrap gap-sm">
                    <div className="flex-row items-center gap-sm flex-wrap">
                      <TickerLink ticker={item.ticker} portfolioId={portfolioId} style={{ fontWeight: 700 }} />
                      <span className="text-secondary">
                        Mín {formatMoney(item.low_52w, currCode)} ·{' '}
                        <strong style={{ color: 'var(--text-primary)' }}>
                          Atual {formatMoney(item.current_price, currCode)}
                        </strong>{' '}
                        · Máx {formatMoney(item.high_52w, currCode)}
                      </span>
                    </div>
                    <span style={{ color: barColor, fontWeight: 700 }}>
                      {clampedPos.toFixed(0)}% da faixa · Topo {item.drawdown_from_high_pct.toFixed(1)}%
                    </span>
                  </div>
                  <div style={{ height: '6px', background: 'rgba(255,255,255,0.06)', borderRadius: '4px', overflow: 'hidden' }}>
                    <div style={{ width: `${clampedPos}%`, height: '100%', background: barColor }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </AnalysisCard>
  );
}
