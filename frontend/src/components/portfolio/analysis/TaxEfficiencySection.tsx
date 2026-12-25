import React, { useMemo, useState } from 'react';
import { Position, CalculatedDividend, FixedIncomePosition, TreasuryPosition, UnifiedTransaction } from '../types';
import { formatMoney } from '../helpers';
import { SectionTitle, AnalysisCard, KPIScorecard, ProgressBar, AlertBadge, StatPill, InfoTooltip } from './sharedComponents';
import { computeAnnualIrpfPreview } from './phase4Analytics';

interface TaxEfficiencySectionProps {
  positions: Position[];
  dividends: CalculatedDividend[];
  fiPositions: FixedIncomePosition[];
  treasuryPositions: TreasuryPosition[];
  transactions?: UnifiedTransaction[];
  kpiCurrency: string;
}

const TAX_FREE_FI_TYPES = new Set(['LCI', 'LCA', 'CRI', 'CRA']);
const STOCK_MONTHLY_EXEMPTION_LIMIT = 20000;

interface IrStepTransition {
  threshold: number;
  fromRate: string;
  toRate: string;
}

const IR_STEPS: IrStepTransition[] = [
  { threshold: 181, fromRate: '22,5%', toRate: '20,0%' },
  { threshold: 361, fromRate: '20,0%', toRate: '17,5%' },
  { threshold: 721, fromRate: '17,5%', toRate: '15,0%' },
];

function computeDaysInPortfolio(startDate?: string, explicitDays?: number): number | null {
  if (typeof explicitDays === 'number' && explicitDays > 0) {
    return explicitDays;
  }
  if (!startDate || startDate.startsWith('0001')) return null;
  const parts = startDate.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  const startMs = Date.UTC(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.floor((todayMs - startMs) / (1000 * 60 * 60 * 24));
  return diff >= 0 ? diff : null;
}

function findUpcomingIrDrop(days: number | null): { daysRemaining: number; fromRate: string; toRate: string } | null {
  if (days === null) return null;
  for (const step of IR_STEPS) {
    if (days < step.threshold) {
      const remaining = step.threshold - days;
      if (remaining <= 45) {
        return { daysRemaining: remaining, fromRate: step.fromRate, toRate: step.toRate };
      }
      return null;
    }
  }
  return null;
}

export default function TaxEfficiencySection({
  positions,
  dividends,
  fiPositions,
  treasuryPositions,
  transactions = [],
  kpiCurrency,
}: TaxEfficiencySectionProps) {
  const taxMetrics = useMemo(() => {
    // 1. Classificação fiscal precisa
    // - Isenção total (renda + ganho): LCI, LCA, CRI, CRA
    // - Renda isenta / isenção condicional: STOCK_BR (dividendos isentos + vendas <= R$20k/mês), FII/FIAGRO (rendimentos isentos)
    // - Tributáveis: CDB, DEBENTURE, TESOURO, ETF_BR, BDR, STOCK_US, ETF_US, CRYPTO
    let rendaIsentaEquity = 0;
    let tributavelEquity = 0;
    let hasBrazilianStocks = false;

    positions.forEach(p => {
      const val = p.current_value || 0;
      if (p.type === 'STOCK_BR') {
        hasBrazilianStocks = true;
        rendaIsentaEquity += val;
      } else if (p.type === 'FII' || p.type === 'FIAGRO') {
        rendaIsentaEquity += val;
      } else {
        tributavelEquity += val;
      }
    });

    let isentoFI = 0;
    let tributavelFI = 0;
    const irStepAlerts: { id: string; label: string; daysRemaining: number; fromRate: string; toRate: string }[] = [];

    fiPositions.forEach(p => {
      const type = (p.asset?.type || (p as any).type || '').toUpperCase();
      if (TAX_FREE_FI_TYPES.has(type)) {
        isentoFI += p.net_value;
      } else {
        tributavelFI += p.net_value;
        const days = computeDaysInPortfolio(p.start_date, p.days_in_portfolio);
        const drop = findUpcomingIrDrop(days);
        if (drop) {
          irStepAlerts.push({
            id: p.asset?.id || (p as any).id || `${type}-${p.start_date}`,
            label: `${p.asset?.institution || 'Renda Fixa'} (${type})`,
            ...drop,
          });
        }
      }
    });

    const tributavelTD = treasuryPositions.reduce((s, p) => {
      const days = computeDaysInPortfolio(p.start_date);
      const drop = findUpcomingIrDrop(days);
      if (drop) {
        irStepAlerts.push({
          id: p.transaction_id,
          label: p.ticker,
          ...drop,
        });
      }
      return s + p.net_value;
    }, 0);

    const totalIsentoTotal = isentoFI;
    const totalComBeneficioFiscal = totalIsentoTotal + rendaIsentaEquity;
    const totalTributavel = tributavelEquity + tributavelFI + tributavelTD;
    const totalPortfolio = totalComBeneficioFiscal + totalTributavel;

    const isentoPct = totalPortfolio > 1e-6 ? (totalComBeneficioFiscal / totalPortfolio) * 100 : 0;
    const tributavelPct = totalPortfolio > 1e-6 ? (totalTributavel / totalPortfolio) * 100 : 0;

    // 2. Proventos Isentos vs Tributáveis (JCP / Renda Fixa)
    let proventosIsentos = 0;
    let proventosJCP = 0;
    let proventosRF = 0;

    dividends.forEach(d => {
      if (d.is_accrued) {
        proventosRF += d.net_amount;
      } else if (d.type && d.type.toLowerCase().includes('jcp')) {
        proventosJCP += d.net_amount;
      } else {
        proventosIsentos += d.net_amount;
      }
    });

    const totalProventos = proventosIsentos + proventosJCP + proventosRF;
    const proventosIsentosPct = totalProventos > 1e-6 ? (proventosIsentos / totalProventos) * 100 : 0;
    const irRetidoJCP = proventosJCP > 1e-6 ? (proventosJCP / 0.85) * 0.15 : 0;

    // 3. IR e Taxas Retidos em Renda Fixa & Tesouro Direto
    const irRetidoFI = fiPositions.reduce((s, p) => s + (p.ir_amount || 0), 0);
    const iofRetidoFI = fiPositions.reduce((s, p) => s + (p.iof_amount || 0), 0);

    const irRetidoTD = treasuryPositions.reduce((s, p) => s + (p.ir_tax || 0), 0);
    const iofRetidoTD = treasuryPositions.reduce((s, p) => s + (p.iof_tax || 0), 0);
    const taxaB3TD = treasuryPositions.reduce((s, p) => s + (p.b3_fee || 0), 0);

    const totalIRRetidoRF = irRetidoFI + irRetidoTD;
    const totalIOFRetido = iofRetidoFI + iofRetidoTD;

    // 4. Termômetro de Vendas no Mês (Isenção R$ 20 mil em Ações B3)
    const now = new Date();
    const curYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const monthlyStockSales = transactions.reduce((sum, tx) => {
      if (tx.type !== 'SELL') return sum;
      const assetType = (tx.asset_type || '').toUpperCase();
      const isBrStock = assetType === 'STOCK_BR' || assetType === 'STOCK' || assetType === 'EQUITY_BR';
      if (!isBrStock || (tx.currency || '').toUpperCase() === 'USD') return sum;
      if (!tx.date || !tx.date.startsWith(curYearMonth)) return sum;
      return sum + Math.abs(tx.total_value || 0);
    }, 0);

    return {
      totalPortfolio,
      totalComBeneficioFiscal,
      totalIsentoTotal,
      rendaIsentaEquity,
      totalTributavel,
      isentoPct: Number(isentoPct.toFixed(1)),
      tributavelPct: Number(tributavelPct.toFixed(1)),
      isentoFI,
      proventosIsentos,
      proventosJCP,
      proventosRF,
      totalProventos,
      proventosIsentosPct: Number(proventosIsentosPct.toFixed(1)),
      irRetidoJCP,
      totalIRRetidoRF,
      totalIOFRetido,
      taxaB3TD,
      hasBrazilianStocks,
      monthlyStockSales,
      irStepAlerts,
    };
  }, [positions, dividends, fiPositions, treasuryPositions, transactions]);

  const irpfPreview = useMemo(
    () =>
      computeAnnualIrpfPreview({
        positions,
        fiPositions,
        treasuryPositions,
        dividends,
        transactions,
      }),
    [positions, fiPositions, treasuryPositions, dividends, transactions]
  );

  const [selectedIrpfYear, setSelectedIrpfYear] = useState<number>(0);
  const [showBensEDireitos, setShowBensEDireitos] = useState<boolean>(false);

  const activeIrpfYear = irpfPreview.byYear[selectedIrpfYear]
    ? selectedIrpfYear
    : irpfPreview.years[0];
  const activeIrpfSummary = irpfPreview.byYear[activeIrpfYear];

  const currency = kpiCurrency || 'BRL';
  const showSalesThermometer = taxMetrics.hasBrazilianStocks || taxMetrics.monthlyStockSales > 1e-6;
  const salesExceeded = taxMetrics.monthlyStockSales > STOCK_MONTHLY_EXEMPTION_LIMIT + 1e-6;
  const remainingExemption = Math.max(0, STOCK_MONTHLY_EXEMPTION_LIMIT - taxMetrics.monthlyStockSales);

  return (
    <AnalysisCard id="section-tax-efficiency">
      <SectionTitle
        emoji="💸"
        title="Eficiência Tributária"
        subtitle="Classificação fiscal precisa, isenção mensal de ações B3, retenções e escada regressiva de IR"
      />

      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
        {/* KPI 1: Isenção Patrimonial / Benefício Fiscal */}
        <KPIScorecard
          icon="🛡️"
          label="Patrimônio com Benefício Fiscal"
          value={`${taxMetrics.isentoPct.toFixed(1)}%`}
          subtitle={`${formatMoney(taxMetrics.totalComBeneficioFiscal, currency)} em ativos isentos ou de renda isenta`}
          description={`LCI/LCA/CRI/CRA possuem isenção total na PF. Ações B3 (dividendos e vendas até R$ 20k/mês) e FIIs (rendimentos) têm isenção condicional; ETFs, BDRs, CDBs e Tesouro são tributados.`}
          color={taxMetrics.isentoPct >= 50 ? '#4ade80' : taxMetrics.isentoPct >= 25 ? '#fbbf24' : '#60a5fa'}
          alertLevel={taxMetrics.isentoPct >= 50 ? 'safe' : taxMetrics.isentoPct >= 25 ? 'moderate' : 'safe'}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <ProgressBar
              value={taxMetrics.totalComBeneficioFiscal}
              max={taxMetrics.totalPortfolio}
              color="#4ade80"
              label="Isento Total + Renda Isenta (LCI/LCA, Ações B3, FIIs)"
              sublabel={`${taxMetrics.isentoPct.toFixed(1)}%`}
            />
            <ProgressBar
              value={taxMetrics.totalTributavel}
              max={taxMetrics.totalPortfolio}
              color="#f87171"
              label="Tributável (CDBs, Tesouro, ETFs, BDRs, Exterior)"
              sublabel={`${taxMetrics.tributavelPct.toFixed(1)}%`}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
              <span>Isenção Total (LCI / LCA / CRI / CRA):</span>
              <strong style={{ color: 'var(--text-primary)' }}>{formatMoney(taxMetrics.totalIsentoTotal, currency)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
              <span>Renda Isenta (Ações B3 / FIIs / Fiagros):</span>
              <strong style={{ color: 'var(--text-primary)' }}>{formatMoney(taxMetrics.rendaIsentaEquity, currency)}</strong>
            </div>
          </div>
        </KPIScorecard>

        {/* KPI 2: Isenção de Proventos */}
        <KPIScorecard
          icon="✨"
          label="Proventos Isentos"
          value={`${taxMetrics.proventosIsentosPct.toFixed(1)}%`}
          subtitle={`${formatMoney(taxMetrics.proventosIsentos, currency)} recebidos sem desconto de IR`}
          description={`Dividendos de ações nacionais e rendimentos de FIIs são isentos de IR na pessoa física. Juros sobre Capital Próprio (JCP) sofrem 15% de retenção na fonte.`}
          color={taxMetrics.proventosIsentosPct >= 70 ? '#4ade80' : '#fbbf24'}
          alertLevel={taxMetrics.proventosIsentosPct >= 70 ? 'safe' : 'moderate'}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <StatPill
              label="Dividendos & Rendimentos (Isentos)"
              value={formatMoney(taxMetrics.proventosIsentos, currency)}
              color="#4ade80"
            />
            <StatPill
              label="JCP Recebido (Líquido de IR 15%)"
              value={formatMoney(taxMetrics.proventosJCP, currency)}
              color="#fbbf24"
            />
            {taxMetrics.irRetidoJCP > 1e-6 && (
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', textAlign: 'right', marginTop: '0.2rem' }}>
                IR estimado retido na fonte (JCP): <strong style={{ color: '#f87171' }}>{formatMoney(taxMetrics.irRetidoJCP, currency)}</strong>
              </div>
            )}
          </div>
        </KPIScorecard>

        {/* KPI 3: Impostos Retidos na Renda Fixa */}
        <KPIScorecard
          icon="🏛️"
          label="Impostos Retidos (RF/TD)"
          value={formatMoney(taxMetrics.totalIRRetidoRF, currency)}
          subtitle="Imposto de Renda provisionado/retido na Renda Fixa e Tesouro"
          description={`Valores de IR calculados pela tabela regressiva (22.5% a 15%) sobre o rendimento bruto de CDBs, Debêntures e Tesouro Direto.`}
          color={taxMetrics.totalIRRetidoRF > 1e-6 ? 'var(--color-danger)' : 'var(--color-success)'}
          alertLevel={taxMetrics.totalIRRetidoRF > 1000 ? 'moderate' : 'safe'}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <StatPill
              label="IR Retido em Renda Fixa & Tesouro"
              value={formatMoney(taxMetrics.totalIRRetidoRF, currency)}
              color="var(--color-danger)"
            />
            {taxMetrics.taxaB3TD > 1e-6 && (
              <StatPill
                label="Taxa de Custódia B3 (Tesouro Direto)"
                value={formatMoney(taxMetrics.taxaB3TD, currency)}
                color="var(--accent-color)"
              />
            )}
            {taxMetrics.totalIOFRetido > 1e-6 && (
              <StatPill
                label="IOF Retido (Resgates < 30 dias)"
                value={formatMoney(taxMetrics.totalIOFRetido, currency)}
                color="var(--color-warning)"
              />
            )}
          </div>
        </KPIScorecard>
      </div>

      {/* Termômetro de Vendas de Ações B3 no Mês (Limite R$ 20.000) */}
      {showSalesThermometer && (
        <div
          style={{
            marginTop: '1rem',
            padding: '0.9rem 1rem',
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '12px',
          }}
        >
          <ProgressBar
            value={Math.min(taxMetrics.monthlyStockSales, STOCK_MONTHLY_EXEMPTION_LIMIT)}
            max={STOCK_MONTHLY_EXEMPTION_LIMIT}
            color={salesExceeded ? 'var(--color-danger)' : taxMetrics.monthlyStockSales > 15000 ? 'var(--color-warning)' : 'var(--color-success)'}
            label="Termômetro de Vendas no Mês (Isenção Ações B3 até R$ 20.000)"
            sublabel={`${formatMoney(taxMetrics.monthlyStockSales, currency)} / ${formatMoney(STOCK_MONTHLY_EXEMPTION_LIMIT, currency)}`}
          />
          <div className="text-xs font-mono" style={{ color: salesExceeded ? 'var(--color-danger)' : 'var(--text-secondary)' }}>
            {salesExceeded
              ? `⚠️ Limite mensal de R$ 20.000 ultrapassado. Eventuais lucros em vendas de ações neste mês estão sujeitos a 15% de IR via DARF.`
              : `✅ Margem isenta restante no mês: ${formatMoney(remainingExemption, currency)}.`}
          </div>
        </div>
      )}

      {/* Alertas de Escada Regressiva de IR (próximos 45 dias) */}
      {taxMetrics.irStepAlerts.length > 0 && (
        <div style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          {taxMetrics.irStepAlerts.map(alert => (
            <AlertBadge
              key={alert.id}
              type="info"
              message={`⏳ Escada Regressiva de IR: ${alert.label} reduzirá a alíquota de ${alert.fromRate} para ${alert.toRate} em ${alert.daysRemaining} dia(s). Considere aguardar antes de resgatar.`}
            />
          ))}
        </div>
      )}

      {taxMetrics.isentoFI > 1e-6 && (
        <AlertBadge
          type="success"
          message={`💡 Excelente escolha de alocação: Você possui ${formatMoney(taxMetrics.isentoFI, currency)} em títulos isentos de IR (LCI/LCA/CRI/CRA), otimizando a rentabilidade líquida.`}
        />
      )}

      {/* Prévia de IRPF Anual & Prejuízo Acumulado por Classe */}
      {irpfPreview.hasAnyData && activeIrpfSummary && (
        <div
          data-testid="irpf-annual-preview"
          style={{
            marginTop: '1rem',
            padding: '1rem',
            background: 'var(--input-bg)',
            border: '1px solid var(--panel-border)',
            borderRadius: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.9rem',
          }}
        >
          <div className="flex-row justify-between items-center flex-wrap gap-sm">
            <div className="flex-row items-center gap-xs text-sm font-mono font-bold" style={{ color: 'var(--text-primary)' }}>
              <span>🧾 Prévia de IRPF Anual & Prejuízo Acumulado</span>
              <InfoTooltip
                ariaLabel="Sobre a prévia de IRPF anual"
                text="Consolida proventos por categoria fiscal no ano-calendário, estima prejuízo acumulado compensável por classe de ativo (Ações B3, FIIs/FIAGRO e Exterior/BDR/ETF) e resume o custo de aquisição para Bens e Direitos."
              />
            </div>

            <div className="flex-row gap-xs flex-wrap">
              {irpfPreview.years.map(year => (
                <button
                  key={year}
                  type="button"
                  data-testid={`irpf-year-${year}`}
                  onClick={() => setSelectedIrpfYear(year)}
                  className="text-xs font-mono font-bold"
                  style={{
                    padding: '0.28rem 0.65rem',
                    borderRadius: '6px',
                    border: '1px solid var(--panel-border)',
                    cursor: 'pointer',
                    background: activeIrpfYear === year ? 'var(--accent-gradient)' : 'transparent',
                    color: activeIrpfYear === year ? 'var(--accent-foreground)' : 'var(--text-secondary)',
                  }}
                >
                  {year}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: '0.7rem' }}>
            <div style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.75rem 0.9rem' }}>
              <div className="text-xs font-mono text-secondary">DIVIDENDOS ISENTOS (AÇÕES)</div>
              <div className="text-base font-extrabold font-mono text-success mt-xs">
                {formatMoney(activeIrpfSummary.exemptDividends, currency)}
              </div>
            </div>

            <div style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.75rem 0.9rem' }}>
              <div className="text-xs font-mono text-secondary">RENDIMENTOS ISENTOS (FIIs)</div>
              <div className="text-base font-extrabold font-mono text-success mt-xs">
                {formatMoney(activeIrpfSummary.fiiYields, currency)}
              </div>
            </div>

            <div style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)', borderRadius: '10px', padding: '0.75rem 0.9rem' }}>
              <div className="text-xs font-mono text-secondary">JCP LÍQUIDO (EXCLUSIVA)</div>
              <div className="text-base font-extrabold font-mono mt-xs" style={{ color: 'var(--color-warning)' }}>
                {formatMoney(activeIrpfSummary.jcpNet, currency)}
              </div>
              <div className="text-xs font-mono text-secondary mt-xs">
                IRRF 15% na fonte: {formatMoney(activeIrpfSummary.jcpIrWithheld, currency)}
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs font-mono uppercase text-secondary mb-xs">
              Resultado Realizado & Prejuízo Acumulado Compensável ({activeIrpfYear})
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.65rem' }}>
              {activeIrpfSummary.classes.map(cls => (
                <div
                  key={cls.taxClass}
                  style={{
                    background: 'var(--panel-bg)',
                    border: '1px solid var(--panel-border)',
                    borderRadius: '10px',
                    padding: '0.7rem 0.85rem',
                    fontSize: '0.74rem',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  <div className="font-bold" style={{ color: 'var(--text-primary)' }}>{cls.taxClass}</div>
                  <div className="text-secondary mt-xs">
                    Vendas: <strong style={{ color: 'var(--text-primary)' }}>{formatMoney(cls.salesVolume, currency)}</strong>
                  </div>
                  <div className="text-secondary">
                    Resultado líquido:{' '}
                    <strong style={{ color: cls.netRealized >= -1e-6 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                      {cls.netRealized >= -1e-6 ? '+' : ''}{formatMoney(cls.netRealized, currency)}
                    </strong>
                  </div>
                  <div className="text-secondary">
                    Prejuízo a compensar:{' '}
                    <strong style={{ color: cls.accumulatedLossEndOfYear > 1e-6 ? 'var(--color-warning)' : 'var(--text-secondary)' }}>
                      {formatMoney(cls.accumulatedLossEndOfYear, currency)}
                    </strong>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {irpfPreview.bensEDireitos.length > 0 && (
            <div>
              <button
                type="button"
                data-testid="toggle-bens-e-direitos"
                aria-expanded={showBensEDireitos}
                onClick={() => setShowBensEDireitos(v => !v)}
                className="text-xs font-mono font-bold"
                style={{
                  background: 'var(--panel-bg)',
                  border: '1px solid var(--panel-border)',
                  borderRadius: '8px',
                  padding: '0.38rem 0.75rem',
                  color: 'var(--color-info)',
                  cursor: 'pointer',
                }}
              >
                {showBensEDireitos
                  ? 'Ocultar Bens e Direitos'
                  : `📋 Bens e Direitos — Custo de Aquisição (${irpfPreview.bensEDireitos.length} ativos)`}
              </button>

              {showBensEDireitos && (
                <div
                  data-testid="bens-e-direitos-panel"
                  style={{ marginTop: '0.65rem', overflowX: 'auto' }}
                >
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--panel-border)', color: 'var(--text-secondary)', textAlign: 'right' }}>
                        <th style={{ textAlign: 'left', padding: '0.4rem 0.5rem' }}>Ativo</th>
                        <th style={{ textAlign: 'left', padding: '0.4rem 0.5rem' }}>Classe</th>
                        <th style={{ padding: '0.4rem 0.5rem' }}>Custo de Aquisição</th>
                        <th style={{ padding: '0.4rem 0.5rem' }}>Valor Atual</th>
                      </tr>
                    </thead>
                    <tbody>
                      {irpfPreview.bensEDireitos.map(item => (
                        <tr key={item.id} style={{ borderBottom: '1px solid var(--panel-border)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          <td style={{ textAlign: 'left', padding: '0.42rem 0.5rem', fontWeight: 700 }}>{item.ticker}</td>
                          <td style={{ textAlign: 'left', padding: '0.42rem 0.5rem', color: 'var(--text-secondary)' }}>{item.category}</td>
                          <td style={{ padding: '0.42rem 0.5rem' }}>{formatMoney(item.totalCost, currency)}</td>
                          <td style={{ padding: '0.42rem 0.5rem', color: 'var(--text-secondary)' }}>{formatMoney(item.currentValue, currency)}</td>
                        </tr>
                      ))}
                      <tr style={{ textAlign: 'right', fontWeight: 700 }}>
                        <td colSpan={2} style={{ textAlign: 'left', padding: '0.5rem' }}>Total Custo Base</td>
                        <td style={{ padding: '0.5rem', color: 'var(--accent-color)' }}>{formatMoney(irpfPreview.totalCostBasis, currency)}</td>
                        <td style={{ padding: '0.5rem' }}>—</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </AnalysisCard>
  );
}
