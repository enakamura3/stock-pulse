export const DEFAULT_ANNUAL_CDI = 10.40;
export const DEFAULT_ANNUAL_SELIC = 10.50;
export const DEFAULT_ANNUAL_IPCA = 4.50;

export const TAX_FREE_FI_TYPES = new Set<string>(['LCI', 'LCA', 'CRI', 'CRA']);
export const FGC_COVERED_TYPES = new Set<string>(['CDB', 'LCI', 'LCA', 'RDB', 'LC']);

export interface IrStepTransition {
  threshold: number;
  fromRate: string;
  toRate: string;
}

export const IR_REGRESSIVE_STEPS: IrStepTransition[] = [
  { threshold: 181, fromRate: '22,5%', toRate: '20,0%' },
  { threshold: 361, fromRate: '20,0%', toRate: '17,5%' },
  { threshold: 721, fromRate: '17,5%', toRate: '15,0%' },
];

export function isTaxFreeFixedIncome(type?: string): boolean {
  return TAX_FREE_FI_TYPES.has((type || '').toUpperCase().trim());
}

export function isFgcCoveredFixedIncome(type?: string): boolean {
  return FGC_COVERED_TYPES.has((type || '').toUpperCase().trim());
}

/**
 * Estima a taxa anual bruta (em fração decimal, ex.: 0.12 para 12% a.a.) de um título de renda fixa.
 */
export function estimateAnnualFixedIncomeRate(
  indexer: string,
  rate: number,
  cdiAnnual: number,
  selicAnnual: number,
  ipcaAnnual: number = 0
): number {
  const idx = (indexer || '').toUpperCase();
  if (idx === 'PREFIXADO' || idx === 'PRE') {
    return rate / 100;
  }
  if (idx === 'CDI' || idx === 'POS') {
    return (cdiAnnual / 100) * (rate / 100);
  }
  if (idx === 'SELIC') {
    if (rate > 1e-6 && rate < 5) {
      return (1 + selicAnnual / 100) * (1 + rate / 100) - 1;
    }
    return selicAnnual / 100;
  }
  if (idx === 'IPCA' || idx === 'IPCA+' || idx === 'HIBRIDO') {
    if (ipcaAnnual > 1e-6) {
      return (1 + ipcaAnnual / 100) * (1 + rate / 100) - 1;
    }
    return rate / 100;
  }
  return rate / 100;
}

/**
 * Calcula a taxa diária equivalente (base 252 dias úteis) para um ativo de renda fixa.
 * Retorna a taxa diária em percentual (ex.: 0.0415 para 0.0415% ao dia).
 */
export function calculateDailyFixedIncomeRate(
  indexer: string,
  rate: number,
  benchmarkAnnualRate: number = DEFAULT_ANNUAL_CDI,
  ipcaAnnualRate: number = 0
): number {
  const selicBase = benchmarkAnnualRate > 1e-6 ? benchmarkAnnualRate : DEFAULT_ANNUAL_SELIC;
  const effectiveAnnualRate = estimateAnnualFixedIncomeRate(
    indexer,
    rate,
    benchmarkAnnualRate,
    selicBase,
    ipcaAnnualRate
  );

  if (effectiveAnnualRate <= -1) {
    return 0;
  }

  // r_dia = (1 + r_anual)^(1/252) - 1
  const dailyRateFraction = Math.pow(1 + effectiveAnnualRate, 1 / 252) - 1;
  return dailyRateFraction * 100;
}

/**
 * Calcula o ganho financeiro estimado em 1 dia útil para a posição de renda fixa.
 */
export function calculateEstimatedDailyGain(netValue: number, dailyRatePercent: number): number {
  if (netValue < 1e-6 || dailyRatePercent < 1e-6) {
    return 0;
  }
  return netValue * (dailyRatePercent / 100);
}
