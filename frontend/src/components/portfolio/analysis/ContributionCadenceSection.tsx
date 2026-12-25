import React, { useMemo } from 'react';
import { UnifiedTransaction } from '../types';
import { formatMoney } from '../helpers';
import { AnalysisCard, InfoTooltip, SectionTitle } from './sharedComponents';
import { computeContributionCadence } from './phase4Analytics';

export interface ContributionCadenceSectionProps {
  transactions: UnifiedTransaction[];
  kpiCurrency: string;
  onGoToFire?: () => void;
}

export default function ContributionCadenceSection({
  transactions,
  kpiCurrency,
  onGoToFire,
}: ContributionCadenceSectionProps) {
  const currency = kpiCurrency || 'BRL';

  const cadence = useMemo(
    () => computeContributionCadence(transactions),
    [transactions]
  );

  const maxAbsNet = useMemo(
    () => cadence.monthlySeries.reduce((m, pt) => Math.max(m, Math.abs(pt.net)), 1),
    [cadence.monthlySeries]
  );

  return (
    <AnalysisCard id="section-contribution-cadence">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
        }}
      >
        <SectionTitle
          emoji="📅"
          title="Disciplina & Cadência de Aportes (DCA)"
          subtitle="Histórico mensal líquido (compras − vendas), sequência ativa e média real dos últimos 12 meses"
        />

        {onGoToFire && cadence.suggestedMonthlyContribution > 0 && (
          <button
            type="button"
            data-testid="cadence-use-in-fire"
            onClick={onGoToFire}
            className="text-xs font-mono font-bold"
            style={{
              background: 'var(--input-bg)',
              border: '1px solid var(--accent-color)',
              borderRadius: '8px',
              padding: '0.4rem 0.75rem',
              color: 'var(--accent-color)',
              cursor: 'pointer',
            }}
          >
            🔥 Usar média ({formatMoney(cadence.suggestedMonthlyContribution, currency)}/mês) no FIRE
          </button>
        )}
      </div>

      {!cadence.hasData ? (
        <div
          data-testid="cadence-empty-state"
          className="text-xs font-mono text-secondary"
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '10px',
            padding: '1rem',
          }}
        >
          Registre compras ou vendas para acompanhar sua disciplina mensal de aportes (DCA).
        </div>
      ) : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
              gap: '0.75rem',
              marginBottom: '1rem',
            }}
          >
            <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.85rem 1rem' }}>
              <div className="text-xs font-mono text-secondary flex-row items-center gap-xs">
                <span>APORTE MÉDIO (12M)</span>
                <InfoTooltip
                  ariaLabel="Sobre aporte médio mensal"
                  text="Média mensal de dinheiro novo líquido (compras menos vendas) aplicado nos últimos 12 meses. Pode ser reutilizada no simulador FIRE."
                />
              </div>
              <div
                className={`text-lg font-extrabold font-mono mt-xs ${cadence.avgMonthlyNet12m >= -1e-6 ? 'text-success' : 'text-danger'}`}
              >
                {formatMoney(cadence.avgMonthlyNet12m, currency)}/mês
              </div>
              <div className="text-xs font-mono text-secondary mt-xs">
                Total líq. 12m: {formatMoney(cadence.totalNet12m, currency)}
              </div>
            </div>

            <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.85rem 1rem' }}>
              <div className="text-xs font-mono text-secondary flex-row items-center gap-xs">
                <span>SEQUÊNCIA ATUAL (STREAK)</span>
                <InfoTooltip
                  ariaLabel="Sobre sequência de aportes"
                  text="Quantidade de meses consecutivos com aporte líquido positivo. Se o mês atual ainda não teve compras, preserva a sequência encerrada no mês anterior."
                />
              </div>
              <div className="text-lg font-extrabold font-mono mt-xs" style={{ color: 'var(--accent-color)' }}>
                {cadence.currentStreakMonths} {cadence.currentStreakMonths === 1 ? 'mês' : 'meses'}
              </div>
              <div className="text-xs font-mono text-secondary mt-xs">
                {cadence.currentStreakMonths >= 3 ? 'Ritmo consistente de DCA' : 'Continue mantendo aportes mensais'}
              </div>
            </div>

            <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.85rem 1rem' }}>
              <div className="text-xs font-mono text-secondary flex-row items-center gap-xs">
                <span>CONSISTÊNCIA (12M)</span>
                <InfoTooltip
                  ariaLabel="Sobre consistência de aportes"
                  text="Percentual dos últimos 12 meses em que você fez aporte líquido positivo na carteira."
                />
              </div>
              <div className="text-lg font-extrabold font-mono mt-xs" style={{ color: 'var(--color-info)' }}>
                {cadence.consistencyPct.toFixed(0)}%
              </div>
              <div className="text-xs font-mono text-secondary mt-xs">
                {cadence.activeMonths12m}/12 meses ativos
              </div>
            </div>

            <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.85rem 1rem' }}>
              <div className="text-xs font-mono text-secondary flex-row items-center gap-xs">
                <span>MELHOR MÊS (12M)</span>
              </div>
              <div className="text-lg font-extrabold font-mono mt-xs text-success">
                {cadence.bestMonth ? formatMoney(cadence.bestMonth.net, currency) : '—'}
              </div>
              <div className="text-xs font-mono text-secondary mt-xs">
                {cadence.bestMonth ? cadence.bestMonth.label : 'Sem mês positivo'}
              </div>
            </div>
          </div>

          <div
            data-testid="cadence-monthly-chart"
            style={{
              background: 'var(--input-bg)',
              border: '1px solid var(--panel-border)',
              borderRadius: '10px',
              padding: '0.9rem 1rem',
            }}
          >
            <div className="flex-row justify-between items-center flex-wrap gap-sm mb-sm text-xs font-mono text-secondary">
              <span>Fluxo Mensal Líquido (Compras − Vendas)</span>
              <span>
                Compras: <strong style={{ color: 'var(--color-success)' }}>{formatMoney(cadence.totalBuys12m, currency)}</strong>
                {' · '}
                Vendas: <strong style={{ color: 'var(--color-danger)' }}>{formatMoney(cadence.totalSells12m, currency)}</strong>
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
                gap: '0.35rem',
                alignItems: 'end',
                height: '120px',
                paddingTop: '0.5rem',
              }}
            >
              {cadence.monthlySeries.map(pt => {
                const heightPct = Math.abs(pt.net) > 1e-6 ? Math.max(8, (Math.abs(pt.net) / maxAbsNet) * 100) : 3;
                const barColor =
                  pt.net > 1e-6
                    ? 'var(--color-success)'
                    : pt.net < -1e-6
                      ? 'var(--color-danger)'
                      : 'var(--panel-border-strong)';
                return (
                  <div
                    key={pt.key}
                    title={`${pt.label}: ${formatMoney(pt.net, currency)} (MM3m: ${formatMoney(pt.movingAvg3m, currency)})`}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      height: '100%',
                      gap: '0.25rem',
                    }}
                  >
                    <div
                      style={{
                        width: '100%',
                        maxWidth: '30px',
                        height: `${heightPct}%`,
                        background: barColor,
                        borderRadius: '4px 4px 2px 2px',
                        opacity: Math.abs(pt.net) > 1e-6 ? 0.9 : 0.4,
                      }}
                    />
                    <span className="font-mono text-secondary" style={{ fontSize: '0.62rem', whiteSpace: 'nowrap' }}>
                      {pt.label.split('/')[0]}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </AnalysisCard>
  );
}
