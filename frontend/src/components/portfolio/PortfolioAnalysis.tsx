'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  Position,
  CalculatedDividend,
  FixedIncomePosition,
  PerformancePoint,
  TreasuryPosition,
  TreasuryPerfPoint,
  UnifiedTransaction,
} from './types';
import { apiFetch } from '@/lib/api';
import { formatMoney, inferMacroRatesFromPerformance } from './helpers';
import { AnalysisCard, SectionTitle } from './analysis/sharedComponents';
import {
  AnalysisPeriod,
  ConsolidatedEvolutionPoint,
  computeConsolidatedPeriodSummary,
  formatIsoDateBr,
} from './analysis/consolidatedPerformance';
import { computePortfolioProjections } from './analysis/projections';
import PortfolioProjectionsSection from './analysis/PortfolioProjectionsSection';
import FirePlanningSection from './analysis/FirePlanningSection';
import { estimatePortfolioRealReturnPct } from './analysis/fireAnalytics';
import WealthOriginXirrSection from './analysis/WealthOriginXirrSection';
import MacroStressSection from './analysis/MacroStressSection';
import CorrelationSection from './analysis/CorrelationSection';
import MarketCycleSpreadSection from './analysis/MarketCycleSpreadSection';
import { PortfolioMarketInsightsResponse } from './analysis/phase2Analytics';
import StrategicAllocationSection from './analysis/StrategicAllocationSection';
import PerformanceBenchmarkSection from './analysis/PerformanceBenchmarkSection';
import RiskConcentrationSection from './analysis/RiskConcentrationSection';
import PassiveIncomeSection from './analysis/PassiveIncomeSection';
import FundamentalHealthSection from './analysis/FundamentalHealthSection';
import TaxEfficiencySection from './analysis/TaxEfficiencySection';
import PortfolioHealthScoreSection from './analysis/PortfolioHealthScoreSection';
import ContributionCadenceSection from './analysis/ContributionCadenceSection';
import AssetPerformanceVsCdiSection from './analysis/AssetPerformanceVsCdiSection';
import {
  AnnualIrpfPreviewResult,
  computeContributionCadence,
  HealthTargetTheme,
  mapTaxPreviewApiResponse,
} from './analysis/phase4Analytics';

interface PortfolioAnalysisProps {
  portfolioId?: string;
  positions: Position[];
  dividends: CalculatedDividend[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions?: TreasuryPosition[];
  transactions?: UnifiedTransaction[];
  performanceData: PerformancePoint[];
  kpiCurrency: string;
}

const PERIOD_OPTIONS: { id: AnalysisPeriod; label: string }[] = [
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: '1Y', label: '1A' },
  { id: '2Y', label: '2A' },
  { id: 'YTD', label: 'YTD' },
  { id: 'ALL', label: 'Tudo' },
];

type AnalysisTheme = 'all' | 'wealth' | 'fire' | 'risk_macro' | 'income_fundamentals';

const THEME_OPTIONS: { id: AnalysisTheme; label: string }[] = [
  { id: 'all', label: '🧭 Visão Completa' },
  { id: 'wealth', label: '📈 Patrimônio & Projeções' },
  { id: 'fire', label: '🔥 Independência (FIRE)' },
  { id: 'risk_macro', label: '🛡️ Alocação, Risco & Macro' },
  { id: 'income_fundamentals', label: '💰 Renda, Valuation & Impostos' },
];

const EMPTY_FI_PERF: PerformancePoint[] = [];
const EMPTY_TD_PERF: TreasuryPerfPoint[] = [];

export function formatCompactAxisMoney(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(val / 1_000).toFixed(0)}k`;
  return `${val.toFixed(0)}`;
}

export function ConsolidatedOverviewTooltip({
  active,
  payload,
  currency,
  includeDividends,
}: {
  active?: boolean;
  payload?: Array<{ payload?: ConsolidatedEvolutionPoint }>;
  currency: string;
  includeDividends: boolean;
}) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) return null;
  const pt = payload[0].payload;
  const gainAbs = pt.displayValue - pt.totalInvested;

  return (
    <div
      style={{
        background: 'var(--panel-bg)',
        border: '1px solid var(--panel-border-strong)',
        padding: '0.65rem 0.85rem',
        fontFamily: 'var(--font-mono)',
        fontSize: '0.75rem',
      }}
    >
      <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.35rem' }}>
        {pt.fullDateLabel}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1.25rem', color: 'var(--accent-color)' }}>
        <span>{includeDividends ? 'Patrimônio + Proventos:' : 'Patrimônio Consolidado:'}</span>
        <strong>{formatMoney(pt.displayValue, currency)}</strong>
      </div>
      {includeDividends && pt.cumulativeDividends > 1e-6 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1.25rem', color: 'var(--color-info)' }}>
          <span>Proventos acumulados:</span>
          <strong>+{formatMoney(pt.cumulativeDividends, currency)}</strong>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1.25rem', color: 'var(--text-secondary)' }}>
        <span>Capital Investido:</span>
        <strong>{formatMoney(pt.totalInvested, currency)}</strong>
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: '1.25rem',
          marginTop: '0.25rem',
          paddingTop: '0.25rem',
          borderTop: '1px solid var(--panel-border)',
          color: pt.returnPct >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)',
        }}
      >
        <span>Retorno no Período (TWRR):</span>
        <strong>
          {pt.returnPct >= -1e-6 ? '+' : ''}{pt.returnPct.toFixed(2)}% ({gainAbs >= -1e-6 ? '+' : ''}{formatMoney(gainAbs, currency)})
        </strong>
      </div>
    </div>
  );
}

export default function PortfolioAnalysis({
  portfolioId,
  positions,
  dividends,
  fiPositions,
  treasuryPositions = [],
  transactions = [],
  performanceData,
  kpiCurrency,
}: PortfolioAnalysisProps) {
  const [analysisTheme, setAnalysisTheme] = useState<AnalysisTheme>('all');
  const [analysisPeriod, setAnalysisPeriod] = useState<AnalysisPeriod>('ALL');
  const [includeDividends, setIncludeDividends] = useState<boolean>(true);
  const [fetchedPerf, setFetchedPerf] = useState<{
    portfolioId: string;
    rv: PerformancePoint[] | null;
    fi: PerformancePoint[];
    td: TreasuryPerfPoint[];
    marketInsights: PortfolioMarketInsightsResponse | null;
  } | null>(null);
  const [fetchedTaxPreview, setFetchedTaxPreview] = useState<{
    key: string;
    data: AnnualIrpfPreviewResult;
  } | null>(null);

  const taxRefreshKey = useMemo(() => {
    const rvKey = `${transactions.length}:${positions.length}:${positions.reduce((s, p) => s + (p.total_cost || 0), 0).toFixed(2)}`;
    const fiKey = `${fiPositions.length}:${fiPositions.reduce((s, p) => s + (p.total_invested || 0), 0).toFixed(2)}`;
    const tdKey = `${treasuryPositions.length}:${treasuryPositions.reduce((s, p) => s + (p.total_invested || 0), 0).toFixed(2)}`;
    const divKey = `${dividends.length}:${dividends.reduce((s, d) => s + (d.net_amount || 0), 0).toFixed(2)}`;
    return `${portfolioId || ''}|${rvKey}|${fiKey}|${tdKey}|${divKey}`;
  }, [portfolioId, transactions, positions, fiPositions, treasuryPositions, dividends]);

  useEffect(() => {
    if (!portfolioId) return;
    let cancelled = false;

    Promise.allSettled([
      apiFetch(`/portfolios/${portfolioId}/performance?period=ALL`, { cache: 'no-store' }),
      apiFetch(`/portfolios/${portfolioId}/fixed-income/performance?period=ALL`, { cache: 'no-store' }),
      apiFetch(`/portfolios/${portfolioId}/treasury/performance`, { cache: 'no-store' }),
      apiFetch(`/portfolios/${portfolioId}/market-insights`, { cache: 'no-store' }),
    ]).then(async ([rvRes, fiRes, tdRes, insightsRes]) => {
      if (cancelled) return;
      let rv: PerformancePoint[] | null = null;
      let fi: PerformancePoint[] = [];
      let td: TreasuryPerfPoint[] = [];
      let marketInsights: PortfolioMarketInsightsResponse | null = null;

      if (rvRes.status === 'fulfilled' && rvRes.value.ok) {
        const data = await rvRes.value.json().catch(() => null);
        if (Array.isArray(data) && data.length > 0) rv = data;
      }
      if (fiRes.status === 'fulfilled' && fiRes.value.ok) {
        const data = await fiRes.value.json().catch(() => null);
        if (Array.isArray(data)) fi = data;
      }
      if (tdRes.status === 'fulfilled' && tdRes.value.ok) {
        const data = await tdRes.value.json().catch(() => null);
        if (Array.isArray(data)) td = data;
      }
      if (insightsRes.status === 'fulfilled' && insightsRes.value.ok) {
        const data = await insightsRes.value.json().catch(() => null);
        if (data && !Array.isArray(data) && Array.isArray(data.range_52w)) {
          marketInsights = data;
        }
      }
      if (!cancelled) {
        setFetchedPerf({ portfolioId, rv, fi, td, marketInsights });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [portfolioId]);

  useEffect(() => {
    if (!portfolioId) return;
    let cancelled = false;

    apiFetch(`/portfolios/${portfolioId}/tax-preview`, { cache: 'no-store' })
      .then(async res => {
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => null);
        if (!cancelled && data && !Array.isArray(data) && Array.isArray(data.years)) {
          setFetchedTaxPreview({ key: taxRefreshKey, data: mapTaxPreviewApiResponse(data) });
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [portfolioId, taxRefreshKey]);

  const currentFetched = portfolioId && fetchedPerf?.portfolioId === portfolioId ? fetchedPerf : null;
  const baseRvPerformance = currentFetched && currentFetched.rv !== null ? currentFetched.rv : performanceData;
  const activeFiPerf = currentFetched?.fi ?? EMPTY_FI_PERF;
  const activeTdPerf = currentFetched?.td ?? EMPTY_TD_PERF;
  const activeMarketInsights = currentFetched?.marketInsights ?? null;
  const activeTaxPreview = portfolioId && fetchedTaxPreview?.key === taxRefreshKey ? fetchedTaxPreview.data : null;

  const macroRates = useMemo(
    () => inferMacroRatesFromPerformance(baseRvPerformance),
    [baseRvPerformance]
  );

  const overviewMetrics = useMemo(() => {
    const eqVal = positions.reduce((s, p) => s + (p.current_value || 0), 0);
    const eqCost = positions.reduce((s, p) => s + (p.total_cost || 0), 0);
    const fiVal = fiPositions.reduce((s, p) => s + (p.net_value || 0), 0);
    const fiCost = fiPositions.reduce((s, p) => s + (p.total_invested || 0), 0);
    const tdVal = treasuryPositions.reduce((s, p) => s + (p.net_value || 0), 0);
    const tdCost = treasuryPositions.reduce((s, p) => s + (p.total_invested || 0), 0);

    const currentTotalValue = eqVal + fiVal + tdVal;
    const totalInvested = eqCost + fiCost + tdCost;

    const baselineProjection = computePortfolioProjections({
      positions,
      fiPositions,
      treasuryPositions,
      dividends,
      macroRates,
      assumptions: {
        monthlyContribution: 0,
        adjustContributionByInflation: false,
        reinvestDividends: false,
        showRealValues: false,
        cdiAnnual: macroRates.cdiAnnual,
        ipcaAnnual: macroRates.ipcaAnnual,
        rvAppreciationRealAnnual: 4.0,
      },
    });

    const fixedAnnualCarry = (fiVal + tdVal) * (baselineProjection.weightedRfNetAnnual / 100);
    const forwardAnnualIncome = baselineProjection.shortTermCashFlow.totalProjectedDividends12m + fixedAnnualCarry;
    const forwardMonthlyIncome = forwardAnnualIncome / 12;
    const forwardYieldPct = currentTotalValue > 1e-6 ? (forwardAnnualIncome / currentTotalValue) * 100 : 0;
    const estimatedRealReturnPct = estimatePortfolioRealReturnPct({
      eqValue: eqVal,
      fixedValue: fiVal + tdVal,
      impliedRvDyAnnual: baselineProjection.impliedRvDyAnnual,
      weightedRfNetAnnual: baselineProjection.weightedRfNetAnnual,
      ipcaAnnual: macroRates.ipcaAnnual,
    });

    return {
      currentTotalValue,
      totalInvested,
      forwardAnnualIncome,
      forwardMonthlyIncome,
      forwardYieldPct,
      estimatedRealReturnPct,
    };
  }, [positions, fiPositions, treasuryPositions, dividends, macroRates]);

  const periodSummary = useMemo(() => {
    return computeConsolidatedPeriodSummary({
      rvPerf: baseRvPerformance,
      fiPerf: activeFiPerf,
      tdPerf: activeTdPerf,
      dividends,
      period: analysisPeriod,
      includeDividends,
      liveTotalValue: overviewMetrics.currentTotalValue,
      liveTotalInvested: overviewMetrics.totalInvested,
    });
  }, [
    baseRvPerformance,
    activeFiPerf,
    activeTdPerf,
    dividends,
    analysisPeriod,
    includeDividends,
    overviewMetrics.currentTotalValue,
    overviewMetrics.totalInvested,
  ]);

  const allTimeSummary = useMemo(() => {
    return computeConsolidatedPeriodSummary({
      rvPerf: baseRvPerformance,
      fiPerf: activeFiPerf,
      tdPerf: activeTdPerf,
      dividends,
      period: 'ALL',
      includeDividends: true,
      liveTotalValue: overviewMetrics.currentTotalValue,
      liveTotalInvested: overviewMetrics.totalInvested,
    });
  }, [
    baseRvPerformance,
    activeFiPerf,
    activeTdPerf,
    dividends,
    overviewMetrics.currentTotalValue,
    overviewMetrics.totalInvested,
  ]);

  const consolidatedPerformance = periodSummary.rebasedSeries;
  const activePeriodLabel = PERIOD_OPTIONS.find(opt => opt.id === analysisPeriod)!.label;
  const cadenceSummary = useMemo(() => computeContributionCadence(transactions), [transactions]);

  const handleNavigateToSection = (sectionId: string, targetTheme: HealthTargetTheme) => {
    if (analysisTheme !== 'all' && analysisTheme !== targetTheme) {
      setAnalysisTheme(targetTheme);
      requestAnimationFrame(() => {
        document.getElementById(sectionId)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
      return;
    }
    document.getElementById(sectionId)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  const showWealth = analysisTheme === 'all' || analysisTheme === 'wealth';
  const showFire = analysisTheme === 'all' || analysisTheme === 'wealth' || analysisTheme === 'fire';
  const showRiskMacro = analysisTheme === 'all' || analysisTheme === 'risk_macro';
  const showIncomeFund = analysisTheme === 'all' || analysisTheme === 'income_fundamentals';

  if (positions.length === 0 && fiPositions.length === 0 && treasuryPositions.length === 0) {
    return (
      <div className="text-center text-secondary" style={{ padding: '3rem' }}>
        <span className="font-mono text-muted mb-sm" style={{ display: 'block', marginBottom: '0.5rem', opacity: 0.5 }}>[ANALISE]</span>
        <p>Adicione ativos à carteira para visualizar a análise completa.</p>
      </div>
    );
  }

  const currency = kpiCurrency || 'BRL';

  return (
    <div className="flex-col gap-xl">
      {/* Barra rápida de navegação por tema */}
      <div
        data-testid="analysis-theme-bar"
        role="tablist"
        aria-label="Filtro por tema da análise"
        style={{
          display: 'flex',
          gap: '0.45rem',
          flexWrap: 'wrap',
          background: 'var(--panel-bg)',
          border: '1px solid var(--panel-border)',
          borderRadius: '12px',
          padding: '0.45rem',
        }}
      >
        {THEME_OPTIONS.map(opt => (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={analysisTheme === opt.id}
            onClick={() => setAnalysisTheme(opt.id)}
            className="font-mono text-xs font-bold"
            style={{
              padding: '0.42rem 0.85rem',
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              background: analysisTheme === opt.id ? 'var(--accent-gradient)' : 'transparent',
              color: analysisTheme === opt.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* 🩺 Saúde da Carteira & Diagnóstico Rápido */}
      {showWealth && (
        <PortfolioHealthScoreSection
          positions={positions}
          fiPositions={fiPositions}
          treasuryPositions={treasuryPositions}
          performanceData={consolidatedPerformance}
          transactions={transactions}
          currentTotalValue={overviewMetrics.currentTotalValue}
          forwardMonthlyIncome={overviewMetrics.forwardMonthlyIncome}
          forwardYieldPct={overviewMetrics.forwardYieldPct}
          onNavigateToSection={handleNavigateToSection}
        />
      )}

      {/* 🧭 SEÇÃO 0: Raio-X Consolidado da Carteira & Indexadores Macro */}
      {showWealth && (
        <AnalysisCard id="section-overview">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
          <SectionTitle
            emoji="🧭"
            title="Visão Consolidada da Carteira"
            subtitle="Retorno no período selecionado, evolução patrimonial consolidada e exposição por indexador macro"
          />

          <div className="flex-row gap-xs flex-wrap items-center">
            <div
              className="flex-row gap-xs"
              style={{ background: 'var(--input-bg)', padding: '0.2rem', borderRadius: '6px', border: '1px solid var(--panel-border)' }}
            >
              {PERIOD_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAnalysisPeriod(opt.id)}
                  className="font-mono text-xs font-bold"
                  style={{
                    padding: '0.25rem 0.6rem',
                    borderRadius: '4px',
                    border: 'none',
                    cursor: 'pointer',
                    background: analysisPeriod === opt.id ? 'var(--accent-gradient)' : 'transparent',
                    color: analysisPeriod === opt.id ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setIncludeDividends(v => !v)}
              className="font-mono text-xs font-semibold"
              style={{
                padding: '0.32rem 0.65rem',
                borderRadius: '6px',
                cursor: 'pointer',
                background: includeDividends ? 'var(--color-success-bg)' : 'var(--input-bg)',
                border: `1px solid ${includeDividends ? 'var(--color-success)' : 'var(--panel-border)'}`,
                color: includeDividends ? 'var(--color-success)' : 'var(--text-secondary)',
              }}
            >
              {includeDividends ? '💰 Retorno Total (c/ Proventos)' : '📈 Apenas Cotações'}
            </button>
          </div>
        </div>

        {periodSummary.effectiveStartDate && periodSummary.effectiveEndDate && (
          <div
            data-testid="consolidated-period-range"
            className="font-mono text-xs text-secondary"
            style={{ marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}
          >
            <span>
              Janela ({activePeriodLabel}):{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {formatIsoDateBr(periodSummary.effectiveStartDate)} → {formatIsoDateBr(periodSummary.effectiveEndDate)}
              </strong>
            </span>
            {periodSummary.isTruncatedByHistory && (
              <span
                style={{
                  background: 'var(--input-bg)',
                  border: '1px solid var(--panel-border)',
                  borderRadius: '4px',
                  padding: '0.1rem 0.45rem',
                  color: 'var(--accent-color)',
                }}
              >
                Desde o início da carteira
              </span>
            )}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.85rem', marginBottom: '1.25rem' }}>
          <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.1rem' }}>
            <div className="text-xs text-secondary font-mono uppercase">Patrimônio Consolidado</div>
            <div data-testid="overview-total-value" className="text-xl font-extrabold font-mono mt-xs" style={{ color: 'var(--text-primary)' }}>
              {formatMoney(overviewMetrics.currentTotalValue, currency)}
            </div>
            <div data-testid="overview-total-sub" className="text-xs text-secondary font-mono mt-xs">
              {analysisPeriod === 'ALL' || periodSummary.isTruncatedByHistory || periodSummary.rebasedSeries.length < 2
                ? `Capital Investido: ${formatMoney(overviewMetrics.totalInvested, currency)}`
                : `Início (${activePeriodLabel}): ${formatMoney(periodSummary.periodStartValue, currency)} · Aportes líq.: ${periodSummary.netContributionsInPeriod >= -1e-6 ? '+' : ''}${formatMoney(periodSummary.netContributionsInPeriod, currency)}`}
            </div>
          </div>

          <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.1rem' }}>
            <div className="text-xs text-secondary font-mono uppercase">
              {includeDividends ? `Retorno Total (${activePeriodLabel})` : `Valorização (${activePeriodLabel})`}
            </div>
            <div
              data-testid="overview-period-return-money"
              className={`text-xl font-extrabold font-mono mt-xs ${periodSummary.periodReturnMoney >= -1e-6 ? 'text-success' : 'text-danger'}`}
            >
              {periodSummary.periodReturnMoney >= -1e-6 ? '+' : ''}{formatMoney(periodSummary.periodReturnMoney, currency)}
            </div>
            <div data-testid="overview-period-return-pct" className="text-xs text-secondary font-mono mt-xs">
              {periodSummary.periodReturnPct >= -1e-6 ? '+' : ''}{periodSummary.periodReturnPct.toFixed(2)}% no período ·{' '}
              {includeDividends
                ? `Cotações/RF: ${formatMoney(periodSummary.periodCapitalGain, currency)}`
                : `Sem proventos (${formatMoney(periodSummary.dividendsInPeriod, currency)})`}
            </div>
          </div>

          <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.1rem' }}>
            <div className="text-xs text-secondary font-mono uppercase">Renda Passiva Projetada (12m)</div>
            <div className="text-xl font-extrabold font-mono mt-xs text-success">
              {formatMoney(overviewMetrics.forwardMonthlyIncome, currency)}/mês
            </div>
            <div className="text-xs text-secondary font-mono mt-xs">
              {formatMoney(overviewMetrics.forwardAnnualIncome, currency)}/ano · Yield {overviewMetrics.forwardYieldPct.toFixed(2)}% a.a.
            </div>
          </div>

          <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.1rem' }}>
            <div className="text-xs text-secondary font-mono uppercase">
              Proventos RV ({activePeriodLabel})
            </div>
            <div data-testid="overview-period-dividends" className="text-xl font-extrabold font-mono mt-xs text-accent">
              {formatMoney(periodSummary.dividendsInPeriod, currency)}
            </div>
            <div data-testid="overview-period-dividends-sub" className="text-xs text-secondary font-mono mt-xs">
              {analysisPeriod === 'ALL'
                ? `Média: ${formatMoney(periodSummary.dividendsInPeriod / periodSummary.periodMonthsApprox, currency)}/mês · CDI ${macroRates.cdiAnnual.toFixed(2)}% · IPCA ${macroRates.ipcaAnnual.toFixed(2)}%`
                : `Média: ${formatMoney(periodSummary.dividendsInPeriod / periodSummary.periodMonthsApprox, currency)}/mês · Total histórico: ${formatMoney(periodSummary.receivedDividendsAllTime, currency)}`}
            </div>
          </div>
        </div>

        {periodSummary.evolutionSeries.length >= 2 && (
          <div
            data-testid="consolidated-overview-chart"
            style={{
              background: 'var(--input-bg)',
              border: '1px solid var(--panel-border)',
              borderRadius: '12px',
              padding: '0.9rem 1rem 0.5rem',
              marginBottom: '1.25rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '0.5rem' }}>
              <span className="text-xs font-mono uppercase text-secondary">
                Evolução Patrimonial Consolidada ({activePeriodLabel})
              </span>
              <span className="text-xs font-mono text-secondary">
                {includeDividends ? 'Patrimônio + Proventos no período vs Capital Investido' : 'Patrimônio (Cotações + RF) vs Capital Investido'}
              </span>
            </div>
            <ResponsiveContainer width="100%" height={230}>
              <AreaChart data={periodSummary.evolutionSeries} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <defs>
                  <linearGradient id="consolidatedPatrimonyGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--accent-color)" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="var(--accent-color)" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--panel-border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="var(--text-secondary)"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  stroke="var(--text-secondary)"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={formatCompactAxisMoney}
                  width={54}
                />
                <Tooltip content={<ConsolidatedOverviewTooltip currency={currency} includeDividends={includeDividends} />} />
                <Area
                  type="monotone"
                  dataKey="displayValue"
                  name={includeDividends ? 'Patrimônio + Proventos' : 'Patrimônio Consolidado'}
                  stroke="var(--accent-color)"
                  strokeWidth={2}
                  fill="url(#consolidatedPatrimonyGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="totalInvested"
                  name="Capital Investido"
                  stroke="var(--color-success)"
                  strokeWidth={1.5}
                  strokeDasharray="5 4"
                  fill="transparent"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        </AnalysisCard>
      )}

      {/* 🏗️ Construção Patrimonial & TIR Pessoal (XIRR vs. TWRR) */}
      {showWealth && (
        <WealthOriginXirrSection
          currentTotalValue={overviewMetrics.currentTotalValue}
          totalInvested={overviewMetrics.totalInvested}
          dividends={dividends}
          transactions={transactions}
          twrrTotalPct={allTimeSummary.periodReturnPct}
          inceptionDateIso={allTimeSummary.effectiveStartDate ?? undefined}
          kpiCurrency={currency}
        />
      )}

      {/* 📅 Disciplina & Cadência de Aportes (DCA) */}
      {showWealth && (
        <ContributionCadenceSection
          transactions={transactions}
          kpiCurrency={currency}
          onGoToFire={() => handleNavigateToSection('section-fire', 'fire')}
        />
      )}

      {/* 🔮 SEÇÃO 1: Estimativas da Carteira (Curto, Médio e Longo Prazo) */}
      {showWealth && (
        <PortfolioProjectionsSection
          portfolioId={portfolioId}
          positions={positions}
          fiPositions={fiPositions}
          treasuryPositions={treasuryPositions}
          dividends={dividends}
          macroRates={macroRates}
          kpiCurrency={currency}
          rvPerf={baseRvPerformance}
          fiPerf={activeFiPerf}
          tdPerf={activeTdPerf}
        />
      )}

      {/* 🔥 Independência Financeira (FIRE) */}
      {showFire && (
        <FirePlanningSection
          currentTotalValue={overviewMetrics.currentTotalValue}
          forwardMonthlyIncome={overviewMetrics.forwardMonthlyIncome}
          forwardYieldPct={overviewMetrics.forwardYieldPct}
          estimatedRealReturnPct={overviewMetrics.estimatedRealReturnPct}
          suggestedMonthlyContribution={cadenceSummary.suggestedMonthlyContribution}
          kpiCurrency={currency}
        />
      )}

      {/* 📈 SEÇÃO 3: Comparação com Benchmarks */}
      {showWealth && (
        <PerformanceBenchmarkSection
          performanceData={consolidatedPerformance}
          periodLabel={activePeriodLabel}
          activePeriod={analysisPeriod}
          onPeriodChange={setAnalysisPeriod}
          includeDividends={includeDividends}
          onToggleDividends={() => setIncludeDividends(v => !v)}
          positions={positions}
          fiPositions={fiPositions}
          treasuryPositions={treasuryPositions}
        />
      )}

      {/* 🏆 Retorno Total por Ativo vs. CDI & Distância do Preço Médio */}
      {showWealth && (
        <AssetPerformanceVsCdiSection
          portfolioId={portfolioId}
          positions={positions}
          dividends={dividends}
          transactions={transactions}
          performanceData={consolidatedPerformance}
          cdiAnnual={macroRates.cdiAnnual}
          kpiCurrency={currency}
        />
      )}

      {/* 🎯 SEÇÃO 2: Alocação Estratégica & Rebalanceamento */}
      {showRiskMacro && (
        <StrategicAllocationSection
          positions={positions}
          fiPositions={fiPositions}
          treasuryPositions={treasuryPositions}
          kpiCurrency={currency}
        />
      )}

      {/* 🌡️ SEÇÃO 4: Termômetro de Risco & Concentração */}
      {showRiskMacro && (
        <RiskConcentrationSection
          portfolioId={portfolioId}
          positions={positions}
          fiPositions={fiPositions}
          treasuryPositions={treasuryPositions}
          performanceData={consolidatedPerformance}
          kpiCurrency={currency}
        />
      )}

      {/* 🔗 Correlação Real & Qualidade da Diversificação */}
      {showRiskMacro && (
        <CorrelationSection portfolioId={portfolioId} insights={activeMarketInsights} />
      )}

      {/* 🌪️ Teste de Estresse, Indexadores Macro & Liquidez RF */}
      {showRiskMacro && (
        <MacroStressSection
          positions={positions}
          fiPositions={fiPositions}
          treasuryPositions={treasuryPositions}
          macroRates={macroRates}
          forwardMonthlyIncome={overviewMetrics.forwardMonthlyIncome}
          kpiCurrency={currency}
        />
      )}

      {/* 💰 SEÇÃO 5: Geração & Fluxo de Renda Passiva */}
      {showIncomeFund && (
        <PassiveIncomeSection
          portfolioId={portfolioId}
          positions={positions}
          dividends={dividends}
          kpiCurrency={currency}
        />
      )}

      {/* 🏛️ SEÇÃO 6: Fundamentos e Valuation */}
      {showIncomeFund && (
        <FundamentalHealthSection
          portfolioId={portfolioId}
          positions={positions}
          fiPositions={fiPositions}
          treasuryPositions={treasuryPositions}
          kpiCurrency={currency}
        />
      )}

      {/* 📡 Prêmio de Risco vs. Renda Fixa & Ciclo de 52 Semanas */}
      {showIncomeFund && (
        <MarketCycleSpreadSection
          portfolioId={portfolioId}
          positions={positions}
          dividends={dividends}
          macroRates={macroRates}
          insights={activeMarketInsights}
        />
      )}

      {/* 💸 SEÇÃO 7: Eficiência Tributária */}
      {showIncomeFund && (
        <TaxEfficiencySection
          positions={positions}
          dividends={dividends}
          fiPositions={fiPositions}
          treasuryPositions={treasuryPositions}
          transactions={transactions}
          kpiCurrency={currency}
          serverIrpfPreview={activeTaxPreview}
        />
      )}
    </div>
  );
}
