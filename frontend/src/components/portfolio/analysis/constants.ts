export const ALLOCATION_COLORS: Record<string, string> = {
  'Renda Variável': 'var(--accent-color)',
  'Renda Fixa': 'var(--color-warning)',
};

export const CATEGORY_COLORS: Record<string, string> = {
  'Ações (B3)': 'var(--accent-color)',
  'FIIs': 'var(--color-info)',
  'FIAGROs': 'var(--color-success)',
  'ETFs Nacionais': 'var(--color-info)',
  'BDRs': 'var(--color-warning)',
  'Ações EUA': 'var(--color-danger)',
  'ETF Internacional': 'var(--accent-color)',
  'Cripto': 'var(--color-warning)',
  'Renda Fixa': 'var(--color-warning)',
  'Tesouro Direto': 'var(--color-success)',
  'Desconhecido': 'var(--text-muted)',
};

export const EXPOSURE_COLORS = {
  local: 'var(--color-success)',
  indirect: 'var(--color-warning)',
  global: 'var(--accent-color)',
};

export const BENCHMARK_COLORS = {
  portfolio: 'var(--accent-color)',
  cdi: 'var(--color-warning)',
  ipca: 'var(--color-danger)',
  ipcaPlus: '#a78bfa',
  ifix: 'var(--color-info)',
  ibov: '#ec4899',
  idiv: '#f59e0b',
  sp500: 'var(--color-success)',
  usd: '#22d3ee',
  mix: '#38bdf8',
};

export const DIVIDENDS_COLORS = {
  nacionais: 'var(--color-success)',
  internacionais: 'var(--accent-color)',
  rendaFixa: 'var(--color-warning)',
};

export const MONTHS_LABEL = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export const isRendaVariavel = (type: string) =>
  ['STOCK_BR', 'FII', 'FIAGRO', 'ETF_BR', 'BDR', 'STOCK_US', 'ETF_US', 'CRYPTO'].includes(type);

export type GeoExposureBucket = 'local' | 'indirect' | 'direct';

const INTERNATIONAL_ETF_NAME_RE =
  /s&p|sp500|nasdaq|dow jones|russell|msci|global|world|internacional|international|china|europa|europe|\beua\b|\bu\.s\b|\busa?\b|\busd\b|united states|american|\bnyse\b|japan|jap[aã]o|\basia\b|ásia|dollar|d[oó]lar|total stock market|developed|emerging/i;

const CRYPTO_ETF_NAME_RE = /crypto|cripto|bitcoin|ethereum/i;

export const isInternationalB3ETF = (asset: {
  type?: string;
  sector?: string;
  name?: string;
}): boolean => {
  const type = (asset.type || '').toUpperCase();
  if (type !== 'ETF_BR') return false;
  const sector = (asset.sector || '').trim();
  if (
    sector === 'ETF — Internacional' ||
    sector === 'ETF — Renda Fixa Internacional' ||
    sector === 'ETF — Cripto'
  ) {
    return true;
  }
  if (sector === 'ETF — Índice Amplo' || sector === 'ETF — Renda Fixa') return false;
  const name = (asset.name || '').trim();
  return INTERNATIONAL_ETF_NAME_RE.test(name) || CRYPTO_ETF_NAME_RE.test(name);
};

export const classifyGeoExposure = (
  asset: {
    type?: string;
    currency?: string;
    sector?: string;
    name?: string;
  },
  baseCurrency = 'BRL'
): GeoExposureBucket => {
  const type = (asset.type || '').toUpperCase();
  const currency = (asset.currency || '').toUpperCase();
  const base = (baseCurrency || 'BRL').toUpperCase();

  if (type === 'STOCK_US' || type === 'ETF_US') {
    return 'direct';
  }
  if (type === 'CRYPTO') {
    return currency === base ? 'indirect' : 'direct';
  }
  if (currency && currency !== base) {
    return 'direct';
  }
  if (type === 'BDR' || isInternationalB3ETF(asset)) {
    return 'indirect';
  }
  return 'local';
};

export const isFII = (type: string) =>
  ['FII', 'FIAGRO'].includes(type);

export const isAcaoOuETF = (type: string) =>
  ['STOCK_BR', 'STOCK_US', 'ETF_BR', 'ETF_US', 'BDR'].includes(type);
