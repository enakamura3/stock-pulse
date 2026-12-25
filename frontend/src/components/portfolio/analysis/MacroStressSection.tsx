import React, { useMemo } from 'react';
import { FixedIncomePosition, Position, TreasuryPosition } from '../types';
import { formatMoney, MacroRates } from '../helpers';
import { AnalysisCard, InfoTooltip, SectionTitle } from './sharedComponents';
import { computeMacroIndexerExposure } from './consolidatedPerformance';
import { computeMacroStressScenarios, readSavedMonthlyContribution } from './phase1Analytics';

export interface MacroStressSectionProps {
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  macroRates: MacroRates;
  forwardMonthlyIncome: number;
  kpiCurrency: string;
}

export default function MacroStressSection({
  positions,
  fiPositions,
  treasuryPositions,
  macroRates,
  forwardMonthlyIncome,
  kpiCurrency,
}: MacroStressSectionProps) {
  const currency = kpiCurrency || 'BRL';

  const stress = useMemo(() => {
    const monthlyContribution = readSavedMonthlyContribution(1000);
    return computeMacroStressScenarios({
      positions,
      fiPositions,
      treasuryPositions,
      macroRates,
      forwardMonthlyIncome,
      monthlyContribution,
    });
  }, [positions, fiPositions, treasuryPositions, macroRates, forwardMonthlyIncome]);

  const macroExposure = useMemo(
    () => computeMacroIndexerExposure(positions, fiPositions, treasuryPositions),
    [positions, fiPositions, treasuryPositions]
  );

  const fiLiquidity = useMemo(() => {
    let daily = 0;
    let upTo1Year = 0;
    let upTo3Years = 0;
    let longTerm = 0;

    [...fiPositions, ...treasuryPositions].forEach(p => {
      if (p.days_to_maturity <= 0) {
        daily += p.net_value;
      } else if (p.days_to_maturity <= 365) {
        upTo1Year += p.net_value;
      } else if (p.days_to_maturity <= 1095) {
        upTo3Years += p.net_value;
      } else {
        longTerm += p.net_value;
      }
    });

    return [
      { label: 'Liquidez Diária / Vencido', value: daily, color: 'var(--color-success)' },
      { label: 'Até 1 ano', value: upTo1Year, color: 'var(--color-info)' },
      { label: '1 a 3 anos', value: upTo3Years, color: 'var(--color-warning)' },
      { label: 'Longo Prazo (> 3 anos)', value: longTerm, color: 'var(--color-danger)' },
    ].filter(i => i.value > 1e-6);
  }, [fiPositions, treasuryPositions]);

  const totalLiquidity = fiLiquidity.reduce((s, x) => s + x.value, 0);

  return (
    <AnalysisCard id="section-macro-stress">
      <SectionTitle
        emoji="🌪️"
        title="Teste de Estresse, Indexadores Macro & Liquidez RF"
        subtitle="Exposição por indexador econômico, sensibilidade imediata a choques de mercado e perfil de vencimentos da Renda Fixa"
      />

      {macroExposure.length > 0 && (
        <div data-testid="macro-indexer-exposure" style={{ marginBottom: '1.1rem' }}>
          <div className="text-xs font-mono uppercase text-secondary mb-xs">
            Exposição por Indexador Econômico
          </div>
          <div style={{ display: 'flex', height: '10px', borderRadius: '6px', overflow: 'hidden', marginBottom: '0.55rem' }}>
            {macroExposure.map(item => (
              <div
                key={item.label}
                style={{ width: `${item.pct}%`, background: item.color }}
                title={`${item.label}: ${item.pct.toFixed(1)}% (${formatMoney(item.value, currency)})`}
              />
            ))}
          </div>
          <div className="flex-row gap-md flex-wrap">
            {macroExposure.map(item => (
              <div key={item.label} className="flex-row items-center gap-xs text-xs font-mono">
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: item.color, display: 'inline-block' }} />
                <span className="text-secondary">{item.label}:</span>
                <strong style={{ color: 'var(--text-primary)' }}>{item.pct.toFixed(1)}%</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '0.9rem' }}>
        {/* 1. Choque de Juros */}
        <div
          data-testid="stress-card-rates"
          style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '1rem' }}
        >
          <div className="flex-row items-center gap-xs text-xs font-mono text-secondary mb-xs">
            <span>📈 JUROS (SELIC / CDI ±2 p.p.)</span>
            <InfoTooltip
              ariaLabel="Ajuda Choque de Juros"
              text="Variação anual estimada na renda líquida dos títulos pós-fixados (CDI e Tesouro Selic) caso a taxa básica suba ou caia 2 pontos percentuais."
            />
          </div>
          <div className="text-sm font-mono font-bold text-success">
            +2 p.p.: +{formatMoney(stress.ratesShock.annualNetPlus2pp, currency)}/ano
          </div>
          <div className="text-sm font-mono font-bold text-danger mt-xs">
            −2 p.p.: {formatMoney(stress.ratesShock.annualNetMinus2pp, currency)}/ano
          </div>
          <div className="text-xs text-secondary font-mono mt-sm">
            Exposição pós-fixada: {formatMoney(stress.ratesShock.exposedValue, currency)} ({stress.ratesShock.exposedPct.toFixed(1)}%)
          </div>
        </div>

        {/* 2. Choque de Inflação */}
        <div
          data-testid="stress-card-inflation"
          style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '1rem' }}
        >
          <div className="flex-row items-center gap-xs text-xs font-mono text-secondary mb-xs">
            <span>🔥 INFLAÇÃO (IPCA +2 p.p.)</span>
            <InfoTooltip
              ariaLabel="Ajuda Choque de Inflação"
              text="Mede a parcela protegida por títulos IPCA+ e ativos reais (ações/FIIs) frente à parcela em títulos prefixados puros, mais o ganho anual extra em IPCA+."
            />
          </div>
          <div className="text-sm font-mono font-bold" style={{ color: 'var(--color-info)' }}>
            Blindado / Real: {stress.inflationShock.realAndIpcaProtectedPct.toFixed(1)}%
          </div>
          <div className="text-xs font-mono text-success mt-xs">
            Extra em IPCA+: +{formatMoney(stress.inflationShock.ipcaAnnualExtraPlus2pp, currency)}/ano
          </div>
          <div className="text-xs text-secondary font-mono mt-sm">
            Exposição prefixada: {formatMoney(stress.inflationShock.prefixedValue, currency)} ({stress.inflationShock.prefixedPct.toFixed(1)}%)
          </div>
        </div>

        {/* 3. Choque Cambial */}
        <div
          data-testid="stress-card-fx"
          style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '1rem' }}
        >
          <div className="flex-row items-center gap-xs text-xs font-mono text-secondary mb-xs">
            <span>💵 CÂMBIO (DÓLAR ±10% / ±20%)</span>
            <InfoTooltip
              ariaLabel="Ajuda Choque Cambial"
              text="Impacto direto na moeda base da carteira (±10% e ±20%) considerando ativos em USD, BDRs, ações/ETFs internacionais e cripto, além do efeito estimado na renda passiva mensal em BRL."
            />
          </div>
          <div className="text-sm font-mono font-bold text-success">
            USD +10%: +{formatMoney(stress.fxShock.deltaPlus10Pct, currency)} · +20%: +{formatMoney(stress.fxShock.deltaPlus20Pct, currency)}
          </div>
          <div className="text-sm font-mono font-bold text-danger mt-xs">
            USD −10%: {formatMoney(stress.fxShock.deltaMinus10Pct, currency)} · −20%: {formatMoney(stress.fxShock.deltaMinus20Pct, currency)}
          </div>
          {stress.fxShock.fxMonthlyIncomeBase > 1e-6 && (
            <div className="text-xs font-mono text-secondary mt-xs">
              Renda mensal USD (±20%):{' '}
              <span className="text-success">+{formatMoney(stress.fxShock.incomeDeltaPlus20Monthly, currency)}</span>
              {' / '}
              <span className="text-danger">{formatMoney(stress.fxShock.incomeDeltaMinus20Monthly, currency)}</span>
            </div>
          )}
          <div className="text-xs text-secondary font-mono mt-sm">
            Exposição cambial: {formatMoney(stress.fxShock.fxExposedValue, currency)} ({stress.fxShock.fxExposurePct.toFixed(1)}%)
          </div>
        </div>

        {/* 4. Choque de Bolsa */}
        <div
          data-testid="stress-card-equity"
          style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '1rem' }}
        >
          <div className="flex-row items-center gap-xs text-xs font-mono text-secondary mb-xs">
            <span>📉 CHOQUE DE BOLSA (RV −20% / −30%)</span>
            <InfoTooltip
              ariaLabel="Ajuda Choque de Bolsa"
              text="Queda estimada no patrimônio total se a Renda Variável recuar 20% ou 30%, mostrando o amortecimento da Renda Fixa e os meses de fluxo (renda + aporte) para recompor a perda de 20%."
            />
          </div>
          <div className="text-sm font-mono font-bold text-danger">
            RV −20%: −{formatMoney(stress.equityCrashShock.loss20, currency)} (−{stress.equityCrashShock.portfolioDrop20Pct.toFixed(1)}%)
          </div>
          <div className="text-xs font-mono text-danger mt-xs">
            RV −30%: −{formatMoney(stress.equityCrashShock.loss30, currency)} (−{stress.equityCrashShock.portfolioDrop30Pct.toFixed(1)}%)
          </div>
          <div className="text-xs text-secondary font-mono mt-sm">
            {stress.equityCrashShock.recoveryMonths20 !== null
              ? `Recuperação (−20%): ~${stress.equityCrashShock.recoveryMonths20} meses de renda + aporte`
              : 'Sem posição em RV ou fluxo mensal zero para estimar recuperação'}
          </div>
        </div>
      </div>

      {fiLiquidity.length > 0 && (
        <div
          data-testid="fi-liquidity-panel"
          style={{
            marginTop: '1.1rem',
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '12px',
            padding: '0.95rem 1.05rem',
          }}
        >
          <div className="flex-row justify-between items-center flex-wrap gap-sm mb-sm">
            <span className="text-xs font-mono uppercase text-secondary font-bold">
              💧 Liquidez da Renda Fixa (Perfil de Vencimentos)
            </span>
            <span className="text-xs font-mono text-secondary">
              Total RF + Tesouro: <strong style={{ color: 'var(--text-primary)' }}>{formatMoney(totalLiquidity, currency)}</strong>
            </span>
          </div>

          <div style={{ display: 'flex', height: '10px', borderRadius: '6px', overflow: 'hidden', marginBottom: '0.75rem' }}>
            {fiLiquidity.map((item, i) => (
              <div
                key={i}
                style={{ width: `${(item.value / totalLiquidity) * 100}%`, background: item.color }}
                title={`${item.label}: ${formatMoney(item.value, currency)}`}
              />
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.45rem' }}>
            {fiLiquidity.map((item, i) => {
              const pct = (item.value / totalLiquidity) * 100;
              return (
                <div key={i} className="flex-row justify-between items-center text-xs font-mono">
                  <span className="flex-row items-center gap-xs text-secondary">
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: item.color, display: 'inline-block' }} />
                    <span>{item.label}</span>
                  </span>
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {pct.toFixed(1)}% ({formatMoney(item.value, currency)})
                  </strong>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </AnalysisCard>
  );
}
