import { describe, it, expect } from 'vitest';
import {
  formatPercentage,
  formatMoney,
  getAssetCategory,
  getDividendAssetCategory,
  isVariableIncomeDividend,
  getTransactionAssetCategory,
  isVariableIncomeTransaction,
  VARIABLE_INCOME_FILTER,
  formatQuantity,
  calculateDailyFixedIncomeRate,
  calculateEstimatedDailyGain,
  inferMacroRatesFromPerformance,
  exportDailyReportCSV,
  DEFAULT_ANNUAL_CDI,
  DEFAULT_ANNUAL_SELIC,
  determineAssetTypeLocal,
  ASSET_TYPE_OPTIONS,
  formatCurrencyInput,
  parseCurrency,
  parsePastedCurrency,
  formatUnitPrice,
  formatUnitPriceInput,
  parsePastedUnitPrice,
  formatExchangeRateInput,
  parsePastedExchangeRate,
  getAvailableSellQuantity,
  normalizeTickerKey,
  resolveSuggestedAssetType,
  parseIsoDateParts,
  parseIsoDayMs,
  validateAndBuildStandardTxPayload,
} from '../helpers';

describe('Portfolio Helpers', () => {
  describe('formatPercentage', () => {
    it('formats positive percentages with + sign', () => {
      expect(formatPercentage(5.25)).toBe('+5.25%');
      expect(formatPercentage(0.01)).toBe('+0.01%');
      expect(formatPercentage(100)).toBe('+100.00%');
    });

    it('formats negative percentages with - sign and no +', () => {
      expect(formatPercentage(-3.45)).toBe('-3.45%');
      expect(formatPercentage(-0.01)).toBe('-0.01%');
    });

    it('formats exact zero and near-zero values without + sign (0.00%)', () => {
      expect(formatPercentage(0)).toBe('0.00%');
      expect(formatPercentage(0.0000001)).toBe('0.00%');
      expect(formatPercentage(-0.0000001)).toBe('0.00%');
      expect(formatPercentage(0.001)).toBe('0.00%');
      expect(formatPercentage(-0.001)).toBe('0.00%');
    });
  });

  describe('formatMoney', () => {
    it('formats currency correctly in pt-BR', () => {
      const brl = formatMoney(1234.56, 'BRL');
      expect(brl).toContain('1.234,56');
      const usd = formatMoney(100, 'USD');
      expect(usd).toContain('100,00');
      const defaultBrl = formatMoney(50, '');
      expect(defaultBrl).toContain('50,00');
    });
  });

  describe('formatQuantity', () => {
    it('formats numbers with max 3 decimal places', () => {
      expect(formatQuantity(10)).toBe('10');
      expect(formatQuantity(10.5)).toBe('10,5');
      expect(formatQuantity(10.5555)).toBe('10,556');
    });
  });

  describe('getAssetCategory', () => {
    it('maps asset dbTypes to user friendly categories', () => {
      expect(getAssetCategory('STOCK_BR')).toBe('Ações (B3)');
      expect(getAssetCategory('FII')).toBe('FIIs');
      expect(getAssetCategory('FIAGRO')).toBe('FIAGROs');
      expect(getAssetCategory('ETF_BR')).toBe('ETFs Nacionais');
      expect(getAssetCategory('BDR')).toBe('BDRs');
      expect(getAssetCategory('STOCK_US')).toBe('Ações EUA');
      expect(getAssetCategory('ETF_US')).toBe('ETF Internacional');
      expect(getAssetCategory('CRYPTO')).toBe('Cripto');
      expect(getAssetCategory('CDB')).toBe('Renda Fixa');
      expect(getAssetCategory('TESOURO')).toBe('Renda Fixa');
      expect(getAssetCategory('UNKNOWN')).toBe('Desconhecido');
    });
  });

  describe('getDividendAssetCategory', () => {
    it('correctly maps dividend asset categories and handles Tesouro, accrued, and fallback', () => {
      expect(getDividendAssetCategory({ asset_type: 'STOCK_BR' })).toBe('Ações (B3)');
      expect(getDividendAssetCategory({ asset_type: 'FII' })).toBe('FIIs');
      expect(getDividendAssetCategory({ asset_type: 'TESOURO' })).toBe('Tesouro Direto');
      expect(getDividendAssetCategory({ asset_type: 'CDB', is_accrued: true })).toBe('Renda Fixa');
      expect(getDividendAssetCategory({ asset_type: 'UNKNOWN', is_accrued: true })).toBe('Renda Fixa');
      expect(getDividendAssetCategory({ asset_type: 'UNKNOWN', is_accrued: false })).toBe('Outros');
      expect(getDividendAssetCategory({ asset_type: '', is_accrued: false })).toBe('Outros');
    });
  });

  describe('isVariableIncomeDividend', () => {
    it('treats accrued (fixed income / Tesouro) yields as non variable income', () => {
      expect(isVariableIncomeDividend({ is_accrued: true })).toBe(false);
      expect(isVariableIncomeDividend({ is_accrued: false })).toBe(true);
      expect(isVariableIncomeDividend({})).toBe(true);
      expect(VARIABLE_INCOME_FILTER).toBe('Renda Variável');
    });
  });

  describe('getTransactionAssetCategory', () => {
    it('maps standard RV, RF, and Tesouro asset types consistently with dividend categories', () => {
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'STOCK_BR' })).toBe('Ações (B3)');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'STOCK_US' })).toBe('Ações EUA');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'FII' })).toBe('FIIs');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'FIAGRO' })).toBe('FIAGROs');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'ETF_BR' })).toBe('ETFs Nacionais');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'ETF_US' })).toBe('ETF Internacional');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'BDR' })).toBe('BDRs');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'CRYPTO' })).toBe('Cripto');
      expect(getTransactionAssetCategory({ module: 'RF', asset_type: 'TESOURO' })).toBe('Tesouro Direto');
      expect(getTransactionAssetCategory({ module: 'RF', asset_type: 'CDB' })).toBe('Renda Fixa');
      expect(getTransactionAssetCategory({ module: 'RF', asset_type: 'UNKNOWN' })).toBe('Renda Fixa');
    });

    it('handles legacy RV asset types using currency and falls back unknown to Outros', () => {
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'STOCK', currency: 'BRL' })).toBe('Ações (B3)');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'EQUITY', currency: 'USD' })).toBe('Ações EUA');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'EQUITY_BR' })).toBe('Ações (B3)');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'EQUITY_US' })).toBe('Ações EUA');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'ETF', currency: 'BRL' })).toBe('ETFs Nacionais');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'ETF', currency: 'USD' })).toBe('ETF Internacional');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: 'UNKNOWN' })).toBe('Outros');
      expect(getTransactionAssetCategory({ module: 'RV', asset_type: '' })).toBe('Outros');
    });
  });

  describe('isVariableIncomeTransaction', () => {
    it('distinguishes variable income from fixed income and Tesouro transactions', () => {
      expect(isVariableIncomeTransaction({ module: 'RV', asset_type: 'STOCK_BR' })).toBe(true);
      expect(isVariableIncomeTransaction({ module: 'RV', asset_type: 'FII' })).toBe(true);
      expect(isVariableIncomeTransaction({ module: 'RF', asset_type: 'CDB' })).toBe(false);
      expect(isVariableIncomeTransaction({ module: 'RF', asset_type: 'TESOURO' })).toBe(false);
      expect(isVariableIncomeTransaction({ asset_type: 'TESOURO' })).toBe(false);
    });
  });

  describe('calculateDailyFixedIncomeRate and calculateEstimatedDailyGain', () => {
    it('calculates daily rate for PRE fixed income correctly', () => {
      const dailyRate = calculateDailyFixedIncomeRate('PREFIXADO', 12.0);
      expect(dailyRate).toBeGreaterThan(0);
      expect(dailyRate).toBeCloseTo(0.045, 2);
    });

    it('calculates daily rate for CDI / POS fixed income correctly', () => {
      const dailyRate = calculateDailyFixedIncomeRate('CDI', 110.0, 10.40);
      expect(dailyRate).toBeGreaterThan(0);
      expect(dailyRate).toBeCloseTo(0.043, 2);
    });

    it('calculates daily rate for SELIC treasury correctly (full and spread)', () => {
      const dailyRate = calculateDailyFixedIncomeRate('SELIC', 100.0, 10.50);
      expect(dailyRate).toBeGreaterThan(0);
      expect(dailyRate).toBeCloseTo(0.0397, 2);

      const spreadRate = calculateDailyFixedIncomeRate('SELIC', 0.15, 10.50);
      expect(spreadRate).toBeGreaterThan(dailyRate);
    });

    it('calculates daily rate for IPCA / IPCA+ / HIBRIDO with and without IPCA benchmark', () => {
      const dailyRate = calculateDailyFixedIncomeRate('IPCA', 6.0);
      expect(dailyRate).toBeGreaterThan(0);
      expect(dailyRate).toBeCloseTo(0.023, 2);

      const fisherRate = calculateDailyFixedIncomeRate('IPCA+', 6.0, 10.75, 4.50);
      expect(fisherRate).toBeGreaterThan(dailyRate);
    });

    it('handles default indexer and negative effective rates', () => {
      const defRate = calculateDailyFixedIncomeRate('OTHER', 10.0);
      expect(defRate).toBeGreaterThan(0);

      const emptyIndexer = calculateDailyFixedIncomeRate('', 10.0);
      expect(emptyIndexer).toBeGreaterThan(0);

      const selicDefaultRate = calculateDailyFixedIncomeRate('SELIC', 100.0, 0);
      expect(selicDefaultRate).toBeCloseTo(0.0397, 2);

      const negRate = calculateDailyFixedIncomeRate('PRE', -150.0);
      expect(negRate).toBe(0);
    });

    it('calculates estimated daily gain and handles zero values', () => {
      const gain = calculateEstimatedDailyGain(10000, 0.045);
      expect(gain).toBeCloseTo(4.50, 2);

      expect(calculateEstimatedDailyGain(0, 0.045)).toBe(0);
      expect(calculateEstimatedDailyGain(10000, 0)).toBe(0);
    });
  });

  describe('inferMacroRatesFromPerformance', () => {
    it('returns safe defaults when performance history is missing or too short', () => {
      expect(inferMacroRatesFromPerformance(undefined)).toEqual({
        cdiAnnual: 10.75,
        selicAnnual: 10.85,
        ipcaAnnual: 4.50,
      });

      const shortPoints = Array.from({ length: 5 }, (_, i) => ({
        date: `2026-01-0${i + 1}`,
        value: 1000,
        total_invested: 1000,
        cdi_return_pct: i * 0.04,
      }));
      expect(inferMacroRatesFromPerformance(shortPoints)).toEqual({
        cdiAnnual: 10.75,
        selicAnnual: 10.85,
        ipcaAnnual: 4.50,
      });

      // >= 10 points but < 15 days span
      const narrowSpan = Array.from({ length: 10 }, (_, i) => ({
        date: `2026-01-${String(i + 1).padStart(2, '0')}`,
        value: 1000,
        total_invested: 1000,
        cdi_return_pct: i * 0.04,
        ipca_return_pct: i * 0.015,
      }));
      expect(inferMacroRatesFromPerformance(narrowSpan)).toEqual({
        cdiAnnual: 10.75,
        selicAnnual: 10.85,
        ipcaAnnual: 4.50,
      });
    });

    it('infers annualized CDI, Selic and IPCA from a valid window and handles invalid edge points', () => {
      const validWindow = Array.from({ length: 12 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1 + i * 5)).toISOString().split('T')[0],
        value: 1000,
        total_invested: 1000,
        cdi_return_pct: i * 0.15,
        ipca_return_pct: i * 0.06,
      }));
      const inferred = inferMacroRatesFromPerformance(validWindow);
      expect(inferred.cdiAnnual).toBeGreaterThan(10);
      expect(inferred.cdiAnnual).toBeLessThan(15);
      expect(inferred.selicAnnual).toBeCloseTo(inferred.cdiAnnual + 0.10, 2);
      expect(inferred.ipcaAnnual).toBeGreaterThan(3);
      expect(inferred.ipcaAnnual).toBeLessThan(7);

      // Invalid dates & non-positive start factor & zero rates fallback safely
      const invalidWindow = [
        { date: 'invalid-date', value: 1000, total_invested: 1000, cdi_return_pct: 1, ipca_return_pct: 1 },
        ...Array.from({ length: 9 }, () => ({
          date: '2026-03-01',
          value: 1000,
          total_invested: 1000,
          cdi_return_pct: 1,
          ipca_return_pct: 1,
        })),
      ];
      expect(inferMacroRatesFromPerformance(invalidWindow)).toEqual({
        cdiAnnual: 10.75,
        selicAnnual: 10.85,
        ipcaAnnual: 4.50,
      });

      const badFactorWindow = Array.from({ length: 10 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1 + i * 5)).toISOString().split('T')[0],
        value: 1000,
        total_invested: 1000,
        cdi_return_pct: i === 0 ? -100 : 10,
        ipca_return_pct: 0,
      }));
      expect(inferMacroRatesFromPerformance(badFactorWindow)).toEqual({
        cdiAnnual: 10.75,
        selicAnnual: 10.85,
        ipcaAnnual: 4.50,
      });

      // Missing benchmark fields (< 2 valid points) and > maxAnnual clamping
      const missingBench = Array.from({ length: 10 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1 + i * 5)).toISOString().split('T')[0],
        value: 1000,
        total_invested: 1000,
      }));
      expect(inferMacroRatesFromPerformance(missingBench)).toEqual({
        cdiAnnual: 10.75,
        selicAnnual: 10.85,
        ipcaAnnual: 4.50,
      });

      const extremeBench = Array.from({ length: 10 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1 + i * 5)).toISOString().split('T')[0],
        value: 1000,
        total_invested: 1000,
        cdi_return_pct: i * 5,
        ipca_return_pct: i * 5,
      }));
      expect(inferMacroRatesFromPerformance(extremeBench)).toEqual({
        cdiAnnual: 10.75,
        selicAnnual: 10.85,
        ipcaAnnual: 4.50,
      });
    });
  });

  describe('exportDailyReportCSV', () => {
    it('generates CSV content correctly for variable income, fixed income and treasury', () => {
      const mockPositions = [
        {
          asset_id: 'pos1',
          ticker: 'PETR4',
          name: 'Petrobras',
          type: 'STOCK_BR',
          currency: 'BRL',
          quantity: 100,
          average_price: 30,
          total_cost: 3000,
          current_price: 35,
          current_value: 3500,
          daily_change: 1.5,
          daily_change_percent: 4.48,
          previous_close: 33.5,
        },
        {
          asset_id: 'pos2',
          ticker: 'AAPL',
          name: 'Apple Inc',
          type: 'STOCK_US',
          currency: 'USD',
          quantity: 10,
          average_price: 150,
          total_cost: 7500,
          current_price: 180,
          current_value: 9900,
          daily_change: 2.0,
          daily_change_percent: 1.12,
          fx_rate_to_brl: 5.5,
        },
        {
          asset_id: 'pos3',
          ticker: '',
          name: '',
          type: 'STOCK_US',
          currency: 'USD',
          quantity: undefined as any,
          average_price: undefined as any,
          total_cost: 0,
          current_price: undefined as any,
          current_value: 0,
          daily_change: undefined as any,
          daily_change_percent: undefined as any,
          previous_close: null as any,
          fx_rate_to_brl: undefined as any,
        },
      ];

      const mockFI = [
        {
          asset: {
            id: 'fi1',
            portfolio_id: 'p1',
            institution: 'Banco Inter',
            type: 'CDB',
            debt_type: 'POS',
            indexer: 'CDI',
            rate: 110,
            maturity_date: '2027-12-31T00:00:00Z',
          },
          total_invested: 10000,
          gross_value: 11000,
          net_value: 10850,
          net_return_percent: 8.5,
        },
      ];

      const mockTreasury = [
        {
          transaction_id: 'tx1',
          asset_id: 't1',
          ticker: 'Tesouro Selic 2029',
          treasury_type: 'SELIC',
          maturity_date: '2029-03-01T00:00:00Z',
          has_coupons: false,
          start_date: '2024-01-01',
          quantity: 1,
          unit_price: 14000,
          contracted_rate: 10.5,
          total_invested: 14000,
          gross_value: 15000,
          net_value: 14850,
          is_matured: false,
          days_to_maturity: 1000,
          taxes_calculated: 150,
          b3_fee: 10,
          ir_tax: 140,
          iof_tax: 0,
        },
      ];

      // Mock browser download
      const originalCreateObjectURL = window.URL.createObjectURL;
      const originalRevokeObjectURL = window.URL.revokeObjectURL;
      window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
      window.URL.revokeObjectURL = vi.fn();

      const csv = exportDailyReportCSV(mockPositions, mockFI, mockTreasury, 'BRL');

      expect(csv).toContain('--- RENDA VARIÁVEL ---');
      expect(csv).toContain('PETR4');
      expect(csv).toContain('AAPL');
      expect(csv).toContain('--- RENDA FIXA PRIVADA ---');
      expect(csv).toContain('Banco Inter');
      expect(csv).toContain('--- TESOURO DIRETO ---');
      expect(csv).toContain('Tesouro Selic 2029');

      window.URL.createObjectURL = originalCreateObjectURL;
      window.URL.revokeObjectURL = originalRevokeObjectURL;
    });

    it('handles empty maturity dates and default empty collections in exportDailyReportCSV', () => {
      const fiWithoutMaturity = [
        {
          asset: {
            id: 'fi_pre',
            portfolio_id: 'p1',
            institution: '',
            type: 'CDB',
            debt_type: 'PRE',
            indexer: '',
            rate: 12,
            maturity_date: '',
          },
          total_invested: 5000,
          gross_value: 5500,
          net_value: undefined as any,
          net_return_percent: undefined as any,
        },
      ];

      const treasuryWithoutMaturity = [
        {
          transaction_id: 'tx_nomat',
          asset_id: 't_nomat',
          ticker: '',
          treasury_type: 'PREFIXADO',
          maturity_date: '',
          has_coupons: false,
          start_date: '2024-01-01',
          quantity: 1,
          unit_price: 1000,
          contracted_rate: undefined as any,
          total_invested: 0,
          gross_value: 1100,
          net_value: undefined as any,
          is_matured: false,
          days_to_maturity: 500,
          taxes_calculated: 20,
          b3_fee: 0,
          ir_tax: 20,
          iof_tax: 0,
        },
      ];

      const csv = exportDailyReportCSV([], fiWithoutMaturity, treasuryWithoutMaturity);
      expect(csv).toContain('CDB');
      expect(csv).toContain('PREFIXADO');

      const csvDefault = exportDailyReportCSV([]);
      expect(csvDefault).toContain('--- RENDA VARIÁVEL ---');
      expect(csvDefault).not.toContain('--- RENDA FIXA PRIVADA ---');
    });
  });

  describe('determineAssetTypeLocal', () => {
    it('infers CRYPTO correctly', () => {
      expect(determineAssetTypeLocal('BTC-USD', 'Bitcoin', 'USD')).toBe('CRYPTO');
      expect(determineAssetTypeLocal('SOL', 'Solana', 'CRYPTO')).toBe('CRYPTO');
    });

    it('infers US stocks and ETFs correctly without false positives on Trust/Fund names', () => {
      expect(determineAssetTypeLocal('AAPL', 'Apple Inc.', 'USD')).toBe('STOCK_US');
      expect(determineAssetTypeLocal('XXXX-B', 'Example Class B Corp', 'USD')).toBe('STOCK_US');
      expect(determineAssetTypeLocal('YYYY-PB', 'Example Preferred', 'USD')).toBe('STOCK_US');
      expect(determineAssetTypeLocal('SPY', 'SPDR S&P 500 ETF Trust', 'USD')).toBe('ETF_US');
      expect(determineAssetTypeLocal('INDX', 'Example Index Fund', 'USD')).toBe('ETF_US');
      expect(determineAssetTypeLocal('REIT', 'Example Realty Trust, Inc.', 'USD')).toBe('STOCK_US');
    });

    it('infers BDRs correctly including 31-39 range and fractional tickers', () => {
      expect(determineAssetTypeLocal('ABCD31', 'Example BDR', 'BRL')).toBe('BDR');
      expect(determineAssetTypeLocal('ABCD32', 'Example BDR', 'BRL')).toBe('BDR');
      expect(determineAssetTypeLocal('G2XY33', 'Example BDR', '')).toBe('BDR');
      expect(determineAssetTypeLocal('AAPL34', 'Apple Inc BDR', 'BRL')).toBe('BDR');
      expect(determineAssetTypeLocal('ABCD34F', 'Example BDR Frac', 'BRL')).toBe('BDR');
      expect(determineAssetTypeLocal('MSFT35', 'Microsoft BDR', 'BRL')).toBe('BDR');
      expect(determineAssetTypeLocal('GOGL39.SA', 'Alphabet BDR', 'BRL')).toBe('BDR');
    });

    it('infers Brazilian 11 assets properly (Fiagro, ETF, FII, FI-Infra, Stock)', () => {
      expect(determineAssetTypeLocal('VGIA11', 'Valora FIAGRO', 'BRL')).toBe('FIAGRO');
      expect(determineAssetTypeLocal('ABCD11', 'ETF Agro Brasil', 'BRL')).toBe('ETF_BR');
      expect(determineAssetTypeLocal('BOVA11', 'iShares Ibovespa ETF', 'BRL')).toBe('ETF_BR');
      expect(determineAssetTypeLocal('WXYZ11F', 'Fdo Ind Local', 'BRL')).toBe('ETF_BR');
      expect(determineAssetTypeLocal('IVVB11', 'iShares S&P 500 Fundo de Índice', 'BRL')).toBe('ETF_BR');
      expect(determineAssetTypeLocal('HGLG11', 'CSHG Logística Fundo Imobiliário', 'BRL')).toBe('FII');
      expect(determineAssetTypeLocal('MXRF11', 'Maxi Renda FII', 'BRL')).toBe('FII');
      expect(determineAssetTypeLocal('INFR11', 'FI-Infra Debêntures', 'BRL')).toBe('FII');
      expect(determineAssetTypeLocal('ABCD11', 'Fundo de Indústria Local', 'BRL')).toBe('FII');
      expect(determineAssetTypeLocal('TAEE11', 'Transmissora Aliança de Energia Elétrica S.A.', 'BRL')).toBe('STOCK_BR');
      expect(determineAssetTypeLocal('SANB11', 'Banco Santander Brasil S.A.', 'BRL')).toBe('STOCK_BR');
      expect(determineAssetTypeLocal('UNKNOWN11', '', 'BRL')).toBe('STOCK_BR');
    });

    it('infers standard Brazilian equities correctly including digits in 4-char root', () => {
      expect(determineAssetTypeLocal('PETR4', 'Petrobras PN', 'BRL')).toBe('STOCK_BR');
      expect(determineAssetTypeLocal('VALE3', 'Vale ON', 'BRL')).toBe('STOCK_BR');
      expect(determineAssetTypeLocal('A3BC3', 'Example B3 Corp', '')).toBe('STOCK_BR');
      expect(determineAssetTypeLocal('A3BC3F', 'Example B3 Corp Frac', '')).toBe('STOCK_BR');
      expect(determineAssetTypeLocal(undefined as any, '', '')).toBe('STOCK_US');
      expect(determineAssetTypeLocal('PETR4', '', undefined as any)).toBe('STOCK_BR');
      expect(determineAssetTypeLocal('PETR4.SA', '', undefined as any)).toBe('STOCK_BR');
      expect(determineAssetTypeLocal('12345', 'Invalid', '')).toBe('STOCK_US');
      expect(determineAssetTypeLocal('BRXX', 'Fallback BR', 'BRL')).toBe('STOCK_BR');
    });

    it('contains all 8 market asset type options', () => {
      expect(ASSET_TYPE_OPTIONS).toHaveLength(8);
      const values = ASSET_TYPE_OPTIONS.map((o) => o.value);
      expect(values).toEqual([
        'STOCK_BR',
        'FII',
        'FIAGRO',
        'ETF_BR',
        'BDR',
        'STOCK_US',
        'ETF_US',
        'CRYPTO',
      ]);
    });
  });

  describe('formatCurrencyInput (ATM style mask)', () => {
    it('shifts decimal from right to left as digits are typed', () => {
      expect(formatCurrencyInput('2')).toBe('0,02');
      expect(formatCurrencyInput('0,023')).toBe('0,23');
      expect(formatCurrencyInput('0,235')).toBe('2,35');
      expect(formatCurrencyInput('2,350')).toBe('23,50');
      expect(formatCurrencyInput('2350')).toBe('23,50');
      expect(formatCurrencyInput('235000')).toBe('2.350,00');
    });

    it('handles backspacing correctly', () => {
      // User has 2,35 and presses backspace -> input becomes 2,3 -> digits 23 -> 0,23
      expect(formatCurrencyInput('2,3')).toBe('0,23');
      // User has 0,23 and presses backspace -> 0,2 -> 0,02
      expect(formatCurrencyInput('0,2')).toBe('0,02');
      // User has 0,02 and presses backspace -> 0,0 -> digits 00 -> empty
      expect(formatCurrencyInput('0,0')).toBe('');
    });

    it('returns empty string for zero, empty or non-digit input', () => {
      expect(formatCurrencyInput('')).toBe('');
      expect(formatCurrencyInput('0')).toBe('');
      expect(formatCurrencyInput('0,00')).toBe('');
      expect(formatCurrencyInput('abc')).toBe('');
      expect(formatCurrencyInput(undefined)).toBe('');
      expect(formatCurrencyInput(null)).toBe('');
    });

    it('formats existing numbers when loaded into edit mode', () => {
      expect(formatCurrencyInput(2.35)).toBe('2,35');
      expect(formatCurrencyInput(23.5)).toBe('23,50');
      expect(formatCurrencyInput(1250.75)).toBe('1.250,75');
      expect(formatCurrencyInput(0)).toBe('');
    });
  });

  describe('parseCurrency', () => {
    it('parses formatted Brazilian currency strings correctly', () => {
      expect(parseCurrency('2,35')).toBe(2.35);
      expect(parseCurrency('23,50')).toBe(23.5);
      expect(parseCurrency('1.234,56')).toBe(1234.56);
      expect(parseCurrency('R$ 2.350,00')).toBe(2350);
    });

    it('parses international format and raw numbers', () => {
      expect(parseCurrency('2.35')).toBe(2.35);
      expect(parseCurrency(2.35)).toBe(2.35);
      expect(parseCurrency('1,234.56')).toBe(1234.56);
    });

    it('returns 0 for empty, null, undefined or zero inputs', () => {
      expect(parseCurrency('')).toBe(0);
      expect(parseCurrency('   ')).toBe(0);
      expect(parseCurrency(null)).toBe(0);
      expect(parseCurrency(undefined)).toBe(0);
      expect(parseCurrency(0)).toBe(0);
      expect(parseCurrency(NaN)).toBe(0);
      expect(parseCurrency('invalid')).toBe(0);
      expect(parseCurrency('... ,,,')).toBe(0);
      expect(parseCurrency(',,, ...')).toBe(0);
      expect(parseCurrency(',')).toBe(0);
      expect(parseCurrency('.')).toBe(0);
      expect(parseCurrency('-')).toBe(0);
    });
  });

  describe('parsePastedCurrency', () => {
    it('handles pasted numbers with comma or dot decimals', () => {
      expect(parsePastedCurrency('2,35')).toBe('2,35');
      expect(parsePastedCurrency('2.35')).toBe('2,35');
      expect(parsePastedCurrency('23.5')).toBe('23,50');
      expect(parsePastedCurrency('1234.56')).toBe('1.234,56');
      expect(parsePastedCurrency('1.234,56')).toBe('1.234,56');
      expect(parsePastedCurrency('1,234.56')).toBe('1.234,56');
    });

    it('handles pasted integers by adding ,00', () => {
      expect(parsePastedCurrency('25')).toBe('25,00');
      expect(parsePastedCurrency('100')).toBe('100,00');
    });

    it('cleans currency symbols from pasted content', () => {
      expect(parsePastedCurrency('R$ 23,50')).toBe('23,50');
      expect(parsePastedCurrency('$ 50.00')).toBe('50,00');
      expect(parsePastedCurrency('R$ 1.250,50')).toBe('1.250,50');
    });

    it('returns empty string for invalid pastes', () => {
      expect(parsePastedCurrency('')).toBe('');
      expect(parsePastedCurrency('abc')).toBe('');
      expect(parsePastedCurrency('0')).toBe('');
      expect(parsePastedCurrency('-')).toBe('');
    });
  });

  describe('formatExchangeRateInput (ATM style mask, 4 decimal places)', () => {
    it('shifts decimal from right to left as digits are typed (4 places)', () => {
      expect(formatExchangeRateInput('5')).toBe('0,0005');
      expect(formatExchangeRateInput('52')).toBe('0,0052');
      expect(formatExchangeRateInput('525')).toBe('0,0525');
      expect(formatExchangeRateInput('5250')).toBe('0,5250');
      expect(formatExchangeRateInput('52500')).toBe('5,2500');
      expect(formatExchangeRateInput('525000')).toBe('52,5000');
    });

    it('handles backspacing correctly', () => {
      // 5,2500 -> backspace -> 0,5250 -> backspace -> 0,0525
      expect(formatExchangeRateInput('5,250')).toBe('0,5250');
      expect(formatExchangeRateInput('0,525')).toBe('0,0525');
      expect(formatExchangeRateInput('0,000')).toBe('');
    });

    it('returns empty string for zero, empty or non-digit input', () => {
      expect(formatExchangeRateInput('')).toBe('');
      expect(formatExchangeRateInput('0')).toBe('');
      expect(formatExchangeRateInput('0,0000')).toBe('');
      expect(formatExchangeRateInput('abc')).toBe('');
      expect(formatExchangeRateInput(undefined)).toBe('');
      expect(formatExchangeRateInput(null)).toBe('');
    });

    it('formats existing numbers when loaded into edit mode', () => {
      expect(formatExchangeRateInput(5.25)).toBe('5,2500');
      expect(formatExchangeRateInput(5.2534)).toBe('5,2534');
      expect(formatExchangeRateInput(1.0)).toBe('1,0000');
      expect(formatExchangeRateInput(0)).toBe('');
    });
  });

  describe('parsePastedExchangeRate', () => {
    it('handles pasted numbers with comma or dot decimals (4 places)', () => {
      expect(parsePastedExchangeRate('5.25')).toBe('5,2500');
      expect(parsePastedExchangeRate('5,25')).toBe('5,2500');
      expect(parsePastedExchangeRate('5,2500')).toBe('5,2500');
      expect(parsePastedExchangeRate('5.2500')).toBe('5,2500');
    });

    it('handles pasted numbers with both comma and dot (BR and US format)', () => {
      expect(parsePastedExchangeRate('1.234,5678')).toBe('1.234,5678');
      expect(parsePastedExchangeRate('1,234.5678')).toBe('1.234,5678');
      expect(parsePastedExchangeRate('US$ 5,2500')).toBe('5,2500');
    });

    it('handles pasted integers by adding ,0000', () => {
      expect(parsePastedExchangeRate('5')).toBe('5,0000');
      expect(parsePastedExchangeRate('10')).toBe('10,0000');
    });

    it('returns empty string for invalid pastes', () => {
      expect(parsePastedExchangeRate('')).toBe('');
      expect(parsePastedExchangeRate('abc')).toBe('');
      expect(parsePastedExchangeRate('0')).toBe('');
      expect(parsePastedExchangeRate('-')).toBe('');
    });
  });

  describe('formatUnitPrice', () => {
    it('formats unit prices with 2 to 5 decimal places depending on precision', () => {
      expect(formatUnitPrice(36.5, 'BRL')).toContain('36,50');
      expect(formatUnitPrice(9.123, 'BRL')).toContain('9,123');
      expect(formatUnitPrice(9.12345, 'BRL')).toContain('9,12345');
      expect(formatUnitPrice(10.12345, 'USD')).toContain('10,12345');
      expect(formatUnitPrice(50, '')).toContain('50,00');
    });
  });

  describe('formatUnitPriceInput (free decimal up to 5 decimal places)', () => {
    it('accepts free decimal typing with comma or dot up to 5 decimals', () => {
      expect(formatUnitPriceInput('36')).toBe('36');
      expect(formatUnitPriceInput('0')).toBe('0');
      expect(formatUnitPriceInput('007')).toBe('7');
      expect(formatUnitPriceInput(',5')).toBe('0,5');
      expect(formatUnitPriceInput('9,')).toBe('9,');
      expect(formatUnitPriceInput('9,12345')).toBe('9,12345');
      expect(formatUnitPriceInput('9.12345')).toBe('9,12345');
      expect(formatUnitPriceInput('9,12,34')).toBe('9,1234');
      expect(formatUnitPriceInput('9,123456')).toBe('9,12345');
      expect(formatUnitPriceInput('009,12345')).toBe('9,12345');
    });

    it('returns empty string for invalid, empty or zero numeric inputs', () => {
      expect(formatUnitPriceInput(undefined)).toBe('');
      expect(formatUnitPriceInput(null)).toBe('');
      expect(formatUnitPriceInput('')).toBe('');
      expect(formatUnitPriceInput('abc')).toBe('');
      expect(formatUnitPriceInput(0)).toBe('');
      expect(formatUnitPriceInput(NaN)).toBe('');
      expect(formatUnitPriceInput(-5)).toBe('');
    });

    it('formats numeric values into editable string preserving up to 5 decimals', () => {
      expect(formatUnitPriceInput(36.5)).toBe('36,50');
      expect(formatUnitPriceInput(9.123)).toBe('9,123');
      expect(formatUnitPriceInput(9.12345)).toBe('9,12345');
      expect(formatUnitPriceInput(9.123456)).toBe('9,12346');
    });
  });

  describe('parsePastedUnitPrice', () => {
    it('handles pasted prices with 2 to 5 decimals in BR and US formats', () => {
      expect(parsePastedUnitPrice('38.50')).toBe('38,50');
      expect(parsePastedUnitPrice('9,12345')).toBe('9,12345');
      expect(parsePastedUnitPrice('R$ 1.250,12345')).toBe('1250,12345');
      expect(parsePastedUnitPrice('1,250.12345')).toBe('1250,12345');
      expect(parsePastedUnitPrice('100')).toBe('100,00');
    });

    it('returns empty string for invalid or non-positive pastes', () => {
      expect(parsePastedUnitPrice('')).toBe('');
      expect(parsePastedUnitPrice('abc')).toBe('');
      expect(parsePastedUnitPrice('-10')).toBe('');
    });
  });

  describe('getAvailableSellQuantity', () => {
    it('returns 0 for empty ticker', () => {
      expect(getAvailableSellQuantity('', '2024-01-10', [], [])).toBe(0);
    });

    it('falls back to active positions when no RV transactions exist for the ticker', () => {
      const positions = [{ asset_id: '1', ticker: 'PETR4.SA', name: 'Petrobras', type: 'STOCK_BR', currency: 'BRL', quantity: 100, average_price: 30, total_cost: 3000 }];
      expect(getAvailableSellQuantity('PETR4', '2024-01-10', positions, [])).toBe(100);
      expect(getAvailableSellQuantity('VALE3', '2024-01-10', positions, [])).toBe(0);
    });

    it('allows editing a full SELL of an already closed position (0 active shares)', () => {
      const txs = [
        { id: 'tx-sell', portfolio_id: 'p1', module: 'RV' as const, date: '2024-05-10', asset_name: 'ORIG11.SA', asset_type: 'FII', type: 'SELL', quantity: 100, unit_price: 10.5, total_value: 1050, currency: 'BRL' },
        { id: 'tx-buy', portfolio_id: 'p1', module: 'RV' as const, date: '2024-01-10', asset_name: 'ORIG11.SA', asset_type: 'FII', type: 'BUY', quantity: 100, unit_price: 10.0, total_value: 1000, currency: 'BRL' },
      ];
      // Without editingTxId, remaining balance is 0
      expect(getAvailableSellQuantity('ORIG11.SA', '2024-05-10', [], txs)).toBe(0);
      // Editing tx-sell ignores it and allows up to 100
      expect(getAvailableSellQuantity('ORIG11', '2024-05-10', [], txs, 'tx-sell')).toBe(100);
    });

    it('accounts for BONUS, SPLIT, REVERSE_SPLIT, and unknown types chronologically', () => {
      const txs = [
        { id: 'tx-unk', portfolio_id: 'p1', module: 'RV' as const, date: '2024-04-01', asset_name: 'ITUB4', asset_type: 'STOCK_BR', type: 'OTHER', quantity: 5, unit_price: 0, total_value: 0, currency: 'BRL' },
        { id: 'tx-rev', portfolio_id: 'p1', module: 'RV' as const, date: '2024-03-01', asset_name: 'ITUB4', asset_type: 'STOCK_BR', type: 'REVERSE_SPLIT', quantity: 5, unit_price: 0, total_value: 0, currency: 'BRL' },
        { id: 'tx-split', portfolio_id: 'p1', module: 'RV' as const, date: '2024-02-01', asset_name: 'ITUB4', asset_type: 'STOCK_BR', type: 'SPLIT', quantity: 2, unit_price: 0, total_value: 0, currency: 'BRL' },
        { id: 'tx-bonus', portfolio_id: 'p1', module: 'RV' as const, date: '2024-01-15', asset_name: 'ITUB4', asset_type: 'STOCK_BR', type: 'BONUS', quantity: 10, unit_price: 0, total_value: 0, currency: 'BRL' },
        { id: 'tx-buy', portfolio_id: 'p1', module: 'RV' as const, date: '2024-01-01', asset_name: 'ITUB4', asset_type: 'STOCK_BR', type: 'BUY', quantity: 100, unit_price: 20, total_value: 2000, currency: 'BRL' },
      ];
      // (100 + 10) * 2 = 220; floor(220 / 5) = 44
      expect(getAvailableSellQuantity('ITUB4', '2024-05-01', [], txs)).toBe(44);
    });

    it('caps available sell quantity when subsequent sales exist and handles negative running balance', () => {
      const txs = [
        { id: 'tx-sell-2', portfolio_id: 'p1', module: 'RV' as const, date: '2024-03-01', asset_name: 'MXRF11', asset_type: 'FII', type: 'SELL', quantity: 50, unit_price: 10, total_value: 500, currency: 'BRL' },
        { id: 'tx-sell-1', portfolio_id: 'p1', module: 'RV' as const, date: '2024-02-01', asset_name: 'MXRF11', asset_type: 'FII', type: 'SELL', quantity: 40, unit_price: 10, total_value: 400, currency: 'BRL' },
        { id: 'tx-buy', portfolio_id: 'p1', module: 'RV' as const, date: '2024-01-01', asset_name: 'MXRF11', asset_type: 'FII', type: 'BUY', quantity: 100, unit_price: 10, total_value: 1000, currency: 'BRL' },
      ];
      // At 2024-02-01 editing tx-sell-1: bought 100, later sold 50 -> max available is 50
      expect(getAvailableSellQuantity('MXRF11', '2024-02-01', [], txs, 'tx-sell-1')).toBe(50);

      // Historical negative running balance before sellDate -> returns 0
      const brokenTxs = [
        { id: 'tx-sell-early', portfolio_id: 'p1', module: 'RV' as const, date: '2024-01-15', asset_name: 'HGLG11', asset_type: 'FII', type: 'SELL', quantity: 20, unit_price: 160, total_value: 3200, currency: 'BRL' },
        { id: 'tx-buy-early', portfolio_id: 'p1', module: 'RV' as const, date: '2024-01-01', asset_name: 'HGLG11', asset_type: 'FII', type: 'BUY', quantity: 10, unit_price: 160, total_value: 1600, currency: 'BRL' },
      ];
      expect(getAvailableSellQuantity('HGLG11', '2024-02-01', [], brokenTxs)).toBe(0);
      expect(getAvailableSellQuantity('HGLG11', '', [], [])).toBe(0);
    });

    it('accounts for CONVERSION_IN and CONVERSION_OUT in balance calculation', () => {
      const convTxs = [
        { id: 'tx-conv-out', portfolio_id: 'p1', module: 'RV' as const, date: '2025-06-15', asset_name: 'DEST11.SA', asset_type: 'FII', type: 'CONVERSION_OUT', quantity: 40, unit_price: 12.5, total_value: 500, currency: 'BRL' },
        { id: 'tx-conv-in', portfolio_id: 'p1', module: 'RV' as const, date: '2025-06-15', asset_name: 'DEST11.SA', asset_type: 'FII', type: 'CONVERSION_IN', quantity: 160, unit_price: 12.5, total_value: 2000, currency: 'BRL' },
      ];
      expect(getAvailableSellQuantity('DEST11.SA', '2025-06-16', [], convTxs)).toBe(120);
    });
  });

  describe('normalizeTickerKey and resolveSuggestedAssetType', () => {
    it('normalizes ticker keys stripping whitespace and .SA suffix', () => {
      expect(normalizeTickerKey('  petr4.sa ')).toBe('PETR4');
      expect(normalizeTickerKey('AAPL')).toBe('AAPL');
      expect(normalizeTickerKey('')).toBe('');
    });

    it('prefers valid backend suggested_asset_type and falls back to local heuristic', () => {
      expect(resolveSuggestedAssetType('ABCD11', 'Fundo', 'BRL', 'etf_br')).toBe('ETF_BR');
      expect(resolveSuggestedAssetType('PETR4', 'Petrobras', 'BRL', 'EQUITY')).toBe('STOCK_BR');
      expect(resolveSuggestedAssetType('AAPL', 'Apple', 'USD', '')).toBe('STOCK_US');
    });
  });

  describe('parseIsoDateParts and parseIsoDayMs', () => {
    it('parses valid ISO dates and rejects empty, zero-year, or out-of-range dates', () => {
      expect(parseIsoDateParts('2026-03-15T12:00:00Z')).toEqual({
        year: 2026,
        month: 2,
        day: 15,
        ms: Date.UTC(2026, 2, 15),
      });
      expect(parseIsoDayMs('2026-03-15')).toBe(Date.UTC(2026, 2, 15));
      expect(parseIsoDateParts(undefined)).toBeNull();
      expect(parseIsoDateParts('0001-01-01')).toBeNull();
      expect(parseIsoDateParts('2026-13-01')).toBeNull();
      expect(parseIsoDateParts('invalid')).toBeNull();
      expect(parseIsoDayMs('bad')).toBeNull();
    });
  });

  describe('validateAndBuildStandardTxPayload', () => {
    it('validates required fields, conversion price, sell balance, and strips fees on non-fee types', () => {
      expect(
        validateAndBuildStandardTxPayload({
          ticker: '',
          assetType: 'STOCK_BR',
          type: 'BUY',
          quantity: 10,
          unitPrice: 30,
          fee: 0,
          exchangeRate: 1,
          executedAt: '2026-03-10',
        }).error
      ).toContain('obrigatórios');

      expect(
        validateAndBuildStandardTxPayload({
          ticker: 'ORIG11',
          assetType: 'FII',
          type: 'CONVERSION_OUT',
          quantity: 10,
          unitPrice: -1,
          fee: 5,
          exchangeRate: 1,
          executedAt: '2026-03-10',
        }).error
      ).toContain('obrigatórios');

      expect(
        validateAndBuildStandardTxPayload({
          ticker: 'PETR4',
          assetType: 'STOCK_BR',
          type: 'SELL',
          quantity: 15,
          unitPrice: 35,
          fee: 5,
          exchangeRate: 1,
          executedAt: '2026-03-10',
          availableSellQty: 10,
        }).error
      ).toContain('Saldo insuficiente');

      expect(
        validateAndBuildStandardTxPayload({
          ticker: 'PETR4',
          assetType: 'STOCK_BR',
          type: 'SPLIT',
          quantity: 2,
          unitPrice: 99,
          fee: 10,
          exchangeRate: NaN,
          executedAt: '2026-03-10',
        }).payload
      ).toEqual({
        ticker: 'PETR4',
        asset_type: 'STOCK_BR',
        type: 'SPLIT',
        quantity: 2,
        unit_price: 0,
        fee: 0,
        exchange_rate: 0,
        executed_at: '2026-03-10',
      });

      expect(
        validateAndBuildStandardTxPayload({
          ticker: 'AAPL',
          assetType: 'STOCK_US',
          type: 'BUY',
          quantity: 5,
          unitPrice: 150,
          fee: 2.5,
          exchangeRate: 5.2,
          executedAt: '2026-03-10',
        }).payload
      ).toEqual({
        ticker: 'AAPL',
        asset_type: 'STOCK_US',
        type: 'BUY',
        quantity: 5,
        unit_price: 150,
        fee: 2.5,
        exchange_rate: 5.2,
        executed_at: '2026-03-10',
      });
    });
  });
});
