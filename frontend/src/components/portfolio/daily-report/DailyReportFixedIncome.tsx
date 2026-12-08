import React from 'react';
import { FixedIncomePosition, TreasuryPosition } from '../types';
import { formatMoney } from '../helpers';
import { FixedIncomeMaturityAlert } from './types';

export interface DailyReportFixedIncomeProps {
  fiPositions?: FixedIncomePosition[];
  treasuryPositions?: TreasuryPosition[];
  fiDailyGain: number;
  treasuryDailyGain: number;
  totalFixedIncomeValue: number;
  totalTreasuryValue: number;
  maturityAlerts: FixedIncomeMaturityAlert[];
  kpiCurrency: string;
}

export default function DailyReportFixedIncome({
  fiPositions = [],
  treasuryPositions = [],
  fiDailyGain,
  treasuryDailyGain,
  totalFixedIncomeValue,
  totalTreasuryValue,
  maturityAlerts,
  kpiCurrency,
}: DailyReportFixedIncomeProps) {
  const totalCount = fiPositions.length + treasuryPositions.length;
  if (totalCount === 0) return null;

  const totalValue = totalFixedIncomeValue + totalTreasuryValue;
  const totalGain = fiDailyGain + treasuryDailyGain;

  return (
    <div className="card flex-col gap-md w-full">
      <div className="flex-row justify-between items-center flex-wrap gap-sm">
        <div>
          <h3 className="card-title m-0">🏛️ Carrego Diário & Vencimentos (Renda Fixa + Tesouro)</h3>
          <span className="text-xs text-secondary">
            Estimativa de rendimento diário pelos indexadores reais e alertas de liquidez dos próximos 30 dias
          </span>
        </div>
        <span className="badge badge-neutral font-mono text-xs">{totalCount} título(s)</span>
      </div>

      <div className="flex-row gap-md flex-wrap">
        <div
          className="flex-col gap-xs"
          style={{
            flex: '1 1 220px',
            background: 'var(--input-bg)',
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            border: '1px solid var(--panel-border)',
          }}
        >
          <span className="text-xs text-secondary font-mono">Patrimônio Líquido RF + TD</span>
          <strong className="text-lg font-mono" style={{ color: 'var(--text-primary)' }}>
            {formatMoney(totalValue, kpiCurrency)}
          </strong>
          <span className="text-xs text-secondary font-mono">
            RF Privada: {formatMoney(totalFixedIncomeValue, kpiCurrency)} · Tesouro: {formatMoney(totalTreasuryValue, kpiCurrency)}
          </span>
        </div>

        <div
          className="flex-col gap-xs"
          style={{
            flex: '1 1 220px',
            background: 'var(--color-success-bg)',
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            border: '1px solid rgba(var(--success-rgb), 0.25)',
          }}
        >
          <span className="text-xs text-secondary font-mono">Carrego Diário Estimado</span>
          <strong className="text-lg font-mono text-success">
            +{formatMoney(totalGain, kpiCurrency)}/dia
          </strong>
          <span className="text-xs text-secondary font-mono">
            RF: +{formatMoney(fiDailyGain, kpiCurrency)} · Tesouro: +{formatMoney(treasuryDailyGain, kpiCurrency)}
          </span>
        </div>
      </div>

      {maturityAlerts.length > 0 ? (
        <div className="flex-col gap-xs">
          <span className="text-xs font-semibold text-warning">⏰ Atenção aos Vencimentos (Vencidos ou até 30 dias)</span>
          <div className="flex-col gap-xs">
            {maturityAlerts.map(alert => (
              <div
                key={alert.id}
                className="flex-row justify-between items-center flex-wrap gap-sm"
                style={{
                  padding: '0.5rem 0.75rem',
                  borderRadius: '6px',
                  background: alert.isMatured ? 'var(--color-danger-bg)' : 'var(--color-warning-bg)',
                  borderLeft: `3px solid ${alert.isMatured ? 'var(--color-danger)' : 'var(--color-warning)'}`,
                }}
              >
                <div className="flex-row items-center gap-sm">
                  <span
                    className={`text-xs font-bold font-mono ${alert.isMatured ? 'text-danger' : 'text-warning'}`}
                  >
                    {alert.isMatured ? 'VENCIDO' : `Vence em ${alert.daysToMaturity}d`}
                  </span>
                  <span className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>{alert.label}</span>
                  <span className="text-xs text-secondary">({alert.category})</span>
                </div>
                <span className="font-mono font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                  {formatMoney(alert.netValue, kpiCurrency)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <span className="text-xs text-secondary">
          ✅ Nenhum título vencido ou com vencimento nos próximos 30 dias.
        </span>
      )}
    </div>
  );
}
