import React, { useMemo } from 'react';
import { CalculatedDividend, UnifiedTransaction } from '../types';
import { formatMoney } from '../helpers';
import { AnalysisCard, InfoTooltip, SectionTitle } from './sharedComponents';
import { computeWealthOriginAndXirr } from './phase1Analytics';

export interface WealthOriginXirrSectionProps {
  currentTotalValue: number;
  totalInvested: number;
  dividends: CalculatedDividend[];
  transactions: UnifiedTransaction[];
  twrrTotalPct: number;
  inceptionDateIso?: string;
  kpiCurrency: string;
}

export default function WealthOriginXirrSection({
  currentTotalValue,
  totalInvested,
  dividends,
  transactions,
  twrrTotalPct,
  inceptionDateIso,
  kpiCurrency,
}: WealthOriginXirrSectionProps) {
  const currency = kpiCurrency || 'BRL';

  const metrics = useMemo(
    () =>
      computeWealthOriginAndXirr({
        currentTotalValue,
        totalInvested,
        dividends,
        transactions,
        twrrTotalPct,
        inceptionDateIso,
      }),
    [currentTotalValue, totalInvested, dividends, transactions, twrrTotalPct, inceptionDateIso]
  );

  const maxAnnualAmount = useMemo(
    () =>
      metrics.annualFlows.reduce(
        (m, row) => Math.max(m, row.netContribution, row.dividendsReceived),
        1
      ),
    [metrics.annualFlows]
  );

  const baseScale = Math.max(metrics.netContributions, metrics.totalWealthGenerated);
  const gainSharePct =
    baseScale > 1e-6 ? Math.max(0, (metrics.marketAndRfGain / baseScale) * 100) : 0;
  const dividendsSharePct =
    baseScale > 1e-6 ? Math.max(0, (metrics.receivedRvDividends / baseScale) * 100) : 0;

  return (
    <AnalysisCard id="section-wealth-origin">
      <SectionTitle
        emoji="🏗️"
        title="Construção Patrimonial & TIR Pessoal (XIRR vs. TWRR)"
        subtitle="Origem do patrimônio acumulado (aportes, valorização e proventos) e eficiência real do timing dos seus aportes"
      />

      {/* Barra horizontal de decomposição */}
      <div style={{ marginBottom: '1rem' }}>
        <div className="flex-row justify-between text-xs font-mono text-secondary mb-xs">
          <span>Composição do Patrimônio Gerado ({formatMoney(metrics.totalWealthGenerated, currency)})</span>
          <span>
            Bola de Neve: <strong style={{ color: 'var(--color-success)' }}>{metrics.snowballSharePct.toFixed(1)}%</strong>
          </span>
        </div>
        <div style={{ display: 'flex', height: '10px', borderRadius: '6px', overflow: 'hidden', background: 'var(--input-bg)' }}>
          <div
            style={{ width: `${metrics.contributionsSharePct}%`, background: 'var(--color-info)' }}
            title={`Aportes Líquidos: ${metrics.contributionsSharePct.toFixed(1)}%`}
          />
          <div
            style={{ width: `${metrics.snowballSharePct}%`, background: 'var(--color-success)' }}
            title={`Bola de Neve (Valorização + Juros + Proventos): ${metrics.snowballSharePct.toFixed(1)}%`}
          />
        </div>
      </div>

      {/* 3 Cartões de origem da riqueza */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.85rem', marginBottom: '1rem' }}>
        <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.05rem' }}>
          <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
            <span>APORTES LÍQUIDOS (BOLSO)</span>
            <InfoTooltip
              ariaLabel="Ajuda Aportes Líquidos"
              text="Capital líquido aplicado por você na carteira até hoje (custo base das posições ativas em RV, Renda Fixa e Tesouro)."
            />
          </div>
          <div className="text-xl font-extrabold font-mono mt-xs" style={{ color: 'var(--color-info)' }}>
            {metrics.contributionsSharePct.toFixed(1)}%
          </div>
          <div className="text-xs text-secondary font-mono mt-xs">
            {formatMoney(metrics.netContributions, currency)} do seu bolso
          </div>
        </div>

        <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.05rem' }}>
          <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
            <span>VALORIZAÇÃO & JUROS RF</span>
            <InfoTooltip
              ariaLabel="Ajuda Valorização e Juros RF"
              text="Ganho ou perda acumulada nas cotações de Renda Variável somada ao rendimento líquido acumulado em Renda Fixa e Tesouro."
            />
          </div>
          <div
            className={`text-xl font-extrabold font-mono mt-xs ${metrics.marketAndRfGain >= -1e-6 ? 'text-success' : 'text-danger'}`}
          >
            {gainSharePct.toFixed(1)}%
          </div>
          <div className="text-xs text-secondary font-mono mt-xs">
            {metrics.marketAndRfGain >= -1e-6 ? '+' : ''}
            {formatMoney(metrics.marketAndRfGain, currency)} sobre o custo
          </div>
        </div>

        <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.05rem' }}>
          <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
            <span>PROVENTOS RV RECEBIDOS</span>
            <InfoTooltip
              ariaLabel="Ajuda Proventos RV Recebidos"
              text="Soma líquida de dividendos, JCP e rendimentos de Renda Variável já pagos na carteira até a data atual."
            />
          </div>
          <div className="text-xl font-extrabold font-mono mt-xs text-success">
            {dividendsSharePct.toFixed(1)}%
          </div>
          <div className="text-xs text-secondary font-mono mt-xs">
            +{formatMoney(metrics.receivedRvDividends, currency)} · Bola de Neve: {metrics.snowballGain >= -1e-6 ? '+' : ''}
            {formatMoney(metrics.snowballGain, currency)}
          </div>
        </div>
      </div>

      {/* Comparativo XIRR vs TWRR */}
      <div
        data-testid="xirr-vs-twrr-panel"
        style={{
          background: 'var(--input-bg)',
          border: '1px solid var(--panel-border)',
          borderRadius: '12px',
          padding: '0.95rem 1.1rem',
          marginBottom: metrics.annualFlows.length > 0 ? '1rem' : 0,
        }}
      >
        <div className="flex-row justify-between items-center flex-wrap gap-md">
          <div className="flex-row items-center gap-lg flex-wrap">
            <div>
              <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
                <span>TIR PESSOAL (XIRR a.a.)</span>
                <InfoTooltip
                  ariaLabel="Ajuda TIR Pessoal XIRR"
                  text="Taxa Interna de Retorno anualizada que considera a data e o tamanho de cada aporte, resgate e provento recebido no seu bolso."
                />
              </div>
              <div className="text-lg font-extrabold font-mono" style={{ color: 'var(--accent-color)' }}>
                {metrics.xirrAnnualPct !== null
                  ? `${metrics.xirrAnnualPct >= -1e-6 ? '+' : ''}${metrics.xirrAnnualPct.toFixed(2)}% a.a.`
                  : '—'}
              </div>
            </div>

            <div>
              <div className="text-xs text-secondary font-mono flex-row items-center gap-xs">
                <span>TWRR ANUALIZADO (a.a.)</span>
                <InfoTooltip
                  ariaLabel="Ajuda TWRR Anualizado"
                  text="Retorno ponderado pelo tempo que isola aportes e resgates para comparar a estratégia de forma justa contra CDI e Ibovespa."
                />
              </div>
              <div className="text-lg font-extrabold font-mono" style={{ color: 'var(--text-primary)' }}>
                {metrics.twrrAnnualPct !== null
                  ? `${metrics.twrrAnnualPct >= -1e-6 ? '+' : ''}${metrics.twrrAnnualPct.toFixed(2)}% a.a.`
                  : '—'}
              </div>
            </div>
          </div>

          <div className="text-xs font-mono text-secondary" style={{ maxWidth: '460px', lineHeight: 1.45 }}>
            {metrics.timingVerdict === 'positive' && (
              <span style={{ color: 'var(--color-success)' }}>
                ✅ Seu timing de aportes gerou ganho extra (XIRR acima do TWRR): você concentrou compras em momentos mais atrativos.
              </span>
            )}
            {metrics.timingVerdict === 'negative' && (
              <span style={{ color: 'var(--color-warning)' }}>
                ⚠️ XIRR abaixo do TWRR: parte relevante dos aportes entrou após altas recentes; manter constância tende a equilibrar.
              </span>
            )}
            {metrics.timingVerdict === 'neutral' && (
              <span>
                ⚖️ Timing de aportes equilibrado: retorno do seu bolso (XIRR) alinhado ao retorno puro da carteira (TWRR).
              </span>
            )}
            {metrics.timingVerdict === null && (
              <span>
                São necessários pelo menos 30 dias de transações históricas para comparar XIRR e TWRR anualizados.
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Evolução Anual de Aportes vs Proventos */}
      {metrics.annualFlows.length > 0 && (
        <div
          data-testid="annual-wealth-flows"
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '12px',
            padding: '0.9rem 1.05rem',
          }}
        >
          <div className="text-xs font-mono uppercase text-secondary mb-sm">
            Evolução Anual: Aportes Líquidos vs. Proventos RV Recebidos
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {metrics.annualFlows.map(row => {
              const contribWidth = Math.max(0, Math.min(100, (row.netContribution / maxAnnualAmount) * 100));
              const divWidth = Math.max(0, Math.min(100, (row.dividendsReceived / maxAnnualAmount) * 100));
              const baseScale = Math.max(metrics.netContributions, metrics.totalWealthGenerated);
  const gainSharePct =
    baseScale > 1e-6 ? Math.max(0, (metrics.marketAndRfGain / baseScale) * 100) : 0;
  const dividendsSharePct =
    baseScale > 1e-6 ? Math.max(0, (metrics.receivedRvDividends / baseScale) * 100) : 0;

  return (
                <div key={row.year} className="flex-row items-center gap-sm flex-wrap text-xs font-mono">
                  <span style={{ width: '44px', fontWeight: 700, color: 'var(--text-primary)' }}>{row.year}</span>
                  <div style={{ flex: '1 1 200px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <div style={{ height: '6px', background: 'rgba(255,255,255,0.04)', borderRadius: '4px', overflow: 'hidden' }}>
                      <div style={{ width: `${contribWidth}%`, height: '100%', background: 'var(--color-info)' }} />
                    </div>
                    <div style={{ height: '6px', background: 'rgba(255,255,255,0.04)', borderRadius: '4px', overflow: 'hidden' }}>
                      <div style={{ width: `${divWidth}%`, height: '100%', background: 'var(--color-success)' }} />
                    </div>
                  </div>
                  <div style={{ minWidth: '210px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    <span style={{ color: 'var(--color-info)' }}>Aportes: {formatMoney(row.netContribution, currency)}</span>
                    {' · '}
                    <span style={{ color: 'var(--color-success)' }}>Prov.: {formatMoney(row.dividendsReceived, currency)}</span>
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
