import React, { useEffect, useMemo, useState } from 'react';
import {
  AreaChart,
  Area,
  ReferenceLine,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { useThemeOptional } from '@/components/ThemeProvider';
import { formatMoney } from '../helpers';
import {
  AnalysisCard,
  InfoTooltip,
  ProgressBar,
  SectionTitle,
  StatPill,
} from './sharedComponents';
import {
  computeFireAnalysis,
  FIRE_SWR_PRESETS,
  FireTimelinePoint,
  formatFireDuration,
} from './fireAnalytics';

export interface FirePlanningSectionProps {
  currentTotalValue: number;
  forwardMonthlyIncome: number;
  forwardYieldPct: number;
  estimatedRealReturnPct: number;
  suggestedMonthlyContribution?: number;
  kpiCurrency: string;
}

const FIRE_STORAGE_KEY = 'stockpulse_fire_prefs';
const MONTHLY_GOAL_KEY = 'stockpulse_monthly_goal';

interface StoredFirePrefs {
  monthlyExpenses: number;
  monthlyContribution: number;
  swrAnnualPct: number;
  currentAge: number;
  targetRetirementAge: number;
  baristaMonthlyIncome: number;
  realReturnOverride: number | null;
}

const DEFAULT_PREFS: StoredFirePrefs = {
  monthlyExpenses: 5000,
  monthlyContribution: 1000,
  swrAnnualPct: 4.0,
  currentAge: 35,
  targetRetirementAge: 60,
  baristaMonthlyIncome: 1500,
  realReturnOverride: null,
};

function loadStoredFirePrefs(): StoredFirePrefs {
  try {
    const raw = localStorage.getItem(FIRE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ...DEFAULT_PREFS, ...parsed };
      }
    }
    const savedGoal = localStorage.getItem(MONTHLY_GOAL_KEY);
    if (savedGoal) {
      const parsedGoal = parseFloat(savedGoal);
      if (Number.isFinite(parsedGoal) && parsedGoal > 0) {
        return { ...DEFAULT_PREFS, monthlyExpenses: parsedGoal };
      }
    }
  } catch {
    return DEFAULT_PREFS;
  }
  return DEFAULT_PREFS;
}

function saveStoredFirePrefs(prefs: StoredFirePrefs): void {
  try {
    localStorage.setItem(FIRE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

const formatCompact = (val: number) =>
  Math.abs(val) >= 1_000_000
    ? `${(val / 1_000_000).toFixed(1)}M`
    : Math.abs(val) >= 1_000
      ? `${(val / 1_000).toFixed(0)}k`
      : `${val.toFixed(0)}`;

const VARIANT_COLORS: Record<string, string> = {
  lean: '#4ade80',
  regular: 'var(--accent-color)',
  fat: '#a78bfa',
  barista: '#fbbf24',
  coast: '#38bdf8',
};

export function FireTrajectoryTooltip({
  active,
  payload,
  currency,
}: {
  active?: boolean;
  payload?: Array<{ payload?: FireTimelinePoint }>;
  currency: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div
      style={{
        background: 'var(--panel-bg)',
        border: '1px solid var(--panel-border-strong)',
        padding: '0.75rem 1rem',
        borderRadius: '10px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
        fontFamily: 'var(--font-mono)',
      }}
    >
      <p style={{ margin: '0 0 0.35rem 0', fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.8rem' }}>
        {pt.label}
      </p>
      <p style={{ margin: '0.15rem 0', fontSize: '0.75rem', color: '#4ade80', fontVariantNumeric: 'tabular-nums' }}>
        Otimista: <strong>{formatMoney(pt.optimisticWealth, currency)}</strong>
      </p>
      <p style={{ margin: '0.15rem 0', fontSize: '0.75rem', color: 'var(--accent-color)', fontVariantNumeric: 'tabular-nums' }}>
        Base: <strong>{formatMoney(pt.baseWealth, currency)}</strong>
      </p>
      <p style={{ margin: '0.15rem 0', fontSize: '0.75rem', color: '#fbbf24', fontVariantNumeric: 'tabular-nums' }}>
        Conservador: <strong>{formatMoney(pt.conservativeWealth, currency)}</strong>
      </p>
    </div>
  );
}

export default function FirePlanningSection({
  currentTotalValue,
  forwardMonthlyIncome,
  forwardYieldPct,
  estimatedRealReturnPct,
  suggestedMonthlyContribution,
  kpiCurrency,
}: FirePlanningSectionProps) {
  const [prefs, setPrefs] = useState<StoredFirePrefs>(DEFAULT_PREFS);
  const [showGuide, setShowGuide] = useState(false);

  const themeContext = useThemeOptional();
  const isLight = themeContext?.theme === 'light';
  const strokeColor = isLight ? 'rgba(0, 0, 0, 0.5)' : 'rgba(255, 255, 255, 0.45)';
  const gridColor = isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.06)';
  const currency = kpiCurrency || 'BRL';

  useEffect(() => {
    setPrefs(loadStoredFirePrefs());
  }, []);

  const updatePref = <K extends keyof StoredFirePrefs>(key: K, value: StoredFirePrefs[K]) => {
    setPrefs(prev => {
      const next = { ...prev, [key]: value };
      saveStoredFirePrefs(next);
      return next;
    });
  };

  const effectiveRealReturn = prefs.realReturnOverride ?? estimatedRealReturnPct;

  const analysis = useMemo(
    () =>
      computeFireAnalysis({
        currentPortfolioValue: currentTotalValue,
        monthlyExpenses: prefs.monthlyExpenses,
        monthlyContribution: prefs.monthlyContribution,
        swrAnnualPct: prefs.swrAnnualPct,
        expectedRealReturnAnnualPct: effectiveRealReturn,
        currentAge: prefs.currentAge,
        targetRetirementAge: prefs.targetRetirementAge,
        baristaMonthlyIncome: prefs.baristaMonthlyIncome,
        forwardMonthlyPassiveIncome: forwardMonthlyIncome,
        portfolioYieldPct: forwardYieldPct,
      }),
    [currentTotalValue, prefs, effectiveRealReturn, forwardMonthlyIncome, forwardYieldPct]
  );

  const regularVariant = analysis.variants[1];

  const inputStyle: React.CSSProperties = {
    width: '100%',
    background: 'var(--panel-bg)',
    border: '1px solid var(--panel-border)',
    borderRadius: '6px',
    padding: '0.35rem 0.5rem',
    fontSize: '0.8rem',
    fontWeight: 700,
    color: 'var(--text-primary)',
    fontFamily: 'var(--font-mono)',
  };

  return (
    <AnalysisCard id="section-fire">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
        <SectionTitle
          emoji="🔥"
          title="Independência Financeira (FIRE)"
          subtitle="Progresso em poder de compra real (acima do IPCA) para Lean, Padrão, Fat, Barista e Coast FIRE"
        />
        <button
          type="button"
          aria-expanded={showGuide}
          onClick={() => setShowGuide(v => !v)}
          className="font-mono text-xs font-semibold"
          style={{
            padding: '0.35rem 0.7rem',
            borderRadius: '8px',
            border: `1px solid ${showGuide ? 'var(--accent-color)' : 'var(--panel-border)'}`,
            background: showGuide ? 'var(--accent-bg, rgba(255,107,0,0.12))' : 'var(--input-bg)',
            color: showGuide ? 'var(--accent-color)' : 'var(--text-secondary)',
            cursor: 'pointer',
          }}
        >
          {showGuide ? '📖 Ocultar Guia FIRE' : '📖 Guia FIRE'}
        </button>
      </div>

      {showGuide && (
        <div
          data-testid="fire-reading-guide"
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '12px',
            padding: '0.95rem 1.05rem',
            marginBottom: '1rem',
            fontSize: '0.76rem',
            color: 'var(--text-secondary)',
            lineHeight: 1.5,
            display: 'flex',
            flexDirection: 'column',
            gap: '0.6rem',
          }}
        >
          <div>
            <strong style={{ color: 'var(--text-primary)' }}>O que é o Movimento FIRE:</strong>{' '}
            <em>Financial Independence, Retire Early</em> — é o patrimônio necessário para sustentar seu custo de vida indefinidamente usando a fórmula{' '}
            <strong className="font-mono" style={{ color: 'var(--accent-color)' }}>Número FIRE = Custo de Vida Anual ÷ SWR</strong>, sempre em{' '}
            <strong>poder de compra real (acima do IPCA)</strong>.
          </div>
          <div>
            <strong style={{ color: 'var(--text-primary)' }}>SWR vs. Renda Passiva Pura:</strong>{' '}
            na <strong>SWR</strong>, você retira um percentual real anual do patrimônio total (combinando proventos e vendas graduais de cotas se necessário — ideal para carteiras com ações de crescimento ou ETFs de acumulação). Na <strong>Renda Passiva Pura</strong>, o foco é cobrir 100% das despesas apenas com dividendos e juros líquidos, sem vender cotas.
          </div>
          <div>
            <strong style={{ color: 'var(--text-primary)' }}>As 5 variações de FIRE:</strong>
            <ul style={{ margin: '0.3rem 0 0 1.1rem', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              <li><strong style={{ color: VARIANT_COLORS.lean }}>🌱 Lean FIRE:</strong> independência com orçamento enxuto (75% do custo de vida alvo).</li>
              <li><strong style={{ color: VARIANT_COLORS.regular }}>🔥 FIRE Padrão:</strong> cobre 100% do seu custo de vida mensal pela regra SWR.</li>
              <li><strong style={{ color: VARIANT_COLORS.fat }}>👑 Fat FIRE:</strong> independência com folga e conforto elevado (150% do custo de vida alvo).</li>
              <li><strong style={{ color: VARIANT_COLORS.barista }}>☕ Barista FIRE:</strong> a carteira cobre parte das despesas e o restante vem de uma renda complementar mais leve.</li>
              <li><strong style={{ color: VARIANT_COLORS.coast }}>🏄 Coast FIRE:</strong> já ter hoje capital suficiente para parar de aportar (R$ 0/mês) e deixar os juros compostos atingirem o FIRE Padrão na idade-alvo.</li>
            </ul>
          </div>
        </div>
      )}

      {/* Controles */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '0.75rem',
          background: 'var(--input-bg)',
          border: '1px solid var(--panel-border)',
          borderRadius: '12px',
          padding: '0.9rem 1rem',
          marginBottom: '1rem',
        }}
      >
        <div className="flex-col gap-xs">
          <label htmlFor="fire-expenses" className="text-xs font-mono text-secondary flex-row items-center gap-xs">
            <span>Custo de vida / mês</span>
            <InfoTooltip
              ariaLabel="Sobre custo de vida mensal"
              text="Gasto mensal desejado na independência financeira em valores de hoje (poder de compra real, acima da inflação)."
            />
          </label>
          <input
            id="fire-expenses"
            aria-label="Custo de vida mensal FIRE"
            type="number"
            min={0}
            step={100}
            value={prefs.monthlyExpenses}
            onChange={e => updatePref('monthlyExpenses', Math.max(0, parseFloat(e.target.value) || 0))}
            style={inputStyle}
          />
        </div>

        <div className="flex-col gap-xs">
          <label htmlFor="fire-contribution" className="text-xs font-mono text-secondary flex-row items-center justify-between gap-xs">
            <span className="flex-row items-center gap-xs">
              <span>Aporte real / mês</span>
              <InfoTooltip
                ariaLabel="Sobre aporte real mensal"
                text="Dinheiro novo investido do bolso por mês, sem somar dividendos ou juros da carteira (que já entram no retorno real)."
              />
            </span>
            {suggestedMonthlyContribution !== undefined &&
              suggestedMonthlyContribution > 1e-6 &&
              Math.abs(prefs.monthlyContribution - suggestedMonthlyContribution) > 1e-6 && (
                <button
                  type="button"
                  data-testid="fire-use-avg-contribution"
                  onClick={() => updatePref('monthlyContribution', Math.round(suggestedMonthlyContribution))}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    fontSize: '0.66rem',
                    color: 'var(--accent-color)',
                    cursor: 'pointer',
                    fontFamily: 'var(--font-mono)',
                    fontWeight: 700,
                  }}
                >
                  Usar média 12m
                </button>
              )}
          </label>
          <input
            id="fire-contribution"
            aria-label="Aporte mensal FIRE"
            type="number"
            min={0}
            step={100}
            value={prefs.monthlyContribution}
            onChange={e => updatePref('monthlyContribution', Math.max(0, parseFloat(e.target.value) || 0))}
            style={inputStyle}
          />
        </div>

        <div className="flex-col gap-xs">
          <label htmlFor="fire-real-return" className="text-xs font-mono text-secondary flex-row items-center justify-between gap-xs">
            <span className="flex-row items-center gap-xs">
              <span>Retorno real a.a. (%)</span>
              <InfoTooltip
                ariaLabel="Sobre retorno real anual"
                text="Rentabilidade líquida anual esperada acima do IPCA. Por padrão usa a estimativa ponderada da sua carteira."
              />
            </span>
            {prefs.realReturnOverride !== null && (
              <button
                type="button"
                onClick={() => updatePref('realReturnOverride', null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  fontSize: '0.66rem',
                  color: 'var(--accent-color)',
                  cursor: 'pointer',
                  fontFamily: 'var(--font-mono)',
                  fontWeight: 700,
                }}
              >
                Usar carteira
              </button>
            )}
          </label>
          <input
            id="fire-real-return"
            aria-label="Retorno real anual FIRE"
            type="number"
            min={1}
            max={15}
            step={0.1}
            value={effectiveRealReturn}
            onChange={e => updatePref('realReturnOverride', Math.max(1, Math.min(15, parseFloat(e.target.value) || 1)))}
            style={inputStyle}
          />
        </div>

        <div className="flex-col gap-xs">
          <label htmlFor="fire-barista" className="text-xs font-mono text-secondary flex-row items-center gap-xs">
            <span>Renda Barista / mês</span>
            <InfoTooltip
              ariaLabel="Sobre renda Barista"
              text="Renda mensal de um trabalho parcial ou flexível usada para reduzir o patrimônio necessário no Barista FIRE."
            />
          </label>
          <input
            id="fire-barista"
            aria-label="Renda complementar Barista"
            type="number"
            min={0}
            step={100}
            value={prefs.baristaMonthlyIncome}
            onChange={e => updatePref('baristaMonthlyIncome', Math.max(0, parseFloat(e.target.value) || 0))}
            style={inputStyle}
          />
        </div>

        <div className="flex-col gap-xs">
          <label htmlFor="fire-current-age" className="text-xs font-mono text-secondary flex-row items-center gap-xs">
            <span>Idade atual</span>
            <InfoTooltip
              ariaLabel="Sobre idade atual"
              text="Sua idade hoje, usada para calcular quantos anos restam de capitalização até o objetivo do Coast FIRE."
            />
          </label>
          <input
            id="fire-current-age"
            aria-label="Idade atual FIRE"
            type="number"
            min={18}
            max={90}
            value={prefs.currentAge}
            onChange={e => updatePref('currentAge', Math.max(18, Math.min(90, parseInt(e.target.value, 10) || 18)))}
            style={inputStyle}
          />
        </div>

        <div className="flex-col gap-xs">
          <label htmlFor="fire-target-age" className="text-xs font-mono text-secondary flex-row items-center gap-xs">
            <span>Idade-alvo (Coast)</span>
            <InfoTooltip
              ariaLabel="Sobre idade alvo Coast"
              text="Idade em que pretende usufruir da independência no Coast FIRE. Quanto maior o prazo, menor o capital exigido hoje."
            />
          </label>
          <input
            id="fire-target-age"
            aria-label="Idade alvo aposentadoria FIRE"
            type="number"
            min={18}
            max={100}
            value={prefs.targetRetirementAge}
            onChange={e => updatePref('targetRetirementAge', Math.max(18, Math.min(100, parseInt(e.target.value, 10) || 18)))}
            style={inputStyle}
          />
        </div>
      </div>

      {/* Seletor SWR */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
          <span className="font-mono text-xs text-secondary flex-row items-center gap-xs">
            <span>Taxa Segura de Retirada (SWR):</span>
            <InfoTooltip
              ariaLabel="Sobre Taxa Segura de Retirada"
              text="A regra clássica dos 4% (Trinity Study) equivale a 25× o custo anual nos EUA. No Brasil, juros reais maiores permitem testar 4,5%–5,0%, enquanto 3,5% é mais conservador."
            />
          </span>
          {FIRE_SWR_PRESETS.map(preset => {
            const active = Math.abs(prefs.swrAnnualPct - preset) < 1e-6;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => updatePref('swrAnnualPct', preset)}
                className="font-mono text-xs font-bold"
                style={{
                  padding: '0.28rem 0.6rem',
                  borderRadius: '6px',
                  border: `1px solid ${active ? 'var(--accent-color)' : 'var(--panel-border)'}`,
                  background: active ? 'var(--accent-gradient)' : 'var(--input-bg)',
                  color: active ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                {preset.toFixed(1)}%
              </button>
            );
          })}
        </div>
        <span className="font-mono text-xs text-secondary">
          Multiplicador: <strong>{(100 / Math.max(0.5, prefs.swrAnnualPct)).toFixed(1)}×</strong> custo anual
        </span>
      </div>

      {/* KPIs superiores */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
        <StatPill
          label="Progresso FIRE Padrão"
          value={`${regularVariant.progressPct.toFixed(1)}%`}
          color="var(--accent-color)"
          tooltip="Percentual do patrimônio necessário para cobrir 100% do custo de vida já acumulado hoje."
        />
        <StatPill
          label={`SWR Hoje (${prefs.swrAnnualPct.toFixed(1)}%)`}
          value={`${formatMoney(analysis.currentSwrMonthlyIncome, currency)}/mês`}
          color="var(--color-success)"
          tooltip={`Renda mensal sustentável pela regra SWR (${analysis.swrCoveragePct.toFixed(1)}% da sua meta).`}
        />
        <StatPill
          label="Renda Passiva Pura"
          value={`${formatMoney(forwardMonthlyIncome, currency)}/mês`}
          color="var(--color-info)"
          tooltip={
            analysis.passiveIncomeTargetWealth !== null
              ? `Cobre ${analysis.passiveCoveragePct.toFixed(1)}% sem vender cotas. Meta só com renda passiva: ${formatMoney(analysis.passiveIncomeTargetWealth, currency)}.`
              : `Cobre ${analysis.passiveCoveragePct.toFixed(1)}% da meta sem vender cotas.`
          }
        />
        <StatPill
          label="Prazo FIRE Padrão"
          value={formatFireDuration(regularVariant.baseMonths)}
          color={regularVariant.achieved ? 'var(--color-success)' : 'var(--color-warning)'}
          tooltip="Tempo estimado no cenário Base (retorno real constante) para atingir 100% do FIRE Padrão."
        />
      </div>

      {/* Cards das 5 variações FIRE */}
      <div
        data-testid="fire-variants-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '0.75rem',
          marginBottom: '1rem',
        }}
      >
        {analysis.variants.map(v => {
          const color = VARIANT_COLORS[v.key] || 'var(--accent-color)';
          return (
            <div
              key={v.key}
              data-testid={`fire-card-${v.key}`}
              style={{
                background: 'var(--input-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '12px',
                padding: '0.85rem 0.95rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.4rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                <span className="font-mono text-xs font-bold flex-row items-center gap-xs" style={{ color }}>
                  <span>{v.emoji} {v.label}</span>
                  <InfoTooltip ariaLabel={`Sobre ${v.label}`} text={v.tooltip} />
                </span>
                <span
                  className="font-mono"
                  style={{
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    color: v.achieved ? 'var(--color-success)' : 'var(--text-secondary)',
                  }}
                >
                  {v.achieved ? '✅ Atingido' : `${v.progressPct.toFixed(1)}%`}
                </span>
              </div>

              <div className="font-mono font-extrabold" style={{ fontSize: '1.05rem', color: 'var(--text-primary)' }}>
                {formatMoney(v.targetWealth, currency)}
              </div>
              <div className="font-mono text-xs text-secondary">{v.subtitle}</div>

              <ProgressBar
                value={v.progressPct}
                max={100}
                color={color}
                sublabel={v.achieved ? 'Meta concluída' : `Falta ${formatMoney(v.remainingWealth, currency)}`}
              />

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                <span>Base: <strong style={{ color: 'var(--text-primary)' }}>{formatFireDuration(v.baseMonths)}</strong></span>
                <span>{formatFireDuration(v.conservativeMonths)} / {formatFireDuration(v.optimisticMonths)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Gráfico de Trajetória Real */}
      <div
        data-testid="fire-trajectory-chart"
        style={{
          background: 'var(--input-bg)',
          border: '1px solid var(--panel-border)',
          borderRadius: '12px',
          padding: '0.9rem 1rem 0.5rem',
          marginBottom: '1rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem', flexWrap: 'wrap', gap: '0.4rem' }}>
          <span className="font-mono text-xs uppercase text-secondary font-bold flex-row items-center gap-xs">
            <span>Trajetória Patrimonial Real (Cenários Conservador, Base e Otimista)</span>
            <InfoTooltip
              ariaLabel="Sobre trajetória patrimonial real"
              text="As 3 curvas simulam o patrimônio em poder de compra de hoje usando retorno real Base, Conservador (−1,5% a.a.) e Otimista (+1,5% a.a.)."
            />
          </span>
          <span className="font-mono text-xs text-secondary">
            Linhas: Lean FIRE ({formatMoney(analysis.leanTargetWealth, currency)}) · FIRE Padrão ({formatMoney(analysis.regularTargetWealth, currency)})
          </span>
        </div>
        <ResponsiveContainer width="100%" height={260}>
          <AreaChart data={analysis.timeline} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis dataKey="label" stroke={strokeColor} fontSize={11} axisLine={false} tickLine={false} />
            <YAxis stroke={strokeColor} fontSize={11} axisLine={false} tickLine={false} tickFormatter={formatCompact} width={54} />
            <Tooltip content={<FireTrajectoryTooltip currency={currency} />} />
            <ReferenceLine y={analysis.leanTargetWealth} stroke="#4ade80" strokeDasharray="4 4" />
            <ReferenceLine y={analysis.regularTargetWealth} stroke="var(--accent-color)" strokeDasharray="6 4" />
            <Area type="monotone" dataKey="optimisticWealth" name="Otimista" stroke="#4ade80" fill="#4ade80" fillOpacity={0.07} strokeWidth={1.5} />
            <Area type="monotone" dataKey="baseWealth" name="Base" stroke="var(--accent-color)" fill="var(--accent-color)" fillOpacity={0.14} strokeWidth={2.2} />
            <Area type="monotone" dataKey="conservativeWealth" name="Conservador" stroke="#fbbf24" fill="#fbbf24" fillOpacity={0.06} strokeWidth={1.5} strokeDasharray="4 4" />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* Sensibilidade SWR & Aporte */}
      <div
        data-testid="fire-sensitivity-panel"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: '0.75rem',
        }}
      >
        <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.75rem 0.9rem' }}>
          <div className="font-mono text-xs font-bold text-secondary mb-xs flex-row items-center gap-xs" style={{ textTransform: 'uppercase' }}>
            <span>Sensibilidade por SWR</span>
            <InfoTooltip
              ariaLabel="Sobre sensibilidade por SWR"
              text="Mostra como taxas de retirada mais conservadoras (3,5%) ou mais flexíveis (5,0%) alteram o patrimônio-alvo e o prazo estimado."
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>
            {analysis.swrSensitivity.map(item => (
              <div key={item.swrPct} style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-secondary)' }}>SWR {item.swrPct.toFixed(1)}% ({formatMoney(item.targetWealth, currency)})</span>
                <strong style={{ color: 'var(--text-primary)' }}>{formatFireDuration(item.baseMonths)}</strong>
              </div>
            ))}
          </div>
        </div>

        <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.75rem 0.9rem' }}>
          <div className="font-mono text-xs font-bold text-secondary mb-xs flex-row items-center gap-xs" style={{ textTransform: 'uppercase' }}>
            <span>Impacto de Aumentar o Aporte</span>
            <InfoTooltip
              ariaLabel="Sobre impacto de aumentar o aporte"
              text="Simula quantos anos ou meses você antecipa o FIRE Padrão ao elevar o aporte mensal em +25% ou +50%."
            />
          </div>
          {analysis.contribSensitivity.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>
              {analysis.contribSensitivity.map(item => (
                <div key={item.label} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {item.label} ({formatMoney(item.monthlyContribution, currency)}/mês)
                  </span>
                  <strong style={{ color: 'var(--color-success)' }}>
                    {formatFireDuration(item.baseMonths)}
                    {item.monthsSaved !== null && item.monthsSaved > 0 ? ` (−${formatFireDuration(item.monthsSaved)})` : ''}
                  </strong>
                </div>
              ))}
            </div>
          ) : (
            <p className="font-mono text-xs text-secondary" style={{ margin: 0 }}>
              Informe um aporte mensal maior que zero para simular ganhos de prazo.
            </p>
          )}
        </div>
      </div>
    </AnalysisCard>
  );
}
