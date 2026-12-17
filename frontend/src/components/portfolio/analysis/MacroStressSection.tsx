import React, { useMemo } from 'react';
import { FixedIncomePosition, Position, TreasuryPosition } from '../types';
import { formatMoney, MacroRates } from '../helpers';
import { AnalysisCard, InfoTooltip, SectionTitle } from './sharedComponents';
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

  return (
    <AnalysisCard id="section-macro-stress">
      <SectionTitle
        emoji="🌪️"
        title="Teste de Estresse & Sensibilidade Macro"
        subtitle="Simulação determinística do impacto imediato de juros, inflação, câmbio e quedas de bolsa sobre a carteira atual"
      />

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
            <span>💵 CÂMBIO (DÓLAR ±10%)</span>
            <InfoTooltip
              ariaLabel="Ajuda Choque Cambial"
              text="Impacto direto na moeda base da carteira considerando ativos em USD, BDRs, ações/ETFs internacionais e cripto."
            />
          </div>
          <div className="text-sm font-mono font-bold text-success">
            USD +10%: +{formatMoney(stress.fxShock.deltaPlus10Pct, currency)}
          </div>
          <div className="text-sm font-mono font-bold text-danger mt-xs">
            USD −10%: {formatMoney(stress.fxShock.deltaMinus10Pct, currency)}
          </div>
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
    </AnalysisCard>
  );
}
