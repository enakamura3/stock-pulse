import React from 'react';
import TickerLink from '@/components/ui/TickerLink';
import { AlertBadge, AnalysisCard, InfoTooltip, SectionTitle } from './sharedComponents';
import { classifyCorrelationLevel, PortfolioMarketInsightsResponse } from './phase2Analytics';

export interface CorrelationSectionProps {
  portfolioId?: string;
  insights: PortfolioMarketInsightsResponse | null;
}

export default function CorrelationSection({ portfolioId, insights }: CorrelationSectionProps) {
  const hasData = Boolean(insights?.has_correlation_data);
  const level = hasData ? classifyCorrelationLevel(insights!.avg_pair_correlation) : 'low';

  const levelBadge =
    level === 'high'
      ? { text: 'Alta — Risco de Movimento Conjunto', color: 'var(--color-danger)' }
      : level === 'moderate'
        ? { text: 'Moderada — Equilíbrio Intermediário', color: 'var(--color-warning)' }
        : { text: 'Baixa — Diversificação Forte', color: 'var(--color-success)' };

  return (
    <AnalysisCard id="section-correlation">
      <SectionTitle
        emoji="🔗"
        title="Correlação Real & Qualidade da Diversificação"
        subtitle="Correlação de Pearson nos retornos diários dos últimos 12 meses para identificar redundâncias e amortecedores reais"
      />

      {hasData && insights ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div
            data-testid="correlation-summary-card"
            style={{
              background: 'var(--input-bg)',
              border: '1px solid var(--panel-border)',
              borderRadius: '12px',
              padding: '0.95rem 1.1rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.75rem',
            }}
          >
            <div>
              <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
                <span>CORRELAÇÃO MÉDIA PONDERADA</span>
                <InfoTooltip
                  ariaLabel="Ajuda Correlação Média Ponderada"
                  text="Média das correlações diárias entre os maiores pares de Renda Variável ponderada pelo peso de cada ativo (−1,00 = movimentos opostos; +1,00 = movimentos idênticos)."
                />
              </div>
              <div className="text-xl font-extrabold font-mono mt-xs" style={{ color: levelBadge.color }}>
                {insights.avg_pair_correlation.toFixed(2)}
              </div>
            </div>

            <span
              className="text-xs font-mono font-bold"
              style={{
                padding: '0.35rem 0.7rem',
                borderRadius: '8px',
                background: 'var(--panel-bg)',
                border: '1px solid var(--panel-border)',
                color: levelBadge.color,
              }}
            >
              {levelBadge.text}
            </span>
          </div>

          {insights.false_diversification_alert && (
            <AlertBadge
              type="warning"
              message="⚠️ Alerta de Falsa Diversificação: ativos relevantes da sua Renda Variável oscilam fortemente na mesma direção. Avalie incluir ativos descorrelacionados ou exposição global/RF."
            />
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.9rem' }}>
            <div
              data-testid="high-correlation-pairs"
              style={{
                background: 'var(--input-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '12px',
                padding: '0.95rem 1.05rem',
              }}
            >
              <div className="text-xs font-mono uppercase font-bold mb-sm" style={{ color: 'var(--color-danger)' }}>
                🔴 Pares Mais Correlacionados (Andam Juntos)
              </div>
              {insights.high_correlation_pairs.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  {insights.high_correlation_pairs.map(pair => (
                    <div
                      key={`${pair.ticker_a}-${pair.ticker_b}`}
                      className="flex-row justify-between items-center text-xs font-mono"
                      style={{ borderBottom: '1px dashed var(--panel-border)', paddingBottom: '0.35rem' }}
                    >
                      <span className="flex-row items-center gap-xs">
                        <TickerLink ticker={pair.ticker_a} portfolioId={portfolioId} style={{ fontWeight: 700 }} />
                        <span className="text-secondary">×</span>
                        <TickerLink ticker={pair.ticker_b} portfolioId={portfolioId} style={{ fontWeight: 700 }} />
                      </span>
                      <span className="text-secondary">
                        r = <strong style={{ color: 'var(--color-danger)' }}>{pair.correlation.toFixed(2)}</strong> · peso {pair.combined_weight_pct.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-secondary font-mono" style={{ margin: 0 }}>
                  Nenhum par com alta redundância (r ≥ 0,60) detectado.
                </p>
              )}
            </div>

            <div
              data-testid="diversifier-pairs"
              style={{
                background: 'var(--input-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '12px',
                padding: '0.95rem 1.05rem',
              }}
            >
              <div className="text-xs font-mono uppercase font-bold mb-sm" style={{ color: 'var(--color-success)' }}>
                🟢 Melhores Amortecedores (Baixa/Negativa Correlação)
              </div>
              {insights.diversifier_pairs.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  {insights.diversifier_pairs.map(pair => (
                    <div
                      key={`${pair.ticker_a}-${pair.ticker_b}`}
                      className="flex-row justify-between items-center text-xs font-mono"
                      style={{ borderBottom: '1px dashed var(--panel-border)', paddingBottom: '0.35rem' }}
                    >
                      <span className="flex-row items-center gap-xs">
                        <TickerLink ticker={pair.ticker_a} portfolioId={portfolioId} style={{ fontWeight: 700 }} />
                        <span className="text-secondary">×</span>
                        <TickerLink ticker={pair.ticker_b} portfolioId={portfolioId} style={{ fontWeight: 700 }} />
                      </span>
                      <span className="text-secondary">
                        r = <strong style={{ color: 'var(--color-success)' }}>{pair.correlation.toFixed(2)}</strong> · peso {pair.combined_weight_pct.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-secondary font-mono" style={{ margin: 0 }}>
                  Nenhum par amortecedor (r ≤ 0,25) encontrado no momento.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div
          data-testid="correlation-empty-state"
          style={{
            padding: '1.25rem',
            textAlign: 'center',
            border: '1px dashed var(--panel-border)',
            borderRadius: '10px',
            color: 'var(--text-secondary)',
          }}
        >
          <p className="text-xs font-mono" style={{ margin: 0 }}>
            São necessários ao menos 2 ativos de Renda Variável com 15 pregões em comum para calcular a correlação real.
          </p>
        </div>
      )}
    </AnalysisCard>
  );
}
