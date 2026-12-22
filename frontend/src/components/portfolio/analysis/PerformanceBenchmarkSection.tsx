import React, { useState, useMemo } from 'react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  AreaChart,
  Area,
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
import { BENCHMARK_COLORS } from './constants';
import { SectionTitle, AnalysisCard, StatPill } from './sharedComponents';
import {
  BENCHMARK_META,
  BenchmarkKey,
  buildBenchmarkSeries,
  computeAlphaSeries,
  computeBenchmarkScorecard,
  computeDrawdownSeries,
  computeMonthlyComparison,
  computePortfolioMixWeights,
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

type BenchmarkViewTab = 'cumulative' | 'monthly' | 'alpha' | 'drawdown';

const VIEW_TABS: { id: BenchmarkViewTab; label: string }[] = [
  { id: 'cumulative', label: '📈 Acumulado' },
  { id: 'monthly', label: '📅 Mensal' },
  { id: 'alpha', label: '⚡ Alpha Relativo' },
  { id: 'drawdown', label: '📉 Drawdown' },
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
  sp500: true,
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

  const { fullSeries, displaySeries, availableBenchmarks, spanDays } = useMemo(
    () =>
      buildBenchmarkSeries(performanceData, {
        showReal,
        ipcaSpreadAnnual,
        mixWeights,
      }),
    [performanceData, showReal, ipcaSpreadAnnual, mixWeights]
  );

  const toggleBenchmarkVisibility = (key: BenchmarkKey) => {
    setVisibleBenchmarks(prev => {
      const next = { ...prev, [key]: !prev[key] };
      saveStoredVisibility(next);
      return next;
    });
  };

  const refOptions = useMemo(() => {
    const base: BenchmarkKey[] = ['cdi', 'ibov', 'ifix', 'sp500'];
    if (mixWeights.hasWeights) base.push('mix');
    return base;
  }, [mixWeights.hasWeights]);

  const effectiveRefBench: BenchmarkKey =
    refOptions.includes(referenceBench) ? referenceBench : 'cdi';

  const monthlyResult = useMemo(
    () => computeMonthlyComparison(fullSeries, effectiveRefBench),
    [fullSeries, effectiveRefBench]
  );

  const alphaSeries = useMemo(
    () => computeAlphaSeries(displaySeries, effectiveRefBench),
    [displaySeries, effectiveRefBench]
  );

  const drawdownSeries = useMemo(
    () => computeDrawdownSeries(fullSeries, effectiveRefBench),
    [fullSeries, effectiveRefBench]
  );

  const scorecardKeys = useMemo(() => {
    const keys: BenchmarkKey[] = ['cdi'];
    if (!showReal) keys.push('ipca');
    if (visibleBenchmarks.ipcaPlus) keys.push('ipcaPlus');
    keys.push('ifix', 'ibov', 'sp500');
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
        ipcaSpreadAnnual
      ),
    [fullSeries, availableBenchmarks, scorecardKeys, spanDays, ipcaSpreadAnnual]
  );

  const chipKeys = useMemo(() => {
    const keys: BenchmarkKey[] = ['cdi'];
    if (!showReal) keys.push('ipca');
    keys.push('ipcaPlus', 'ifix', 'ibov', 'sp500');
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
              {BENCHMARK_META[key].name}
            </button>
          );
        })}
      </div>

      {activeView === 'monthly' && monthlyResult.winRatePct !== null && (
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
          Bateu {BENCHMARK_META[effectiveRefBench].name} em {monthlyResult.wins} de {monthlyResult.total} meses ({monthlyResult.winRatePct.toFixed(0)}%)
        </span>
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
                const label = key === 'ipcaPlus' ? `IPCA + ${ipcaSpreadAnnual}%` : BENCHMARK_META[key].name;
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
                {visibleBenchmarks.sp500 && (
                  <Line type="monotone" dataKey="sp500" name="S&P 500" stroke={BENCHMARK_COLORS.sp500} strokeWidth={1.2} dot={false} strokeDasharray="3 6" opacity={0.7} />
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
              <ResponsiveContainer width="100%" height={310}>
                <BarChart data={monthlyResult.points} margin={{ top: 10, right: 15, left: 5, bottom: 16 }}>
                  <CartesianGrid strokeDasharray="2 2" stroke={gridColor} vertical={false} />
                  <ReferenceLine y={0} stroke={refZeroColor} />
                  <XAxis dataKey="label" stroke={strokeColor} fontSize={11} axisLine={false} tickLine={false} />
                  <YAxis stroke={strokeColor} fontSize={11} tickFormatter={(v) => `${v}%`} axisLine={false} tickLine={false} />
                  <Tooltip content={<BenchmarkTooltip />} />
                  <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }} />
                  <Bar dataKey="portfolio" name="Carteira" fill={BENCHMARK_COLORS.portfolio} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="benchmark" name={BENCHMARK_META[effectiveRefBench].name} fill={BENCHMARK_META[effectiveRefBench].color} radius={[4, 4, 0, 0]} opacity={0.8} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {activeView === 'alpha' && (
            <div>
              {renderRefSelector()}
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
                  <Area type="monotone" dataKey="benchmarkDD" name={`Drawdown ${BENCHMARK_META[effectiveRefBench].name}`} stroke={BENCHMARK_META[effectiveRefBench].color} fill="rgba(148, 163, 184, 0.12)" strokeWidth={1.4} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Tabela Scorecard Comparativa */}
          <div data-testid="benchmark-scorecard-table" style={{ marginTop: '1rem', overflowX: 'auto' }}>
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
            <strong style={{ color: 'var(--text-primary)' }}>[NOTA]</strong> Os benchmarks utilizam séries reais da B3 (IFIX e Ibovespa Total Return), Banco Central (CDI e IPCA) e S&P 500 (^GSPC, ajustado pelo câmbio USD/BRL quando a moeda base é Real).{' '}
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
