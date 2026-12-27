import React, { useState } from 'react';
import { apiFetch } from '@/lib/api';

export interface Investidor10PreviewItem {
  date: string;
  ticker: string;
  asset_type?: string;
  type: string;
  source?: string;
  quantity: number;
  unit_price: number;
  currency: string;
  is_duplicate: boolean;
}

export interface Investidor10PreviewResult {
  total_fetched: number;
  new_count: number;
  rv_new_count?: number;
  fi_new_count?: number;
  treasury_new_count?: number;
  skipped_count: number;
  error_count: number;
  reconstructed_splits?: number;
  by_category: Record<string, number>;
  by_currency: Record<string, number>;
  errors?: string[] | null;
  warnings?: string[] | null;
  sample?: Investidor10PreviewItem[] | null;
}

export interface Investidor10ImportResult {
  success: number;
  skipped: number;
  errors?: string[] | null;
  warnings?: string[] | null;
}

export interface Investidor10ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  portfolioId: string;
  onImportSuccess: () => Promise<void> | void;
}

export default function Investidor10ImportModal({
  isOpen,
  onClose,
  portfolioId,
  onImportSuccess,
}: Investidor10ImportModalProps) {
  const [url, setUrl] = useState('');
  const [useAdjusted, setUseAdjusted] = useState(true);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<Investidor10PreviewResult | null>(null);
  const [importResult, setImportResult] = useState<Investidor10ImportResult | null>(null);

  if (!isOpen) return null;

  const handleClose = () => {
    setUrl('');
    setUseAdjusted(true);
    setError('');
    setPreview(null);
    setImportResult(null);
    onClose();
  };

  const handlePreview = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Cole o link restrito da carteira do Investidor10.');
      return;
    }

    setError('');
    setPreview(null);
    setImportResult(null);
    setIsLoadingPreview(true);
    try {
      const res = await apiFetch(`/portfolios/${portfolioId}/import/investidor10/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed, use_adjusted: useAdjusted }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.details || data?.error || 'Não foi possível carregar os lançamentos do link informado.');
        return;
      }
      setPreview(data as Investidor10PreviewResult);
    } catch {
      setError('Erro de conexão ao consultar o Investidor10.');
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const handleConfirmImport = async () => {
    setError('');
    setIsImporting(true);
    try {
      const res = await apiFetch(`/portfolios/${portfolioId}/import/investidor10`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), use_adjusted: useAdjusted }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.details || data?.error || 'Erro ao importar os lançamentos do Investidor10.');
        return;
      }
      setImportResult(data as Investidor10ImportResult);
      await onImportSuccess();
    } catch {
      setError('Erro de conexão ao importar os lançamentos.');
    } finally {
      setIsImporting(false);
    }
  };

  const categoryEntries = preview ? Object.entries(preview.by_category || {}) : [];
  const currencyEntries = preview ? Object.entries(preview.by_currency || {}) : [];
  const reconstructedSplits = preview?.reconstructed_splits ?? 0;
  const rvNewCount = preview?.rv_new_count ?? 0;
  const fiNewCount = preview?.fi_new_count ?? 0;
  const treasuryNewCount = preview?.treasury_new_count ?? 0;
  const importErrors = importResult?.errors ?? [];
  const importWarnings = importResult?.warnings ?? [];
  const previewErrors = preview?.errors ?? [];
  const previewWarnings = preview?.warnings ?? [];
  const previewSample = preview?.sample ?? [];

  return (
    <div className="modal-overlay" data-testid="i10-import-modal">
      <div className="modal-content" style={{ maxWidth: '720px', width: '95%', maxHeight: '88vh', overflowY: 'auto' }}>
        <div className="flex-row justify-between items-center mb-md">
          <h3
            className="modal-title"
            style={{
              margin: 0,
              background: 'var(--accent-gradient)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            🔗 Importar do Investidor10
          </h3>
          <button
            type="button"
            className="btn-secondary"
            aria-label="Fechar importação Investidor10"
            onClick={handleClose}
            disabled={isImporting}
            style={{ padding: '0.25rem 0.6rem', fontSize: '0.8rem' }}
          >
            ✕
          </button>
        </div>

        <p className="text-xs text-secondary mb-md" style={{ lineHeight: 1.5 }}>
          Cole o <strong>link restrito de compartilhamento</strong> da aba de lançamentos da sua carteira no Investidor10 (ex.:{' '}
          <code>https://investidor10.com.br/wallet/public/ID/entries?h=...</code>). Importa <strong>Renda Variável, Renda Fixa e Tesouro Direto</strong> de forma dinâmica. O link <strong>não é salvo</strong> no banco de dados — após concluir, desative-o no Investidor10.
        </p>

        <div className="form-group mb-sm">
          <label htmlFor="i10-url-input" className="form-label">Link restrito da carteira</label>
          <input
            id="i10-url-input"
            data-testid="i10-url-input"
            className="form-input font-mono text-xs"
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setPreview(null);
              setImportResult(null);
              setError('');
            }}
            placeholder="https://investidor10.com.br/wallet/public/123456/entries?h=..."
            disabled={isLoadingPreview || isImporting}
          />
        </div>

        <div className="mb-md">
          <label className="flex-row items-center gap-xs text-xs text-secondary" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={useAdjusted}
              onChange={(e) => {
                setUseAdjusted(e.target.checked);
                setPreview(null);
                setImportResult(null);
              }}
              disabled={isLoadingPreview || isImporting}
            />
            <span>Reconstruir desdobramentos/grupamentos automaticamente (recomendado)</span>
          </label>
          <div className="text-xs text-secondary" style={{ marginTop: '0.2rem', paddingLeft: '1.35rem', opacity: 0.85 }}>
            Importa as quantidades originais criando os eventos de split/grupamento na data exata. Se um ativo não tiver histórico de splits no Yahoo Finance, usa valores ajustados e exibe um alerta.
          </div>
        </div>

        {error && (
          <div
            role="alert"
            data-testid="i10-import-error"
            className="text-xs font-mono mb-md"
            style={{
              padding: '0.6rem 0.8rem',
              borderRadius: '8px',
              background: 'rgba(248, 113, 113, 0.1)',
              border: '1px solid rgba(248, 113, 113, 0.35)',
              color: 'var(--color-danger)',
            }}
          >
            {error}
          </div>
        )}

        <div className="flex-row gap-sm flex-wrap mb-md">
          <button
            type="button"
            data-testid="i10-preview-btn"
            className="btn-secondary font-mono text-xs font-bold"
            onClick={handlePreview}
            disabled={isLoadingPreview || isImporting}
            style={{ padding: '0.45rem 0.9rem' }}
          >
            {isLoadingPreview ? 'Consultando...' : '🔍 Pré-visualizar'}
          </button>

          {preview && preview.new_count > 0 && !importResult && (
            <button
              type="button"
              data-testid="i10-confirm-btn"
              className="btn-primary font-mono text-xs font-bold"
              onClick={handleConfirmImport}
              disabled={isImporting}
              style={{ padding: '0.45rem 0.95rem' }}
            >
              {isImporting ? 'Importando...' : `✅ Confirmar Importação (${preview.new_count} novos)`}
            </button>
          )}
        </div>

        {importResult && (
          <div className="mb-md flex-col gap-xs">
            <div
              data-testid="i10-import-success"
              className="text-xs font-mono"
              style={{
                padding: '0.75rem 0.9rem',
                borderRadius: '8px',
                background: 'rgba(74, 222, 128, 0.1)',
                border: '1px solid rgba(74, 222, 128, 0.35)',
                color: 'var(--color-success)',
              }}
            >
              <strong>Importação concluída!</strong> {importResult.success} importados · {importResult.skipped} duplicados ignorados · {importErrors.length} erros.
            </div>
            {importErrors.length > 0 && (
              <div
                data-testid="i10-import-errors-list"
                className="text-xs font-mono"
                style={{ color: 'var(--color-danger)', maxHeight: '95px', overflowY: 'auto', padding: '0.2rem 0.4rem' }}
              >
                {importErrors.slice(0, 10).map((errMsg, idx) => (
                  <div key={idx}>• {errMsg}</div>
                ))}
                {importErrors.length > 10 && <div>… e mais {importErrors.length - 10} erros.</div>}
              </div>
            )}
            {importWarnings.length > 0 && (
              <div
                data-testid="i10-import-warnings-list"
                className="text-xs font-mono"
                style={{ color: 'var(--color-warning)', maxHeight: '95px', overflowY: 'auto', padding: '0.2rem 0.4rem' }}
              >
                {importWarnings.slice(0, 10).map((warnMsg, idx) => (
                  <div key={idx}>• {warnMsg}</div>
                ))}
                {importWarnings.length > 10 && <div>… e mais {importWarnings.length - 10} avisos.</div>}
              </div>
            )}
          </div>
        )}

        {preview && (
          <div data-testid="i10-preview-panel" className="flex-col gap-sm">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '0.5rem' }}>
              <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '8px', padding: '0.55rem 0.7rem' }}>
                <div className="text-xs font-mono text-secondary">Lidos</div>
                <div className="text-base font-extrabold font-mono">{preview.total_fetched}</div>
              </div>
              <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '8px', padding: '0.55rem 0.7rem' }}>
                <div className="text-xs font-mono text-secondary">Novos</div>
                <div className="text-base font-extrabold font-mono text-success">{preview.new_count}</div>
              </div>
              <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '8px', padding: '0.55rem 0.7rem' }}>
                <div className="text-xs font-mono text-secondary">Duplicados</div>
                <div className="text-base font-extrabold font-mono text-secondary">{preview.skipped_count}</div>
              </div>
              <div style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '8px', padding: '0.55rem 0.7rem' }}>
                <div className="text-xs font-mono text-secondary">Alertas</div>
                <div className="text-base font-extrabold font-mono" style={{ color: preview.error_count > 0 ? 'var(--color-danger)' : 'var(--text-secondary)' }}>
                  {preview.error_count}
                </div>
              </div>
            </div>

            {(rvNewCount > 0 || fiNewCount > 0 || treasuryNewCount > 0) && (
              <div data-testid="i10-domain-counts" className="flex-row gap-xs flex-wrap text-xs font-mono">
                {rvNewCount > 0 && (
                  <span style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '6px', padding: '0.2rem 0.5rem', color: 'var(--color-success)' }}>
                    RV novos: <strong>{rvNewCount}</strong>
                  </span>
                )}
                {fiNewCount > 0 && (
                  <span style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '6px', padding: '0.2rem 0.5rem', color: 'var(--color-info)' }}>
                    Renda Fixa novos: <strong>{fiNewCount}</strong>
                  </span>
                )}
                {treasuryNewCount > 0 && (
                  <span style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '6px', padding: '0.2rem 0.5rem', color: 'var(--color-warning)' }}>
                    Tesouro novos: <strong>{treasuryNewCount}</strong>
                  </span>
                )}
              </div>
            )}

            {(categoryEntries.length > 0 || currencyEntries.length > 0 || reconstructedSplits > 0) && (
              <div className="flex-row gap-xs flex-wrap text-xs font-mono text-secondary">
                {categoryEntries.map(([cat, count]) => (
                  <span key={cat} style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '6px', padding: '0.2rem 0.5rem' }}>
                    {cat}: <strong>{count}</strong>
                  </span>
                ))}
                {currencyEntries.map(([cur, count]) => (
                  <span key={cur} style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '6px', padding: '0.2rem 0.5rem', color: 'var(--color-info)' }}>
                    {cur}: <strong>{count}</strong>
                  </span>
                ))}
                {reconstructedSplits > 0 && (
                  <span
                    data-testid="i10-reconstructed-splits-badge"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--panel-border)', borderRadius: '6px', padding: '0.2rem 0.5rem', color: 'var(--color-success)' }}
                  >
                    🔄 Splits reconstruídos: <strong>{reconstructedSplits}</strong>
                  </span>
                )}
              </div>
            )}

            {previewErrors.length > 0 && (
              <div className="text-xs font-mono" style={{ color: 'var(--color-danger)', maxHeight: '90px', overflowY: 'auto' }}>
                {previewErrors.slice(0, 10).map((errMsg, idx) => (
                  <div key={idx}>• {errMsg}</div>
                ))}
                {previewErrors.length > 10 && <div>… e mais {previewErrors.length - 10} alertas.</div>}
              </div>
            )}

            {previewWarnings.length > 0 && (
              <div
                data-testid="i10-preview-warnings-list"
                className="text-xs font-mono"
                style={{ color: 'var(--color-warning)', maxHeight: '90px', overflowY: 'auto' }}
              >
                {previewWarnings.slice(0, 10).map((warnMsg, idx) => (
                  <div key={idx}>• {warnMsg}</div>
                ))}
                {previewWarnings.length > 10 && <div>… e mais {previewWarnings.length - 10} avisos.</div>}
              </div>
            )}

            {previewSample.length > 0 && (
              <div style={{ overflowX: 'auto', maxHeight: '220px', border: '1px solid var(--panel-border)', borderRadius: '8px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--panel-border)', color: 'var(--text-secondary)', textAlign: 'right' }}>
                      <th style={{ textAlign: 'left', padding: '0.35rem 0.5rem' }}>Data</th>
                      <th style={{ textAlign: 'left', padding: '0.35rem 0.5rem' }}>Ativo</th>
                      <th style={{ textAlign: 'left', padding: '0.35rem 0.5rem' }}>Tipo</th>
                      <th style={{ padding: '0.35rem 0.5rem' }}>Qtd</th>
                      <th style={{ padding: '0.35rem 0.5rem' }}>Preço</th>
                      <th style={{ textAlign: 'left', padding: '0.35rem 0.5rem' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewSample.map((item, idx) => (
                      <tr key={`${item.ticker}-${item.date}-${idx}`} style={{ borderBottom: '1px solid var(--panel-border)', textAlign: 'right' }}>
                        <td style={{ textAlign: 'left', padding: '0.3rem 0.5rem' }}>{item.date}</td>
                        <td style={{ textAlign: 'left', padding: '0.3rem 0.5rem', fontWeight: 700 }}>{item.ticker}</td>
                        <td style={{ textAlign: 'left', padding: '0.3rem 0.5rem' }}>{item.type}</td>
                        <td style={{ padding: '0.3rem 0.5rem' }}>{item.quantity}</td>
                        <td style={{ padding: '0.3rem 0.5rem' }}>
                          {item.type === 'SPLIT' || item.type === 'REVERSE_SPLIT' ? '—' : `${item.currency} ${item.unit_price.toFixed(2)}`}
                        </td>
                        <td style={{ textAlign: 'left', padding: '0.3rem 0.5rem', color: item.is_duplicate ? 'var(--text-secondary)' : 'var(--color-success)' }}>
                          {item.is_duplicate ? 'Duplicado' : 'Novo'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
