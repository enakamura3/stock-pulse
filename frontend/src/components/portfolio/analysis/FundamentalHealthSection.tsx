import React, { useMemo, useState } from 'react';
import { Position, FixedIncomePosition, TreasuryPosition } from '../types';
import { formatMoney } from '../helpers';
import { isFII, isAcaoOuETF } from './constants';
import { SectionTitle, AnalysisCard } from './sharedComponents';
import { computeValuationRadar, readSavedTargetAllocation } from './phase1Analytics';
import Link from 'next/link';
import { buildTickerHref } from '@/components/ui/TickerLink';

interface FundamentalHealthSectionProps {
  portfolioId?: string;
  positions: Position[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  kpiCurrency: string;
}

export default function FundamentalHealthSection({
  portfolioId,
  positions,
  fiPositions,
  treasuryPositions,
  kpiCurrency,
}: FundamentalHealthSectionProps) {
  const [showRadar, setShowRadar] = useState(false);

  const valuationRadar = useMemo(() => {
    const targetAlloc = readSavedTargetAllocation();
    const rvTotal = positions.reduce((s, p) => s + (p.current_value || 0), 0);
    const fiTotal = fiPositions.reduce((s, p) => s + (p.net_value || 0), 0);
    const tdTotal = treasuryPositions.reduce((s, p) => s + (p.net_value || 0), 0);
    return computeValuationRadar(positions, targetAlloc, rvTotal + fiTotal + tdTotal);
  }, [positions, fiPositions, treasuryPositions]);
  const fundamentals = useMemo(() => {
    // P/VP médio (FIIs e FIAGROs)
    const fiiPositions = positions.filter(p => isFII(p.type) && p.pvp && p.pvp > 0 && p.current_value && p.current_value > 0);
    let avgPVP: number | null = null;
    if (fiiPositions.length > 0) {
      const totalWeight = fiiPositions.reduce((s, p) => s + (p.current_value || 0), 0);
      if (totalWeight > 1e-6) {
        avgPVP = fiiPositions.reduce((s, p) => s + (p.pvp! * (p.current_value || 0)), 0) / totalWeight;
      }
    }

    // P/L médio (Ações e ETFs)
    const stockPositions = positions.filter(p => isAcaoOuETF(p.type) && p.pe && p.pe > 0 && p.current_value && p.current_value > 0);
    let avgPE: number | null = null;
    if (stockPositions.length > 0) {
      const totalWeight = stockPositions.reduce((s, p) => s + (p.current_value || 0), 0);
      if (totalWeight > 1e-6) {
        avgPE = stockPositions.reduce((s, p) => s + (p.pe! * (p.current_value || 0)), 0) / totalWeight;
      }
    }

    // DY médio
    const dyPositions = positions.filter(p => p.dividend_yield && p.dividend_yield > 0 && p.current_value && p.current_value > 0);
    let avgDY: number | null = null;
    if (dyPositions.length > 0) {
      const totalWeight = dyPositions.reduce((s, p) => s + (p.current_value || 0), 0);
      if (totalWeight > 1e-6) {
        avgDY = dyPositions.reduce((s, p) => s + (p.dividend_yield! * (p.current_value || 0)), 0) / totalWeight;
      }
    }

    return { avgPVP, avgPE, avgDY, fiiCount: fiiPositions.length, stockCount: stockPositions.length };
  }, [positions]);

  const safetyMarginSummary = useMemo(() => {
    let evaluatedCount = 0;
    let discountedCount = 0;
    let bestDiscount: { ticker: string; discountPct: number; basis: string } | null = null;

    positions.forEach(p => {
      const price = p.current_price ?? 0;
      const hasGraham = Boolean(p.graham_value && p.graham_value > 1e-6 && price > 1e-6);
      const hasBazin = Boolean(p.bazin_value && p.bazin_value > 1e-6 && price > 1e-6);
      const hasFiiVp = Boolean(isFII(p.type) && p.pvp && p.pvp > 1e-6);

      if (!hasGraham && !hasBazin && !hasFiiVp) return;
      evaluatedCount++;

      const discounts: { discountPct: number; basis: string }[] = [];
      if (hasGraham) {
        const d = ((p.graham_value! - price) / p.graham_value!) * 100;
        if (d > 1e-6) discounts.push({ discountPct: d, basis: 'Graham' });
      }
      if (hasBazin) {
        const d = ((p.bazin_value! - price) / p.bazin_value!) * 100;
        if (d > 1e-6) discounts.push({ discountPct: d, basis: 'Bazin' });
      }
      if (hasFiiVp && p.pvp! < 1.0 - 1e-6) {
        discounts.push({ discountPct: (1 - p.pvp!) * 100, basis: `P/VP ${p.pvp!.toFixed(2)}` });
      }

      if (discounts.length > 0) {
        discountedCount++;
        discounts.sort((a, b) => b.discountPct - a.discountPct);
        if (!bestDiscount || discounts[0].discountPct > bestDiscount.discountPct) {
          bestDiscount = {
            ticker: p.ticker,
            discountPct: discounts[0].discountPct,
            basis: discounts[0].basis,
          };
        }
      }
    });

    return { evaluatedCount, discountedCount, bestDiscount: bestDiscount as { ticker: string; discountPct: number; basis: string } | null };
  }, [positions]);

  const fiLiquidity = useMemo(() => {
    let daily = 0;
    let upTo1Year = 0;
    let upTo3Years = 0;
    let longTerm = 0;

    fiPositions.forEach(p => {
      if (p.days_to_maturity <= 0) {
        daily += p.net_value;
      } else if (p.days_to_maturity <= 365) {
        upTo1Year += p.net_value;
      } else if (p.days_to_maturity <= 1095) {
        upTo3Years += p.net_value;
      } else {
        longTerm += p.net_value;
      }
    });

    treasuryPositions.forEach(p => {
      if (p.days_to_maturity <= 0) {
        daily += p.net_value;
      } else if (p.days_to_maturity <= 365) {
        upTo1Year += p.net_value;
      } else if (p.days_to_maturity <= 1095) {
        upTo3Years += p.net_value;
      } else {
        longTerm += p.net_value;
      }
    });

    return [
      { label: 'Liquidez Diária / Vencido', value: daily, color: 'var(--color-success)' },
      { label: 'Até 1 ano', value: upTo1Year, color: 'var(--color-info)' },
      { label: '1 a 3 anos', value: upTo3Years, color: 'var(--color-warning)' },
      { label: 'Longo Prazo (> 3 anos)', value: longTerm, color: 'var(--color-danger)' },
    ].filter(i => i.value > 0);
  }, [fiPositions, treasuryPositions]);

  return (
    <>
      {/* SEÇÃO: Fundamentos da Carteira */}
      <AnalysisCard id="section-fundamentals">
        <SectionTitle
          emoji="🏛️"
          title="Fundamentos da Carteira"
          subtitle="Múltiplos médios ponderados e resumo de margem de segurança dos seus ativos"
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '1rem' }}>
          {/* P/VP — FIIs */}
          <div style={{
            background: 'var(--accent-bg)',
            border: '1px solid rgba(var(--accent-rgb), 0.15)',
            borderRadius: '14px',
            padding: '1.25rem',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.75rem' }}>
              <span style={{ fontSize: '1.1rem' }}>🏢</span>
              <span style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-secondary)' }}>
                P/VP Médio
              </span>
            </div>
            <div style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--accent-color)', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>
              {fundamentals.avgPVP !== null ? fundamentals.avgPVP.toFixed(2) : '—'}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.4rem', lineHeight: 1.4 }}>
              {fundamentals.avgPVP !== null ? (
                <>
                  Baseado em <strong style={{ color: 'var(--text-primary)' }}>{fundamentals.fiiCount}</strong> {fundamentals.fiiCount === 1 ? 'FII/FIAGRO' : 'FIIs/FIAGROs'}
                  {fundamentals.avgPVP < 0.95 - 1e-6 && (
                    <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--color-success)' }}>
                      ✅ Abaixo do VP — carteira com desconto patrimonial
                    </span>
                  )}
                  {fundamentals.avgPVP >= 0.95 - 1e-6 && fundamentals.avgPVP <= 1.05 + 1e-6 && (
                    <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--color-warning)' }}>
                      ⚠️ Próximo ao VP — avalie com cuidado novas compras
                    </span>
                  )}
                  {fundamentals.avgPVP > 1.05 + 1e-6 && (
                    <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--color-danger)' }}>
                      ⚠️ Acima do VP — prêmio sobre o patrimônio
                    </span>
                  )}
                </>
              ) : (
                'Sem FIIs/FIAGROs com P/VP disponível'
              )}
            </div>
          </div>

          {/* P/L — Ações e ETFs */}
          <div style={{
            background: 'var(--accent-bg)',
            border: '1px solid rgba(var(--accent-rgb), 0.15)',
            borderRadius: '14px',
            padding: '1.25rem',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.75rem' }}>
              <span style={{ fontSize: '1.1rem' }}>📊</span>
              <span style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-secondary)' }}>
                P/L Médio
              </span>
            </div>
            <div style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--color-info)', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>
              {fundamentals.avgPE !== null ? fundamentals.avgPE.toFixed(1) + 'x' : '—'}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.4rem', lineHeight: 1.4 }}>
              {fundamentals.avgPE !== null ? (
                <>
                  Baseado em <strong style={{ color: 'var(--text-primary)' }}>{fundamentals.stockCount}</strong> {fundamentals.stockCount === 1 ? 'ativo' : 'ativos'} (Ações/ETFs/BDRs)
                  {fundamentals.avgPE < 10 - 1e-6 && (
                    <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--color-success)' }}>
                      ✅ P/L atrativo — carteira potencialmente subvalorizada
                    </span>
                  )}
                  {fundamentals.avgPE >= 10 - 1e-6 && fundamentals.avgPE <= 18 + 1e-6 && (
                    <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--color-warning)' }}>
                      💡 P/L na média do mercado brasileiro
                    </span>
                  )}
                  {fundamentals.avgPE > 18 + 1e-6 && (
                    <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--color-danger)' }}>
                      ⚠️ P/L elevado — expectativa de crescimento precificada
                    </span>
                  )}
                </>
              ) : (
                'Sem ações/ETFs com P/L disponível'
              )}
            </div>
          </div>

          {/* DY Médio */}
          {fundamentals.avgDY !== null && (
            <div style={{
              background: 'var(--color-success-bg)',
              border: '1px solid rgba(var(--success-rgb), 0.15)',
              borderRadius: '14px',
              padding: '1.25rem',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.75rem' }}>
                <span style={{ fontSize: '1.1rem' }}>💸</span>
                <span style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-secondary)' }}>
                  DY Médio
                </span>
              </div>
              <div style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--color-success)', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>
                {fundamentals.avgDY.toFixed(2)}%
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.4rem', lineHeight: 1.4 }}>
                Dividend Yield médio ponderado dos ativos com pagamento de proventos
              </div>
            </div>
          )}

          {/* Margem de Segurança (Resumo Graham / Bazin / VP) */}
          <div style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '14px',
            padding: '1.25rem',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.75rem' }}>
              <span style={{ fontSize: '1.1rem' }}>🛡️</span>
              <span style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-secondary)' }}>
                Margem de Segurança
              </span>
            </div>
            <div style={{ fontSize: '1.75rem', fontWeight: 800, color: safetyMarginSummary.discountedCount > 0 ? 'var(--color-success)' : 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>
              {safetyMarginSummary.evaluatedCount > 0
                ? `${safetyMarginSummary.discountedCount} de ${safetyMarginSummary.evaluatedCount}`
                : '—'}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.4rem', lineHeight: 1.4 }}>
              {safetyMarginSummary.bestDiscount ? (
                <>
                  Ativos abaixo do teto Graham/Bazin ou P/VP &lt; 1,00.
                  <Link
                    href={buildTickerHref(safetyMarginSummary.bestDiscount.ticker, portfolioId)}
                    style={{ display: 'block', marginTop: '0.3rem', color: 'var(--color-success)', fontWeight: 600, textDecoration: 'underline' }}
                  >
                    {`🏷️ Maior desconto: ${safetyMarginSummary.bestDiscount.ticker} (-${safetyMarginSummary.bestDiscount.discountPct.toFixed(1)}% · ${safetyMarginSummary.bestDiscount.basis})`}
                  </Link>
                </>
              ) : safetyMarginSummary.evaluatedCount > 0 ? (
                'Nenhum ativo negociando abaixo do teto Graham/Bazin ou VP no momento.'
              ) : (
                'Sem dados suficientes de preço-teto na carteira.'
              )}
            </div>
          </div>
        </div>

        {valuationRadar.length > 0 && (
          <div style={{ marginTop: '1rem' }}>
            <button
              type="button"
              data-testid="toggle-valuation-radar"
              aria-expanded={showRadar}
              onClick={() => setShowRadar(v => !v)}
              className="text-xs font-mono font-semibold"
              style={{
                background: 'var(--input-bg)',
                border: '1px solid var(--panel-border)',
                borderRadius: '8px',
                padding: '0.4rem 0.8rem',
                color: 'var(--accent-color)',
                cursor: 'pointer',
              }}
            >
              {showRadar
                ? 'Ocultar radar individual de preço-teto'
                : `🔍 Ver radar individual de preço-teto (${valuationRadar.length})`}
            </button>

            {showRadar && (
              <div
                data-testid="valuation-radar-panel"
                style={{
                  marginTop: '0.75rem',
                  background: 'var(--input-bg)',
                  border: '1px solid var(--panel-border)',
                  borderRadius: '10px',
                  padding: '0.85rem 1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                }}
              >
                {valuationRadar.map(item => {
                  const isDiscount = item.discountPct > 1e-6;
                  const statusColor =
                    item.status === 'discounted'
                      ? 'var(--color-success)'
                      : item.status === 'fair'
                        ? 'var(--color-warning)'
                        : 'var(--color-danger)';
                  const statusLabel =
                    item.status === 'discounted'
                      ? 'Descontado'
                      : item.status === 'fair'
                        ? 'Preço Justo'
                        : 'Esticado';

                  return (
                    <div
                      key={item.ticker}
                      className="flex-row justify-between items-center flex-wrap gap-sm text-xs font-mono"
                      style={{
                        borderBottom: '1px dashed var(--panel-border)',
                        paddingBottom: '0.4rem',
                      }}
                    >
                      <div className="flex-row items-center gap-xs flex-wrap">
                        <Link
                          href={buildTickerHref(item.ticker, portfolioId)}
                          style={{ fontWeight: 700, color: 'var(--accent-color)', textDecoration: 'none' }}
                        >
                          {item.ticker}
                        </Link>
                        <span className="text-secondary">
                          {formatMoney(item.currentPrice, kpiCurrency || 'BRL')} vs. Teto {formatMoney(item.ceilingPrice, kpiCurrency || 'BRL')} ({item.basis})
                        </span>
                        {item.isPriorityContribution && (
                          <span
                            style={{
                              background: 'var(--color-success-bg)',
                              color: 'var(--color-success)',
                              borderRadius: '4px',
                              padding: '0.1rem 0.4rem',
                              fontWeight: 700,
                            }}
                          >
                            🎯 Prioridade de Aporte
                          </span>
                        )}
                      </div>
                      <div className="flex-row items-center gap-sm">
                        <span style={{ color: statusColor, fontWeight: 700 }}>
                          {isDiscount ? `-${item.discountPct.toFixed(1)}%` : `+${Math.abs(item.discountPct).toFixed(1)}%`} · {statusLabel}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </AnalysisCard>

      {/* Liquidez e Renda Fixa */}
      {(fiPositions.length > 0 || treasuryPositions.length > 0) && (
        <AnalysisCard>
          <SectionTitle emoji="💧" title="Liquidez da Renda Fixa" subtitle="Perfil de vencimento dos seus ativos" />

          <div style={{ display: 'flex', height: '12px', borderRadius: '6px', overflow: 'hidden', marginBottom: '1rem' }}>
            {fiLiquidity.map((item, i) => (
              <div key={i} style={{ width: `${(item.value / fiLiquidity.reduce((s, x) => s + x.value, 0)) * 100}%`, background: item.color }} title={`${item.label}: ${formatMoney(item.value, kpiCurrency)}`} />
            ))}
          </div>

          <div>
            {fiLiquidity.map((item, i) => {
               const totalLiquidity = fiLiquidity.reduce((s, x) => s + x.value, 0);
               const pct = totalLiquidity > 0 ? (item.value / totalLiquidity) * 100 : 0;
               return (
                 <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                   <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                     <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: item.color }} />
                     <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{item.label}</span>
                   </div>
                   <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)' }}>{pct.toFixed(1)}%</span>
                 </div>
               );
            })}
          </div>
        </AnalysisCard>
      )}
    </>
  );
}
