import React, { useMemo, useState, useEffect } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { useThemeOptional } from '@/components/ThemeProvider';
import { Position, CalculatedDividend } from '../types';
import { formatMoney } from '../helpers';
import { DIVIDENDS_COLORS } from './constants';
import { SectionTitle, AnalysisCard, StatPill, AlertBadge, ProgressBar, InfoTooltip } from './sharedComponents';
import { computeAssetDividendPayback } from './phase1Analytics';
import { computeDividendSeasonalityAndGrowth, DividendGrowthStatus } from './phase4Analytics';
import TickerLink from '@/components/ui/TickerLink';

interface PassiveIncomeSectionProps {
  portfolioId?: string;
  positions: Position[];
  dividends: CalculatedDividend[];
  kpiCurrency: string;
}

const MONTHS_FOR_YIELD = 12;

const GROWTH_META: Record<DividendGrowthStatus, { label: string; color: string }> = {
  growing: { label: '↑ Crescendo', color: 'var(--color-success)' },
  cutting: { label: '↓ Corte', color: 'var(--color-danger)' },
  stable: { label: '= Estável', color: 'var(--text-secondary)' },
  new: { label: '✨ Novo', color: 'var(--color-info)' },
};

function parseDividendDate(dateStr?: string): Date | null {
  if (!dateStr || dateStr.startsWith('0001')) return null;
  const parts = dateStr.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

export default function PassiveIncomeSection({
  portfolioId,
  positions,
  dividends,
  kpiCurrency,
}: PassiveIncomeSectionProps) {
  const themeContext = useThemeOptional();
  const isLight = themeContext?.theme === 'light';
  const strokeColor = isLight ? 'rgba(0, 0, 0, 0.5)' : 'rgba(255, 255, 255, 0.4)';
  const gridColor = isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.05)';
  const currency = kpiCurrency || 'BRL';

  const [monthlyGoal, setMonthlyGoal] = useState<number>(0);
  const [goalInput, setGoalInput] = useState<string>('');
  const [editingGoal, setEditingGoal] = useState<boolean>(false);
  const [showPayback, setShowPayback] = useState<boolean>(false);
  const [showSeasonality, setShowSeasonality] = useState<boolean>(false);

  const paybackItems = useMemo(
    () => computeAssetDividendPayback(positions, dividends),
    [positions, dividends]
  );

  const seasonality = useMemo(
    () => computeDividendSeasonalityAndGrowth(dividends),
    [dividends]
  );

  useEffect(() => {
    try {
      const savedGoal = localStorage.getItem('stockpulse_monthly_goal');
      if (savedGoal) {
        const parsed = parseFloat(savedGoal);
        if (!isNaN(parsed)) {
          setMonthlyGoal(parsed);
          setGoalInput(parsed.toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
        }
      }
    } catch {}
  }, []);

  const saveGoal = () => {
    const raw = goalInput.replace(/\./g, '').replace(',', '.');
    const parsed = parseFloat(raw);
    if (!isNaN(parsed) && parsed >= 0) {
      setMonthlyGoal(parsed);
      try {
        localStorage.setItem('stockpulse_monthly_goal', String(parsed));
      } catch {}
    }
    setEditingGoal(false);
  };

  const upcomingDividends = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return dividends.filter(div => {
      if (!div.payment_date || div.payment_date.startsWith('0001')) return true;
      const payDate = parseDividendDate(div.payment_date);
      return payDate !== null && payDate > today;
    });
  }, [dividends]);

  // Fluxo mensal unificado (Realizado 12m + Provisionado Futuro)
  const unifiedMonthlyFlow = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const currentYear = today.getFullYear();
    const currentMonth = today.getMonth();
    const start = new Date(currentYear, currentMonth - 11, 1);
    let end = new Date(currentYear, currentMonth, 1);
    const maxFuture = new Date(currentYear, currentMonth + 11, 1);

    const parsedEvents = dividends
      .map(div => {
        const rawStr = (div.payment_date && !div.payment_date.startsWith('0001')) ? div.payment_date : div.cum_date;
        const d = parseDividendDate(rawStr);
        if (!d) return null;
        const payDate = parseDividendDate(div.payment_date);
        const isPaid = payDate !== null && payDate <= today;
        return { div, date: d, isPaid };
      })
      .filter((item): item is { div: CalculatedDividend; date: Date; isPaid: boolean } => item !== null);

    parsedEvents.forEach(({ date, isPaid }) => {
      if (!isPaid && date > end) {
        end = new Date(date.getFullYear(), date.getMonth(), 1);
      }
    });
    if (end > maxFuture) end = maxFuture;

    const months: { key: string; name: string; nacionais: number; internacionais: number; rendaFixa: number; aReceber: number }[] = [];
    const monthIndexMap: Record<string, number> = {};
    const cursor = new Date(start);
    const monthLabels = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

    while (cursor <= end) {
      const y = cursor.getFullYear();
      const m = cursor.getMonth();
      const key = `${y}-${String(m + 1).padStart(2, '0')}`;
      monthIndexMap[key] = months.length;
      months.push({
        key,
        name: `${monthLabels[m]}/${String(y).slice(-2)}`,
        nacionais: 0,
        internacionais: 0,
        rendaFixa: 0,
        aReceber: 0,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }

    let hasAnyData = false;
    parsedEvents.forEach(({ div, date, isPaid }) => {
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const idx = monthIndexMap[key];
      if (idx === undefined) return;
      const amt = div.net_amount || div.gross_amount || 0;
      if (amt <= 1e-6) return;
      hasAnyData = true;
      const target = months[idx];
      if (!isPaid) {
        target.aReceber += amt;
      } else if (div.is_accrued) {
        target.rendaFixa += amt;
      } else if (div.original_net_amount !== undefined && div.original_net_amount > 1e-6) {
        target.internacionais += amt;
      } else {
        target.nacionais += amt;
      }
    });

    if (!hasAnyData) return [];

    return months.map(m => ({
      name: m.name,
      'Nacionais (R$)': Number(m.nacionais.toFixed(2)),
      'Internacionais (R$)': Number(m.internacionais.toFixed(2)),
      'Renda Fixa (R$)': Number(m.rendaFixa.toFixed(2)),
      'A Receber (R$)': Number(m.aReceber.toFixed(2)),
    }));
  }, [dividends]);

  const incomeKPIs = useMemo(() => {
    const now = new Date();
    const twelveMonthsAgo = new Date(now);
    twelveMonthsAgo.setMonth(now.getMonth() - 12);
    const twentyFourMonthsAgo = new Date(now);
    twentyFourMonthsAgo.setMonth(now.getMonth() - 24);

    let totalDiv12m = 0;
    let prevDiv12m = 0;
    const byTicker12m: Record<string, number> = {};

    dividends.forEach(d => {
      if (d.is_accrued) return;
      const dateStr = (d.payment_date && !d.payment_date.startsWith('0001')) ? d.payment_date : d.cum_date;
      const parsed = parseDividendDate(dateStr);
      if (!parsed) return;
      const net = d.net_amount || 0;

      if (parsed >= twelveMonthsAgo && parsed <= now) {
        totalDiv12m += net;
        byTicker12m[d.ticker] = (byTicker12m[d.ticker] || 0) + net;
      } else if (parsed >= twentyFourMonthsAgo && parsed < twelveMonthsAgo) {
        prevDiv12m += net;
      }
    });

    const totalEquityValue = positions.reduce((s, p) => s + (p.current_value || 0), 0);
    const totalCost = positions.reduce((s, p) => s + p.total_cost, 0);

    const dy = totalEquityValue > 1e-6 ? (totalDiv12m / totalEquityValue) * 100 : 0;
    const yoc = totalCost > 1e-6 ? (totalDiv12m / totalCost) * 100 : 0;
    const yoyGrowthPct = prevDiv12m > 1e-6
      ? Number((((totalDiv12m - prevDiv12m) / prevDiv12m) * 100).toFixed(1))
      : null;

    const sortedPayers = Object.entries(byTicker12m).sort((a, b) => b[1] - a[1]);
    const top2Sum = sortedPayers.slice(0, 2).reduce((s, [, v]) => s + v, 0);
    const top2SharePct = totalDiv12m > 1e-6 ? (top2Sum / totalDiv12m) * 100 : 0;
    const top2Tickers = sortedPayers.slice(0, 2).map(([t]) => t);

    return {
      totalDiv12m,
      dy: Number(dy.toFixed(2)),
      yoc: Number(yoc.toFixed(2)),
      yoyGrowthPct,
      top2SharePct: Number(top2SharePct.toFixed(1)),
      top2Tickers,
      uniquePayersCount: sortedPayers.length,
    };
  }, [dividends, positions]);

  const avgMonthly = incomeKPIs.totalDiv12m / MONTHS_FOR_YIELD;

  const DividendBarTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload || payload.length === 0) return null;
    const total = payload.reduce((sum: number, entry: any) => sum + (Number(entry.value) || 0), 0);
    return (
      <div style={{
        background: 'var(--panel-bg)',
        border: '1px solid var(--panel-border-strong)',
        padding: '0.75rem 1rem',
        fontFamily: 'var(--font-mono)',
      }}>
        <p style={{ margin: '0 0 0.4rem 0', fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.8rem' }}>{label}</p>
        {payload.map((entry: any, i: number) => (
          <p key={i} style={{ margin: '0.2rem 0', fontSize: '0.8rem', color: entry.color, display: 'flex', justifyContent: 'space-between', gap: '1.5rem', fontVariantNumeric: 'tabular-nums' }}>
            <span>{entry.name}:</span>
            <span style={{ fontWeight: 700 }}>{formatMoney(Number(entry.value) || 0, currency)}</span>
          </p>
        ))}
        <div style={{ marginTop: '0.4rem', paddingTop: '0.4rem', borderTop: '1px solid var(--panel-border)', display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
          <span>Total:</span>
          <span>{formatMoney(total, currency)}</span>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* SEÇÃO: Geração & Fluxo de Renda Passiva */}
      <AnalysisCard id="section-income">
        <SectionTitle
          emoji="💰"
          title="Geração & Fluxo de Renda Passiva"
          subtitle="Histórico mensal realizado por origem + proventos provisionados, crescimento YoY e concentração"
        />

        {/* KPI pills */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', marginBottom: '1.25rem' }}>
          <StatPill label="Dividend Yield (DY)" value={`${incomeKPIs.dy.toFixed(2)}% a.a.`} color="#4ade80" />
          <StatPill label="Yield on Cost (YOC)" value={`${incomeKPIs.yoc.toFixed(2)}% a.a.`} color="#00f2fe" />
          <StatPill label="Total 12 meses" value={formatMoney(incomeKPIs.totalDiv12m, currency)} color="#fbbf24" />
          <StatPill
            label="Crescimento YoY"
            value={
              incomeKPIs.yoyGrowthPct !== null
                ? `${incomeKPIs.yoyGrowthPct >= 0 ? '+' : ''}${incomeKPIs.yoyGrowthPct.toFixed(1)}%`
                : '—'
            }
            color={incomeKPIs.yoyGrowthPct !== null && incomeKPIs.yoyGrowthPct < 0 ? '#f87171' : '#4ade80'}
          />
        </div>

        {/* Unified Stacked Bar chart */}
        {unifiedMonthlyFlow.length > 0 ? (
          <ResponsiveContainer width="100%" height={280}>
            <BarChart
              data={unifiedMonthlyFlow}
              margin={{ top: 10, right: 10, left: 0, bottom: 20 }}
              barCategoryGap="22%"
            >
              <CartesianGrid strokeDasharray="2 2" stroke={gridColor} vertical={false} />
              <XAxis
                dataKey="name"
                stroke={strokeColor}
                fontSize={11}
                tickMargin={10}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                stroke={strokeColor}
                fontSize={11}
                tickFormatter={(v) => `R$ ${v}`}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<DividendBarTooltip />} cursor={{ fill: 'rgba(255,255,255,0.02)' }} />
              <Legend wrapperStyle={{ paddingTop: '16px', fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }} iconType="square" iconSize={8} />
              <Bar dataKey="Nacionais (R$)" stackId="income" fill={DIVIDENDS_COLORS.nacionais} maxBarSize={22} />
              <Bar dataKey="Internacionais (R$)" stackId="income" fill={DIVIDENDS_COLORS.internacionais} maxBarSize={22} />
              <Bar dataKey="Renda Fixa (R$)" stackId="income" fill={DIVIDENDS_COLORS.rendaFixa} maxBarSize={22} />
              <Bar dataKey="A Receber (R$)" stackId="income" fill="var(--color-info)" maxBarSize={22} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div style={{ height: '220px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: '1px dashed var(--panel-border)', color: 'var(--text-secondary)' }}>
            <span style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>💸</span>
            <p style={{ fontSize: '0.85rem', margin: 0, fontFamily: 'var(--font-mono)' }}>Nenhum provento registrado nos últimos 12 meses.</p>
          </div>
        )}

        {incomeKPIs.uniquePayersCount >= 2 && incomeKPIs.top2SharePct >= 60 - 1e-6 && (
          <AlertBadge
            type="warning"
            message={`⚠️ Concentração de Renda: ${incomeKPIs.top2SharePct.toFixed(1)}% dos seus proventos nos últimos 12 meses vieram de apenas ${incomeKPIs.top2Tickers.join(' e ')}.`}
          />
        )}

        {upcomingDividends.length > 0 && (
          <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'var(--color-success-bg)', borderRadius: '8px', border: '1px solid rgba(var(--success-rgb), 0.2)' }}>
            <p style={{ fontSize: '0.75rem', color: 'var(--color-success)', fontWeight: 600, margin: 0, marginBottom: '0.2rem' }}>💰 Proventos a Receber</p>
            <p style={{ fontSize: '1.1rem', color: 'var(--text-primary)', fontWeight: 700, margin: 0, fontVariantNumeric: 'tabular-nums' }}>
              {formatMoney(upcomingDividends.reduce((s, d) => s + d.net_amount, 0), currency)}
            </p>
          </div>
        )}

        {(paybackItems.length > 0 || seasonality.hasData) && (
          <div style={{ marginTop: '1rem', display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            {paybackItems.length > 0 && (
              <button
                type="button"
                data-testid="toggle-dividend-payback"
                aria-expanded={showPayback}
                onClick={() => setShowPayback(v => !v)}
                className="text-xs font-mono font-semibold"
                style={{
                  background: 'var(--input-bg)',
                  border: '1px solid var(--panel-border)',
                  borderRadius: '8px',
                  padding: '0.4rem 0.8rem',
                  color: 'var(--color-success)',
                  cursor: 'pointer',
                }}
              >
                {showPayback
                  ? 'Ocultar Payback e YoC por ativo'
                  : `🏆 Ver Payback e YoC por ativo (${paybackItems.length})`}
              </button>
            )}

            {seasonality.hasData && (
              <button
                type="button"
                data-testid="toggle-dividend-seasonality"
                aria-expanded={showSeasonality}
                onClick={() => setShowSeasonality(v => !v)}
                className="text-xs font-mono font-semibold"
                style={{
                  background: 'var(--input-bg)',
                  border: '1px solid var(--panel-border)',
                  borderRadius: '8px',
                  padding: '0.4rem 0.8rem',
                  color: 'var(--color-info)',
                  cursor: 'pointer',
                }}
              >
                {showSeasonality
                  ? 'Ocultar Sazonalidade & YoY por ativo'
                  : '📆 Sazonalidade (Jan–Dez) & Crescimento YoY por Ativo'}
              </button>
            )}
          </div>
        )}

        {paybackItems.length > 0 && showPayback && (
          <div
            data-testid="dividend-payback-panel"
            style={{
              marginTop: '0.75rem',
              background: 'var(--input-bg)',
              border: '1px solid var(--panel-border)',
              borderRadius: '10px',
              padding: '0.85rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.65rem',
            }}
          >
            {paybackItems.map(item => {
              const barWidth = Math.min(100, Math.max(0, item.paybackPct));
              return (
                <div key={item.ticker} className="flex-col gap-xs text-xs font-mono">
                  <div className="flex-row justify-between items-center flex-wrap gap-sm">
                    <div className="flex-row items-center gap-sm flex-wrap">
                      <TickerLink ticker={item.ticker} portfolioId={portfolioId} style={{ fontWeight: 700 }} />
                      <span className="text-secondary">
                        YoC (12m): <strong style={{ color: 'var(--color-info)' }}>{item.yocPct.toFixed(2)}%</strong>
                        {' · '}
                        DY Atual: <strong style={{ color: 'var(--text-primary)' }}>{item.currentDyPct.toFixed(2)}%</strong>
                      </span>
                    </div>
                    <span style={{ color: 'var(--color-success)', fontWeight: 700 }}>
                      Recebido: {formatMoney(item.totalReceived, currency)} ({item.paybackPct.toFixed(1)}% do custo)
                    </span>
                  </div>
                  <div style={{ height: '5px', background: 'rgba(255,255,255,0.05)', borderRadius: '4px', overflow: 'hidden' }}>
                    <div style={{ width: `${barWidth}%`, height: '100%', background: 'var(--color-success)' }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {seasonality.hasData && showSeasonality && (
          <div
            data-testid="dividend-seasonality-panel"
            style={{
              marginTop: '0.75rem',
              background: 'var(--input-bg)',
              border: '1px solid var(--panel-border)',
              borderRadius: '10px',
              padding: '0.95rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.9rem',
            }}
          >
            <div>
              <div className="flex-row justify-between items-center flex-wrap gap-sm mb-sm text-xs font-mono">
                <span className="flex-row items-center gap-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  <span>Mapa de Sazonalidade (Média por Mês · {seasonality.yearCount} ano(s))</span>
                  <InfoTooltip
                    ariaLabel="Sobre sazonalidade de dividendos"
                    text="Média histórica recebida em cada mês calendário (Jan–Dez). O índice de estabilidade mede o quão uniforme é o fluxo ao longo do ano (quanto mais próximo de 100%, mais previsível)."
                  />
                </span>
                <span className="text-secondary">
                  Estabilidade: <strong style={{ color: 'var(--color-info)' }}>{seasonality.stabilityScorePct.toFixed(0)}%</strong>
                  {seasonality.peakMonth && (
                    <> · Pico: <strong style={{ color: 'var(--color-success)' }}>{seasonality.peakMonth.label}</strong></>
                  )}
                  {seasonality.troughMonth && (
                    <> · Vale: <strong style={{ color: 'var(--color-warning)' }}>{seasonality.troughMonth.label}</strong></>
                  )}
                </span>
              </div>

              {(() => {
                const maxMonthAvg = seasonality.months.reduce((m, x) => Math.max(m, x.avgAmount), 1);
                return (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
                      gap: '0.35rem',
                      alignItems: 'end',
                      height: '96px',
                    }}
                  >
                    {seasonality.months.map(m => {
                      const heightPct = m.avgAmount > 1e-6 ? Math.max(8, (m.avgAmount / maxMonthAvg) * 100) : 3;
                      const isPeak = seasonality.peakMonth?.monthIndex === m.monthIndex;
                      const isTrough = seasonality.troughMonth?.monthIndex === m.monthIndex && m.avgAmount <= 1e-6;
                      const barColor = isPeak
                        ? 'var(--color-success)'
                        : isTrough
                          ? 'var(--color-warning)'
                          : 'var(--color-info)';
                      return (
                        <div
                          key={m.label}
                          title={`${m.label}: ${formatMoney(m.avgAmount, currency)}/ano (${m.sharePct.toFixed(1)}%)`}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'flex-end',
                            height: '100%',
                            gap: '0.2rem',
                          }}
                        >
                          <div
                            style={{
                              width: '100%',
                              maxWidth: '28px',
                              height: `${heightPct}%`,
                              background: barColor,
                              borderRadius: '4px 4px 2px 2px',
                              opacity: m.avgAmount > 1e-6 ? 0.9 : 0.3,
                            }}
                          />
                          <span className="font-mono text-secondary" style={{ fontSize: '0.62rem' }}>
                            {m.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {seasonality.assetGrowth.length > 0 && (
              <div>
                <div className="flex-row justify-between items-center flex-wrap gap-sm mb-xs text-xs font-mono">
                  <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                    Crescimento de Proventos por Ativo (12m vs. 12m anteriores)
                  </span>
                  <span className="text-secondary">
                    <span style={{ color: 'var(--color-success)' }}>{seasonality.growingCount} crescendo</span>
                    {' · '}
                    <span style={{ color: 'var(--color-danger)' }}>{seasonality.cuttingCount} cortando</span>
                    {' · '}
                    <span>{seasonality.stableCount} estáveis</span>
                    {' · '}
                    <span style={{ color: 'var(--color-info)' }}>{seasonality.newCount} novos</span>
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  {seasonality.assetGrowth.map(item => {
                    const meta = GROWTH_META[item.status];
                    return (
                      <div
                        key={item.ticker}
                        className="flex-row justify-between items-center flex-wrap gap-sm text-xs font-mono"
                        style={{
                          padding: '0.35rem 0.55rem',
                          borderRadius: '6px',
                          background: 'rgba(255,255,255,0.02)',
                        }}
                      >
                        <div className="flex-row items-center gap-sm">
                          <TickerLink ticker={item.ticker} portfolioId={portfolioId} style={{ fontWeight: 700 }} />
                          <span style={{ color: meta.color, fontWeight: 700 }}>{meta.label}</span>
                        </div>
                        <div className="flex-row items-center gap-md" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          <span className="text-secondary">
                            Anterior: {formatMoney(item.prev12m, currency)} · Atual: <strong style={{ color: 'var(--text-primary)' }}>{formatMoney(item.last12m, currency)}</strong>
                          </span>
                          <strong style={{ color: meta.color, minWidth: '64px', textAlign: 'right' }}>
                            {item.growthPct !== null
                              ? `${item.growthPct >= -1e-6 ? '+' : ''}${item.growthPct.toFixed(1)}%`
                              : 'Novo'}
                          </strong>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </AnalysisCard>

      {/* Meta Mensal de Renda Passiva */}
      <AnalysisCard>
        <SectionTitle emoji="🎯" title="Cobertura de Renda Passiva" subtitle="Meta mensal vs média real dos últimos 12 meses" />
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>Meta Mensal</div>
            {editingGoal ? (
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <input
                  type="text"
                  value={goalInput}
                  onChange={e => setGoalInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && saveGoal()}
                  placeholder="Ex: 1.000,00"
                  autoFocus
                  style={{
                    background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.15)',
                    borderRadius: '8px', padding: '0.4rem 0.6rem', color: 'var(--text-primary)',
                    fontSize: '0.9rem', width: '130px', outline: 'none', fontVariantNumeric: 'tabular-nums',
                  }}
                />
                <button onClick={saveGoal} style={{ background: 'rgba(74,222,128,0.15)', border: '1px solid rgba(74,222,128,0.3)', borderRadius: '8px', padding: '0.4rem 0.75rem', color: '#4ade80', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 700 }}>Salvar</button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '1.3rem', fontWeight: 700, color: monthlyGoal > 0 ? 'var(--text-primary)' : 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                  {monthlyGoal > 0 ? formatMoney(monthlyGoal, currency) : 'Não definida'}
                </span>
                <button onClick={() => setEditingGoal(true)} style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '6px', padding: '0.2rem 0.5rem', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.72rem' }}>
                  ✏️ {monthlyGoal > 0 ? 'Editar' : 'Definir'}
                </button>
              </div>
            )}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>Média Real (12m)</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 700, color: '#4ade80', fontVariantNumeric: 'tabular-nums' }}>{formatMoney(avgMonthly, currency)}</div>
          </div>
        </div>

        {monthlyGoal > 0 && (
          <>
            {(() => {
              const coverage = Math.min((avgMonthly / monthlyGoal) * 100, 100);
              const barColor = coverage >= 100 ? '#4ade80' : coverage >= 60 ? '#fbbf24' : '#f87171';
              return (
                <>
                  <ProgressBar
                    value={avgMonthly}
                    max={monthlyGoal}
                    color={barColor}
                    sublabel={`${coverage.toFixed(1)}% da meta atingida`}
                  />
                  {coverage >= 100 ? (
                    <AlertBadge type="success" message="🎉 Parabéns! Sua renda passiva já cobre 100% da sua meta mensal!" />
                  ) : (
                    <AlertBadge type="info" message={`Faltam ${formatMoney(monthlyGoal - avgMonthly, currency)}/mês para atingir sua meta. Continue investindo!`} />
                  )}
                </>
              );
            })()}
          </>
        )}

        {monthlyGoal === 0 && (
          <AlertBadge type="info" message="Defina uma meta mensal de renda passiva para acompanhar seu progresso." />
        )}
      </AnalysisCard>
    </>
  );
}
