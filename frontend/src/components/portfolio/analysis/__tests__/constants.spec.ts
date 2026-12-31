import { describe, it, expect } from 'vitest';
import {
  isRendaVariavel,
  isFII,
  isAcaoOuETF,
  isInternationalB3ETF,
  classifyGeoExposure,
} from '../constants';

describe('analysis constants and geo exposure helpers', () => {
  it('evaluates asset type predicates', () => {
    expect(isRendaVariavel('STOCK_BR')).toBe(true);
    expect(isRendaVariavel('CDB')).toBe(false);
    expect(isFII('FII')).toBe(true);
    expect(isFII('STOCK_BR')).toBe(false);
    expect(isAcaoOuETF('ETF_BR')).toBe(true);
    expect(isAcaoOuETF('FII')).toBe(false);
  });

  it('identifies international and crypto ETFs listed on B3', () => {
    expect(isInternationalB3ETF({ type: 'STOCK_BR', name: 'Global Corp' })).toBe(false);
    expect(isInternationalB3ETF({ type: 'ETF_BR', sector: 'ETF — Internacional' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', sector: 'ETF — Renda Fixa Internacional' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', sector: 'ETF — Cripto' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', sector: 'ETF — Índice Amplo', name: 'S&P 500' })).toBe(false);
    expect(isInternationalB3ETF({ type: 'ETF_BR', sector: 'ETF — Renda Fixa', name: 'Global Bonds' })).toBe(false);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'iShares S&P 500 FIC' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'US Equity High Income Index ETF' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'U.S. Dividend Index Fund' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'USA Large Cap ETF' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'ETF Dólar Index' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'ETF Japão' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'ETF Ásia' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'Nasdaq Crypto Index ETF' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'Hashdex Bitcoin ETF' })).toBe(true);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'iShares Ibovespa' })).toBe(false);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'Fundo de Indústria Local' })).toBe(false);
    expect(isInternationalB3ETF({ type: 'ETF_BR', name: 'ETF Custódia Plus' })).toBe(false);
    expect(isInternationalB3ETF({})).toBe(false);
  });

  it('classifies positions into local, indirect and direct geo exposure buckets', () => {
    expect(classifyGeoExposure({ type: 'STOCK_US', currency: 'USD' })).toBe('direct');
    expect(classifyGeoExposure({ type: 'ETF_US', currency: 'USD' })).toBe('direct');
    expect(classifyGeoExposure({ type: 'CRYPTO', currency: 'USD' })).toBe('direct');
    expect(classifyGeoExposure({ type: 'CRYPTO', currency: 'BRL' })).toBe('indirect');
    expect(classifyGeoExposure({ type: 'OTHER', currency: 'USD' })).toBe('direct');
    expect(classifyGeoExposure({ type: 'OTHER', currency: 'EUR' })).toBe('direct');
    expect(classifyGeoExposure({ type: 'STOCK_BR', currency: 'USD' }, 'USD')).toBe('local');
    expect(classifyGeoExposure({ type: 'STOCK_BR', currency: 'BRL' }, '')).toBe('local');
    expect(classifyGeoExposure({ type: 'BDR', currency: 'BRL' })).toBe('indirect');
    expect(classifyGeoExposure({ type: 'ETF_BR', currency: 'BRL', sector: 'ETF — Internacional' })).toBe('indirect');
    expect(classifyGeoExposure({ type: 'ETF_BR', currency: 'BRL', sector: 'ETF — Renda Fixa Internacional' })).toBe('indirect');
    expect(classifyGeoExposure({ type: 'ETF_BR', currency: 'BRL', sector: 'ETF — Índice Amplo' })).toBe('local');
    expect(classifyGeoExposure({ type: 'STOCK_BR', currency: 'BRL' })).toBe('local');
    expect(classifyGeoExposure({})).toBe('local');
  });
});
