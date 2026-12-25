import React, { useMemo } from 'react';
import {
  FixedIncomePosition,
  PerformancePoint,
  Position,
  TreasuryPosition,
  UnifiedTransaction,
} from '../types';
import { AnalysisCard, InfoTooltip, SectionTitle } from './sharedComponents';
import {
  computePortfolioHealthScore,
  HealthStatus,
  HealthTargetTheme,
} from './phase4Analytics';

export interface PortfolioHealthScoreSectionProps {
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  performanceData: PerformancePoint[];
  transactions: UnifiedTransaction[];
  currentTotalValue: number;
  forwardMonthlyIncome: number;
  forwardYieldPct: number;
  fireTargetValue?: number;
  onNavigateToSection: (sectionId: string, theme: HealthTargetTheme) => void;
}

const STATUS_META: Record<HealthStatus, { icon: string; color: string; border: string }> = {
  ok: {
    icon: '🟢',
    color: 'var(--color-success)',
    border: 'rgba(74, 222, 128, 0.35)',
  },
  warn: {
    icon: '🟡',
    color: 'var(--color-warning)',
    border: 'rgba(251, 191, 36, 0.35)',
  },
  danger: {
    icon: '🔴',
    color: 'var(--color-danger)',
    border: 'rgba(248, 113, 113, 0.35)',
  },
};

export default function PortfolioHealthScoreSection({
  positions,
  fiPositions,
  treasuryPositions,
  performanceData,
  transactions,
  currentTotalValue,
  forwardMonthlyIncome,
  forwardYieldPct,
  fireTargetValue,
  onNavigateToSection,
}: PortfolioHealthScoreSectionProps) {
  const health = useMemo(
    () =>
      computePortfolioHealthScore({
        positions,
        fiPositions,
        treasuryPositions,
        performanceData,
        transactions,
        currentTotalValue,
        forwardMonthlyIncome,
        forwardYieldPct,
        fireTargetValue,
      }),
    [
      positions,
      fiPositions,
      treasuryPositions,
      performanceData,
      transactions,
      currentTotalValue,
      forwardMonthlyIncome,
      forwardYieldPct,
      fireTargetValue,
    ]
  );

  const scoreColor =
    health.score >= 80
      ? 'var(--color-success)'
      : health.score >= 65
        ? 'var(--color-info)'
        : health.score >= 45
          ? 'var(--color-warning)'
          : 'var(--color-danger)';

  return (
    <AnalysisCard id="section-health-score">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '1rem',
          marginBottom: '1rem',
        }}
      >
        <SectionTitle
          emoji="🩺"
          title="Saúde da Carteira & Diagnóstico Rápido"
          subtitle="Nota executiva (0–100) combinando diversificação, risco, FGC, vencimentos, aportes e renda FIRE"
        />

        <div
          data-testid="health-score-badge"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            background: 'var(--input-bg)',
            border: `1px solid ${scoreColor}`,
            borderRadius: '12px',
            padding: '0.6rem 1rem',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <div className="font-mono font-extrabold" style={{ fontSize: '1.75rem', lineHeight: 1, color: scoreColor }}>
              {health.score}
            </div>
            <div className="font-mono text-xs text-secondary">/ 100</div>
          </div>
          <div>
            <div className="flex-row items-center gap-xs">
              <strong className="font-mono text-sm" style={{ color: scoreColor }}>
                {health.grade}
              </strong>
              <InfoTooltip
                ariaLabel="Sobre a nota de saúde da carteira"
                text="Soma de 6 pilares objetivos: Diversificação/HHI (20 pts), Eficiência de Risco/Sharpe (20 pts), Segurança FGC (15 pts), Vencimentos 90 dias (15 pts), Disciplina de Aportes (15 pts) e Renda/Progresso FIRE (15 pts)."
              />
            </div>
            <div className="font-mono text-xs text-secondary">
              🟢 {health.okCount} · 🟡 {health.warnCount} · 🔴 {health.dangerCount}
            </div>
          </div>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.75rem',
        }}
      >
        {health.pillars.map(pillar => {
          const meta = STATUS_META[pillar.status];
          return (
            <button
              key={pillar.id}
              type="button"
              data-testid={`health-pillar-${pillar.id}`}
              onClick={() => onNavigateToSection(pillar.targetSectionId, pillar.targetTheme)}
              style={{
                textAlign: 'left',
                background: 'var(--input-bg)',
                border: `1px solid ${meta.border}`,
                borderRadius: '10px',
                padding: '0.75rem 0.9rem',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.3rem',
                color: 'var(--text-primary)',
              }}
            >
              <div className="flex-row justify-between items-center gap-xs w-full">
                <span className="text-xs font-mono font-bold" style={{ color: 'var(--text-primary)' }}>
                  {meta.icon} {pillar.label}
                </span>
                <span className="text-xs font-mono font-bold" style={{ color: meta.color }}>
                  {pillar.score}/{pillar.maxScore}
                </span>
              </div>
              <div className="text-xs font-mono" style={{ color: meta.color, fontWeight: 600 }}>
                {pillar.metricLabel}
              </div>
              <div className="text-xs text-secondary" style={{ lineHeight: 1.35 }}>
                {pillar.summary}
              </div>
              <div className="text-xs font-mono" style={{ color: 'var(--accent-color)', marginTop: '0.15rem' }}>
                Ir para seção →
              </div>
            </button>
          );
        })}
      </div>
    </AnalysisCard>
  );
}
