import React from 'react';
import { Position, SearchResult, TxModalType } from '../types';
import { formatCurrencyInput, formatQuantity, parseCurrency, parsePastedCurrency, formatUnitPriceInput, parsePastedUnitPrice, formatExchangeRateInput, parsePastedExchangeRate } from '../helpers';

export interface TransactionModalProps {
  showTxModal: boolean;
  setShowTxModal: (s: boolean) => void;
  editingTxId: string | null;
  setEditingTxId: (id: string | null) => void;
  txTicker: string;
  txAssetType?: string;
  setTxAssetType?: (t: string) => void;
  searchQuery: string;
  setSearchQuery: (s: string) => void;
  isSearching: boolean;
  showDropdown: boolean;
  searchResults: SearchResult[];
  handleSelectAsset: (s: string) => void;
  isAddingTx: boolean;
  txType: TxModalType;
  setTxType: (t: TxModalType) => void;
  positions?: Position[];
  convSourceTicker?: string;
  setConvSourceTicker?: (s: string) => void;
  convSourceQty?: string | number;
  setConvSourceQty?: (q: string | number) => void;
  txQuantity: string | number;
  setTxQuantity: (q: string | number) => void;
  txUnitPrice: string | number;
  setTxUnitPrice: (p: string | number) => void;
  txFee: string | number;
  setTxFee: (f: string | number) => void;
  txExchangeRate: string | number;
  setTxExchangeRate: (r: string | number) => void;
  txExecutedAt: string;
  setTxExecutedAt: (d: string) => void;
  selectedAssetCurrency: string;
  kpiCurrency: string;
  handleAddTransaction: (e: React.FormEvent) => void;
  targetPortfolios?: { id: string; name: string }[];
  targetPortfolioId?: string;
  onTargetPortfolioChange?: (id: string) => void;
}

export default function TransactionModal({
  showTxModal,
  setShowTxModal,
  editingTxId,
  setEditingTxId,
  txTicker,
  txAssetType,
  setTxAssetType,
  searchQuery,
  setSearchQuery,
  isSearching,
  showDropdown,
  searchResults,
  handleSelectAsset,
  isAddingTx,
  txType,
  setTxType,
  positions = [],
  convSourceTicker = '',
  setConvSourceTicker,
  convSourceQty = '',
  setConvSourceQty,
  txQuantity,
  setTxQuantity,
  txUnitPrice,
  setTxUnitPrice,
  txFee,
  setTxFee,
  txExchangeRate,
  setTxExchangeRate,
  txExecutedAt,
  setTxExecutedAt,
  selectedAssetCurrency,
  kpiCurrency,
  handleAddTransaction,
  targetPortfolios,
  targetPortfolioId,
  onTargetPortfolioChange,
}: TransactionModalProps) {
  if (!showTxModal) return null;

  const parsedQty = parseFloat(txQuantity.toString()) || 0;
  const parsedPrice = parseCurrency(txUnitPrice);
  const parsedFee = parseCurrency(txFee);

  const grossTotal = parsedQty * parsedPrice;
  const netTotal = txType === 'SELL' ? grossTotal - parsedFee : grossTotal + parsedFee;

  const currencySymbol = selectedAssetCurrency === 'USD' ? '$' : 'R$';
  const isConversion = txType === 'CONVERSION' && !editingTxId;
  const isConversionLeg = txType === 'CONVERSION' || txType === 'CONVERSION_IN' || txType === 'CONVERSION_OUT';

  const handleClose = () => {
    setShowTxModal(false);
    setEditingTxId(null);
    setSearchQuery('');
    if (setTxAssetType) setTxAssetType('');
    if (setConvSourceTicker) setConvSourceTicker('');
    if (setConvSourceQty) setConvSourceQty('');
    if (isConversion) setTxType('BUY');
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '460px', maxHeight: '90vh', overflowY: 'auto' }}>
        <div className="modal-header">
          <h2
            className="modal-title"
            style={{
              margin: 0,
              background: 'var(--accent-gradient)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            {editingTxId ? '✏️ Editar Transação' : '➕ Nova Transação'}
          </h2>
          <button
            onClick={handleClose}
            className="btn-close"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleAddTransaction} className="flex-col gap-md">
          {!editingTxId && targetPortfolios && targetPortfolios.length > 1 && onTargetPortfolioChange && (
            <div className="form-group">
              <label htmlFor="tx-target-portfolio" className="form-label">Carteira de Destino</label>
              <select
                id="tx-target-portfolio"
                className="form-input"
                value={targetPortfolioId || ''}
                onChange={(e) => onTargetPortfolioChange(e.target.value)}
                disabled={isAddingTx}
              >
                {targetPortfolios.map((pf) => (
                  <option key={pf.id} value={pf.id} style={{ background: 'var(--option-bg)', color: 'var(--option-color)' }}>
                    {pf.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isConversion && (
            <div className="flex-col gap-sm" style={{ padding: '0.75rem', borderRadius: '6px', background: 'var(--input-bg)', border: '1px solid var(--panel-border)' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label htmlFor="conv-source-ticker" className="form-label">Ativo de Origem (Saída)</label>
                <select
                  id="conv-source-ticker"
                  className="form-input"
                  value={convSourceTicker}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (setConvSourceTicker) setConvSourceTicker(val);
                    const found = positions.find((p) => p.ticker === val);
                    if (setConvSourceQty) setConvSourceQty(found ? found.quantity : '');
                  }}
                  required
                  disabled={isAddingTx}
                >
                  <option value="" style={{ background: 'var(--option-bg)', color: 'var(--option-color)' }}>
                    Selecione o ativo em carteira...
                  </option>
                  {positions.map((pos) => (
                    <option key={pos.asset_id || pos.ticker} value={pos.ticker} style={{ background: 'var(--option-bg)', color: 'var(--option-color)' }}>
                      {pos.ticker} — Saldo: {formatQuantity(pos.quantity)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label htmlFor="conv-source-qty" className="form-label">Quantidade de Saída</label>
                <input
                  id="conv-source-qty"
                  className="form-input"
                  type="number"
                  step="any"
                  value={convSourceQty}
                  onChange={(e) => {
                    if (setConvSourceQty) setConvSourceQty(e.target.value);
                  }}
                  placeholder="0"
                  required
                  disabled={isAddingTx}
                />
              </div>
            </div>
          )}

          <div className="form-group" style={{ position: 'relative' }}>
            <label className="form-label">{isConversion ? 'Ativo de Destino (Novo Ticker)' : 'Ativo / Ticker'}</label>
            {editingTxId ? (
              <input
                className="form-input"
                type="text"
                value={txTicker}
                readOnly
                disabled
                style={{ textTransform: 'uppercase', opacity: 0.6 }}
              />
            ) : (
              <input
                className="form-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Pesquise o ticker (Ex: PETR4, AAPL, IVV)..."
                required
                disabled={isAddingTx}
                autoComplete="off"
              />
            )}
            {isSearching && (
              <span
                className="loading-spinner"
                style={{ position: 'absolute', right: '15px', top: '55%', borderTopColor: 'var(--accent-color)' }}
              />
            )}

            {showDropdown && searchResults.length > 0 && (
              <div
                className="card"
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  width: '100%',
                  marginTop: '0.4rem',
                  zIndex: 101,
                  padding: '0.4rem',
                  maxHeight: '200px',
                  overflowY: 'auto',
                  boxShadow: '0 16px 40px rgba(0,0,0,0.7)',
                }}
              >
                {searchResults.map((item) => (
                  <div
                    key={item.ticker}
                    onClick={() => handleSelectAsset(item.ticker)}
                    className="flex-row justify-between items-center sidebar-link"
                    style={{ padding: '0.55rem 0.8rem', borderRadius: '6px', cursor: 'pointer' }}
                  >
                    <div>
                      <span className="font-bold text-accent" style={{ marginRight: '0.6rem' }}>
                        {item.ticker}
                      </span>
                      <span className="text-sm opacity-80">{item.name}</span>
                    </div>
                    <span className="badge badge-neutral text-accent" style={{ background: 'var(--accent-bg)' }}>
                      {item.exchange}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">Operação</label>
            <div className="flex-row flex-wrap gap-sm">
              <button
                type="button"
                onClick={() => setTxType('BUY')}
                disabled={isAddingTx}
                className="flex-row justify-center items-center font-bold text-sm"
                style={{
                  flex: 1,
                  padding: '0.6rem',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  border: txType === 'BUY' ? '1px solid var(--color-success)' : '1px solid var(--panel-border)',
                  background: txType === 'BUY' ? 'var(--color-success-bg)' : 'transparent',
                  color: txType === 'BUY' ? 'var(--color-success)' : 'var(--text-secondary)',
                }}
              >
                🟢 COMPRA
              </button>
              <button
                type="button"
                onClick={() => setTxType('SELL')}
                disabled={isAddingTx}
                className="flex-row justify-center items-center font-bold text-sm"
                style={{
                  flex: 1,
                  padding: '0.6rem',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  border: txType === 'SELL' ? '1px solid var(--color-danger)' : '1px solid var(--panel-border)',
                  background: txType === 'SELL' ? 'var(--color-danger-bg)' : 'transparent',
                  color: txType === 'SELL' ? 'var(--color-danger)' : 'var(--text-secondary)',
                }}
              >
                🔴 VENDA
              </button>
              <button
                type="button"
                onClick={() => {
                  setTxType('SPLIT');
                  setTxUnitPrice('');
                  setTxFee('');
                }}
                disabled={isAddingTx}
                className="flex-row justify-center items-center font-bold text-sm"
                style={{
                  flex: 1,
                  padding: '0.6rem',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  border: txType === 'SPLIT' ? '1px solid var(--accent-color)' : '1px solid var(--panel-border)',
                  background: txType === 'SPLIT' ? 'var(--accent-bg)' : 'transparent',
                  color: txType === 'SPLIT' ? 'var(--accent-color)' : 'var(--text-secondary)',
                }}
              >
                ✂️ SPLIT
              </button>
              <button
                type="button"
                onClick={() => {
                  setTxType('REVERSE_SPLIT');
                  setTxUnitPrice('');
                  setTxFee('');
                }}
                disabled={isAddingTx}
                className="flex-row justify-center items-center font-bold text-sm"
                style={{
                  flex: 1,
                  padding: '0.6rem',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  border: txType === 'REVERSE_SPLIT' ? '1px solid #e040fb' : '1px solid var(--panel-border)',
                  background: txType === 'REVERSE_SPLIT' ? 'rgba(156, 39, 176, 0.08)' : 'transparent',
                  color: txType === 'REVERSE_SPLIT' ? '#e040fb' : 'var(--text-secondary)',
                }}
              >
                🗜️ AGRUP.
              </button>
              {!editingTxId && (
                <button
                  type="button"
                  onClick={() => {
                    setTxType('CONVERSION');
                    setTxFee('');
                  }}
                  disabled={isAddingTx}
                  className="flex-row justify-center items-center font-bold text-sm"
                  style={{
                    flex: 1,
                    padding: '0.6rem',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    border: txType === 'CONVERSION' ? '1px solid var(--color-info)' : '1px solid var(--panel-border)',
                    background: txType === 'CONVERSION' ? 'var(--color-info-bg)' : 'transparent',
                    color: txType === 'CONVERSION' ? 'var(--color-info)' : 'var(--text-secondary)',
                  }}
                >
                  🔄 CONVERSÃO
                </button>
              )}
            </div>
          </div>

          <div className="flex-row flex-wrap gap-md">
            <div className="form-group" style={{ flex: 1 }}>
              <label htmlFor="tx-quantity" className="form-label">
                {txType === 'SPLIT' || txType === 'REVERSE_SPLIT' ? 'Fator / Multiplicador' : isConversion ? 'Quantidade Recebida' : 'Quantidade'}
              </label>
              <input
                id="tx-quantity"
                className="form-input"
                type="number"
                step="any"
                value={txQuantity}
                onChange={(e) => setTxQuantity(e.target.value)}
                placeholder={txType === 'SPLIT' || txType === 'REVERSE_SPLIT' ? 'Ex: 10' : '0'}
                required
                disabled={isAddingTx}
              />
              {(txType === 'SPLIT' || txType === 'REVERSE_SPLIT') && (
                <span className="text-xs text-secondary mt-sm block">
                  {txType === 'SPLIT'
                    ? 'Ex: Desdobramento 1 para 10 = Fator 10.'
                    : 'Ex: Agrupamento 10 para 1 = Fator 10.'}
                </span>
              )}
            </div>

            {txType !== 'SPLIT' && txType !== 'REVERSE_SPLIT' && (
              <div className="form-group" style={{ flex: 1 }}>
                <label htmlFor="tx-unit-price" className="form-label">
                  {isConversion ? `Preço de Aquisição / Novo PM (${selectedAssetCurrency})` : `Preço Unitário (${selectedAssetCurrency})`}
                </label>
                <input
                  id="tx-unit-price"
                  className="form-input"
                  type="text"
                  inputMode="decimal"
                  value={txUnitPrice}
                  onChange={(e) => setTxUnitPrice(formatUnitPriceInput(e.target.value))}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData('text');
                    const formatted = parsePastedUnitPrice(text);
                    if (formatted) {
                      e.preventDefault();
                      setTxUnitPrice(formatted);
                    }
                  }}
                  placeholder="0,00"
                  required
                  disabled={isAddingTx}
                />
              </div>
            )}
          </div>

          {txType !== 'SPLIT' && txType !== 'REVERSE_SPLIT' && txType !== 'BONUS' && !isConversionLeg && (
            <div className="form-group">
              <label htmlFor="tx-fee" className="form-label">Corretagem / Taxas ({selectedAssetCurrency})</label>
              <input
                id="tx-fee"
                className="form-input"
                type="text"
                inputMode="numeric"
                value={txFee}
                onChange={(e) => setTxFee(formatCurrencyInput(e.target.value))}
                onPaste={(e) => {
                  const text = e.clipboardData.getData('text');
                  const formatted = parsePastedCurrency(text);
                  if (formatted) {
                    e.preventDefault();
                    setTxFee(formatted);
                  }
                }}
                placeholder="0,00"
                disabled={isAddingTx}
              />
            </div>
          )}

          {selectedAssetCurrency && kpiCurrency && selectedAssetCurrency !== kpiCurrency && (
            <div className="form-group">
              <label htmlFor="tx-exchange-rate" className="form-label text-warning" style={{ color: '#ffc107' }}>
                Taxa Cambial {selectedAssetCurrency}{kpiCurrency}
              </label>
              <input
                id="tx-exchange-rate"
                className="form-input"
                type="text"
                inputMode="numeric"
                value={txExchangeRate}
                onChange={(e) => setTxExchangeRate(formatExchangeRateInput(e.target.value))}
                onPaste={(e) => {
                  const text = e.clipboardData.getData('text');
                  const formatted = parsePastedExchangeRate(text);
                  if (formatted) {
                    e.preventDefault();
                    setTxExchangeRate(formatted);
                  }
                }}
                placeholder="Ex: 5,2500"
                disabled={isAddingTx}
                style={{ borderColor: 'rgba(255, 193, 7, 0.4)' }}
              />
              <span className="text-xs text-secondary mt-sm block">
                Se deixado em branco, o sistema buscará a taxa automaticamente.
              </span>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="tx-executed-at" className="form-label">Data de Execução</label>
            <input
              id="tx-executed-at"
              className="form-input"
              type="date"
              value={txExecutedAt}
              onChange={(e) => setTxExecutedAt(e.target.value)}
              required
              disabled={isAddingTx}
            />
          </div>

          {txType !== 'SPLIT' && txType !== 'REVERSE_SPLIT' && grossTotal > 1e-6 && (
            <div
              className="card"
              style={{
                background: 'rgba(255, 255, 255, 0.03)',
                padding: '0.75rem 1rem',
                borderRadius: '8px',
                border: '1px solid var(--panel-border)',
              }}
            >
              <div className="flex-row justify-between text-xs text-secondary">
                <span>Valor dos Ativos:</span>
                <span>{currencySymbol} {grossTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 5 })}</span>
              </div>
              {parsedFee > 1e-6 && (
                <div className="flex-row justify-between text-xs text-secondary mt-xs">
                  <span>Taxas / Corretagem:</span>
                  <span>{currencySymbol} {parsedFee.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              )}
              <div className="flex-row justify-between text-sm font-bold mt-xs" style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '0.4rem', color: 'var(--text-primary)' }}>
                <span>Total Operação:</span>
                <span style={{ color: isConversionLeg ? 'var(--color-info)' : txType === 'BUY' ? '#00e676' : '#ff3d00' }}>
                  {currencySymbol} {netTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 5 })}
                </span>
              </div>
            </div>
          )}

          <div className="flex-row gap-md mt-sm">
            <button
              type="button"
              onClick={handleClose}
              className="btn-secondary w-full"
              style={{ padding: '0.75rem' }}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isAddingTx}
              className="primary-button w-full"
              style={{ padding: '0.8rem', fontSize: '0.9rem' }}
            >
              {isAddingTx ? 'Registrando...' : editingTxId ? 'Salvar Alterações' : 'Lançar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
