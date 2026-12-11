import React from 'react';
import TickerLink from '@/components/ui/TickerLink';
import { CalculatedDividend } from '../types';
import { formatMoney, formatPercentage, isVariableIncomeDividend } from '../helpers';
import { DayOpportunity } from './types';

export interface DailyReportDividendsTodayProps {
  todayDividends: CalculatedDividend[];
  totalTodayDividends: number;
  upcomingPayments7d?: CalculatedDividend[];
  upcomingCumDates7d?: CalculatedDividend[];
  dayOpportunities?: DayOpportunity[];
  kpiCurrency: string;
  portfolioId?: string;
}

function formatShortDate(iso?: string): string {
  if (!iso || iso.startsWith('0001')) return '--';
  const parts = iso.split('T')[0].split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

export default function DailyReportDividendsToday({
  todayDividends,
  totalTodayDividends,
  upcomingPayments7d = [],
  upcomingCumDates7d = [],
  dayOpportunities = [],
  kpiCurrency,
  portfolioId,
}: DailyReportDividendsTodayProps) {
  const hasRadar =
    upcomingPayments7d.length > 0 ||
    upcomingCumDates7d.length > 0 ||
    dayOpportunities.length > 0;

  if (todayDividends.length === 0 && !hasRadar) return null;

  return (
    <div className="flex-col gap-md w-full">
      {todayDividends.length > 0 && (
        <div
          className="card flex-col gap-sm w-full"
          style={{
            background: 'var(--color-success-bg)',
            borderLeft: '4px solid var(--color-success)',
            padding: '1.25rem',
          }}
        >
          <div className="flex-row justify-between items-center flex-wrap gap-sm">
            <div className="flex-col">
              <h4 className="m-0 text-success font-bold flex-row items-center gap-xs" style={{ fontSize: '1rem' }}>
                💰 Proventos Recebidos Hoje ({todayDividends.length})
              </h4>
              <span className="text-xs text-secondary mt-xs">Pagamentos com data de crédito prevista para hoje</span>
            </div>
            <span className="text-xl font-extrabold text-success">
              +{formatMoney(totalTodayDividends, kpiCurrency)}
            </span>
          </div>

          <div className="flex-row gap-sm flex-wrap mt-xs">
            {todayDividends.map((div, idx) => (
              <div
                key={idx}
                className="flex-row items-center gap-sm"
                style={{
                  background: 'var(--card-bg)',
                  padding: '0.4rem 0.75rem',
                  borderRadius: '6px',
                  border: '1px solid var(--panel-border)',
                }}
              >
                <span className="font-bold text-accent">
                  {isVariableIncomeDividend(div) ? (
                    <TickerLink ticker={div.ticker} portfolioId={portfolioId} />
                  ) : (
                    div.ticker
                  )}
                </span>
                <span className="text-xs text-secondary">{div.type}</span>
                <span className="text-success font-bold text-sm">
                  {formatMoney(div.net_amount || div.gross_amount || 0, kpiCurrency)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {hasRadar && (
        <div className="card flex-col gap-md w-full" style={{ padding: '1.15rem 1.25rem' }}>
          <h4 className="m-0 font-bold text-sm font-mono" style={{ color: 'var(--text-primary)' }}>
            📡 Radar da Semana & Oportunidades
          </h4>

          {upcomingCumDates7d.length > 0 && (
            <div className="flex-col gap-xs">
              <span className="text-xs font-semibold text-warning">📌 Data Com nos Próximos 7 Dias</span>
              <div className="flex-row gap-sm flex-wrap">
                {upcomingCumDates7d.map((div, idx) => (
                  <div
                    key={`cum-${div.ticker}-${idx}`}
                    className="flex-row items-center gap-sm text-xs"
                    style={{
                      background: 'var(--input-bg)',
                      padding: '0.35rem 0.65rem',
                      borderRadius: '6px',
                      border: '1px solid var(--panel-border)',
                    }}
                  >
                    <span className="font-bold text-accent">
                      {isVariableIncomeDividend(div) ? (
                        <TickerLink ticker={div.ticker} portfolioId={portfolioId} />
                      ) : (
                        div.ticker
                      )}
                    </span>
                    <span className="text-secondary">{formatShortDate(div.cum_date)}</span>
                    <span className="font-semibold text-primary">
                      {formatMoney(div.per_share_amount || 0, div.currency || kpiCurrency)}/cota
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {upcomingPayments7d.length > 0 && (
            <div className="flex-col gap-xs">
              <span className="text-xs font-semibold text-success">🗓️ Pagamentos Previstos (7d)</span>
              <div className="flex-row gap-sm flex-wrap">
                {upcomingPayments7d.map((div, idx) => (
                  <div
                    key={`pay-${div.ticker}-${idx}`}
                    className="flex-row items-center gap-sm text-xs"
                    style={{
                      background: 'var(--input-bg)',
                      padding: '0.35rem 0.65rem',
                      borderRadius: '6px',
                      border: '1px solid var(--panel-border)',
                    }}
                  >
                    <span className="font-bold text-accent">
                      {isVariableIncomeDividend(div) ? (
                        <TickerLink ticker={div.ticker} portfolioId={portfolioId} />
                      ) : (
                        div.ticker
                      )}
                    </span>
                    <span className="text-secondary">{formatShortDate(div.payment_date)}</span>
                    <span className="text-success font-bold">
                      +{formatMoney(div.net_amount || div.gross_amount || 0, kpiCurrency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {dayOpportunities.length > 0 && (
            <div className="flex-col gap-xs">
              <span className="text-xs font-semibold text-info">🎯 Oportunidades no Pregão de Hoje</span>
              <div className="flex-row gap-sm flex-wrap">
                {dayOpportunities.map(opp => (
                  <div
                    key={`opp-${opp.ticker}`}
                    className="flex-row items-center gap-sm text-xs"
                    style={{
                      background: 'var(--input-bg)',
                      padding: '0.35rem 0.65rem',
                      borderRadius: '6px',
                      border: '1px solid rgba(var(--accent-rgb), 0.35)',
                    }}
                  >
                    <TickerLink ticker={opp.ticker} portfolioId={portfolioId} />
                    <span className="text-danger font-semibold">{formatPercentage(opp.dailyPercent)}</span>
                    <span className="text-secondary">{opp.targetLabel}</span>
                    <span className="text-success font-bold">-{opp.discountPct.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
