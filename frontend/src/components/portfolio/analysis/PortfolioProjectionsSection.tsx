import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { apiFetch } from '@/lib/api';
import { useThemeOptional } from '@/components/ThemeProvider';
import {
  Position,
  FixedIncomePosition,
  TreasuryPosition,
  CalculatedDividend,
  PerformancePoint,
  TreasuryPerfPoint,
} from '../types';
import { formatMoney, MacroRates, parseCurrency } from '../helpers';
import { SectionTitle, AnalysisCard, InfoTooltip } from './sharedComponents';
import { formatIsoDateBr } from './consolidatedPerformance';
import { computePortfolioProjections, ProjectionHorizon } from './projections';
import {
  BacktestContributionMode,
  BacktestPreset,
  buildHistoricalPortfolioSeries,
  resolvePresetCutoffIso,
  runHistoricalProjectionBacktest,
} from './projectionBacktest';
import ProjectionBacktestBanner from './ProjectionBacktestBanner';

export type AssumptionPresetMode = 'current' | 'avg5y' | 'avg10y' | 'custom';

export interface AssumptionMetric {
  value: number;
  has_data: boolean;
  source: string;
  sample_size: number;
}

export interface AssumptionWindow {
  years: number;
  start_date: string;
  end_date: string;
  cdi_annual: AssumptionMetric;
  ipca_annual: AssumptionMetric;
  rv_appreciation_real_annual: AssumptionMetric;
  rv_dy_annual: AssumptionMetric;
}

export interface ProjectionAssumptionsResponse {
  as_of_date: string;
  recommended: string;
  window_5y: AssumptionWindow;
  window_10y: AssumptionWindow;
}

export interface PortfolioProjectionsSectionProps {
  portfolioId?: string;
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  dividends: CalculatedDividend[];
  macroRates: MacroRates;
  kpiCurrency: string;
  rvPerf?: PerformancePoint[];
  fiPerf?: PerformancePoint[];
  tdPerf?: TreasuryPerfPoint[];
}

function formatMonthsDuration(months: number): string {
  if (months < 12) return `${months} ${months === 1 ? 'mês' : 'meses'}`;
  const years = Math.floor(months / 12);
  const remMonths = months % 12;
  const yearStr = `${years} ${years === 1 ? 'ano' : 'anos'}`;
  return remMonths > 0 ? `${yearStr} e ${remMonths}m` : yearStr;
}

function formatMilestoneDuration(months: number | null, alreadyLabel: string): string {
  if (months === null) return '> 20 anos';
  if (months === 1) return alreadyLabel;
  return `Em ${formatMonthsDuration(months)}`;
}

export default function PortfolioProjectionsSection({
  portfolioId,
  positions,
  fiPositions,
  treasuryPositions,
  dividends,
  macroRates,
  kpiCurrency,
  rvPerf,
  fiPerf,
  tdPerf,
}: PortfolioProjectionsSectionProps) {
  const themeContext = useThemeOptional();
  const isLight = themeContext?.theme === 'light';
  const strokeColor = isLight ? 'rgba(0, 0, 0, 0.5)' : 'rgba(255, 255, 255, 0.4)';
  const gridColor = isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.05)';
  const currency = kpiCurrency || 'BRL';

  const [horizon, setHorizon] = useState<ProjectionHorizon>('short');
  const [chartMetric, setChartMetric] = useState<'portfolio' | 'income'>('portfolio');
  const [showRealValues, setShowRealValues] = useState<boolean>(true);
  const [reinvestDividends, setReinvestDividends] = useState<boolean>(true);
  const [adjustContributionByInflation, setAdjustContributionByInflation] = useState<boolean>(true);
  const [showAssumptions, setShowAssumptions] = useState<boolean>(false);
  const [showGuide, setShowGuide] = useState<boolean>(false);

  const [monthlyContribution, setMonthlyContribution] = useState<number>(1000);
  const [contributionInput, setContributionInput] = useState<string>('1000');
  const [monthlyGoal, setMonthlyGoal] = useState<number>(0);

  const [cdiAnnual, setCdiAnnual] = useState<number>(macroRates.cdiAnnual);
  const [ipcaAnnual, setIpcaAnnual] = useState<number>(macroRates.ipcaAnnual);
  const [rvAppreciationRealAnnual, setRvAppreciationRealAnnual] = useState<number>(4.0);
  const [overrideRvDyAnnual, setOverrideRvDyAnnual] = useState<number | null>(null);
  const [assumptionPreset, setAssumptionPreset] = useState<AssumptionPresetMode>('current');
  const [assumptionsData, setAssumptionsData] = useState<ProjectionAssumptionsResponse | null>(null);
  const assumptionsCacheRef = useRef<Map<string, ProjectionAssumptionsResponse>>(new Map());
  const assumptionPresetRef = useRef<AssumptionPresetMode>('current');
  assumptionPresetRef.current = assumptionPreset;
  const [backtestPreset, setBacktestPreset] = useState<BacktestPreset>('LIVE');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [contributionMode, setContributionMode] = useState<BacktestContributionMode>('planned');

  useEffect(() => {
    try {
      const savedContrib = localStorage.getItem('stockpulse_monthly_contribution');
      if (savedContrib) {
        const parsed = parseFloat(savedContrib);
        if (!isNaN(parsed) && parsed >= 0) {
          setMonthlyContribution(parsed);
          setContributionInput(String(parsed));
        }
      }
      const savedGoal = localStorage.getItem('stockpulse_monthly_goal');
      if (savedGoal) {
        const parsedGoal = parseFloat(savedGoal);
        if (!isNaN(parsedGoal) && parsedGoal >= 0) {
          setMonthlyGoal(parsedGoal);
        }
      }
    } catch {}
  }, []);

  const applyHistoricalWindow = useCallback((win: AssumptionWindow) => {
    if (win.cdi_annual.has_data) setCdiAnnual(win.cdi_annual.value);
    if (win.ipca_annual.has_data) setIpcaAnnual(win.ipca_annual.value);
    if (win.rv_appreciation_real_annual.has_data) {
      setRvAppreciationRealAnnual(win.rv_appreciation_real_annual.value);
    }
    if (win.rv_dy_annual.has_data) {
      setOverrideRvDyAnnual(win.rv_dy_annual.value);
    }
  }, []);

  useEffect(() => {
    if (assumptionPreset !== 'current') return;
    setCdiAnnual(macroRates.cdiAnnual);
    setIpcaAnnual(macroRates.ipcaAnnual);
  }, [macroRates.cdiAnnual, macroRates.ipcaAnnual, assumptionPreset]);

  const handleContributionChange = (raw: string) => {
    setContributionInput(raw);
    const parsed = parseCurrency(raw);
    if (!isNaN(parsed) && parsed >= 0) {
      setMonthlyContribution(parsed);
      try {
        localStorage.setItem('stockpulse_monthly_contribution', String(parsed));
      } catch {}
    }
  };

  const assumptions = useMemo(
    () => ({
      monthlyContribution,
      adjustContributionByInflation,
      reinvestDividends,
      showRealValues,
      cdiAnnual,
      ipcaAnnual,
      rvAppreciationRealAnnual,
      overrideRvDyAnnual,
      monthlyGoal,
    }),
    [
      monthlyContribution,
      adjustContributionByInflation,
      reinvestDividends,
      showRealValues,
      cdiAnnual,
      ipcaAnnual,
      rvAppreciationRealAnnual,
      overrideRvDyAnnual,
      monthlyGoal,
    ]
  );

  const liveProjection = useMemo(() => {
    return computePortfolioProjections({
      positions,
      fiPositions,
      treasuryPositions,
      dividends,
      macroRates,
      assumptions,
    });
  }, [positions, fiPositions, treasuryPositions, dividends, macroRates, assumptions]);

  const liveNominalProjection = useMemo(() => {
    if (!assumptions.showRealValues) return liveProjection;
    return computePortfolioProjections({
      positions,
      fiPositions,
      treasuryPositions,
      dividends,
      macroRates,
      assumptions: { ...assumptions, showRealValues: false },
    });
  }, [liveProjection, positions, fiPositions, treasuryPositions, dividends, macroRates, assumptions]);

  const history = useMemo(
    () => buildHistoricalPortfolioSeries({ rvPerf, fiPerf, tdPerf }),
    [rvPerf, fiPerf, tdPerf]
  );

  const handleBacktestPresetChange = (nextPreset: BacktestPreset) => {
    setBacktestPreset(nextPreset);
    if (nextPreset === 'CUSTOM' && !customStartDate && history.length >= 2) {
      const fallbackCutoff = resolvePresetCutoffIso(history[history.length - 1].date, '3M');
      setCustomStartDate(fallbackCutoff < history[0].date ? history[0].date : fallbackCutoff);
    }
  };

  const backtestResult = useMemo(() => {
    if (backtestPreset === 'LIVE' || history.length < 2) return null;
    const latestIso = history[history.length - 1].date;
    const targetStartIso = resolvePresetCutoffIso(
      latestIso,
      backtestPreset,
      customStartDate || history[0].date
    );
    return runHistoricalProjectionBacktest({
      history,
      rvPerf,
      positions,
      fiPositions,
      treasuryPositions,
      dividends,
      fallbackMacroRates: macroRates,
      assumptions,
      targetStartIso,
      contributionMode,
      liveNominalProjection,
    });
  }, [
    backtestPreset,
    history,
    customStartDate,
    rvPerf,
    positions,
    fiPositions,
    treasuryPositions,
    dividends,
    macroRates,
    assumptions,
    contributionMode,
    liveNominalProjection,
  ]);

  const isBacktestActive = Boolean(backtestResult);
  const backtestAsOfIso = backtestResult ? backtestResult.summaryToToday.startDateIso : '';

  useEffect(() => {
    if (!portfolioId) return;
    const syncPresetFromData = (data: ProjectionAssumptionsResponse) => {
      setAssumptionsData(data);
      if (assumptionPresetRef.current === 'avg5y') applyHistoricalWindow(data.window_5y);
      else if (assumptionPresetRef.current === 'avg10y') applyHistoricalWindow(data.window_10y);
    };

    const cacheKey = `${portfolioId}:${backtestAsOfIso || 'LIVE'}`;
    const cached = assumptionsCacheRef.current.get(cacheKey);
    if (cached) {
      syncPresetFromData(cached);
      return;
    }

    let cancelled = false;
    const qs = backtestAsOfIso ? `?as_of=${encodeURIComponent(backtestAsOfIso)}` : '';
    (async () => {
      try {
        const res = await apiFetch(`/portfolios/${portfolioId}/projection-assumptions${qs}`);
        if (!res.ok) return;
        const data: ProjectionAssumptionsResponse = await res.json();
        if (cancelled || !data?.window_5y || !data?.window_10y) return;
        assumptionsCacheRef.current.set(cacheKey, data);
        syncPresetFromData(data);
      } catch {
        // Falha silenciosa: mantém premissas manuais atuais
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [portfolioId, backtestAsOfIso, applyHistoricalWindow]);

  const handleSelectAssumptionPreset = (mode: 'current' | 'avg5y' | 'avg10y') => {
    setAssumptionPreset(mode);
    if (mode === 'current') {
      setCdiAnnual(macroRates.cdiAnnual);
      setIpcaAnnual(macroRates.ipcaAnnual);
      setRvAppreciationRealAnnual(4.0);
      setOverrideRvDyAnnual(null);
      return;
    }
    if (!assumptionsData) return;
    applyHistoricalWindow(mode === 'avg5y' ? assumptionsData.window_5y : assumptionsData.window_10y);
  };

  const activeReferenceWindow = assumptionsData
    ? assumptionPreset === 'avg5y'
      ? assumptionsData.window_5y
      : assumptionsData.window_10y
    : null;
  const refYearsLabel = activeReferenceWindow ? `${activeReferenceWindow.years}a` : '10a';

  const hasHistoricalDivergence = useMemo(() => {
    if (!activeReferenceWindow || (assumptionPreset !== 'avg5y' && assumptionPreset !== 'avg10y')) {
      return false;
    }
    const basePairs: Array<[AssumptionMetric, number]> = [
      [activeReferenceWindow.cdi_annual, macroRates.cdiAnnual],
      [activeReferenceWindow.ipca_annual, macroRates.ipcaAnnual],
      [activeReferenceWindow.rv_appreciation_real_annual, 4.0],
      [activeReferenceWindow.rv_dy_annual, liveProjection.impliedRvDyAnnual],
    ];
    return basePairs.some(([metric, baseline]) => metric.has_data && Math.abs(metric.value - baseline) >= 2.0 - 1e-6);
  }, [
    activeReferenceWindow,
    assumptionPreset,
    macroRates.cdiAnnual,
    macroRates.ipcaAnnual,
    liveProjection.impliedRvDyAnnual,
  ]);

  const projection = backtestResult ? backtestResult.projection : liveProjection;
  const activeSnapshots = projection.horizons[horizon];
  const activeTimeline = backtestResult
    ? horizon === 'short'
      ? backtestResult.timelineShort
      : horizon === 'medium'
        ? backtestResult.timelineMedium
        : backtestResult.timelineLong
    : horizon === 'short'
      ? projection.timelineShort
      : horizon === 'medium'
        ? projection.timelineMedium
        : projection.timelineLong;

  const ProjectionTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload || payload.length === 0) return null;
    return (
      <div
        style={{
          background: 'var(--panel-bg)',
          border: '1px solid var(--panel-border-strong)',
          padding: '0.75rem 1rem',
          fontFamily: 'var(--font-mono)',
        }}
      >
        <p style={{ margin: '0 0 0.4rem 0', fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.8rem' }}>
          Horizonte: {label}
        </p>
        {payload.map((entry: any, i: number) => (
          <p
            key={i}
            style={{
              margin: '0.2rem 0',
              fontSize: '0.76rem',
              color: entry.color,
              display: 'flex',
              justifyContent: 'space-between',
              gap: '1.25rem',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>{entry.name}:</span>
            <span style={{ fontWeight: 700 }}>{formatMoney(Number(entry.value) || 0, currency)}</span>
          </p>
        ))}
      </div>
    );
  };

  return (
    <AnalysisCard id="section-projections">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
        <SectionTitle
          emoji="🔮"
          title="Estimativas da Carteira (Curto, Médio e Longo Prazo)"
          subtitle={
            isBacktestActive
              ? 'Simulação retroativa nominal comparando a trajetória estimada a partir da data base com o patrimônio realizado'
              : showRealValues
                ? 'Projeção consolidada de montante, proventos e rentabilidade em poder de compra atual (descontando IPCA)'
                : 'Projeção consolidada nominal de montante, proventos e rentabilidade (RV + Renda Fixa + Tesouro)'
          }
        />

        <div className="flex-row gap-xs flex-wrap items-center">
          <button
            type="button"
            disabled={isBacktestActive}
            onClick={() => setShowRealValues(v => !v)}
            title={
              isBacktestActive
                ? 'Comparações históricas utilizam valores nominais para bater diretamente com o saldo real da carteira'
                : undefined
            }
            style={{
              background: !isBacktestActive && showRealValues ? 'var(--accent-bg)' : 'var(--input-bg)',
              border: `1px solid ${!isBacktestActive && showRealValues ? 'var(--accent-color)' : 'var(--panel-border)'}`,
              borderRadius: '6px',
              padding: '0.35rem 0.7rem',
              fontSize: '0.72rem',
              fontWeight: 600,
              fontFamily: 'var(--font-mono)',
              color: !isBacktestActive && showRealValues ? 'var(--accent-color)' : 'var(--text-secondary)',
              cursor: isBacktestActive ? 'not-allowed' : 'pointer',
              opacity: isBacktestActive ? 0.75 : 1,
            }}
          >
            {isBacktestActive
              ? '💵 Base Nominal (Comparação)'
              : showRealValues
                ? '🛡️ Poder de Compra (Real)'
                : '💵 Valores Nominais'}
          </button>

          <button
            type="button"
            onClick={() => setReinvestDividends(v => !v)}
            style={{
              background: reinvestDividends ? 'var(--color-success-bg)' : 'var(--input-bg)',
              border: `1px solid ${reinvestDividends ? 'var(--color-success)' : 'var(--panel-border)'}`,
              borderRadius: '6px',
              padding: '0.35rem 0.7rem',
              fontSize: '0.72rem',
              fontWeight: 600,
              fontFamily: 'var(--font-mono)',
              color: reinvestDividends ? 'var(--color-success)' : 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            {reinvestDividends ? '♻️ Reinvestir Proventos: ON' : '♻️ Reinvestir Proventos: OFF'}
          </button>

          <button
            type="button"
            onClick={() => setShowAssumptions(v => !v)}
            style={{
              background: showAssumptions ? 'var(--accent-bg)' : 'var(--input-bg)',
              border: '1px solid var(--panel-border)',
              borderRadius: '6px',
              padding: '0.35rem 0.7rem',
              fontSize: '0.72rem',
              fontWeight: 600,
              fontFamily: 'var(--font-mono)',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            ⚙️ Premissas
          </button>

          <button
            type="button"
            aria-expanded={showGuide}
            onClick={() => setShowGuide(v => !v)}
            style={{
              background: showGuide ? 'var(--accent-bg)' : 'var(--input-bg)',
              border: `1px solid ${showGuide ? 'var(--accent-color)' : 'var(--panel-border)'}`,
              borderRadius: '6px',
              padding: '0.35rem 0.7rem',
              fontSize: '0.72rem',
              fontWeight: 600,
              fontFamily: 'var(--font-mono)',
              color: showGuide ? 'var(--accent-color)' : 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            ❓ Como ler
          </button>
        </div>
      </div>

      {/* Controles de Data Base / Backtest Histórico */}
      {history.length >= 2 && (
        <ProjectionBacktestBanner
          preset={backtestPreset}
          onPresetChange={handleBacktestPresetChange}
          customDate={customStartDate}
          onCustomDateChange={setCustomStartDate}
          minDate={history[0].date}
          maxDate={history[history.length - 1].date}
          contributionMode={contributionMode}
          onContributionModeChange={setContributionMode}
          summary={backtestResult?.summaryToToday ?? null}
          currency={currency}
        />
      )}

      {/* Controles de Horizonte & Aporte */}
      <div
        className="flex-row justify-between items-center flex-wrap gap-md"
        style={{
          background: 'var(--input-bg)',
          padding: '0.75rem 1rem',
          borderRadius: '10px',
          border: '1px solid var(--panel-border)',
          marginBottom: '1rem',
        }}
      >
        <div className="flex-row gap-xs flex-wrap" role="tablist" aria-label="Horizonte de projeção">
          {([
            { id: 'short', label: 'Curto Prazo (3m · 6m · 12m)' },
            { id: 'medium', label: 'Médio Prazo (2a · 3a · 5a)' },
            { id: 'long', label: 'Longo Prazo (10a · 15a · 20a)' },
          ] as const).map(tab => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={horizon === tab.id}
              onClick={() => setHorizon(tab.id)}
              className="font-mono text-xs font-bold"
              style={{
                padding: '0.4rem 0.75rem',
                borderRadius: '6px',
                border: 'none',
                cursor: 'pointer',
                background: horizon === tab.id ? 'var(--accent-gradient)' : 'transparent',
                color: horizon === tab.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-row items-center gap-sm font-mono">
          <label htmlFor="projection-monthly-contrib" className="text-xs text-secondary flex-row items-center gap-xs">
            <span>Aporte Mensal:</span>
            {isBacktestActive && contributionMode === 'actual' && (
              <InfoTooltip
                ariaLabel="Explicação Aporte Mensal em Aportes Reais"
                text="No modo Aportes Reais, os meses já decorridos usam os aportes efetivos do histórico. O valor informado aqui se aplica apenas aos meses futuros após hoje."
              />
            )}
          </label>
          <input
            id="projection-monthly-contrib"
            type="text"
            value={contributionInput}
            onChange={(e) => handleContributionChange(e.target.value)}
            style={{
              width: '105px',
              background: 'var(--panel-bg)',
              border: '1px solid var(--panel-border)',
              borderRadius: '6px',
              padding: '0.3rem 0.5rem',
              fontSize: '0.82rem',
              fontWeight: 700,
              color: 'var(--accent-color)',
              textAlign: 'right',
            }}
          />
        </div>
      </div>

      {/* Painel de Premissas Editáveis */}
      {showAssumptions && (
        <div
          style={{
            padding: '1rem',
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '10px',
            marginBottom: '1rem',
          }}
        >
          <div className="flex-row items-center justify-between flex-wrap gap-sm mb-sm">
            <span className="text-xs font-mono text-secondary">Preenchimento automático:</span>
            <div className="flex-row items-center flex-wrap gap-xs">
              <button
                type="button"
                onClick={() => handleSelectAssumptionPreset('current')}
                className={assumptionPreset === 'current' ? 'tab-btn active' : 'tab-btn'}
                style={{ fontSize: '0.72rem', padding: '0.22rem 0.6rem' }}
              >
                Atual
              </button>
              {assumptionsData && (
                <>
                  <button
                    type="button"
                    onClick={() => handleSelectAssumptionPreset('avg5y')}
                    className={assumptionPreset === 'avg5y' ? 'tab-btn active' : 'tab-btn'}
                    style={{ fontSize: '0.72rem', padding: '0.22rem 0.6rem' }}
                  >
                    Média 5a
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAssumptionPreset('avg10y')}
                    className={assumptionPreset === 'avg10y' ? 'tab-btn active' : 'tab-btn'}
                    style={{ fontSize: '0.72rem', padding: '0.22rem 0.6rem' }}
                  >
                    Média 10a (Rec.)
                  </button>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.75rem' }}>
            <div className="flex-col gap-xs">
              <div className="flex-row items-center gap-xs">
                <label htmlFor="assump-cdi" className="text-xs text-secondary font-mono">CDI Base (% a.a.)</label>
                <InfoTooltip
                  ariaLabel="Ajuda: taxa CDI"
                  text="Taxa anual usada para projetar títulos pós-fixados atrelados ao CDI."
                />
              </div>
              <input
                id="assump-cdi"
                type="number"
                step="0.25"
                min="0"
                max="40"
                value={cdiAnnual}
                onChange={(e) => {
                  setCdiAnnual(Math.max(0, parseFloat(e.target.value) || 0));
                  setAssumptionPreset('custom');
                }}
                className="input font-mono text-xs"
              />
              {activeReferenceWindow?.cdi_annual.has_data && (
                <span className="text-xs text-muted font-mono">
                  Ref. {refYearsLabel}: {activeReferenceWindow.cdi_annual.value.toFixed(2)}% · {activeReferenceWindow.cdi_annual.source}
                </span>
              )}
            </div>
            <div className="flex-col gap-xs">
              <div className="flex-row items-center gap-xs">
                <label htmlFor="assump-ipca" className="text-xs text-secondary font-mono">IPCA Projetado (% a.a.)</label>
                <InfoTooltip
                  ariaLabel="Ajuda: inflação anual"
                  text="Inflação anual usada em títulos IPCA+, correção anual do aporte e desconto para Poder de Compra (Real)."
                />
              </div>
              <input
                id="assump-ipca"
                type="number"
                step="0.25"
                min="0"
                max="30"
                value={ipcaAnnual}
                onChange={(e) => {
                  setIpcaAnnual(Math.max(0, parseFloat(e.target.value) || 0));
                  setAssumptionPreset('custom');
                }}
                className="input font-mono text-xs"
              />
              {activeReferenceWindow?.ipca_annual.has_data && (
                <span className="text-xs text-muted font-mono">
                  Ref. {refYearsLabel}: {activeReferenceWindow.ipca_annual.value.toFixed(2)}% · {activeReferenceWindow.ipca_annual.source}
                </span>
              )}
            </div>
            <div className="flex-col gap-xs">
              <div className="flex-row items-center gap-xs">
                <label htmlFor="assump-rv-app" className="text-xs text-secondary font-mono">Valorização Real RV (% a.a.)</label>
                <InfoTooltip
                  ariaLabel="Ajuda: ganho real em renda variável"
                  text="Crescimento anual estimado no preço das ações/cotas acima da inflação (IPCA), sem contar dividendos."
                />
              </div>
              <input
                id="assump-rv-app"
                type="number"
                step="0.5"
                min="-10"
                max="25"
                value={rvAppreciationRealAnnual}
                onChange={(e) => {
                  setRvAppreciationRealAnnual(parseFloat(e.target.value) || 0);
                  setAssumptionPreset('custom');
                }}
                className="input font-mono text-xs"
              />
              {activeReferenceWindow?.rv_appreciation_real_annual.has_data && (
                <span className="text-xs text-muted font-mono">
                  Ref. {refYearsLabel}: {activeReferenceWindow.rv_appreciation_real_annual.value.toFixed(2)}% · {activeReferenceWindow.rv_appreciation_real_annual.source}
                </span>
              )}
            </div>
            <div className="flex-col gap-xs">
              <div className="flex-row items-center gap-xs">
                <label htmlFor="assump-rv-dy" className="text-xs text-secondary font-mono">DY RV (% a.a.)</label>
                <InfoTooltip
                  ariaLabel="Ajuda: dividend yield anual"
                  text="Dividend Yield anual médio aplicado sobre o saldo de Renda Variável para estimar os proventos mensais (DY ÷ 12)."
                />
              </div>
              <input
                id="assump-rv-dy"
                type="number"
                step="0.5"
                min="0"
                max="30"
                value={overrideRvDyAnnual ?? projection.impliedRvDyAnnual}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setOverrideRvDyAnnual(isNaN(val) ? null : Math.max(0, val));
                  setAssumptionPreset('custom');
                }}
                className="input font-mono text-xs"
              />
              {activeReferenceWindow?.rv_dy_annual.has_data && (
                <span className="text-xs text-muted font-mono">
                  Ref. {refYearsLabel}: {activeReferenceWindow.rv_dy_annual.value.toFixed(2)}% · {activeReferenceWindow.rv_dy_annual.source}
                </span>
              )}
            </div>
          </div>

          {horizon === 'short' && (assumptionPreset === 'avg5y' || assumptionPreset === 'avg10y') && (
            <p className="text-xs text-muted mt-sm" style={{ marginBottom: 0 }}>
              Dica: para curto prazo (3m–12m), taxas atuais costumam refletir melhor os contratos vigentes.
            </p>
          )}

          {hasHistoricalDivergence && (
            <p className="text-xs mt-sm" style={{ color: '#f59e0b', marginBottom: 0 }}>
              Atenção: a média histórica selecionada diverge em pelo menos 2 p.p. das taxas atuais da carteira.
            </p>
          )}

          <label className="flex-row items-center gap-xs text-xs text-secondary mt-sm" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={adjustContributionByInflation}
              onChange={(e) => setAdjustContributionByInflation(e.target.checked)}
            />
            Corrigir aporte mensal pela inflação (IPCA) anualmente
          </label>
        </div>
      )}

      {/* Guia Recolhível: Como ler estas estimativas */}
      {showGuide && (
        <div
          data-testid="projections-guide-panel"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.75rem',
            padding: '1rem',
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '10px',
            marginBottom: '1rem',
          }}
        >
          <div className="flex-col gap-xs">
            <strong className="text-xs font-mono" style={{ color: 'var(--text-primary)' }}>
              📊 3 Cenários (Cons. · Base · Otim.)
            </strong>
            <p className="text-xs text-secondary" style={{ margin: 0, lineHeight: 1.45 }}>
              O cenário <strong>Base</strong> aplica suas premissas atuais; o <strong>Conservador (Cons.)</strong> reduz
              DY e RF líquida em 15% e valorização de RV em 2,5 p.p.; o <strong>Otimista (Otim.)</strong> soma +15% no DY,
              +12% na RF e +2,5 p.p. na RV. Por esse corte inicial, o Conservador pode mostrar renda menor que a atual no curto prazo.
            </p>
          </div>
          <div className="flex-col gap-xs">
            <strong className="text-xs font-mono" style={{ color: 'var(--text-primary)' }}>
              💰 Renda Total vs. Só Proventos de RV
            </strong>
            <p className="text-xs text-secondary" style={{ margin: 0, lineHeight: 1.45 }}>
              <strong>Renda Total (RV + RF)</strong> soma dividendos mensais de RV e juros líquidos mensais de Renda Fixa/Tesouro
              (já descontando IR estimado), enquanto <strong>Só Proventos de RV</strong> mostra apenas o fluxo pago em caixa pela Renda Variável.
            </p>
          </div>
          <div className="flex-col gap-xs">
            <strong className="text-xs font-mono" style={{ color: 'var(--text-primary)' }}>
              🛡️ Poder de Compra (Real) vs. 💵 Nominal
            </strong>
            <p className="text-xs text-secondary" style={{ margin: 0, lineHeight: 1.45 }}>
              O modo <strong>Real</strong> desconta o IPCA acumulado mês a mês para exibir o poder de compra equivalente ao dinheiro de hoje
              (se a carteira crescer menos que a inflação ou sem reinvestir, a renda real cai). <strong>Valores Nominais</strong> projeta o valor bruto futuro.
            </p>
          </div>
          <div className="flex-col gap-xs">
            <strong className="text-xs font-mono" style={{ color: 'var(--text-primary)' }}>
              ♻️ Reinvestimento & Marcos (até 20 anos)
            </strong>
            <p className="text-xs text-secondary" style={{ margin: 0, lineHeight: 1.45 }}>
              Com <strong>Reinvestir Proventos: ON</strong>, os dividendos de RV são reaplicados todo mês gerando juros compostos.
              Os marcos no rodapé estimam quando o cenário Base atinge <em>Renda ≥ Aporte</em>, sua <em>Meta Mensal</em> e o próximo patamar patrimonial.
            </p>
          </div>
          <div className="flex-col gap-xs">
            <strong className="text-xs font-mono" style={{ color: 'var(--text-primary)' }}>
              🕰️ Data Base (Backtest) & Comparativos
            </strong>
            <p className="text-xs text-secondary" style={{ margin: 0, lineHeight: 1.45 }}>
              Ao selecionar uma Data Base passada, a simulação roda em <strong>base nominal</strong> a partir do saldo histórico
              (reconstruindo RV pelo DY anterior e RF/Tesouro proporcionalmente). Em prazos encerrados comparamos patrimônio e
              <strong> proventos RV em caixa</strong> (juros de RF ficam embutidos no patrimônio); nos prazos em andamento,
              comparamos contra a <strong>projeção atual (Hoje, Nominal)</strong> para a mesma data-alvo.
            </p>
          </div>
        </div>
      )}

      {/* 3 Cards de Estimativa do Horizonte Selecionado */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.9rem', marginBottom: '1.25rem' }}>
        {activeSnapshots.map(snap => {
          const comp = backtestResult?.snapshotComparisons[snap.months];
          return (
            <div
              key={snap.months}
              style={{
                background: 'var(--input-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '12px',
                padding: '1rem 1.15rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem',
              }}
            >
              <div className="flex-row justify-between items-center">
                <span className="font-mono text-xs font-bold text-accent" style={{ textTransform: 'uppercase' }}>
                  Em {snap.label}{comp ? ` (${formatIsoDateBr(comp.targetDateIso)})` : ''}
                </span>
                <span
                  className={`font-mono text-xs font-bold ${snap.totalReturnPct >= 0 ? 'text-success' : 'text-danger'}`}
                >
                  {snap.totalReturnPct >= 0 ? '+' : ''}{snap.totalReturnPct.toFixed(1)}% ({snap.annualizedReturnPct.toFixed(1)}% a.a.)
                </span>
              </div>

              <div>
                <div className="text-xs text-secondary flex-row items-center gap-xs">
                  <span>Montante Projetado (Base)</span>
                  <InfoTooltip
                    ariaLabel="Explicação Montante Projetado"
                    text={
                      isBacktestActive
                        ? `Patrimônio nominal estimado (RV + Renda Fixa + Tesouro) na data-alvo no cenário Base, partindo do saldo na Data Base (${formatIsoDateBr(backtestAsOfIso)}) e somando aportes, valorização e reinvestimentos. Abaixo são exibidos os extremos Conservador (Cons.) e Otimista (Otim.).`
                        : 'Patrimônio total estimado (RV + Renda Fixa + Tesouro) ao final do prazo no cenário Base, somando saldo atual, aportes, valorização e reinvestimentos. Abaixo são exibidos os extremos Conservador (Cons.) e Otimista (Otim.).'
                    }
                  />
                </div>
                <div className="text-xl font-extrabold font-mono" style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(snap.projectedPortfolio, currency)}
                </div>
                <div className="flex-row justify-between text-xs font-mono mt-xs" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span style={{ color: '#fbbf24' }}>
                    Cons.: {formatMoney(snap.conservativePortfolio, currency)}
                  </span>
                  <span style={{ color: '#4ade80' }}>
                    Otim.: {formatMoney(snap.optimisticPortfolio, currency)}
                  </span>
                </div>
              </div>

              <div style={{ borderTop: '1px dashed var(--panel-border)', paddingTop: '0.45rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <div className="flex-row justify-between text-xs font-mono">
                  <span className="text-secondary flex-row items-center gap-xs">
                    <span>Renda Total (RV + RF):</span>
                    <InfoTooltip
                      ariaLabel="Explicação Renda Total"
                      text={
                        isBacktestActive
                          ? `Renda passiva mensal nominal estimada na data-alvo a partir da Data Base (${formatIsoDateBr(backtestAsOfIso)}) no cenário Base, somando proventos de Renda Variável e juros mensais líquidos de Renda Fixa/Tesouro (após IR estimado).`
                          : 'Renda passiva mensal estimada ao fim do prazo no cenário Base, somando proventos de Renda Variável e juros mensais líquidos de Renda Fixa/Tesouro (após IR estimado e descontando o IPCA se o modo Real estiver ativo).'
                      }
                    />
                  </span>
                  <strong className="text-success">{formatMoney(snap.projectedMonthlyPassiveIncome, currency)}/mês</strong>
                </div>
                <div className="flex-row justify-between text-xs font-mono">
                  <span className="text-secondary flex-row items-center gap-xs">
                    <span>Faixa (Cons. – Otim.):</span>
                    <InfoTooltip
                      ariaLabel="Explicação Faixa Conservador a Otimista"
                      text={
                        isBacktestActive
                          ? 'Intervalo nominal da renda mensal total entre o cenário Conservador (−15% em DY/juros e −2,5 p.p. na valorização RV) e o Otimista (+15% em DY, +12% na RF e +2,5 p.p. na RV) a partir da Data Base.'
                          : 'Intervalo da renda mensal total entre o cenário Conservador (−15% em DY/juros e −2,5 p.p. na valorização RV) e o Otimista (+15% em DY, +12% na RF e +2,5 p.p. na RV). No Conservador ou em Poder de Compra (Real), pode ficar abaixo da renda atual.'
                      }
                    />
                  </span>
                  <span className="text-secondary">
                    {formatMoney(snap.conservativeMonthlyPassiveIncome, currency)} – {formatMoney(snap.optimisticMonthlyPassiveIncome, currency)}
                  </span>
                </div>
                <div className="flex-row justify-between text-xs font-mono">
                  <span className="text-secondary flex-row items-center gap-xs">
                    <span>Só Proventos de RV:</span>
                    <InfoTooltip
                      ariaLabel="Explicação Só Proventos de RV"
                      text={
                        isBacktestActive
                          ? 'Parcela nominal da Renda Total mensal vinda exclusivamente de dividendos, JCP e rendimentos de Renda Variável na data-alvo no cenário Base, comparável à Média RV real nos prazos encerrados.'
                          : 'Parcela da Renda Total mensal vinda exclusivamente de dividendos, JCP e rendimentos de Renda Variável (ações, FIIs, ETFs, BDRs e exterior) no cenário Base, sem contar juros de Renda Fixa.'
                      }
                    />
                  </span>
                  <span style={{ color: 'var(--text-primary)' }}>{formatMoney(snap.projectedMonthlyDividends, currency)}/mês</span>
                </div>
                <div className="flex-row justify-between text-xs font-mono">
                  <span className="text-secondary flex-row items-center gap-xs">
                    <span>Renda Acum. no Prazo:</span>
                    <InfoTooltip
                      ariaLabel="Explicação Renda Acumulada no Prazo"
                      text={
                        isBacktestActive
                          ? `Soma nominal acumulada de todos os proventos de RV e juros líquidos de Renda Fixa gerados mês a mês da Data Base (${formatIsoDateBr(backtestAsOfIso)}) até a data-alvo no cenário Base.`
                          : 'Soma acumulada de todos os proventos de RV e juros líquidos de Renda Fixa gerados mês a mês desde hoje até o final deste prazo no cenário Base.'
                      }
                    />
                  </span>
                  <span style={{ color: 'var(--text-primary)' }}>{formatMoney(snap.cumulativeIncomeInPeriod, currency)}</span>
                </div>
              </div>

              {comp && (
                <div
                  data-testid={`snapshot-comparison-${snap.months}`}
                  style={{
                    borderTop: '1px solid var(--panel-border)',
                    paddingTop: '0.45rem',
                    marginTop: '0.1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.2rem',
                  }}
                >
                  {comp.isElapsed && comp.actualPortfolio !== null ? (
                    <>
                      <div className="flex-row justify-between items-center text-xs font-mono">
                        <span className="text-secondary flex-row items-center gap-xs">
                          <span>Realizado na data:</span>
                          <InfoTooltip
                            ariaLabel="Explicação Realizado na data"
                            text="Patrimônio histórico real registrado na data-alvo (ou no pregão imediatamente anterior)."
                          />
                        </span>
                        <strong style={{ color: '#38bdf8' }}>{formatMoney(comp.actualPortfolio, currency)}</strong>
                      </div>
                      <div className="flex-row justify-between items-center text-xs font-mono">
                        <span className="text-secondary flex-row items-center gap-xs">
                          <span>Desvio vs. est.:</span>
                          <InfoTooltip
                            ariaLabel="Explicação Desvio vs. estimado"
                            text="Diferença entre o patrimônio realizado e o Montante Projetado (Base), junto da posição frente ao cone Conservador–Otimista."
                          />
                        </span>
                        <span className={`font-bold ${comp.diffMoney! >= -1e-6 ? 'text-success' : 'text-danger'}`}>
                          {comp.diffMoney! >= -1e-6 ? '+' : ''}{formatMoney(comp.diffMoney!, currency)} ({comp.diffPct! >= -1e-6 ? '+' : ''}{comp.diffPct!.toFixed(1)}%)
                          {' · '}
                          {comp.withinScenarioCone
                            ? '🎯 Na faixa'
                            : comp.diffMoney! > 1e-6
                              ? '🟢 Acima'
                              : '🟡 Abaixo'}
                        </span>
                      </div>
                      <div className="flex-row justify-between items-center text-xs font-mono">
                        <span className="text-secondary flex-row items-center gap-xs">
                          <span>Proventos reais (RV):</span>
                          <InfoTooltip
                            ariaLabel="Explicação Proventos reais no prazo"
                            text="Total de dividendos/JCP/rendimentos pagos em caixa no prazo. Compara apenas com a parcela RV estimada (não inclui juros de Renda Fixa, que já aparecem no patrimônio realizado)."
                          />
                        </span>
                        <span style={{ color: 'var(--text-primary)' }}>{formatMoney(comp.actualDividendsInPeriod!, currency)}</span>
                      </div>
                      <div className="flex-row justify-between items-center text-xs font-mono text-secondary">
                        <span>vs. Est. RV:</span>
                        <span>
                          {formatMoney(comp.projectedRvDividendsInPeriod, currency)}
                          {comp.dividendsDiffPct !== null
                            ? ` (${comp.dividendsDiffPct >= -1e-6 ? '+' : ''}${comp.dividendsDiffPct.toFixed(1)}%)`
                            : ''}
                        </span>
                      </div>
                      <div className="flex-row justify-between items-center text-xs font-mono text-secondary">
                        <span>Média RV real:</span>
                        <span>{formatMoney(comp.actualMonthlyDividendsAvg!, currency)}/mês</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex-row items-center gap-xs text-xs font-mono text-secondary">
                        <span>⏳ Em andamento (alvo em {formatIsoDateBr(comp.targetDateIso)})</span>
                        <InfoTooltip
                          ariaLabel="Explicação Prazo em andamento"
                          text="Esta data-alvo ainda não chegou. Abaixo comparamos o previsto a partir da Data Base com o que a projeção feita Hoje (em base nominal) estima para a mesma data-alvo."
                        />
                      </div>
                      {comp.liveRefPortfolio !== null && (
                        <>
                          <div className="flex-row justify-between items-center text-xs font-mono">
                            <span className="text-secondary">Hoje (Nom.) p/ data:</span>
                            <span>
                              <strong style={{ color: 'var(--text-primary)' }}>
                                {formatMoney(comp.liveRefPortfolio, currency)}
                              </strong>
                              {comp.liveRefPortfolioDiffPct !== null && (
                                <span
                                  className={`font-bold ${
                                    comp.liveRefPortfolioDiffPct >= -1e-6 ? 'text-success' : 'text-danger'
                                  }`}
                                >
                                  {' '}({comp.liveRefPortfolioDiffPct >= -1e-6 ? '+' : ''}
                                  {comp.liveRefPortfolioDiffPct.toFixed(1)}%)
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="flex-row justify-between items-center text-xs font-mono">
                            <span className="text-secondary">Renda Hoje p/ data:</span>
                            <span>
                              <span style={{ color: 'var(--text-primary)' }}>
                                {formatMoney(comp.liveRefMonthlyIncome!, currency)}/mês
                              </span>
                              {comp.liveRefMonthlyIncomeDiffPct !== null && (
                                <span
                                  className={`font-bold ${
                                    comp.liveRefMonthlyIncomeDiffPct >= -1e-6 ? 'text-success' : 'text-danger'
                                  }`}
                                >
                                  {' '}({comp.liveRefMonthlyIncomeDiffPct >= -1e-6 ? '+' : ''}
                                  {comp.liveRefMonthlyIncomeDiffPct.toFixed(1)}%)
                                </span>
                              )}
                            </span>
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Gráfico de Evolução / Cenários */}
      <div className="flex-row justify-between items-center flex-wrap gap-sm mb-sm">
        <span className="text-xs font-mono uppercase text-secondary flex-row items-center gap-xs">
          <span>Projeção de 3 Cenários (Conservador, Base e Otimista)</span>
          {isBacktestActive && (
            <InfoTooltip
              ariaLabel="Explicação Gráfico no Backtest"
              text={
                chartMetric === 'portfolio'
                  ? 'A linha azul mostra o Patrimônio Realizado da Data Base até hoje sobreposto às curvas nominais estimadas.'
                  : 'As curvas cheias somam RV + RF; a linha pontilhada roxa mostra Só RV Estimado (Base) para comparar diretamente com a linha azul de Proventos Reais (RV).'
              }
            />
          )}
        </span>
        <div className="flex-row gap-xs" style={{ background: 'var(--input-bg)', padding: '0.2rem', borderRadius: '6px' }}>
          <button
            type="button"
            onClick={() => setChartMetric('portfolio')}
            className="text-xs font-mono font-bold"
            style={{
              padding: '0.25rem 0.6rem',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              background: chartMetric === 'portfolio' ? 'var(--accent-gradient)' : 'transparent',
              color: chartMetric === 'portfolio' ? 'var(--accent-foreground)' : 'var(--text-secondary)',
            }}
          >
            Montante Total
          </button>
          <button
            type="button"
            onClick={() => setChartMetric('income')}
            className="text-xs font-mono font-bold"
            style={{
              padding: '0.25rem 0.6rem',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              background: chartMetric === 'income' ? 'var(--accent-gradient)' : 'transparent',
              color: chartMetric === 'income' ? 'var(--accent-foreground)' : 'var(--text-secondary)',
            }}
          >
            Renda Passiva / Mês
          </button>
        </div>
      </div>

      <ResponsiveContainer width="100%" height={240}>
        <AreaChart
          data={
            isBacktestActive && chartMetric === 'income'
              ? activeTimeline.filter((pt) => pt.month > 0)
              : activeTimeline
          }
          margin={{ top: 10, right: 12, left: 4, bottom: 16 }}
        >
          <CartesianGrid strokeDasharray="2 2" stroke={gridColor} vertical={false} />
          <XAxis dataKey="label" stroke={strokeColor} fontSize={11} axisLine={false} tickLine={false} />
          <YAxis
            stroke={strokeColor}
            fontSize={11}
            tickFormatter={(v) => v >= 1000 ? `${(v / 1000).toFixed(0)}k` : `${v}`}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip content={<ProjectionTooltip />} />
          <Legend wrapperStyle={{ fontSize: '0.74rem', fontFamily: 'var(--font-mono)' }} />

          {chartMetric === 'portfolio' ? (
            <>
              <Area type="monotone" dataKey="optimisticPortfolio" name="Cenário Otimista" stroke="#4ade80" fill="#4ade80" fillOpacity={0.08} strokeWidth={1.5} />
              <Area type="monotone" dataKey="basePortfolio" name="Cenário Base" stroke="var(--accent-color)" fill="var(--accent-color)" fillOpacity={0.14} strokeWidth={2} />
              <Area type="monotone" dataKey="conservativePortfolio" name="Cenário Conservador" stroke="#fbbf24" fill="#fbbf24" fillOpacity={0.06} strokeWidth={1.5} strokeDasharray="4 4" />
              <Area type="monotone" dataKey="investedCapital" name="Capital + Aportes" stroke="#a78bfa" fill="transparent" strokeWidth={1.25} strokeDasharray="3 3" />
              {isBacktestActive && (
                <Area
                  type="monotone"
                  dataKey="actualPortfolio"
                  name="Patrimônio Realizado"
                  stroke="#38bdf8"
                  fill="#38bdf8"
                  fillOpacity={0.08}
                  strokeWidth={2.5}
                  connectNulls={false}
                />
              )}
            </>
          ) : (
            <>
              <Area type="monotone" dataKey="optimisticMonthlyIncome" name="Renda Otimista" stroke="#4ade80" fill="#4ade80" fillOpacity={0.08} strokeWidth={1.5} />
              <Area type="monotone" dataKey="baseMonthlyIncome" name="Renda Base" stroke="var(--accent-color)" fill="var(--accent-color)" fillOpacity={0.14} strokeWidth={2} />
              <Area type="monotone" dataKey="conservativeMonthlyIncome" name="Renda Conservadora" stroke="#fbbf24" fill="#fbbf24" fillOpacity={0.06} strokeWidth={1.5} strokeDasharray="4 4" />
              {isBacktestActive && (
                <>
                  <Area
                    type="monotone"
                    dataKey="baseMonthlyDividends"
                    name="Só RV Estimado (Base)"
                    stroke="#a78bfa"
                    fill="transparent"
                    strokeWidth={1.5}
                    strokeDasharray="3 3"
                  />
                  <Area
                    type="monotone"
                    dataKey="actualMonthlyIncome"
                    name="Proventos Reais (RV)"
                    stroke="#38bdf8"
                    fill="#38bdf8"
                    fillOpacity={0.08}
                    strokeWidth={2.5}
                    connectNulls={false}
                  />
                </>
              )}
            </>
          )}
        </AreaChart>
      </ResponsiveContainer>

      {/* Marcos Patrimoniais Automáticos */}
      <div
        className="flex-row gap-md flex-wrap mt-md"
        style={{
          borderTop: '1px solid var(--panel-border)',
          paddingTop: '0.85rem',
        }}
      >
        <div className="flex-col gap-xs" style={{ flex: '1 1 200px' }}>
          <div className="flex-row items-center gap-xs">
            <span className="text-xs text-secondary font-mono">⚡ Ponto de Virada (Renda ≥ Aporte)</span>
            <InfoTooltip
              ariaLabel="Explicação Ponto de Virada"
              text={
                isBacktestActive
                  ? `Tempo estimado no cenário Base (em base nominal) a partir da Data Base (${formatIsoDateBr(backtestAsOfIso)}) até que a renda passiva mensal total iguale ou supere o aporte mensal. Abaixo exibimos a referência Hoje (Nom.).`
                  : 'Tempo estimado no cenário Base até que a renda passiva mensal total iguale ou supere o aporte mensal planejado.'
              }
            />
          </div>
          <strong className="text-sm font-mono text-success">
            {monthlyContribution <= 1e-6
              ? 'Informe um aporte > 0'
              : formatMilestoneDuration(projection.milestones.crossoverMonths, 'Já atingido')}
          </strong>
          {isBacktestActive && monthlyContribution > 1e-6 && (
            <span className="text-xs text-secondary font-mono">
              Hoje (Nom.): {formatMilestoneDuration(liveNominalProjection.milestones.crossoverMonths, 'Já atingido')}
            </span>
          )}
        </div>

        {monthlyGoal > 1e-6 && (
          <div className="flex-col gap-xs" style={{ flex: '1 1 200px' }}>
            <div className="flex-row items-center gap-xs">
              <span className="text-xs text-secondary font-mono">🎯 Meta Mensal ({formatMoney(monthlyGoal, currency)})</span>
              <InfoTooltip
                ariaLabel="Explicação Meta Mensal"
                text={
                  isBacktestActive
                    ? `Tempo estimado no cenário Base (em base nominal) a partir da Data Base (${formatIsoDateBr(backtestAsOfIso)}) até que a renda passiva mensal atinja sua meta. Abaixo exibimos a referência Hoje (Nom.).`
                    : 'Tempo estimado no cenário Base até que a renda passiva mensal atinja a sua meta definida na seção Cobertura de Renda Passiva (limite de simulação: 20 anos).'
                }
              />
            </div>
            <strong className="text-sm font-mono text-accent">
              {formatMilestoneDuration(projection.milestones.goalMonths, 'Já atingida')}
            </strong>
            {isBacktestActive && (
              <span className="text-xs text-secondary font-mono">
                Hoje (Nom.): {formatMilestoneDuration(liveNominalProjection.milestones.goalMonths, 'Já atingida')}
              </span>
            )}
          </div>
        )}

        {projection.milestones.nextWealthTarget !== null && (
          <div className="flex-col gap-xs" style={{ flex: '1 1 200px' }}>
            <div className="flex-row items-center gap-xs">
              <span className="text-xs text-secondary font-mono">
                🏆 Próximo Marco ({formatMoney(projection.milestones.nextWealthTarget, currency)})
              </span>
              <InfoTooltip
                ariaLabel="Explicação Próximo Marco"
                text={
                  isBacktestActive
                    ? `Tempo estimado no cenário Base (em base nominal) a partir da Data Base (${formatIsoDateBr(backtestAsOfIso)}) para o patrimônio alcançar o próximo patamar. Abaixo exibimos a referência Hoje (Nom.).`
                    : 'Tempo estimado no cenário Base para o patrimônio total projetado alcançar o próximo patamar de referência.'
                }
              />
            </div>
            <strong className="text-sm font-mono" style={{ color: 'var(--text-primary)' }}>
              {formatMilestoneDuration(projection.milestones.monthsToNextWealthTarget, 'Em 1 mês')}
            </strong>
            {isBacktestActive && liveNominalProjection.milestones.nextWealthTarget !== null && (
              <span className="text-xs text-secondary font-mono">
                {Math.abs(
                  liveNominalProjection.milestones.nextWealthTarget -
                    projection.milestones.nextWealthTarget
                ) <= 1e-6
                  ? `Hoje (Nom.): ${formatMilestoneDuration(liveNominalProjection.milestones.monthsToNextWealthTarget, 'Em 1 mês')}`
                  : `Hoje (Nom.): ${formatMoney(liveNominalProjection.milestones.nextWealthTarget, currency)} (${formatMilestoneDuration(liveNominalProjection.milestones.monthsToNextWealthTarget, 'Em 1 mês')})`}
              </span>
            )}
          </div>
        )}
      </div>
    </AnalysisCard>
  );
}
