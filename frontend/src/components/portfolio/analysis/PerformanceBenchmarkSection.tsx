import React, { useState, useMemo } from 'react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  AreaChart,
  Area,
  ScatterChart,
  Scatter,
  ReferenceLine,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { useThemeOptional } from '@/components/ThemeProvider';
import {
  FixedIncomePosition,
  PerformancePoint,
  Position,
  TreasuryPosition,
} from '../types';
import { AnalysisPeriod } from './consolidatedPerformance';
import { BENCHMARK_COLORS, MONTHS_LABEL } from './constants';
import { SectionTitle, AnalysisCard, StatPill, InfoTooltip } from './sharedComponents';
import {
  BENCHMARK_META,
  BenchmarkKey,
  buildBenchmarkSeries,
  computeAlphaSeries,
  computeBenchmarkScorecard,
  computeDrawdownSeries,
  computeMonthlyComparison,
  computeMonthlyHeatmap,
  computePortfolioMixWeights,
  computeRiskReturnScatter,
  computeRollingAlphaSeries,
  getBenchmarkDisplayName,
  RiskReturnPoint,
  RollingWindowMonths,
} from './benchmarkAnalytics';

interface PerformanceBenchmarkSectionProps {
  performanceData: PerformancePoint[];
  periodLabel?: string;
  activePeriod?: AnalysisPeriod;
  onPeriodChange?: (period: AnalysisPeriod) => void;
  includeDividends?: boolean;
  onToggleDividends?: () => void;
  positions?: Position[];
  fiPositions?: FixedIncomePosition[];
  treasuryPositions?: TreasuryPosition[];
}

type BenchmarkViewTab = 'cumulative' | 'monthly' | 'alpha' | 'drawdown' | 'riskReturn';
type MonthlyMode = 'bars' | 'heatmap';
type AlphaMode = 'cumulative' | 'rolling3' | 'rolling6' | 'rolling12';
type ScorecardMode = 'overview' | 'risk';

const VIEW_TABS: { id: BenchmarkViewTab; label: string }[] = [
  { id: 'cumulative', label: '📈 Acumulado' },
  { id: 'monthly', label: '📅 Mensal' },
  { id: 'alpha', label: '⚡ Alpha Relativo' },
  { id: 'drawdown', label: '📉 Drawdown' },
  { id: 'riskReturn', label: '🎯 Risco × Retorno' },
];

const ALPHA_MODE_OPTIONS: { id: AlphaMode; label: string; windowMonths?: RollingWindowMonths }[] = [
  { id: 'cumulative', label: '⚡ Acumulado' },
  { id: 'rolling3', label: '🔄 Móvel 3M', windowMonths: 3 },
  { id: 'rolling6', label: '🔄 Móvel 6M', windowMonths: 6 },
  { id: 'rolling12', label: '🔄 Móvel 12M', windowMonths: 12 },
];

const PERIOD_OPTIONS: { id: AnalysisPeriod; label: string }[] = [
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: '1Y', label: '1A' },
  { id: '2Y', label: '2A' },
  { id: 'YTD', label: 'YTD' },
  { id: 'ALL', label: 'Tudo' },
];

const VISIBILITY_STORAGE_KEY = 'stockpulse_benchmark_visibility';

const DEFAULT_VISIBILITY: Record<BenchmarkKey, boolean> = {
  cdi: true,
  ipca: true,
  ipcaPlus: false,
  ifix: true,
  ibov: true,
  idiv: false,
  sp500: true,
  usd: false,
  mix: false,
};

function readStoredVisibility(): Record<BenchmarkKey, boolean> {
  try {
    const raw = localStorage.getItem(VISIBILITY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ...DEFAULT_VISIBILITY, ...parsed };
      }
    }
  } catch {
    return DEFAULT_VISIBILITY;
  }
  return DEFAULT_VISIBILITY;
}

function saveStoredVisibility(vis: Record<BenchmarkKey, boolean>): void {
  try {
    localStorage.setItem(VISIBILITY_STORAGE_KEY, JSON.stringify(vis));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export default function PerformanceBenchmarkSection({
  performanceData,
  periodLabel,
  activePeriod,
  onPeriodChange,
  includeDividends,
  onToggleDividends,
  positions = [],
  fiPositions = [],
  treasuryPositions = [],
}: PerformanceBenchmarkSectionProps) {
  const [showReal, setShowReal] = useState(false);
  const [activeView, setActiveView] = useState<BenchmarkViewTab>('cumulative');
  const [monthlyMode, setMonthlyMode] = useState<MonthlyMode>('bars');
  const [alphaMode, setAlphaMode] = useState<AlphaMode>('cumulative');
  const [scorecardMode, setScorecardMode] = useState<ScorecardMode>('overview');
  const [ipcaSpreadAnnual, setIpcaSpreadAnnual] = useState<number>(6);
  const [referenceBench, setReferenceBench] = useState<BenchmarkKey>('cdi');
  const [visibleBenchmarks, setVisibleBenchmarks] = useState<Record<BenchmarkKey, boolean>>(
    () => readStoredVisibility()
  );

  const themeContext = useThemeOptional();
  const isLight = themeContext?.theme === 'light';
  const strokeColor = isLight ? 'rgba(0, 0, 0, 0.5)' : 'rgba(255, 255, 255, 0.45)';
  const gridColor = isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.06)';
  const refZeroColor = isLight ? 'rgba(0, 0, 0, 0.25)' : 'rgba(255, 255, 255, 0.25)';

  const mixWeights = useMemo(
    () => computePortfolioMixWeights(positions, fiPositions, treasuryPositions),
    [positions, fiPositions, treasuryPositions]
  );

  const { fullSeries, displaySeries, availableBenchmarks, spanDays, usingSp500Tr } = useMemo(
    () =>
      buildBenchmarkSeries(performanceData, {
        showReal,
        ipcaSpreadAnnual,
        mixWeights,
        preferSp500TotalReturn: includeDividends ?? true,
      }),
    [performanceData, showReal, ipcaSpreadAnnual, mixWeights, includeDividends]
  );

  const getBenchName = (key: BenchmarkKey) =>
    getBenchmarkDisplayName(key, ipcaSpreadAnnual, usingSp500Tr);

  const toggleBenchmarkVisibility = (key: BenchmarkKey) => {
    setVisibleBenchmarks(prev => {
      const next = { ...prev, [key]: !prev[key] };
      saveStoredVisibility(next);
      return next;
    });
  };

  const refOptions = useMemo(() => {
    const base: BenchmarkKey[] = ['cdi', 'ibov', 'idiv', 'ifix', 'sp500', 'usd'];
    if (mixWeights.hasWeights) base.push('mix');
    return base;
  }, [mixWeights.hasWeights]);

  const effectiveRefBench: BenchmarkKey =
    refOptions.includes(referenceBench) ? referenceBench : 'cdi';

  const monthlyResult = useMemo(
    () => computeMonthlyComparison(fullSeries, effectiveRefBench),
    [fullSeries, effectiveRefBench]
  );

  const heatmapRows = useMemo(
    () => computeMonthlyHeatmap(fullSeries, effectiveRefBench),
    [fullSeries, effectiveRefBench]
  );

  const activeRollingWindow = ALPHA_MODE_OPTIONS.find(o => o.id === alphaMode)?.windowMonths;

  const alphaSeries = useMemo(
    () =>
      activeRollingWindow
        ? computeRollingAlphaSeries(fullSeries, effectiveRefBench, activeRollingWindow)
        : computeAlphaSeries(displaySeries, effectiveRefBench),
    [activeRollingWindow, fullSeries, displaySeries, effectiveRefBench]
  );

  const drawdownSeries = useMemo(
    () => computeDrawdownSeries(fullSeries, effectiveRefBench),
    [fullSeries, effectiveRefBench]
  );

  const scorecardKeys = useMemo(() => {
    const keys: BenchmarkKey[] = ['cdi'];
    if (!showReal) keys.push('ipca');
    if (visibleBenchmarks.ipcaPlus) keys.push('ipcaPlus');
    keys.push('ifix', 'ibov', 'idiv', 'sp500', 'usd');
    if (mixWeights.hasWeights) keys.push('mix');
    return keys;
  }, [showReal, visibleBenchmarks.ipcaPlus, mixWeights.hasWeights]);

  const scorecardRows = useMemo(
    () =>
      computeBenchmarkScorecard(
        fullSeries,
        availableBenchmarks,
        scorecardKeys,
        spanDays,
        ipcaSpreadAnnual,
        usingSp500Tr
      ),
    [fullSeries, availableBenchmarks, scorecardKeys, spanDays, ipcaSpreadAnnual, usingSp500Tr]
  );

  const riskReturnPoints = useMemo(
    () => computeRiskReturnScatter(scorecardRows),
    [scorecardRows]
  );

  const portfolioScatterPt = riskReturnPoints.find(p => p.isPortfolio) ?? null;

  const ratioColor = (val: number) =>
    val >= 1 ? 'var(--color-success)' : val >= 0.5 ? 'var(--color-warning)' : 'var(--color-danger)';

  const chipKeys = useMemo(() => {
    const keys: BenchmarkKey[] = ['cdi'];
    if (!showReal) keys.push('ipca');
    keys.push('ipcaPlus', 'ifix', 'ibov', 'idiv', 'sp500', 'usd');
    if (mixWeights.hasWeights) keys.push('mix');
    return keys;
  }, [showReal, mixWeights.hasWeights]);

  const BenchmarkTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload || payload.length === 0) return null;
    const title = payload[0]?.payload?.fullDate || label;
    const portfolioItem = payload.find((e: any) => e.dataKey === 'portfolio');
    const portfolioVal = typeof portfolioItem?.value === 'number' ? portfolioItem.value : null;
    const sorted = [...payload].sort((a: any, b: any) => (b.value ?? 0) - (a.value ?? 0));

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
        <p style={{ margin: '0 0 0.4rem 0', fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.8rem' }}>
          {title}
        </p>
        {sorted.map((entry: any, i: number) => {
          const val = Number(entry.value ?? 0);
          const diff =
            portfolioVal !== null && entry.dataKey !== 'portfolio'
              ? portfolioVal - val
              : null;
          return (
            <p
              key={i}
              style={{
                margin: '0.2rem 0',
                fontSize: '0.76rem',
                color: entry.color,
                display: 'flex',
                justifyContent: 'space-between',
                gap: '1.2rem',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <span>{entry.name}:</span>
              <span style={{ fontWeight: 700 }}>
                {val.toFixed(2)}%
                {diff !== null && (
                  <span style={{ color: 'var(--text-secondary)', fontWeight: 500, marginLeft: '0.4rem' }}>
                    ({diff >= 0 ? '+' : ''}{diff.toFixed(2)}pp)
                  </span>
                )}
              </span>
            </p>
          );
        })}
      </div>
    );
  };

  const RiskReturnTooltip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload?: RiskReturnPoint }> }) => {
    if (!active || !payload || payload.length === 0) return null;
    const pt = payload[0]?.payload;
    if (!pt || typeof pt.volatilityPct !== 'number' || typeof pt.returnPct !== 'number') return null;
    const retSuffix = pt.returnIsAnnualized ? '% a.a.' : '%';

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
        <p style={{ margin: '0 0 0.4rem 0', fontWeight: 700, color: pt.color, fontSize: '0.8rem' }}>
          {pt.name}
        </p>
        <p style={{ margin: '0.2rem 0', fontSize: '0.76rem', color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
          Retorno: <strong>{pt.returnPct >= 0 ? '+' : ''}{pt.returnPct.toFixed(2)}{retSuffix}</strong>
        </p>
        <p style={{ margin: '0.2rem 0', fontSize: '0.76rem', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
          Volatilidade: <strong style={{ color: 'var(--text-primary)' }}>{pt.volatilityPct.toFixed(1)}% a.a.</strong>
        </p>
        <p style={{ margin: '0.2rem 0', fontSize: '0.76rem', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
          Sharpe: <strong style={{ color: 'var(--text-primary)' }}>{pt.sharpeRatio !== null ? pt.sharpeRatio.toFixed(2) : '—'}</strong> · Sortino: <strong style={{ color: 'var(--text-primary)' }}>{pt.sortinoRatio !== null ? pt.sortinoRatio.toFixed(2) : '—'}</strong>
        </p>
        <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.76rem', color: 'var(--color-danger)', fontVariantNumeric: 'tabular-nums' }}>
          Max DD: <strong>{pt.maxDrawdownPct.toFixed(1)}%</strong>
        </p>
      </div>
    );
  };

  const renderRefSelector = () => (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.5rem',
        marginBottom: '0.75rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
        <span className="font-mono text-xs text-secondary" style={{ marginRight: '0.25rem' }}>
          Comparar com:
        </span>
        {refOptions.map(key => {
          const active = effectiveRefBench === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setReferenceBench(key)}
              className="font-mono text-xs font-semibold"
              style={{
                padding: '0.25rem 0.6rem',
                borderRadius: '6px',
                border: `1px solid ${active ? BENCHMARK_META[key].color : 'var(--panel-border)'}`,
                background: active ? 'var(--input-bg)' : 'transparent',
                color: active ? BENCHMARK_META[key].color : 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              {getBenchName(key)}
            </button>
          );
        })}
      </div>

      {activeView === 'monthly' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          {monthlyResult.winRatePct !== null && (
            <span
              data-testid="benchmark-winrate-badge"
              className="font-mono text-xs font-semibold"
              style={{
                padding: '0.25rem 0.65rem',
                borderRadius: '6px',
                background: 'var(--input-bg)',
                border: '1px solid var(--panel-border)',
                color: monthlyResult.winRatePct >= 50 ? 'var(--color-success)' : 'var(--color-warning)',
              }}
            >
              Bateu {getBenchName(effectiveRefBench)} em {monthlyResult.wins} de {monthlyResult.total} meses ({monthlyResult.winRatePct.toFixed(0)}%)
            </span>
          )}
          <div style={{ display: 'inline-flex', gap: '0.2rem', background: 'var(--input-bg)', padding: '0.18rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
            <button
              type="button"
              onClick={() => setMonthlyMode('bars')}
              className="font-mono text-xs font-bold"
              style={{
                padding: '0.2rem 0.5rem',
                borderRadius: '5px',
                border: 'none',
                cursor: 'pointer',
                background: monthlyMode === 'bars' ? 'var(--accent-gradient)' : 'transparent',
                color: monthlyMode === 'bars' ? 'var(--accent-foreground)' : 'var(--text-secondary)',
              }}
            >
              📊 Barras
            </button>
            <button
              type="button"
              onClick={() => setMonthlyMode('heatmap')}
              className="font-mono text-xs font-bold"
              style={{
                padding: '0.2rem 0.5rem',
                borderRadius: '5px',
                border: 'none',
                cursor: 'pointer',
                background: monthlyMode === 'heatmap' ? 'var(--accent-gradient)' : 'transparent',
                color: monthlyMode === 'heatmap' ? 'var(--accent-foreground)' : 'var(--text-secondary)',
              }}
            >
              🗓️ Heatmap
            </button>
          </div>
        </div>
      )}

      {activeView === 'alpha' && (
        <div style={{ display: 'inline-flex', gap: '0.2rem', flexWrap: 'wrap', background: 'var(--input-bg)', padding: '0.18rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
          {ALPHA_MODE_OPTIONS.map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setAlphaMode(opt.id)}
              className="font-mono text-xs font-bold"
              style={{
                padding: '0.2rem 0.5rem',
                borderRadius: '5px',
                border: 'none',
                cursor: 'pointer',
                background: alphaMode === opt.id ? 'var(--accent-gradient)' : 'transparent',
                color: alphaMode === opt.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <AnalysisCard id="section-benchmarks">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
        <SectionTitle
          emoji="📈"
          title="Comparação com Benchmarks"
          subtitle={
            (showReal
              ? 'Rentabilidade real acumulada descontando a inflação (IPCA)'
              : 'Rentabilidade nominal acumulada da carteira vs principais indicadores do mercado') +
            (periodLabel ? ` · Janela: ${periodLabel}` : '')
          }
        />

        {displaySeries.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            {activePeriod && onPeriodChange && (
              <div
                style={{
                  display: 'flex',
                  gap: '0.15rem',
                  background: 'var(--input-bg)',
                  padding: '0.2rem',
                  borderRadius: '8px',
                  border: '1px solid var(--panel-border)',
                }}
              >
                {PERIOD_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-label={`Janela benchmarks ${opt.label}`}
                    onClick={() => onPeriodChange(opt.id)}
                    className="font-mono text-xs font-bold"
                    style={{
                      padding: '0.22rem 0.5rem',
                      borderRadius: '6px',
                      border: 'none',
                      cursor: 'pointer',
                      background: activePeriod === opt.id ? 'var(--accent-gradient)' : 'transparent',
                      color: activePeriod === opt.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {includeDividends !== undefined && (
              <button
                type="button"
                aria-label="Alternar proventos nos benchmarks"
                onClick={onToggleDividends}
                className="font-mono text-xs font-semibold"
                style={{
                  padding: '0.35rem 0.65rem',
                  borderRadius: '8px',
                  border: `1px solid ${includeDividends ? 'var(--color-success)' : 'var(--panel-border)'}`,
                  background: includeDividends ? 'var(--color-success-bg)' : 'var(--input-bg)',
                  color: includeDividends ? 'var(--color-success)' : 'var(--text-secondary)',
                  cursor: onToggleDividends ? 'pointer' : 'default',
                }}
              >
                {includeDividends ? '💰 c/ Proventos' : '📈 Apenas Cotações'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowReal(!showReal)}
              style={{
                background: showReal ? 'var(--accent-bg, rgba(255,107,0,0.15))' : 'var(--input-bg)',
                border: `1px solid ${showReal ? 'var(--accent-color)' : 'var(--panel-border)'}`,
                borderRadius: '8px',
                padding: '0.35rem 0.75rem',
                fontSize: '0.75rem',
                fontWeight: 600,
                fontFamily: 'var(--font-mono)',
                color: showReal ? 'var(--accent-color)' : 'var(--text-secondary)',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
            >
              {showReal ? '📊 Retorno Real (IPCA)' : '📊 Retorno Nominal'}
            </button>
          </div>
        )}
      </div>

      {displaySeries.length > 0 ? (
        <>
          {(() => {
            const latest = fullSeries[fullSeries.length - 1];
            const pctOfCdi = latest.cdi > 1e-6 ? (latest.portfolio / latest.cdi) * 100 : null;
            const realSpreadCdi = Number((latest.portfolio - latest.cdi).toFixed(2));
            const alphaIbov = Number((latest.portfolio - latest.ibov).toFixed(2));

            return (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
                <StatPill
                  label={showReal ? 'Retorno Real (IPCA)' : 'Retorno no Período'}
                  value={`${latest.portfolio >= 0 ? '+' : ''}${latest.portfolio.toFixed(2)}%`}
                  color={latest.portfolio >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}
                  tooltip="Rentabilidade ponderada pelo tempo (TWRR) da carteira na janela selecionada."
                />
                {showReal ? (
                  <StatPill
                    label="Spread vs CDI Real"
                    value={`${realSpreadCdi >= 0 ? '+' : ''}${realSpreadCdi.toFixed(2)} pp`}
                    color={realSpreadCdi >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}
                    tooltip="Diferença em pontos percentuais entre o retorno real da carteira e o CDI real (ambos deflacionados pelo IPCA)."
                  />
                ) : (
                  <StatPill
                    label="Equivalente ao CDI"
                    value={pctOfCdi !== null ? `${pctOfCdi.toFixed(1)}% do CDI` : '—'}
                    color="var(--color-warning)"
                    tooltip="Razão entre o retorno nominal da carteira e o CDI acumulado no mesmo período."
                  />
                )}
                <StatPill
                  label="Alpha vs Ibovespa"
                  value={`${alphaIbov >= 0 ? '+' : ''}${alphaIbov.toFixed(2)} pp`}
                  color={alphaIbov >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}
                  tooltip="Excesso de retorno da carteira sobre o Ibovespa (em pontos percentuais)."
                />
              </div>
            );
          })()}

          {/* Sub-abas de visualização */}
          <div
            role="tablist"
            aria-label="Visualizações de benchmark"
            style={{
              display: 'flex',
              gap: '0.35rem',
              flexWrap: 'wrap',
              marginBottom: '0.85rem',
              background: 'var(--input-bg)',
              padding: '0.3rem',
              borderRadius: '10px',
              border: '1px solid var(--panel-border)',
            }}
          >
            {VIEW_TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeView === tab.id}
                onClick={() => setActiveView(tab.id)}
                className="font-mono text-xs font-bold"
                style={{
                  padding: '0.35rem 0.75rem',
                  borderRadius: '7px',
                  border: 'none',
                  cursor: 'pointer',
                  background: activeView === tab.id ? 'var(--accent-gradient)' : 'transparent',
                  color: activeView === tab.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Chips de seleção de benchmarks (aba Acumulado) */}
          {activeView === 'cumulative' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center', marginBottom: '0.85rem' }}>
              {chipKeys.map(key => {
                const active = visibleBenchmarks[key];
                const hasData = availableBenchmarks[key];
                const label = getBenchName(key);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleBenchmarkVisibility(key)}
                    className="font-mono text-xs font-semibold"
                    style={{
                      padding: '0.25rem 0.6rem',
                      borderRadius: '999px',
                      border: `1px solid ${active ? BENCHMARK_META[key].color : 'var(--panel-border)'}`,
                      background: active ? 'var(--input-bg)' : 'transparent',
                      color: active ? BENCHMARK_META[key].color : 'var(--text-secondary)',
                      opacity: hasData ? (active ? 1 : 0.65) : 0.45,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                    }}
                  >
                    <span style={{ width: '7px', height: '7px', borderRadius: '2px', background: BENCHMARK_META[key].color }} />
                    <span>{label}</span>
                    {!hasData && <span style={{ fontSize: '0.65rem' }}>(sem dados)</span>}
                  </button>
                );
              })}

              {visibleBenchmarks.ipcaPlus && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', marginLeft: '0.25rem' }}>
                  {[4, 6, 8].map(sp => (
                    <button
                      key={sp}
                      type="button"
                      aria-label={`Meta IPCA + ${sp}%`}
                      onClick={() => setIpcaSpreadAnnual(sp)}
                      className="font-mono text-xs font-bold"
                      style={{
                        padding: '0.18rem 0.45rem',
                        borderRadius: '6px',
                        border: `1px solid ${ipcaSpreadAnnual === sp ? BENCHMARK_COLORS.ipcaPlus : 'var(--panel-border)'}`,
                        background: ipcaSpreadAnnual === sp ? 'var(--input-bg)' : 'transparent',
                        color: ipcaSpreadAnnual === sp ? BENCHMARK_COLORS.ipcaPlus : 'var(--text-secondary)',
                        cursor: 'pointer',
                      }}
                    >
                      +{sp}%
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Conteúdo por sub-aba */}
          {activeView === 'cumulative' && (
            <ResponsiveContainer width="100%" height={340}>
              <LineChart data={displaySeries} margin={{ top: 10, right: 15, left: 5, bottom: 20 }}>
                <CartesianGrid strokeDasharray="2 2" stroke={gridColor} vertical={false} />
                <ReferenceLine y={0} stroke={refZeroColor} strokeDasharray="3 3" />
                <XAxis
                  dataKey="label"
                  stroke={strokeColor}
                  fontSize={11}
                  tickMargin={10}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  stroke={strokeColor}
                  fontSize={11}
                  tickFormatter={(v) => `${v}%`}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<BenchmarkTooltip />} />
                <Legend
                  wrapperStyle={{ paddingTop: '16px', fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }}
                  iconType="square"
                  iconSize={8}
                />
                <Line
                  type="monotone"
                  dataKey="portfolio"
                  name="Carteira"
                  stroke={BENCHMARK_COLORS.portfolio}
                  strokeWidth={2.2}
                  dot={false}
                  activeDot={{ r: 3, strokeWidth: 0 }}
                />
                {visibleBenchmarks.cdi && (
                  <Line type="monotone" dataKey="cdi" name="CDI" stroke={BENCHMARK_COLORS.cdi} strokeWidth={1.3} dot={false} strokeDasharray="6 3" opacity={0.8} />
                )}
                {!showReal && visibleBenchmarks.ipca && (
                  <Line type="monotone" dataKey="ipca" name="IPCA" stroke={BENCHMARK_COLORS.ipca} strokeWidth={1.2} dot={false} strokeDasharray="4 4" opacity={0.7} />
                )}
                {visibleBenchmarks.ipcaPlus && (
                  <Line type="monotone" dataKey="ipcaPlus" name={`IPCA + ${ipcaSpreadAnnual}%`} stroke={BENCHMARK_COLORS.ipcaPlus} strokeWidth={1.3} dot={false} strokeDasharray="3 3" opacity={0.85} />
                )}
                {visibleBenchmarks.ifix && (
                  <Line type="monotone" dataKey="ifix" name="IFIX" stroke={BENCHMARK_COLORS.ifix} strokeWidth={1.2} dot={false} strokeDasharray="8 4" opacity={0.7} />
                )}
                {visibleBenchmarks.ibov && (
                  <Line type="monotone" dataKey="ibov" name="Ibovespa" stroke={BENCHMARK_COLORS.ibov} strokeWidth={1.2} dot={false} strokeDasharray="5 5" opacity={0.7} />
                )}
                {visibleBenchmarks.idiv && (
                  <Line type="monotone" dataKey="idiv" name="IDIV" stroke={BENCHMARK_COLORS.idiv} strokeWidth={1.2} dot={false} strokeDasharray="6 4" opacity={0.75} />
                )}
                {visibleBenchmarks.sp500 && (
                  <Line type="monotone" dataKey="sp500" name={getBenchName('sp500')} stroke={BENCHMARK_COLORS.sp500} strokeWidth={1.2} dot={false} strokeDasharray="3 6" opacity={0.7} />
                )}
                {visibleBenchmarks.usd && (
                  <Line type="monotone" dataKey="usd" name="Dólar" stroke={BENCHMARK_COLORS.usd} strokeWidth={1.2} dot={false} strokeDasharray="4 3" opacity={0.75} />
                )}
                {mixWeights.hasWeights && visibleBenchmarks.mix && (
                  <Line type="monotone" dataKey="mix" name="Mix da Carteira" stroke={BENCHMARK_COLORS.mix} strokeWidth={1.6} dot={false} strokeDasharray="7 3" opacity={0.9} />
                )}
              </LineChart>
            </ResponsiveContainer>
          )}

          {activeView === 'monthly' && (
            <div>
              {renderRefSelector()}
              {monthlyMode === 'bars' ? (
                <ResponsiveContainer width="100%" height={310}>
                  <BarChart data={monthlyResult.points} margin={{ top: 10, right: 15, left: 5, bottom: 16 }}>
                    <CartesianGrid strokeDasharray="2 2" stroke={gridColor} vertical={false} />
                    <ReferenceLine y={0} stroke={refZeroColor} />
                    <XAxis dataKey="label" stroke={strokeColor} fontSize={11} axisLine={false} tickLine={false} />
                    <YAxis stroke={strokeColor} fontSize={11} tickFormatter={(v) => `${v}%`} axisLine={false} tickLine={false} />
                    <Tooltip content={<BenchmarkTooltip />} />
                    <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }} />
                    <Bar dataKey="portfolio" name="Carteira" fill={BENCHMARK_COLORS.portfolio} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="benchmark" name={getBenchName(effectiveRefBench)} fill={BENCHMARK_META[effectiveRefBench].color} radius={[4, 4, 0, 0]} opacity={0.8} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div data-testid="benchmark-monthly-heatmap" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '3px', fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
                    <thead>
                      <tr style={{ color: 'var(--text-secondary)' }}>
                        <th style={{ textAlign: 'left', padding: '0.35rem 0.4rem' }}>Ano</th>
                        {MONTHS_LABEL.map(m => (
                          <th key={m} style={{ textAlign: 'center', padding: '0.35rem 0.25rem' }}>{m}</th>
                        ))}
                        <th style={{ textAlign: 'right', padding: '0.35rem 0.4rem' }}>Ano</th>
                      </tr>
                    </thead>
                    <tbody>
                      {heatmapRows.map(row => (
                        <tr key={row.year}>
                          <td style={{ fontWeight: 700, color: 'var(--text-primary)', padding: '0.35rem 0.4rem' }}>{row.year}</td>
                          {row.months.map((cell, idx) => {
                            if (!cell) {
                              return (
                                <td key={idx} style={{ textAlign: 'center', padding: '0.35rem 0.2rem', color: 'var(--text-secondary)', opacity: 0.35 }}>
                                  —
                                </td>
                              );
                            }
                            const intensity = Math.min(0.45, Math.max(0.12, Math.abs(cell.portfolio) / 12));
                            const bg = cell.portfolio >= 0
                              ? `rgba(74, 222, 128, ${intensity.toFixed(2)})`
                              : `rgba(248, 113, 113, ${intensity.toFixed(2)})`;
                            return (
                              <td
                                key={idx}
                                title={`${MONTHS_LABEL[idx]}/${row.year} · Carteira: ${cell.portfolio >= 0 ? '+' : ''}${cell.portfolio.toFixed(2)}% vs ${getBenchName(effectiveRefBench)}: ${cell.benchmark >= 0 ? '+' : ''}${cell.benchmark.toFixed(2)}%`}
                                style={{
                                  textAlign: 'center',
                                  padding: '0.35rem 0.25rem',
                                  background: bg,
                                  borderRadius: '6px',
                                  color: 'var(--text-primary)',
                                  fontWeight: 600,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {cell.portfolio >= 0 ? '+' : ''}{cell.portfolio.toFixed(1)}%{' '}
                                <span style={{ color: cell.beat ? 'var(--color-success)' : 'var(--color-danger)', fontSize: '0.62rem' }}>
                                  {cell.beat ? '▲' : '▼'}
                                </span>
                              </td>
                            );
                          })}
                          <td style={{ textAlign: 'right', padding: '0.35rem 0.4rem', fontWeight: 700, color: row.yearPortfolio >= 0 ? 'var(--color-success)' : 'var(--color-danger)', whiteSpace: 'nowrap' }}>
                            {row.yearPortfolio >= 0 ? '+' : ''}{row.yearPortfolio.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeView === 'alpha' && (
            <div>
              {renderRefSelector()}
              {activeRollingWindow && alphaSeries.length < 2 ? (
                <div
                  data-testid="rolling-alpha-empty"
                  style={{
                    height: '240px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px dashed var(--panel-border)',
                    borderRadius: '10px',
                    color: 'var(--text-secondary)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.8rem',
                    textAlign: 'center',
                    padding: '1rem',
                  }}
                >
                  Histórico insuficiente na janela atual para calcular o Alpha móvel de {activeRollingWindow} meses.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={310}>
                  <AreaChart data={alphaSeries} margin={{ top: 10, right: 15, left: 5, bottom: 16 }}>
                    <CartesianGrid strokeDasharray="2 2" stroke={gridColor} vertical={false} />
                    <ReferenceLine y={0} stroke={refZeroColor} strokeDasharray="3 3" />
                    <XAxis dataKey="label" stroke={strokeColor} fontSize={11} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                    <YAxis stroke={strokeColor} fontSize={11} tickFormatter={(v) => `${v}pp`} axisLine={false} tickLine={false} />
                    <Tooltip content={<BenchmarkTooltip />} />
                    <Area type="monotone" dataKey="alphaPos" name="Alpha Positivo (pp)" stroke="var(--color-success)" fill="rgba(74, 222, 128, 0.22)" strokeWidth={1.8} />
                    <Area type="monotone" dataKey="alphaNeg" name="Alpha Negativo (pp)" stroke="var(--color-danger)" fill="rgba(248, 113, 113, 0.22)" strokeWidth={1.8} />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          )}

          {activeView === 'drawdown' && (
            <div>
              {renderRefSelector()}
              <ResponsiveContainer width="100%" height={310}>
                <AreaChart data={drawdownSeries} margin={{ top: 10, right: 15, left: 5, bottom: 16 }}>
                  <CartesianGrid strokeDasharray="2 2" stroke={gridColor} vertical={false} />
                  <ReferenceLine y={0} stroke={refZeroColor} />
                  <XAxis dataKey="label" stroke={strokeColor} fontSize={11} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                  <YAxis stroke={strokeColor} fontSize={11} tickFormatter={(v) => `${v}%`} axisLine={false} tickLine={false} />
                  <Tooltip content={<BenchmarkTooltip />} />
                  <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }} />
                  <Area type="monotone" dataKey="portfolioDD" name="Drawdown Carteira" stroke={BENCHMARK_COLORS.portfolio} fill="rgba(255, 107, 0, 0.16)" strokeWidth={2} />
                  <Area type="monotone" dataKey="benchmarkDD" name={`Drawdown ${getBenchName(effectiveRefBench)}`} stroke={BENCHMARK_META[effectiveRefBench].color} fill="rgba(148, 163, 184, 0.12)" strokeWidth={1.4} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          {activeView === 'riskReturn' && (
            <div>
              {riskReturnPoints.length < 2 ? (
                <div
                  data-testid="risk-return-empty"
                  style={{
                    height: '240px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px dashed var(--panel-border)',
                    borderRadius: '10px',
                    color: 'var(--text-secondary)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.8rem',
                    textAlign: 'center',
                    padding: '1rem',
                  }}
                >
                  Histórico insuficiente na janela atual para calcular o gráfico Risco × Retorno (mínimo de 6 pontos).
                </div>
              ) : (
                <>
                  <ResponsiveContainer width="100%" height={330}>
                    <ScatterChart margin={{ top: 14, right: 20, left: 5, bottom: 16 }}>
                      <CartesianGrid strokeDasharray="2 2" stroke={gridColor} />
                      <XAxis type="number" dataKey="volatilityPct" name="Volatilidade" stroke={strokeColor} fontSize={11} tickFormatter={(v) => `${v}%`} axisLine={false} tickLine={false} />
                      <YAxis type="number" dataKey="returnPct" name="Retorno" stroke={strokeColor} fontSize={11} tickFormatter={(v) => `${v}%`} axisLine={false} tickLine={false} />
                      <ReferenceLine y={0} stroke={refZeroColor} strokeDasharray="3 3" />
                      {portfolioScatterPt && (
                        <>
                          <ReferenceLine x={portfolioScatterPt.volatilityPct} stroke={BENCHMARK_COLORS.portfolio} strokeDasharray="4 4" opacity={0.45} />
                          <ReferenceLine y={portfolioScatterPt.returnPct} stroke={BENCHMARK_COLORS.portfolio} strokeDasharray="4 4" opacity={0.45} />
                        </>
                      )}
                      <Tooltip content={<RiskReturnTooltip />} />
                      <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }} />
                      {riskReturnPoints.map(pt => (
                        <Scatter key={pt.key} name={pt.name} data={[pt]} fill={pt.color} />
                      ))}
                    </ScatterChart>
                  </ResponsiveContainer>
                  <p className="font-mono text-xs text-secondary" style={{ margin: '0.35rem 0 0 0', textAlign: 'center' }}>
                    Quadrante superior esquerdo da carteira = maior retorno com menor volatilidade · inferior direito = menor retorno com maior risco.
                  </p>
                </>
              )}
            </div>
          )}

          {/* Tabela Scorecard Comparativa */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginTop: '1rem', marginBottom: '0.45rem' }}>
            <span className="font-mono text-xs font-bold text-secondary" style={{ textTransform: 'uppercase' }}>
              Scorecard Comparativo
            </span>
            <div style={{ display: 'inline-flex', gap: '0.2rem', background: 'var(--input-bg)', padding: '0.18rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}>
              <button
                type="button"
                onClick={() => setScorecardMode('overview')}
                className="font-mono text-xs font-bold"
                style={{
                  padding: '0.2rem 0.5rem',
                  borderRadius: '5px',
                  border: 'none',
                  cursor: 'pointer',
                  background: scorecardMode === 'overview' ? 'var(--accent-gradient)' : 'transparent',
                  color: scorecardMode === 'overview' ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                }}
              >
                📊 Retorno & Risco
              </button>
              <button
                type="button"
                onClick={() => setScorecardMode('risk')}
                className="font-mono text-xs font-bold"
                style={{
                  padding: '0.2rem 0.5rem',
                  borderRadius: '5px',
                  border: 'none',
                  cursor: 'pointer',
                  background: scorecardMode === 'risk' ? 'var(--accent-gradient)' : 'transparent',
                  color: scorecardMode === 'risk' ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                }}
              >
                🎯 Risco & Captura
              </button>
            </div>
          </div>
          <div data-testid="benchmark-scorecard-table" style={{ overflowX: 'auto' }}>
            {scorecardMode === 'overview' ? (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--panel-border)', color: 'var(--text-secondary)', textAlign: 'right' }}>
                    <th style={{ textAlign: 'left', padding: '0.45rem 0.5rem' }}>Indicador</th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>Acumulado</th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>Anual (a.a.)</th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>Spread</th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>Volatilidade</th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>Max DD</th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>Win Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {scorecardRows.map(row => (
                    <tr key={row.key} style={{ borderBottom: '1px solid var(--panel-border)' }}>
                      <td style={{ textAlign: 'left', padding: '0.45rem 0.5rem', fontWeight: row.key === 'portfolio' ? 700 : 600, color: row.color }}>
                        {row.name}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', fontWeight: 700, color: row.cumulativeReturnPct >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                        {row.cumulativeReturnPct >= 0 ? '+' : ''}{row.cumulativeReturnPct.toFixed(2)}%
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', color: 'var(--text-primary)' }}>
                        {row.annualizedReturnPct !== null ? `${row.annualizedReturnPct >= 0 ? '+' : ''}${row.annualizedReturnPct.toFixed(2)}%` : '—'}
                      </td>
                      <td style={{
                        textAlign: 'right',
                        padding: '0.45rem 0.5rem',
                        color: row.alphaVsPortfolioPp === null ? 'var(--text-secondary)' : row.alphaVsPortfolioPp >= 0 ? 'var(--color-success)' : 'var(--color-danger)',
                      }}>
                        {row.alphaVsPortfolioPp !== null ? `${row.alphaVsPortfolioPp >= 0 ? '+' : ''}${row.alphaVsPortfolioPp.toFixed(2)} pp` : '—'}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', color: 'var(--text-secondary)' }}>
                        {row.annualizedVolPct !== null ? `${row.annualizedVolPct.toFixed(1)}%` : '—'}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', color: 'var(--color-danger)' }}>
                        {row.maxDrawdownPct.toFixed(1)}%
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', color: 'var(--text-secondary)' }}>
                        {row.winRatePct !== null ? `${row.winsCount}/${row.totalMonths} (${row.winRatePct.toFixed(0)}%)` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--panel-border)', color: 'var(--text-secondary)', textAlign: 'right' }}>
                    <th style={{ textAlign: 'left', padding: '0.45rem 0.5rem' }}>Indicador</th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                        Sharpe <InfoTooltip ariaLabel="Ajuda Sharpe" text="Retorno excedente acima do CDI dividido pela volatilidade total (anualizado). Quanto maior, melhor a eficiência risco-retorno." />
                      </span>
                    </th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                        Sortino <InfoTooltip ariaLabel="Ajuda Sortino" text="Semelhante ao Sharpe, mas penaliza apenas a volatilidade negativa (quedas abaixo do CDI)." />
                      </span>
                    </th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                        Beta <InfoTooltip ariaLabel="Ajuda Beta" text="Sensibilidade da carteira às oscilações do benchmark (1,0 = acompanha igual; < 1 = mais defensiva; > 1 = mais agressiva)." />
                      </span>
                    </th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                        Corr (r) <InfoTooltip ariaLabel="Ajuda Correlação" text="Correlação de Pearson entre os retornos da carteira e o benchmark (−1 a +1)." />
                      </span>
                    </th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                        Up Capture <InfoTooltip ariaLabel="Ajuda Up Capture" text="Percentual da alta do benchmark capturada pela carteira nos meses positivos (> 100% é melhor)." />
                      </span>
                    </th>
                    <th style={{ padding: '0.45rem 0.5rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                        Down Capture <InfoTooltip ariaLabel="Ajuda Down Capture" text="Percentual da queda do benchmark absorvida pela carteira nos meses negativos (< 100% é melhor)." />
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {scorecardRows.map(row => (
                    <tr key={row.key} style={{ borderBottom: '1px solid var(--panel-border)' }}>
                      <td style={{ textAlign: 'left', padding: '0.45rem 0.5rem', fontWeight: row.key === 'portfolio' ? 700 : 600, color: row.color }}>
                        {row.name}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', fontWeight: 700, color: row.sharpeRatio !== null ? ratioColor(row.sharpeRatio) : 'var(--text-secondary)' }}>
                        {row.sharpeRatio !== null ? row.sharpeRatio.toFixed(2) : '—'}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', fontWeight: 700, color: row.sortinoRatio !== null ? ratioColor(row.sortinoRatio) : 'var(--text-secondary)' }}>
                        {row.sortinoRatio !== null ? row.sortinoRatio.toFixed(2) : '—'}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', color: 'var(--text-primary)' }}>
                        {row.betaVsBenchmark !== null ? row.betaVsBenchmark.toFixed(2) : '—'}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', color: 'var(--text-secondary)' }}>
                        {row.correlation !== null ? row.correlation.toFixed(2) : '—'}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', color: row.upCapturePct === null ? 'var(--text-secondary)' : row.upCapturePct >= 100 ? 'var(--color-success)' : 'var(--text-primary)' }}>
                        {row.upCapturePct !== null ? `${row.upCapturePct.toFixed(0)}%` : '—'}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.45rem 0.5rem', color: row.downCapturePct === null ? 'var(--text-secondary)' : row.downCapturePct <= 100 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                        {row.downCapturePct !== null ? `${row.downCapturePct.toFixed(0)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div
            style={{
              marginTop: '0.85rem',
              padding: '0.65rem 0.85rem',
              background: 'var(--input-bg)',
              borderRadius: '8px',
              border: '1px solid var(--panel-border)',
              fontSize: '0.72rem',
              fontFamily: 'var(--font-mono)',
              color: 'var(--text-secondary)',
              lineHeight: 1.5,
            }}
          >
            <strong style={{ color: 'var(--text-primary)' }}>[NOTA]</strong> Os benchmarks utilizam séries reais da B3 (IFIX, Ibovespa Total Return e IDIV via ETF DIVO11), Banco Central (CDI e IPCA), Dólar (USD/BRL) e{' '}
            {usingSp500Tr ? 'S&P 500 Total Return (^SP500TR' : 'S&P 500 (^GSPC'}, ajustado pelo câmbio USD/BRL quando a moeda base é Real).{' '}
            {showReal && 'No modo Retorno Real, os valores são deflacionados pelo IPCA acumulado do período. '}
            {mixWeights.hasWeights && `Mix da Carteira ponderado pela alocação atual (${mixWeights.summary}).`}
          </div>
        </>
      ) : (
        <div
          style={{
            height: '280px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px dashed var(--panel-border)',
            borderRadius: '10px',
            color: 'var(--text-secondary)',
          }}
        >
          <span style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>📉</span>
          <p style={{ fontSize: '0.85rem', margin: 0, fontFamily: 'var(--font-mono)' }}>
            Dados de performance insuficientes para gerar a comparação.
          </p>
        </div>
      )}
    </AnalysisCard>
  );
}
