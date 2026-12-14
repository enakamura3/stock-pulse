import React, { useState, useEffect, useCallback } from 'react';
import { Position, FixedIncomePosition, TreasuryPosition, CalculatedDividend, MarketBenchmarks, PerformancePoint } from './types';
import { getMarketStatus } from '@/lib/marketHours';
import { apiFetch } from '@/lib/api';
import MarketBenchmarksBar from './MarketBenchmarksBar';
import { useDailyReportCalculations } from './daily-report/useDailyReportCalculations';
import DailyReportEmptyState from './daily-report/DailyReportEmptyState';
import DailyReportHero from './daily-report/DailyReportHero';
import DailyReportDividendsToday from './daily-report/DailyReportDividendsToday';
import DailyReportTopMovers from './daily-report/DailyReportTopMovers';
import DailyReportTable from './daily-report/DailyReportTable';
import DailyReportFixedIncome from './daily-report/DailyReportFixedIncome';

export interface DailyReportProps {
  portfolioId?: string;
  positions: Position[];
  fiPositions?: FixedIncomePosition[];
  treasuryPositions?: TreasuryPosition[];
  dividends?: CalculatedDividend[];
  performanceData?: PerformancePoint[];
  benchmarks?: MarketBenchmarks | null;
  kpiCurrency: string;
  lastFetchedAt?: Date | null;
  onRefresh?: () => Promise<void> | void;
  isRefreshing?: boolean;
  onGoToAssets?: () => void;
}

export default function DailyReport({
  portfolioId,
  positions = [],
  fiPositions = [],
  treasuryPositions = [],
  dividends = [],
  performanceData = [],
  benchmarks,
  kpiCurrency,
  lastFetchedAt,
  onRefresh,
  isRefreshing = false,
  onGoToAssets,
}: DailyReportProps) {
  const [fetchedBenchmarks, setFetchedBenchmarks] = useState<MarketBenchmarks | null>(null);
  const [isLoadingBenchmarks, setIsLoadingBenchmarks] = useState(false);

  const fetchBenchmarksData = useCallback(() => {
    if (benchmarks !== undefined) return;
    setIsLoadingBenchmarks(true);
    apiFetch('/market/benchmarks')
      .then(res => {
        if (res.ok) return res.json();
        return null;
      })
      .then(data => {
        if (data) {
          setFetchedBenchmarks(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        setIsLoadingBenchmarks(false);
      });
  }, [benchmarks]);

  useEffect(() => {
    fetchBenchmarksData();
  }, [fetchBenchmarksData]);

  const handleRefresh = async () => {
    if (onRefresh) {
      await onRefresh();
    }
    if (benchmarks === undefined) {
      fetchBenchmarksData();
    }
  };

  const activeBenchmarks = benchmarks !== undefined ? benchmarks : fetchedBenchmarks;

  const refDate = lastFetchedAt ? new Date(lastFetchedAt) : new Date();
  const lastUpdateStr = refDate.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });

  const marketStatus = getMarketStatus(refDate);

  const calculations = useDailyReportCalculations(
    positions,
    fiPositions,
    treasuryPositions,
    dividends,
    kpiCurrency,
    refDate,
    performanceData,
    activeBenchmarks
  );

  const hasNoData = positions.length === 0 && fiPositions.length === 0 && treasuryPositions.length === 0;
  if (hasNoData) {
    return <DailyReportEmptyState onGoToAssets={onGoToAssets} />;
  }

  return (
    <div className="flex-col gap-xl w-full">
      {/* Card principal Hero: Variação Total Diária */}
      <DailyReportHero
        marketStatus={marketStatus}
        equityDailyChange={calculations.equityDailyChange}
        totalDailyChange={calculations.totalDailyChange}
        totalDailyPercent={calculations.totalDailyPercent}
        isDailyPos={calculations.isDailyPos}
        kpiCurrency={kpiCurrency}
        lastUpdateStr={lastUpdateStr}
        isRefreshing={isRefreshing}
        onRefresh={onRefresh ? handleRefresh : undefined}
        totalEstimatedFixedIncomeGain={calculations.totalEstimatedFixedIncomeGain}
        breadth={calculations.breadth}
        alphaVsIbovPp={calculations.alphaVsIbovPp}
        fxEffectToday={calculations.fxEffectToday}
      />

      {/* Benchmarks de Mercado */}
      <MarketBenchmarksBar benchmarks={activeBenchmarks} isLoading={isLoadingBenchmarks} />

      {/* Seção Proventos Creditados Hoje + Radar da Semana & Oportunidades */}
      <DailyReportDividendsToday
        todayDividends={calculations.todayDividends}
        totalTodayDividends={calculations.totalTodayDividends}
        upcomingPayments7d={calculations.upcomingPayments7d}
        upcomingCumDates7d={calculations.upcomingCumDates7d}
        dayOpportunities={calculations.dayOpportunities}
        kpiCurrency={kpiCurrency}
        portfolioId={portfolioId}
      />

      {/* Cards: Maiores Altas e Baixas */}
      <DailyReportTopMovers
        topRisers={calculations.topRisers}
        topFallers={calculations.topFallers}
        topRisersByImpact={calculations.topRisersByImpact}
        topFallersByImpact={calculations.topFallersByImpact}
        kpiCurrency={kpiCurrency}
        portfolioId={portfolioId}
        getAssetTypeBadge={calculations.getAssetTypeBadge}
      />

      {/* Tabela: Resumo Completo de Renda Variável */}
      <DailyReportTable
        positions={positions}
        fiPositions={fiPositions}
        treasuryPositions={treasuryPositions}
        sortedRows={calculations.sortedRows}
        sortKey={calculations.sortKey}
        sortDir={calculations.sortDir}
        onSort={calculations.handleSort}
        kpiCurrency={kpiCurrency}
        portfolioId={portfolioId}
        getAssetTypeBadge={calculations.getAssetTypeBadge}
      />

      {/* Carrego Diário & Vencimentos de Renda Fixa e Tesouro Direto */}
      <DailyReportFixedIncome
        fiPositions={fiPositions}
        treasuryPositions={treasuryPositions}
        fiDailyGain={calculations.fiDailyGain}
        treasuryDailyGain={calculations.treasuryDailyGain}
        totalFixedIncomeValue={calculations.totalFixedIncomeValue}
        totalTreasuryValue={calculations.totalTreasuryValue}
        maturityAlerts={calculations.maturityAlerts}
        kpiCurrency={kpiCurrency}
      />
    </div>
  );
}
