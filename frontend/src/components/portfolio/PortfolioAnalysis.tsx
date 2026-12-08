'use client';

import React, { useEffect, useMemo, useState } from 'react';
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
  computeMacroIndexerExposure,
  consolidateAndRebasePerformance,
} from './analysis/consolidatedPerformance';
import { computePortfolioProjections } from './analysis/projections';
import PortfolioProjectionsSection from './analysis/PortfolioProjectionsSection';
import StrategicAllocationSection from './analysis/StrategicAllocationSection';
import PerformanceBenchmarkSection from './analysis/PerformanceBenchmarkSection';
import RiskConcentrationSection from './analysis/RiskConcentrationSection';
import PassiveIncomeSection from './analysis/PassiveIncomeSection';
import FundamentalHealthSection from './analysis/FundamentalHealthSection';
import TaxEfficiencySection from './analysis/TaxEfficiencySection';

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
  { id: '6M', label: '6M' },
  { id: '1Y', label: '1A' },
  { id: '2Y', label: '2A' },
  { id: 'YTD', label: 'YTD' },
  { id: 'ALL', label: 'Tudo' },
];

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
  const [analysisPeriod, setAnalysisPeriod] = useState<AnalysisPeriod>('ALL');
  const [includeDividends, setIncludeDividends] = useState<boolean>(true);
  const [fetchedRvPerf, setFetchedRvPerf] = useState<PerformancePoint[] | null>(null);
  const [fetchedFiPerf, setFetchedFiPerf] = useState<PerformancePoint[]>([]);
  const [fetchedTdPerf, setFetchedTdPerf] = useState<TreasuryPerfPoint[]>([]);

  useEffect(() => {
    if (!portfolioId) return;
    let cancelled = false;

    Promise.allSettled([
      apiFetch(`/portfolios/${portfolioId}/performance?period=ALL`, { cache: 'no-store' }),
      apiFetch(`/portfolios/${portfolioId}/fixed-income/performance?period=ALL`, { cache: 'no-store' }),
      apiFetch(`/portfolios/${portfolioId}/treasury/performance`, { cache: 'no-store' }),
    ]).then(async ([rvRes, fiRes, tdRes]) => {
      if (cancelled) return;
      if (rvRes.status === 'fulfilled' && rvRes.value.ok) {
        const data = await rvRes.value.json().catch(() => null);
        if (!cancelled && Array.isArray(data)) setFetchedRvPerf(data);
      }
      if (fiRes.status === 'fulfilled' && fiRes.value.ok) {
        const data = await fiRes.value.json().catch(() => null);
        if (!cancelled && Array.isArray(data)) setFetchedFiPerf(data);
      }
      if (tdRes.status === 'fulfilled' && tdRes.value.ok) {
        const data = await tdRes.value.json().catch(() => null);
        if (!cancelled && Array.isArray(data)) setFetchedTdPerf(data);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [portfolioId]);

  const baseRvPerformance = useMemo(() => {
    if (fetchedRvPerf && fetchedRvPerf.length > 0) return fetchedRvPerf;
    return performanceData;
  }, [fetchedRvPerf, performanceData]);

  const consolidatedPerformance = useMemo(() => {
    return consolidateAndRebasePerformance({
      rvPerf: baseRvPerformance,
      fiPerf: fetchedFiPerf,
      tdPerf: fetchedTdPerf,
      dividends,
      period: analysisPeriod,
      includeDividends,
    });
  }, [baseRvPerformance, fetchedFiPerf, fetchedTdPerf, dividends, analysisPeriod, includeDividends]);

  const macroRates = useMemo(
    () => inferMacroRatesFromPerformance(baseRvPerformance),
    [baseRvPerformance]
  );

  const macroExposure = useMemo(
    () => computeMacroIndexerExposure(positions, fiPositions, treasuryPositions),
    [positions, fiPositions, treasuryPositions]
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
    const capitalGain = currentTotalValue - totalInvested;

    const now = new Date();
    const receivedDividendsTotal = dividends.reduce((sum, d) => {
      if (d.is_accrued) return sum;
      if (d.payment_date && !d.payment_date.startsWith('0001')) {
        const pDate = new Date(d.payment_date);
        if (pDate > now) return sum;
      }
      return sum + (d.net_amount || 0);
    }, 0);

    const totalReturnWithDiv = capitalGain + receivedDividendsTotal;
    const totalReturnWithDivPct = totalInvested > 1e-6 ? (totalReturnWithDiv / totalInvested) * 100 : 0;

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

    return {
      currentTotalValue,
      totalInvested,
      capitalGain,
      receivedDividendsTotal,
      totalReturnWithDiv,
      totalReturnWithDivPct,
      forwardAnnualIncome,
      forwardMonthlyIncome,
      forwardYieldPct,
    };
  }, [positions, fiPositions, treasuryPositions, dividends, macroRates]);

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
      {/* 🧭 SEÇÃO 0: Raio-X Consolidado da Carteira & Indexadores Macro */}
      <AnalysisCard id="section-overview">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
          <SectionTitle
            emoji="🧭"
            title="Visão Consolidada da Carteira"
            subtitle="Retorno total (valorização + proventos), geração estimada de renda e exposição por indexador macro"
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

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.85rem', marginBottom: '1.25rem' }}>
          <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.1rem' }}>
            <div className="text-xs text-secondary font-mono uppercase">Patrimônio Consolidado</div>
            <div className="text-xl font-extrabold font-mono mt-xs" style={{ color: 'var(--text-primary)' }}>
              {formatMoney(overviewMetrics.currentTotalValue, currency)}
            </div>
            <div className="text-xs text-secondary font-mono mt-xs">
              Capital Investido: {formatMoney(overviewMetrics.totalInvested, currency)}
            </div>
          </div>

          <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '0.95rem 1.1rem' }}>
            <div className="text-xs text-secondary font-mono uppercase">Retorno Total (c/ Proventos)</div>
            <div
              className={`text-xl font-extrabold font-mono mt-xs ${overviewMetrics.totalReturnWithDiv >= 0 ? 'text-success' : 'text-danger'}`}
            >
              {overviewMetrics.totalReturnWithDiv >= 0 ? '+' : ''}{formatMoney(overviewMetrics.totalReturnWithDiv, currency)}
            </div>
            <div className="text-xs text-secondary font-mono mt-xs">
              {overviewMetrics.totalReturnWithDivPct >= 0 ? '+' : ''}{overviewMetrics.totalReturnWithDivPct.toFixed(2)}% · Valorização: {formatMoney(overviewMetrics.capitalGain, currency)}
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
            <div className="text-xs text-secondary font-mono uppercase">Proventos RV Recebidos</div>
            <div className="text-xl font-extrabold font-mono mt-xs text-accent">
              {formatMoney(overviewMetrics.receivedDividendsTotal, currency)}
            </div>
            <div className="text-xs text-secondary font-mono mt-xs">
              Taxas Macro: CDI {macroRates.cdiAnnual.toFixed(2)}% · IPCA {macroRates.ipcaAnnual.toFixed(2)}%
            </div>
          </div>
        </div>

        {/* Barra de Exposição por Indexador Macro */}
        {macroExposure.length > 0 && (
          <div>
            <div className="text-xs font-mono uppercase text-secondary mb-xs">
              Exposição por Indexador Econômico
            </div>
            <div style={{ display: 'flex', height: '10px', borderRadius: '6px', overflow: 'hidden', marginBottom: '0.6rem' }}>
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
      </AnalysisCard>

      {/* 🔮 SEÇÃO 1: Estimativas da Carteira (Curto, Médio e Longo Prazo) */}
      <PortfolioProjectionsSection
        positions={positions}
        fiPositions={fiPositions}
        treasuryPositions={treasuryPositions}
        dividends={dividends}
        macroRates={macroRates}
        kpiCurrency={currency}
      />

      {/* 🎯 SEÇÃO 2: Alocação Estratégica & Rebalanceamento */}
      <StrategicAllocationSection
        positions={positions}
        fiPositions={fiPositions}
        treasuryPositions={treasuryPositions}
        kpiCurrency={currency}
      />

      {/* 📈 SEÇÃO 3: Comparação com Benchmarks */}
      <PerformanceBenchmarkSection
        performanceData={consolidatedPerformance}
      />

      {/* 🌡️ SEÇÃO 4: Termômetro de Risco & Concentração */}
      <RiskConcentrationSection
        positions={positions}
        fiPositions={fiPositions}
        treasuryPositions={treasuryPositions}
        performanceData={consolidatedPerformance}
        kpiCurrency={currency}
      />

      {/* 💰 SEÇÃO 5: Geração & Fluxo de Renda Passiva */}
      <PassiveIncomeSection
        positions={positions}
        dividends={dividends}
        kpiCurrency={currency}
      />

      {/* 🏛️ SEÇÃO 6: Fundamentos e Liquidez */}
      <FundamentalHealthSection
        positions={positions}
        fiPositions={fiPositions}
        treasuryPositions={treasuryPositions}
        kpiCurrency={currency}
      />

      {/* 💸 SEÇÃO 7: Eficiência Tributária */}
      <TaxEfficiencySection
        positions={positions}
        dividends={dividends}
        fiPositions={fiPositions}
        treasuryPositions={treasuryPositions}
        transactions={transactions}
        kpiCurrency={currency}
      />
    </div>
  );
}
