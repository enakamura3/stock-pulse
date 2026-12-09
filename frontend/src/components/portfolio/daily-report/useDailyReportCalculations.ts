import { useState, useMemo } from 'react';
import {
  Position,
  FixedIncomePosition,
  TreasuryPosition,
  CalculatedDividend,
  PerformancePoint,
  MarketBenchmarks,
} from '../types';
import {
  calculateDailyFixedIncomeRate,
  calculateEstimatedDailyGain,
  getLocalDateString,
  inferMacroRatesFromPerformance,
} from '../helpers';
import {
  SortKey,
  SortDir,
  EnrichedPosition,
  AssetTypeBadge,
  DailyReportCalculations,
  DayOpportunity,
  FixedIncomeMaturityAlert,
} from './types';

// Helper: calcula a taxa de câmbio de uma posição para a moeda base
export function getExchangeRate(pos: Position, kpiCurrency: string = 'BRL'): number {
  const price = pos.current_price ?? 0;
  const qty = pos.quantity ?? 0;
  const val = pos.current_value ?? 0;
  if (price > 1e-6 && qty > 1e-6 && val > 1e-6) {
    return val / (price * qty);
  }
  if (pos.currency && pos.currency.toUpperCase() === kpiCurrency.toUpperCase()) {
    return 1.0;
  }
  return 0.0;
}

// Helper: retorna o rótulo de tipo de ativo
export function getAssetTypeBadge(pos: Position): AssetTypeBadge | null {
  const type = (pos.type || '').toUpperCase();
  if (type === 'FII' || type === 'FIAGRO') return { label: type === 'FIAGRO' ? 'Fiagro' : 'FII', color: 'var(--color-warning)' };
  if (type === 'ETF' || type === 'ETF_BR' || type === 'ETF_US') return { label: 'ETF', color: 'var(--color-info)' };
  if (type === 'BDR') return { label: 'BDR', color: 'var(--color-warning)' };
  if (type === 'STOCK' || type === 'STOCK_BR' || type === 'STOCK_US' || type === 'AÇÃO' || type === 'ACAO') {
    return { label: 'Ação', color: 'var(--color-success)' };
  }
  if (type === 'CRYPTO') return { label: 'Crypto', color: 'var(--color-warning)' };
  return null;
}

function diffCalendarDays(targetIso: string | undefined, baseDateStr: string): number | null {
  if (!targetIso || targetIso.startsWith('0001')) return null;
  const datePart = targetIso.split('T')[0];
  const parts = datePart.split('-').map(Number);
  const baseParts = baseDateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  const targetMs = Date.UTC(parts[0], parts[1] - 1, parts[2]);
  const baseMs = Date.UTC(baseParts[0], baseParts[1] - 1, baseParts[2]);
  return Math.round((targetMs - baseMs) / (1000 * 60 * 60 * 24));
}

export function useDailyReportCalculations(
  positions: Position[] = [],
  fiPositions: FixedIncomePosition[] = [],
  treasuryPositions: TreasuryPosition[] = [],
  dividends: CalculatedDividend[] = [],
  kpiCurrency: string = 'BRL',
  refDate?: Date | null,
  performanceData: PerformancePoint[] = [],
  benchmarks?: MarketBenchmarks | null
): DailyReportCalculations {
  const [sortKey, setSortKey] = useState<SortKey>('impact');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  const todayStr = useMemo(() => {
    return getLocalDateString(refDate || new Date());
  }, [refDate]);

  const macroRates = useMemo(() => inferMacroRatesFromPerformance(performanceData), [performanceData]);

  // Proventos de hoje e radar dos próximos 7 dias
  const { todayDividends, totalTodayDividends, upcomingPayments7d, upcomingCumDates7d } = useMemo(() => {
    const todayList: CalculatedDividend[] = [];
    const upcomingPayList: CalculatedDividend[] = [];
    const upcomingCumList: CalculatedDividend[] = [];

    (dividends || []).forEach(d => {
      const payDiff = diffCalendarDays(d.payment_date, todayStr);
      if (payDiff === 0) {
        todayList.push(d);
      } else if (!d.is_accrued && payDiff !== null && payDiff >= 1 && payDiff <= 7) {
        upcomingPayList.push(d);
      }

      if (!d.is_accrued) {
        const cumDiff = diffCalendarDays(d.cum_date, todayStr);
        if (cumDiff !== null && cumDiff >= 0 && cumDiff <= 7) {
          upcomingCumList.push(d);
        }
      }
    });

    const todaySum = todayList.reduce((acc, d) => acc + (d.net_amount || d.gross_amount || 0), 0);
    upcomingPayList.sort((a, b) => (a.payment_date || '').localeCompare(b.payment_date || ''));
    upcomingCumList.sort((a, b) => (a.cum_date || '').localeCompare(b.cum_date || ''));

    return {
      todayDividends: todayList,
      totalTodayDividends: todaySum,
      upcomingPayments7d: upcomingPayList,
      upcomingCumDates7d: upcomingCumList,
    };
  }, [dividends, todayStr]);

  // Totais diários da carteira (RV Intraday + Carrego Diário RF & Tesouro)
  const {
    equityDailyChange,
    totalDailyChange,
    totalPortfolioValue,
    totalEstimatedFixedIncomeGain,
    fiDailyGain,
    treasuryDailyGain,
    totalFixedIncomeValue,
    totalTreasuryValue,
    alphaVsIbovPp,
    fxEffectToday,
  } = useMemo(() => {
    let eqDailyChange = 0;
    let eqValue = 0;
    let domesticEqValue = 0;
    let domesticEqDailyChange = 0;
    let usdExposureBRL = 0;

    positions.forEach(pos => {
      const rate = getExchangeRate(pos, kpiCurrency);
      const posDailyChange = (pos.daily_change ?? 0) * (pos.quantity ?? 0) * rate;
      const posVal = pos.current_value ?? 0;

      eqDailyChange += posDailyChange;
      eqValue += posVal;

      const isUSD = pos.currency?.toUpperCase() === 'USD' || pos.type === 'STOCK_US' || pos.type === 'ETF_US';
      if (isUSD && posVal > 1e-6) {
        usdExposureBRL += posVal;
      }

      const isDomestic = !isUSD && pos.type !== 'BDR' && pos.type !== 'CRYPTO';
      if (isDomestic) {
        domesticEqValue += posVal;
        domesticEqDailyChange += posDailyChange;
      }
    });

    const fiValue = fiPositions.reduce((s, p) => s + (p.net_value ?? 0), 0);
    const tdValue = treasuryPositions.reduce((s, p) => s + (p.net_value ?? 0), 0);
    const portfolioValue = eqValue + fiValue + tdValue;

    const totalFIDailyGain = fiPositions.reduce((acc, p) => {
      const indexer = p.asset?.indexer || p.asset?.debt_type || '';
      const bench = indexer.toUpperCase() === 'SELIC' ? macroRates.selicAnnual : macroRates.cdiAnnual;
      const rate = calculateDailyFixedIncomeRate(indexer, p.asset?.rate ?? 0, bench, macroRates.ipcaAnnual);
      return acc + calculateEstimatedDailyGain(p.net_value ?? 0, rate);
    }, 0);

    const totalTreasuryDailyGain = treasuryPositions.reduce((acc, p) => {
      const bench = p.treasury_type === 'SELIC' ? macroRates.selicAnnual : macroRates.cdiAnnual;
      const rate = calculateDailyFixedIncomeRate(p.treasury_type, p.contracted_rate ?? 0, bench, macroRates.ipcaAnnual);
      return acc + calculateEstimatedDailyGain(p.net_value ?? 0, rate);
    }, 0);

    const fiCarry = totalFIDailyGain + totalTreasuryDailyGain;
    const consolidatedDailyChange = eqDailyChange + fiCarry;

    let computedAlpha: number | null = null;
    const domPrev = domesticEqValue - domesticEqDailyChange;
    if (domPrev > 1e-6 && domesticEqValue > 1e-6 && benchmarks?.ibov) {
      const domPct = (domesticEqDailyChange / domPrev) * 100;
      computedAlpha = Number((domPct - benchmarks.ibov.change_percent).toFixed(2));
    }

    let computedFxEffect: number | null = null;
    if (kpiCurrency === 'BRL' && usdExposureBRL > 1e-6 && benchmarks?.usd_brl) {
      computedFxEffect = usdExposureBRL * (benchmarks.usd_brl.change_percent / 100);
    }

    return {
      equityDailyChange: eqDailyChange,
      totalDailyChange: consolidatedDailyChange,
      totalPortfolioValue: portfolioValue,
      totalEstimatedFixedIncomeGain: fiCarry,
      fiDailyGain: totalFIDailyGain,
      treasuryDailyGain: totalTreasuryDailyGain,
      totalFixedIncomeValue: fiValue,
      totalTreasuryValue: tdValue,
      alphaVsIbovPp: computedAlpha,
      fxEffectToday: computedFxEffect,
    };
  }, [positions, fiPositions, treasuryPositions, kpiCurrency, macroRates, benchmarks]);

  const previousTotalValue = totalPortfolioValue - totalDailyChange;
  const totalDailyPercent = Math.abs(previousTotalValue) > 1e-6
    ? (totalDailyChange / previousTotalValue) * 100
    : 0;

  const isDailyPos = totalDailyChange >= -1e-6;

  // Enriquece todas as posições com campos calculados para o resumo
  const enrichedPositions: EnrichedPosition[] = useMemo(() => {
    return positions.map(pos => {
      const percent = pos.daily_change_percent ?? 0;
      const absChange = pos.daily_change ?? 0;
      const currentPrice = pos.current_price ?? 0;
      const previousClose = (pos.previous_close != null && pos.previous_close > 1e-6)
        ? pos.previous_close
        : currentPrice - absChange;
      const qty = pos.quantity ?? 0;
      const rate = getExchangeRate(pos, kpiCurrency);
      const impact = absChange * qty * rate;
      const portfolioWeight = totalPortfolioValue > 1e-6
        ? ((pos.current_value ?? 0) / totalPortfolioValue) * 100
        : 0;
      return { pos, percent, absChange, currentPrice, previousClose, qty, rate, impact, portfolioWeight };
    });
  }, [positions, kpiCurrency, totalPortfolioValue]);

  const breadth = useMemo(() => {
    let up = 0;
    let down = 0;
    let flat = 0;
    enrichedPositions.forEach(item => {
      if (item.currentPrice <= 1e-6) return;
      if (item.percent > 1e-4) up++;
      else if (item.percent < -1e-4) down++;
      else flat++;
    });
    return { up, down, flat };
  }, [enrichedPositions]);

  // Oportunidades no pregão (quedas > 1% em ativos descontados por Bazin/Graham/P/VP)
  const dayOpportunities: DayOpportunity[] = useMemo(() => {
    const opportunities: DayOpportunity[] = [];
    enrichedPositions.forEach(({ pos, percent, currentPrice }) => {
      if (currentPrice <= 1e-6 || percent >= -1.0) return;

      const candidates: { targetLabel: string; discountPct: number }[] = [];
      if (pos.bazin_value && pos.bazin_value > 1e-6) {
        const disc = ((pos.bazin_value - currentPrice) / pos.bazin_value) * 100;
        if (disc > 5) candidates.push({ targetLabel: 'Abaixo do Preço-Teto Bazin', discountPct: disc });
      }
      if (pos.graham_value && pos.graham_value > 1e-6) {
        const disc = ((pos.graham_value - currentPrice) / pos.graham_value) * 100;
        if (disc > 5) candidates.push({ targetLabel: 'Abaixo do Valor Graham', discountPct: disc });
      }
      const upperType = (pos.type || '').toUpperCase();
      if ((upperType === 'FII' || upperType === 'FIAGRO') && pos.pvp && pos.pvp > 1e-6 && pos.pvp < 0.98) {
        const disc = (1 - pos.pvp) * 100;
        candidates.push({ targetLabel: `P/VP ${pos.pvp.toFixed(2)}`, discountPct: disc });
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => b.discountPct - a.discountPct);
        const badge = getAssetTypeBadge(pos);
        opportunities.push({
          ticker: pos.ticker,
          typeLabel: badge?.label || pos.type,
          dailyPercent: percent,
          currentPrice,
          currency: pos.currency || kpiCurrency,
          targetLabel: candidates[0].targetLabel,
          discountPct: candidates[0].discountPct,
        });
      }
    });
    return opportunities.sort((a, b) => b.discountPct - a.discountPct).slice(0, 5);
  }, [enrichedPositions, kpiCurrency]);

  // Alertas acionáveis de vencimento para Renda Fixa & Tesouro (vencidos ou <= 30 dias)
  const maturityAlerts: FixedIncomeMaturityAlert[] = useMemo(() => {
    const alerts: FixedIncomeMaturityAlert[] = [];

    fiPositions.forEach(p => {
      const hasValidMaturity = Boolean(p.asset?.maturity_date && !p.asset.maturity_date.startsWith('0001'));
      const days = p.days_to_maturity;
      const isMatured = Boolean(p.is_matured) || (hasValidMaturity && typeof days === 'number' && days <= 0);
      const isNear = !isMatured && hasValidMaturity && typeof days === 'number' && days > 0 && days <= 30;
      if (isMatured || isNear) {
        alerts.push({
          id: p.asset.id,
          label: `${p.asset.institution} · ${p.asset.type}`,
          category: 'Renda Fixa',
          daysToMaturity: typeof days === 'number' ? days : 0,
          isMatured,
          netValue: p.net_value ?? 0,
        });
      }
    });

    treasuryPositions.forEach(p => {
      const hasValidMaturity = Boolean(p.maturity_date && !p.maturity_date.startsWith('0001'));
      const days = p.days_to_maturity;
      const isMatured = Boolean(p.is_matured) || (hasValidMaturity && typeof days === 'number' && days <= 0);
      const isNear = !isMatured && hasValidMaturity && typeof days === 'number' && days > 0 && days <= 30;
      if (isMatured || isNear) {
        alerts.push({
          id: p.transaction_id,
          label: p.ticker,
          category: 'Tesouro Direto',
          daysToMaturity: typeof days === 'number' ? days : 0,
          isMatured,
          netValue: p.net_value ?? 0,
        });
      }
    });

    return alerts.sort((a, b) => {
      if (a.isMatured !== b.isMatured) return a.isMatured ? -1 : 1;
      return a.daysToMaturity - b.daysToMaturity;
    });
  }, [fiPositions, treasuryPositions]);

  // Ordenação interativa
  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const sortedRows = useMemo(() => {
    return [...enrichedPositions].sort((a, b) => {
      let aVal: number | string = 0;
      let bVal: number | string = 0;
      switch (sortKey) {
        case 'ticker': aVal = a.pos.ticker; bVal = b.pos.ticker; break;
        case 'previousClose': aVal = a.previousClose; bVal = b.previousClose; break;
        case 'current_price': aVal = a.currentPrice; bVal = b.currentPrice; break;
        case 'daily_change': aVal = a.absChange; bVal = b.absChange; break;
        case 'daily_change_percent': aVal = a.percent; bVal = b.percent; break;
        case 'impact': aVal = a.impact; bVal = b.impact; break;
      }
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return sortDir === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      }
      return sortDir === 'asc' ? (aVal as number) - (bVal as number) : (bVal as number) - (aVal as number);
    });
  }, [enrichedPositions, sortKey, sortDir]);

  // Top 5 altas e baixas (por % e por impacto em R$)
  const { topRisers, topFallers, topRisersByImpact, topFallersByImpact } = useMemo(() => {
    const sortedByPercent = [...enrichedPositions].sort((a, b) => b.percent - a.percent);
    const sortedByImpact = [...enrichedPositions].sort((a, b) => b.impact - a.impact);
    return {
      topRisers: sortedByPercent.filter(r => r.percent > 1e-6).slice(0, 5),
      topFallers: [...sortedByPercent].reverse().filter(r => r.percent < -1e-6).slice(0, 5),
      topRisersByImpact: sortedByImpact.filter(r => r.impact > 1e-6).slice(0, 5),
      topFallersByImpact: [...sortedByImpact].reverse().filter(r => r.impact < -1e-6).slice(0, 5),
    };
  }, [enrichedPositions]);

  return {
    equityDailyChange,
    totalDailyChange,
    totalPortfolioValue,
    totalDailyPercent,
    isDailyPos,
    totalEstimatedFixedIncomeGain,
    fiDailyGain,
    treasuryDailyGain,
    totalFixedIncomeValue,
    totalTreasuryValue,
    breadth,
    alphaVsIbovPp,
    fxEffectToday,
    todayDividends,
    totalTodayDividends,
    upcomingPayments7d,
    upcomingCumDates7d,
    dayOpportunities,
    maturityAlerts,
    enrichedPositions,
    sortedRows,
    topRisers,
    topFallers,
    topRisersByImpact,
    topFallersByImpact,
    sortKey,
    sortDir,
    handleSort,
    getAssetTypeBadge,
  };
}
