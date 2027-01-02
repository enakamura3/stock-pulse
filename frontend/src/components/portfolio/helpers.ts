import type { Position, FixedIncomePosition, TreasuryPosition, UnifiedTransaction, PerformancePoint } from './types';
import {
  DEFAULT_ANNUAL_CDI,
  DEFAULT_ANNUAL_SELIC,
  DEFAULT_ANNUAL_IPCA,
  calculateDailyFixedIncomeRate,
  calculateEstimatedDailyGain,
} from './fixedIncomeDomain';

export {
  DEFAULT_ANNUAL_CDI,
  DEFAULT_ANNUAL_SELIC,
  DEFAULT_ANNUAL_IPCA,
  calculateDailyFixedIncomeRate,
  calculateEstimatedDailyGain,
};

export const ASSET_TYPE_OPTIONS = [
  { value: 'STOCK_BR', label: 'Ação (B3) — ex: PETR4, TAEE11, SANB11' },
  { value: 'FII', label: 'FII – Fundo Imobiliário — ex: HGLG11, MXRF11' },
  { value: 'FIAGRO', label: 'Fiagro — ex: VGIA11, KNCA11' },
  { value: 'ETF_BR', label: 'ETF Nacional (B3) — ex: BOVA11, SMAL11, IVVB11' },
  { value: 'BDR', label: 'BDR — ex: AAPL34, MSFT34' },
  { value: 'STOCK_US', label: 'Ação Internacional (EUA) — ex: AAPL, MSFT' },
  { value: 'ETF_US', label: 'ETF Internacional (EUA) — ex: SPY, QQQ, VOO' },
  { value: 'CRYPTO', label: 'Criptoativo — ex: BTC-USD, ETH-BRL' },
] as const;

export const ASSET_SECTOR_GROUPS = [
  {
    label: 'Ações & BDRs',
    options: [
      'Tecnologia',
      'Financeiro',
      'Petróleo e Gás',
      'Utilidades Públicas',
      'Materiais Básicos',
      'Saúde',
      'Consumo Básico',
      'Consumo Discricionário',
      'Comunicação',
      'Indústria',
      'Imobiliário',
    ],
  },
  {
    label: 'FIIs, Fiagro & FI-Infra',
    options: [
      'FII Tijolo — Logística',
      'FII Tijolo — Shoppings',
      'FII Tijolo — Lajes',
      'FII Tijolo — Híbrido',
      'FII Tijolo — Educacional',
      'FII Tijolo — Varejo',
      'FII Tijolo — Residencial',
      'FII Tijolo — Agências',
      'FII Papel — Recebíveis',
      'FII Papel — Híbrido',
      'FII de Fundos',
      'FII Híbrido',
      'FII Desenvolvimento',
      'Fiagro',
      'FI-Infra',
    ],
  },
  {
    label: 'ETFs & Cripto',
    options: [
      'ETF — Índice Amplo',
      'ETF — Internacional',
      'ETF — Renda Fixa',
      'ETF — Renda Fixa Internacional',
      'ETF — Cripto',
      'Cripto',
    ],
  },
] as const;

export const CANONICAL_SECTOR_SET = new Set<string>(
  ASSET_SECTOR_GROUPS.flatMap((group) => group.options)
);

const CRYPTO_PAIR_RE = /^[A-Z0-9]{2,10}-[A-Z]{3,4}$/;
const ETF_US_FALLBACK_RE = /\b(?:etf|index fund)\b/i;
const ETF_BR_FALLBACK_RE =
  /(?:^|[^a-z])etf(?:[^a-z]|$)|(?:^|[^a-z])(?:fdo\.?|fundo)\s+(?:de\s+|inv\.?\s+)?[ií]nd(?:ice|\.)?(?:[^a-z\u00c0-\u00ff]|$)|(?:^|[^a-z])[ií]ndice(?:[^a-z]|$)/i;
const FIAGRO_FALLBACK_RE = /\bfiagro\b|\bcad(?:eias?)?\s+prod(?:utivas?)?\s+agro\b|\bagro\b/i;
const FII_FALLBACK_RE = /\bfii\b|\bfi-?infra\b|\bfundo\b|\bfdo\b|\bimob/i;

const VALID_ASSET_TYPE_SET = new Set<string>(ASSET_TYPE_OPTIONS.map((o) => o.value));

export function normalizeTickerKey(ticker: string): string {
  return (ticker || '').trim().toUpperCase().replace(/\.SA$/, '');
}

export function isB3TickerLocal(ticker: string): boolean {
  return /^[A-Z][A-Z0-9]{3}\d{1,2}F?$/.test(normalizeTickerKey(ticker));
}

export function determineAssetTypeLocal(ticker: string, name: string, currency: string): string {
  const cleanTicker = normalizeTickerKey(ticker);
  const upperCurrency = (currency || '').toUpperCase().trim();
  const lowerName = (name || '').toLowerCase().trim();

  if (upperCurrency === 'CRYPTO' || CRYPTO_PAIR_RE.test(cleanTicker)) {
    return 'CRYPTO';
  }

  const isB3 = isB3TickerLocal(cleanTicker);
  const isBR = upperCurrency === 'BRL' || isB3;
  if (!isBR) {
    if (ETF_US_FALLBACK_RE.test(lowerName)) {
      return 'ETF_US';
    }
    return 'STOCK_US';
  }

  const lookupTicker = isB3 && cleanTicker.endsWith('F') ? cleanTicker.slice(0, -1) : cleanTicker;
  const suffix = isB3 ? parseInt(lookupTicker.slice(4), 10) : NaN;

  // Faixa estrutural oficial de BDRs na B3 (31–39)
  if (suffix >= 31 && suffix <= 39) {
    return 'BDR';
  }

  if (suffix === 11) {
    if (ETF_BR_FALLBACK_RE.test(lowerName)) {
      return 'ETF_BR';
    }
    if (FIAGRO_FALLBACK_RE.test(lowerName)) {
      return 'FIAGRO';
    }
    if (FII_FALLBACK_RE.test(lowerName)) {
      return 'FII';
    }
    return 'STOCK_BR';
  }

  return 'STOCK_BR';
}

export function resolveSuggestedAssetType(
  ticker: string,
  name: string,
  currency: string,
  backendSuggestedType?: string
): string {
  const suggested = (backendSuggestedType || '').toUpperCase().trim();
  if (suggested && VALID_ASSET_TYPE_SET.has(suggested)) {
    return suggested;
  }
  return determineAssetTypeLocal(ticker, name, currency);
}

export interface ParsedDateParts {
  year: number;
  month: number; // 0-indexed
  day: number;
  ms: number;
}

export function parseIsoDateParts(dateStr?: string): ParsedDateParts | null {
  if (!dateStr || dateStr.startsWith('0001')) return null;
  const parts = dateStr.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [year, monthOneBased, day] = parts;
  if (monthOneBased < 1 || monthOneBased > 12 || day < 1 || day > 31) return null;
  const month = monthOneBased - 1;
  return { year, month, day, ms: Date.UTC(year, month, day) };
}

export function parseIsoDayMs(iso: string | undefined): number | null {
  const parts = parseIsoDateParts(iso);
  return parts ? parts.ms : null;
}

export interface StandardTxValidationResult {
  error?: string;
  payload?: {
    ticker: string;
    asset_type: string;
    type: string;
    quantity: number;
    unit_price: number;
    fee: number;
    exchange_rate: number;
    executed_at: string;
  };
}

export function validateAndBuildStandardTxPayload(input: {
  ticker: string;
  assetType: string;
  type: string;
  quantity: number;
  unitPrice: number;
  fee: number;
  exchangeRate: number;
  executedAt: string;
  availableSellQty?: number;
}): StandardTxValidationResult {
  const {
    ticker,
    assetType,
    type,
    quantity,
    unitPrice,
    fee,
    exchangeRate,
    executedAt,
    availableSellQty,
  } = input;

  const priceOptional = type === 'SPLIT' || type === 'REVERSE_SPLIT';
  const invalidPrice = type === 'CONVERSION_OUT'
    ? (Number.isNaN(unitPrice) || unitPrice < 0)
    : (!priceOptional && (Number.isNaN(unitPrice) || unitPrice <= 1e-6));

  if (!ticker || Number.isNaN(quantity) || quantity <= 1e-6 || invalidPrice) {
    return { error: 'Preencha todos os campos obrigatórios corretamente.' };
  }

  if ((type === 'SELL' || type === 'CONVERSION_OUT') && availableSellQty !== undefined) {
    if (quantity - availableSellQty > 1e-6) {
      return { error: `Saldo insuficiente. Você possui apenas ${Number(availableSellQty.toFixed(6))} cotas.` };
    }
  }

  const noFee = type === 'SPLIT' || type === 'REVERSE_SPLIT' || type === 'BONUS' || type === 'CONVERSION_IN' || type === 'CONVERSION_OUT';
  return {
    payload: {
      ticker,
      asset_type: assetType,
      type,
      quantity,
      unit_price: priceOptional ? 0 : unitPrice,
      fee: (noFee || Number.isNaN(fee) || fee <= 1e-6) ? 0.0 : fee,
      exchange_rate: (Number.isNaN(exchangeRate) || exchangeRate <= 1e-6) ? 0.0 : exchangeRate,
      executed_at: executedAt,
    },
  };
}

export const getAssetCategory = (dbType: string) => {
  switch (dbType) {
    case 'STOCK_BR': return 'Ações (B3)';
    case 'FII': return 'FIIs';
    case 'FIAGRO': return 'FIAGROs';
    case 'ETF_BR': return 'ETFs Nacionais';
    case 'BDR': return 'BDRs';
    case 'STOCK_US': return 'Ações EUA';
    case 'ETF_US': return 'ETF Internacional';
    case 'CRYPTO': return 'Cripto';
    case 'CDB':
    case 'LCI':
    case 'LCA':
    case 'TESOURO':
    case 'DEBENTURE':
    case 'CRI':
    case 'CRA': return 'Renda Fixa';
    default: return 'Desconhecido';
  }
};

export const getDividendAssetCategory = (div: { asset_type?: string; is_accrued?: boolean }): string => {
  let cat = getAssetCategory(div.asset_type || '');
  if (div.asset_type === 'TESOURO') return 'Tesouro Direto';
  if (cat === 'Desconhecido') return div.is_accrued ? 'Renda Fixa' : 'Outros';
  return cat;
};

/** Rótulo do filtro agregado que reúne todos os proventos de renda variável (exclui renda fixa e Tesouro). */
export const VARIABLE_INCOME_FILTER = 'Renda Variável';

/**
 * Indica se o provento é de renda variável. Renda fixa e Tesouro são
 * convertidos em "proventos" com is_accrued=true; o restante vem de eventos reais.
 */
export const isVariableIncomeDividend = (div: { is_accrued?: boolean }): boolean => !div.is_accrued;

/**
 * Mapeia uma transação unificada (RV, Renda Fixa ou Tesouro) para a mesma
 * taxonomia de categorias usada na aba de Proventos e na barra de pílulas.
 */
export const getTransactionAssetCategory = (tx: {
  asset_type?: string;
  module?: string;
  currency?: string;
}): string => {
  const rawType = (tx.asset_type || '').toUpperCase().trim();
  if (rawType === 'TESOURO') return 'Tesouro Direto';
  if (tx.module === 'RF') return 'Renda Fixa';
  if (rawType === 'STOCK' || rawType === 'EQUITY' || rawType === 'EQUITY_BR') {
    return (tx.currency || '').toUpperCase() === 'USD' ? 'Ações EUA' : 'Ações (B3)';
  }
  if (rawType === 'EQUITY_US') return 'Ações EUA';
  if (rawType === 'ETF') {
    return (tx.currency || '').toUpperCase() === 'USD' ? 'ETF Internacional' : 'ETFs Nacionais';
  }
  const cat = getAssetCategory(rawType);
  if (cat === 'Desconhecido') return 'Outros';
  return cat;
};

/**
 * Indica se a transação pertence à renda variável (exclui Renda Fixa e Tesouro Direto).
 */
export const isVariableIncomeTransaction = (tx: {
  module?: string;
  asset_type?: string;
}): boolean => {
  if (tx.module === 'RF') return false;
  const rawType = (tx.asset_type || '').toUpperCase().trim();
  if (rawType === 'TESOURO' || getAssetCategory(rawType) === 'Renda Fixa') return false;
  return true;
};

export const formatMoney = (val: number, currency: string) => {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: currency || 'BRL',
  }).format(val);
};

export const formatUnitPrice = (val: number, currency: string) => {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: currency || 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 5,
  }).format(val);
};

export const formatPercentage = (val: number) => {
  const formatted = Math.abs(val) < 1e-6 ? 0 : val;
  const isPos = formatted > 1e-6;
  const fixed = formatted.toFixed(2);
  if (fixed === '0.00' || fixed === '-0.00') {
    return '0.00%';
  }
  return `${isPos ? '+' : ''}${fixed}%`;
};

export const formatQuantity = (val: number) => {
  return new Intl.NumberFormat('pt-BR', {
    maximumFractionDigits: 3,
  }).format(val);
};

/**
 * Converte um valor numérico ou string monetária (ex: "2,35", "1.234,56", 2.35) em float numérico.
 * Trata vírgulas e pontos decimais de forma resiliente.
 */
export function parseCurrency(val: string | number | undefined | null): number {
  if (val === undefined || val === null || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const str = val.toString().trim();
  if (!str) return 0;

  // Remove caracteres não numéricos exceto vírgula, ponto e sinal de menos
  const sanitized = str.replace(/[^\d,.-]/g, '');
  if (!sanitized) return 0;

  if (sanitized.includes(',') && sanitized.includes('.')) {
    if (sanitized.lastIndexOf(',') > sanitized.lastIndexOf('.')) {
      // Formato brasileiro: 1.234,56
      const cleaned = sanitized.replace(/\./g, '').replace(',', '.');
      const parsed = parseFloat(cleaned);
      return isNaN(parsed) ? 0 : parsed;
    } else {
      // Formato internacional: 1,234.56
      const cleaned = sanitized.replace(/,/g, '');
      const parsed = parseFloat(cleaned);
      return isNaN(parsed) ? 0 : parsed;
    }
  }

  if (sanitized.includes(',')) {
    const parsed = parseFloat(sanitized.replace(',', '.'));
    return isNaN(parsed) ? 0 : parsed;
  }

  const parsed = parseFloat(sanitized);
  return isNaN(parsed) ? 0 : parsed;
}

/**
 * Aplica máscara de entrada monetária estilo ATM/caixa eletrônico (deslocamento da direita para a esquerda).
 * Ex: Digitar "2" -> "0,02"; "23" -> "0,23"; "235" -> "2,35"; "2350" -> "23,50".
 * Se receber um número (ex: ao carregar edição de transação), formata com 2 casas decimais.
 */
export function formatCurrencyInput(val: string | number | undefined | null): string {
  if (val === undefined || val === null || val === '') return '';

  if (typeof val === 'number') {
    if (isNaN(val) || Math.abs(val) < 1e-6) return '';
    return val.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  const digits = val.replace(/\D/g, '');
  if (!digits || Number(digits) === 0) return '';

  const num = Number(digits) / 100;
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Trata colagem (paste) de valores monetários, reconhecendo números inteiros ou decimais com ponto/vírgula.
 * Ex: Colar "25" -> "25,00"; "2.35" -> "2,35"; "R$ 1.250,50" -> "1.250,50".
 */
export function parsePastedCurrency(pasted: string): string {
  const trimmed = (pasted || '').trim();
  if (!trimmed) return '';

  const sanitized = trimmed.replace(/[^\d,.-]/g, '');
  if (!sanitized) return '';

  let num: number;
  if (sanitized.includes(',') && sanitized.includes('.')) {
    if (sanitized.lastIndexOf(',') > sanitized.lastIndexOf('.')) {
      num = parseFloat(sanitized.replace(/\./g, '').replace(',', '.'));
    } else {
      num = parseFloat(sanitized.replace(/,/g, ''));
    }
  } else if (sanitized.includes(',')) {
    num = parseFloat(sanitized.replace(',', '.'));
  } else if (sanitized.includes('.')) {
    num = parseFloat(sanitized);
  } else {
    // Número inteiro: "25" -> 25.00
    const digitsOnly = sanitized.replace(/\D/g, '');
    num = digitsOnly ? parseFloat(digitsOnly) : 0;
  }

  if (isNaN(num) || Math.abs(num) < 1e-6) return '';
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Formata a entrada livre de preço unitário aceitando vírgula ou ponto como separador decimal,
 * limitando a até 5 casas decimais (ex: "9,12345", "36,50", "36").
 * Quando recebe um número (ex: ao carregar modo de edição), formata entre 2 e 5 casas decimais.
 */
export function formatUnitPriceInput(val: string | number | undefined | null): string {
  if (val === undefined || val === null || val === '') return '';

  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 1e-6) return '';
    const rounded = Math.round(val * 100000) / 100000;
    return rounded.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 5,
      useGrouping: false,
    });
  }

  const cleaned = val.replace(/\./g, ',').replace(/[^\d,]/g, '');
  if (!cleaned) return '';

  const commaIndex = cleaned.indexOf(',');
  if (commaIndex === -1) {
    return cleaned.replace(/^0+(?=\d)/, '');
  }

  const rawInt = cleaned.slice(0, commaIndex);
  const intPart = rawInt ? rawInt.replace(/^0+(?=\d)/, '') : '0';
  const decPart = cleaned.slice(commaIndex + 1).replace(/,/g, '').slice(0, 5);
  return `${intPart},${decPart}`;
}

/**
 * Trata colagem (paste) de preços unitários, preservando entre 2 e 5 casas decimais.
 */
export function parsePastedUnitPrice(pasted: string): string {
  const num = parseCurrency(pasted);
  return formatUnitPriceInput(num);
}

/**
 * Aplica máscara ATM para taxa de câmbio (4 casas decimais, ex: 5,2500).
 * Ex: Digitar "5" -> "0,0005"; "52" -> "0,0052"; "52500" -> "5,2500".
 * Se receber um número (ao carregar edição), formata com 4 casas decimais.
 */
export function formatExchangeRateInput(val: string | number | undefined | null): string {
  if (val === undefined || val === null || val === '') return '';

  if (typeof val === 'number') {
    if (isNaN(val) || Math.abs(val) < 1e-6) return '';
    return val.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  }

  const digits = val.replace(/\D/g, '');
  if (!digits || Number(digits) === 0) return '';

  const num = Number(digits) / 10000;
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

/**
 * Trata colagem de taxa de câmbio, preservando 4 casas decimais.
 * Ex: Colar "5.25" -> "5,2500"; "5,2500" -> "5,2500"; "5" -> "5,0000".
 */
export function parsePastedExchangeRate(pasted: string): string {
  const trimmed = (pasted || '').trim();
  if (!trimmed) return '';

  const sanitized = trimmed.replace(/[^\d,.-]/g, '');
  if (!sanitized) return '';

  let num: number;
  if (sanitized.includes(',') && sanitized.includes('.')) {
    if (sanitized.lastIndexOf(',') > sanitized.lastIndexOf('.')) {
      num = parseFloat(sanitized.replace(/\./g, '').replace(',', '.'));
    } else {
      num = parseFloat(sanitized.replace(/,/g, ''));
    }
  } else if (sanitized.includes(',')) {
    num = parseFloat(sanitized.replace(',', '.'));
  } else if (sanitized.includes('.')) {
    num = parseFloat(sanitized);
  } else {
    const digitsOnly = sanitized.replace(/\D/g, '');
    num = digitsOnly ? parseFloat(digitsOnly) : 0;
  }

  if (isNaN(num) || Math.abs(num) < 1e-6) return '';
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

export interface MacroRates {
  cdiAnnual: number;
  selicAnnual: number;
  ipcaAnnual: number;
}

function annualizeBenchmarkWindow(
  points: PerformancePoint[],
  getter: (p: PerformancePoint) => number | undefined,
  minAnnual: number,
  maxAnnual: number,
  fallbackAnnual: number
): number {
  const valid = points.filter((p) => {
    const val = getter(p);
    return typeof val === 'number' && Number.isFinite(val);
  });
  if (valid.length < 2) return fallbackAnnual;

  const first = valid[0];
  const last = valid[valid.length - 1];
  const startMs = Date.parse(first.date);
  const endMs = Date.parse(last.date);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return fallbackAnnual;

  const daysDiff = (endMs - startMs) / (1000 * 60 * 60 * 24);
  if (daysDiff < 15) return fallbackAnnual;

  const startFactor = 1 + (getter(first) as number) / 100;
  const endFactor = 1 + (getter(last) as number) / 100;
  if (startFactor <= 1e-6 || endFactor <= 1e-6) return fallbackAnnual;

  const annualized = (Math.pow(endFactor / startFactor, 365 / daysDiff) - 1) * 100;
  if (!Number.isFinite(annualized) || Math.abs(annualized) < 1e-6 || annualized < minAnnual || annualized > maxAnnual) {
    return fallbackAnnual;
  }
  return Number(annualized.toFixed(2));
}

/**
 * Infere as taxas anuais correntes (CDI, Selic e IPCA) a partir da janela recente da série histórica.
 * Retorna defaults seguros caso não haja pontos ou janela mínima suficiente.
 */
export function inferMacroRatesFromPerformance(performanceData?: PerformancePoint[]): MacroRates {
  const defaults: MacroRates = {
    cdiAnnual: 10.75,
    selicAnnual: 10.85,
    ipcaAnnual: DEFAULT_ANNUAL_IPCA,
  };
  if (!performanceData || performanceData.length < 10) {
    return defaults;
  }

  const recentSlice = performanceData.slice(-90);
  const cdiAnnual = annualizeBenchmarkWindow(recentSlice, (p) => p.cdi_return_pct, 2, 30, defaults.cdiAnnual);
  const ipcaAnnual = annualizeBenchmarkWindow(recentSlice, (p) => p.ipca_return_pct, 0, 25, defaults.ipcaAnnual);
  const selicAnnual = Number((cdiAnnual + 0.10).toFixed(2));

  return { cdiAnnual, selicAnnual, ipcaAnnual };
}

/**
 * Exporta os dados do Resumo Diário para arquivo CSV com download automático.
 */
export function exportDailyReportCSV(
  positions: Position[],
  fiPositions: FixedIncomePosition[] = [],
  treasuryPositions: TreasuryPosition[] = [],
  kpiCurrency: string = 'BRL',
  filenamePrefix = 'resumo_diario'
): string {
  const lines: string[] = [];

  // Seção 1: Renda Variável
  lines.push('--- RENDA VARIÁVEL ---');
  lines.push('Ticker,Nome,Categoria,Quantidade,Fech. Anterior,Preço Atual,Var. Dia (R$),Var. Dia (%),Impacto Carteira (R$)');

  positions.forEach(pos => {
    const isUSD = pos.currency?.toUpperCase() === 'USD' || pos.type === 'STOCK_US' || pos.type === 'ETF_US';
    const rate = (kpiCurrency === 'BRL' && isUSD) ? (pos.fx_rate_to_brl ?? 1.0) : 1.0;
    const absChange = pos.daily_change ?? 0;
    const currentPrice = pos.current_price ?? 0;
    const prevClose = (pos.previous_close != null && pos.previous_close > 1e-6)
      ? pos.previous_close
      : currentPrice - absChange;
    const impact = absChange * (pos.quantity ?? 0) * rate;

    const safeTicker = `"${(pos.ticker || '').replace(/"/g, '""')}"`;
    const safeName = `"${(pos.name || '').replace(/"/g, '""')}"`;
    const safeCat = `"${getAssetCategory(pos.type)}"`;

    lines.push([
      safeTicker,
      safeName,
      safeCat,
      (pos.quantity ?? 0).toString(),
      prevClose.toFixed(2),
      currentPrice.toFixed(2),
      absChange.toFixed(2),
      (pos.daily_change_percent ?? 0).toFixed(2),
      impact.toFixed(2),
    ].join(','));
  });

  // Seção 2: Renda Fixa Privada
  if (fiPositions.length > 0) {
    lines.push('');
    lines.push('--- RENDA FIXA PRIVADA ---');
    lines.push('Instituição,Tipo,Taxa,Vencimento,Valor Líquido (R$),Taxa Diária Est. (%),Ganho Diário Est. (R$),Rent. Acumulada (%)');

    fiPositions.forEach(p => {
      const taxa = p.asset.debt_type === 'POS'
        ? `${p.asset.rate.toFixed(2)}% ${p.asset.indexer}`
        : `${p.asset.rate.toFixed(2)}% a.a.`;
      const dailyRatePct = calculateDailyFixedIncomeRate(p.asset.indexer || p.asset.debt_type, p.asset.rate);
      const dailyGain = calculateEstimatedDailyGain(p.net_value ?? 0, dailyRatePct);

      lines.push([
        `"${(p.asset.institution || '').replace(/"/g, '""')}"`,
        `"${p.asset.type}"`,
        `"${taxa}"`,
        p.asset.maturity_date ? p.asset.maturity_date.split('T')[0] : '',
        (p.net_value ?? 0).toFixed(2),
        dailyRatePct.toFixed(4),
        dailyGain.toFixed(2),
        (p.net_return_percent ?? 0).toFixed(2),
      ].join(','));
    });
  }

  // Seção 3: Tesouro Direto
  if (treasuryPositions.length > 0) {
    lines.push('');
    lines.push('--- TESOURO DIRETO ---');
    lines.push('Título,Tipo,Vencimento,Valor Líquido (R$),Taxa Diária Est. (%),Ganho Diário Est. (R$),Rent. Acumulada (%)');

    treasuryPositions.forEach(p => {
      const returnPct = p.total_invested > 1e-6
        ? ((p.net_value - p.total_invested) / p.total_invested) * 100
        : 0;
      const dailyRatePct = calculateDailyFixedIncomeRate(p.treasury_type, p.contracted_rate ?? 0);
      const dailyGain = calculateEstimatedDailyGain(p.net_value ?? 0, dailyRatePct);

      lines.push([
        `"${(p.ticker || '').replace(/"/g, '""')}"`,
        `"${p.treasury_type}"`,
        p.maturity_date ? p.maturity_date.split('T')[0] : '',
        (p.net_value ?? 0).toFixed(2),
        dailyRatePct.toFixed(4),
        dailyGain.toFixed(2),
        returnPct.toFixed(2),
      ].join(','));
    });
  }

  const csvContent = lines.join('\n');

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const today = getLocalDateString();
    link.setAttribute('href', url);
    link.setAttribute('download', `${filenamePrefix}_${today}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }

  return csvContent;
}

/**
 * Retorna a data no formato 'YYYY-MM-DD' considerando o fuso horário local do usuário,
 * evitando discrepâncias onde new Date().toISOString() avança para o dia seguinte
 * durante a noite (ex: após as 21h no Brasil, UTC-3).
 */
export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function applyTxQtyStep(qty: number, tx: Pick<UnifiedTransaction, 'type' | 'quantity'>): number {
  const q = tx.quantity || 0;
  if (tx.type === 'BUY' || tx.type === 'BONUS' || tx.type === 'CONVERSION_IN') return qty + q;
  if (tx.type === 'SELL' || tx.type === 'CONVERSION_OUT') return qty - q;
  if (tx.type === 'SPLIT' && q > 1e-6) return qty * q;
  if (tx.type === 'REVERSE_SPLIT' && q > 1e-6) return Math.floor(qty / q);
  return qty;
}

/**
 * Calcula a quantidade máxima disponível para venda de um ativo na data informada,
 * excluindo a própria transação quando em modo de edição (editingTxId).
 * Usa o histórico cronológico de transações RV (suportando posições já zeradas, splits e vendas parciais)
 * com fallback para positions quando não houver histórico carregado.
 */
export function getAvailableSellQuantity(
  ticker: string,
  executedAt: string,
  positions: Position[],
  transactions: UnifiedTransaction[],
  editingTxId: string | null = null
): number {
  const target = normalizeTickerKey(ticker);
  if (!target) return 0;

  const assetTxs = transactions.filter(
    (t) => t.module === 'RV' && normalizeTickerKey(t.asset_name) === target
  );

  if (assetTxs.length === 0) {
    const posQty = positions.find((p) => normalizeTickerKey(p.ticker) === target)?.quantity || 0;
    return Math.max(0, posQty);
  }

  const otherTxs = editingTxId ? assetTxs.filter((t) => t.id !== editingTxId) : assetTxs;
  const chronological = [...otherTxs]
    .reverse()
    .sort((a, b) => (a.date || '').substring(0, 10).localeCompare((b.date || '').substring(0, 10)));

  const sellDate = (executedAt || '').substring(0, 10);
  let runningQty = 0;
  let idx = 0;
  while (idx < chronological.length && (chronological[idx].date || '').substring(0, 10) <= sellDate) {
    runningQty = applyTxQtyStep(runningQty, chronological[idx]);
    idx++;
  }

  const qtyAtSellDate = Math.max(0, runningQty);
  const canSell = (candidateQty: number): boolean => {
    let sim = runningQty - candidateQty;
    if (sim < -1e-9) return false;
    for (let i = idx; i < chronological.length; i++) {
      sim = applyTxQtyStep(sim, chronological[i]);
      if (sim < -1e-9) return false;
    }
    return true;
  };

  if (canSell(qtyAtSellDate)) return qtyAtSellDate;

  let low = 0;
  let high = qtyAtSellDate;
  for (let step = 0; step < 50; step++) {
    const mid = (low + high) / 2;
    if (canSell(mid)) low = mid;
    else high = mid;
  }
  return Math.floor(low * 1e6) / 1e6;
}


