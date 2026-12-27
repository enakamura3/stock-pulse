import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Investidor10ImportModal from '../Investidor10ImportModal';
import { apiFetch } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

const SAMPLE_URL = 'https://investidor10.com.br/wallet/public/123456/entries?h=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('Investidor10ImportModal', () => {
  const onClose = vi.fn();
  const onImportSuccess = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns null when closed', () => {
    const { container } = render(
      <Investidor10ImportModal
        isOpen={false}
        onClose={onClose}
        portfolioId="p1"
        onImportSuccess={onImportSuccess}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('validates empty URL and handles preview HTTP and network errors', async () => {
    render(
      <Investidor10ImportModal
        isOpen={true}
        onClose={onClose}
        portfolioId="p1"
        onImportSuccess={onImportSuccess}
      />
    );

    fireEvent.click(screen.getByTestId('i10-preview-btn'));
    expect(screen.getByTestId('i10-import-error')).toHaveTextContent(/Cole o link restrito/);

    fireEvent.change(screen.getByTestId('i10-url-input'), { target: { value: SAMPLE_URL } });
    (apiFetch as any).mockResolvedValueOnce({
      ok: false,
      json: () => Promise.resolve({ details: 'link inválido' }),
    });
    fireEvent.click(screen.getByTestId('i10-preview-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('i10-import-error')).toHaveTextContent('link inválido');
    });

    (apiFetch as any).mockResolvedValueOnce({
      ok: false,
      json: () => Promise.reject(new Error('not json')),
    });
    fireEvent.click(screen.getByTestId('i10-preview-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('i10-import-error')).toHaveTextContent(/Não foi possível carregar/);
    });

    (apiFetch as any).mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByTestId('i10-preview-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('i10-import-error')).toHaveTextContent(/Erro de conexão ao consultar/);
    });
  });

  it('previews reconstructed splits, toggles checkbox, confirms import and displays partial import errors', async () => {
    render(
      <Investidor10ImportModal
        isOpen={true}
        onClose={onClose}
        portfolioId="p1"
        onImportSuccess={onImportSuccess}
      />
    );

    fireEvent.change(screen.getByTestId('i10-url-input'), { target: { value: SAMPLE_URL } });
    (apiFetch as any).mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          total_fetched: 3,
          new_count: 2,
          skipped_count: 1,
          error_count: 1,
          reconstructed_splits: 1,
          by_category: { FII: 3 },
          by_currency: { BRL: 3 },
          errors: ['Lançamento 3: data inválida'],
          sample: [
            { date: '2025-01-10', ticker: 'PETR4', type: 'BUY', quantity: 10, unit_price: 30, currency: 'BRL', is_duplicate: true },
            { date: '2025-06-16', ticker: 'ABCD11', type: 'SPLIT', quantity: 10, unit_price: 0, currency: 'BRL', is_duplicate: false },
          ],
        }),
    });

    fireEvent.click(screen.getByTestId('i10-preview-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('i10-preview-panel')).toBeInTheDocument();
    });
    expect(screen.getByText('PETR4')).toBeInTheDocument();
    expect(screen.getByText('ABCD11')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByTestId('i10-reconstructed-splits-badge')).toHaveTextContent('1');
    expect(screen.getByText(/data inválida/)).toBeInTheDocument();

    // Toggling adjusted resets preview
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(screen.queryByTestId('i10-preview-panel')).not.toBeInTheDocument();

    // Re-preview without splits/categories and test import errors + partial row errors + clean success
    (apiFetch as any).mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          total_fetched: 2,
          new_count: 2,
          skipped_count: 0,
          error_count: 0,
          by_category: {},
          by_currency: {},
          errors: [],
          sample: [],
        }),
    });
    fireEvent.click(screen.getByTestId('i10-preview-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('i10-confirm-btn')).toBeInTheDocument();
    });

    (apiFetch as any).mockResolvedValueOnce({
      ok: false,
      json: () => Promise.reject(new Error('not json')),
    });
    fireEvent.click(screen.getByTestId('i10-confirm-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('i10-import-error')).toHaveTextContent(/Erro ao importar/);
    });

    (apiFetch as any).mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByTestId('i10-confirm-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('i10-import-error')).toHaveTextContent(/Erro de conexão ao importar/);
    });

    // Confirm import returning partial row errors -> renders i10-import-errors-list
    (apiFetch as any).mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          success: 1,
          skipped: 0,
          errors: ['FAIL3 (2025-01-14): ativo não encontrado'],
        }),
    });
    fireEvent.click(screen.getByTestId('i10-confirm-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('i10-import-success')).toHaveTextContent(/1 importados/);
    });
    expect(screen.getByTestId('i10-import-errors-list')).toHaveTextContent('FAIL3 (2025-01-14): ativo não encontrado');
    expect(onImportSuccess).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fechar importação Investidor10' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
