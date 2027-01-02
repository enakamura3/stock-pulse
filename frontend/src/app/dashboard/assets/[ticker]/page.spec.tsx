import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import AssetDetailPage from './page';
import { useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/components/ThemeProvider';
import { apiFetch } from '@/lib/api';

const mockPush = vi.fn();
const mockBack = vi.fn();
let mockParamsValue: { ticker?: string | string[] } = { ticker: 'PETR4.SA' };
let mockSearchValue = 'portfolio=p1';

vi.mock('next/navigation', () => ({
  useParams: () => mockParamsValue,
  usePathname: () => '/dashboard/assets/PETR4.SA',
  useRouter: () => ({ push: mockPush, back: mockBack }),
  useSearchParams: () => new URLSearchParams(mockSearchValue),
}));

vi.mock('next/dynamic', () => ({
  default: () => {
    return function MockTickerPriceChart({ period, averagePrice, onPeriodChange }: any) {
      return (
        <div data-testid="mock-ticker-price-chart">
          <span>Chart {period} PM={averagePrice ?? 'none'}</span>
          <button type="button" onClick={() => onPeriodChange?.('5Y')}>
            MudarPeríodo5A
          </button>
        </div>
      );
    };
  },
}));

vi.mock('@/context/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

const makePortfolioPos = (overrides: Record<string, any> = {}) => ({
  portfolio_id: 'p1',
  portfolio_name: 'Principal',
  is_default: true,
  status: 'ACTIVE',
  currency: 'BRL',
  base_currency: 'BRL',
  quantity: 100,
  average_price: 30.0,
  total_cost: 3000.0,
  current_price: 40.0,
  current_value: 4000.0,
  profit_loss: 1000.0,
  return_percent: 33.33,
  realized_pnl: 0,
  dividends_received: 200.0,
  dividends_provisioned: 0,
  total_return: 1200.0,
  total_return_percent: 40.0,
  yield_on_cost: 6.67,
  portfolio_weight_pct: 50.0,
  buy_count: 1,
  sell_count: 0,
  total_bought_qty: 100,
  total_sold_qty: 0,
  transactions: [],
  dividends: [],
  ...overrides,
});

describe('AssetDetailPage', () => {
  let wsInstances: any[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    wsInstances = [];
    mockParamsValue = { ticker: 'PETR4.SA' };
    mockSearchValue = 'portfolio=p1';

    (useAuth as any).mockReturnValue({
      user: { id: 'u1', name: 'Investidor Teste', token: 'jwt' },
      logout: vi.fn(),
      isLoading: false,
    });

    class MockWebSocket {
      onopen: (() => void) | null = null;
      onmessage: ((ev: any) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn();
      constructor() {
        wsInstances.push(this);
        setTimeout(() => this.onopen?.(), 0);
      }
    }
    vi.stubGlobal('WebSocket', MockWebSocket as any);
    vi.stubGlobal('alert', vi.fn());

    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/quotes/PETR4.SA') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ticker: 'PETR4.SA',
            name: 'Petrobras PN',
            price: 40.0,
            change: 1.0,
            change_percent: 2.56,
            previous_close: 39.0,
            open: 39.2,
            high: 40.5,
            low: 38.9,
            volume: 1000000,
            currency: 'BRL',
          }),
        });
      }
      if (url.startsWith('/quotes/PETR4.SA/history')) {
        return Promise.resolve({
          ok: true,
          json: async () => [{ timestamp: 1700000000, date: '2025-01-01T00:00:00Z', close: 38.0 }],
        });
      }
      if (url === '/quotes/PETR4.SA/fundamentals') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ticker: 'PETR4.SA',
            eps: 8.0,
            book_value: 25.0,
            dividend_yield: 12.0,
            graham_value: 67.08,
            bazin_value: 80.0,
            pe: 5.0,
            pvp: 1.6,
            current_price: 40.0,
            currency: 'BRL',
          }),
        });
      }
      if (url === '/assets/PETR4.SA/dividends') {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              type: 'Dividendo',
              gross_amount: 2.0,
              net_amount: 2.0,
              cum_date: '2025-05-01T00:00:00Z',
              payment_date: '2025-05-15T00:00:00Z',
              currency: 'BRL',
            },
          ],
        });
      }
      if (url === '/assets/PETR4.SA/custody') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            resolved_ticker: 'PETR4.SA',
            asset_name: 'Petrobras PN',
            asset_type: 'STOCK_BR',
            currency: 'BRL',
            consolidated: makePortfolioPos({
              portfolio_id: 'CONSOLIDATED',
              portfolio_name: 'Consolidado (Todas as Carteiras)',
              is_default: false,
            }),
            portfolios: [
              makePortfolioPos({ portfolio_id: 'p1', portfolio_name: 'Principal', is_default: true }),
              makePortfolioPos({ portfolio_id: 'p2', portfolio_name: 'Secundária', is_default: false, status: 'NONE' }),
            ],
          }),
        });
      }
      if (url === '/watchlists') {
        return Promise.resolve({
          ok: true,
          json: async () => [
            { id: 'wl-1', name: 'Favoritos', user_id: 'u1', created_at: '2025-01-01', items: [] },
            { id: 'wl-2', name: 'Dividendos', user_id: 'u1', created_at: '2025-01-01', items: [] },
          ],
        });
      }
      if (url === '/watchlists/wl-1') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ id: 'wl-1', name: 'Favoritos', user_id: 'u1', created_at: '2025-01-01', items: [] }),
        });
      }
      if (url === '/watchlists/wl-2') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            id: 'wl-2',
            name: 'Dividendos',
            user_id: 'u1',
            created_at: '2025-01-01',
            items: [{ id: 'i1', watchlist_id: 'wl-2', ticker: 'PETR4.SA', added_at: '2025-01-01' }],
          }),
        });
      }
      if (url.includes('/items') && opts?.method === 'POST') {
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }
      if (url.includes('/items/') && opts?.method === 'DELETE') {
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }
      if (url === '/alerts') {
        return Promise.resolve({ ok: true, json: async () => ({ id: 'al-1' }) });
      }
      if (url.startsWith('/assets/search')) {
        return Promise.resolve({
          ok: true,
          json: async () => [{ ticker: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ' }],
        });
      }
      if (url === '/quotes/AAPL') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ticker: 'AAPL',
            name: 'Apple Inc.',
            price: 180.0,
            change: 1.0,
            change_percent: 0.5,
            high: 181,
            low: 179,
            volume: 500,
            currency: 'USD',
          }),
        });
      }
      if (url === '/quotes/USDBRL=X') {
        return Promise.resolve({ ok: true, json: async () => ({ price: 5.5 }) });
      }
      if (url.endsWith('/transactions')) {
        return Promise.resolve({ ok: true, json: async () => ({ id: 'tx-new' }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('handles authLoading spinner and unauthenticated null render', () => {
    (useAuth as any).mockReturnValue({ user: null, logout: vi.fn(), isLoading: true });
    const { rerender, container } = render(
      <ThemeProvider>
        <AssetDetailPage />
      </ThemeProvider>
    );
    expect(screen.getByText(/Carregando sua sessão segura/i)).toBeInTheDocument();

    (useAuth as any).mockReturnValue({ user: null, logout: vi.fn(), isLoading: false });
    rerender(
      <ThemeProvider>
        <AssetDetailPage />
      </ThemeProvider>
    );
    expect(container.querySelector('.app-layout')).toBeNull();
  });

  it('loads data, updates quote via WebSocket, toggles favorites, selects watchlist, refreshes, searches and navigates back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockParamsValue = { ticker: ['PETR4.SA'] };

    render(
      <ThemeProvider>
        <AssetDetailPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'PETR4.SA' })).toBeInTheDocument();
      expect(screen.getByText('Petrobras PN')).toBeInTheDocument();
      expect(screen.getByTestId('mock-ticker-price-chart')).toHaveTextContent('PM=30');
    });

    // Wait for WS open and subscription
    await React.act(async () => {
      vi.advanceTimersByTime(10);
    });
    expect(wsInstances.length).toBeGreaterThan(0);
    const sock = wsInstances[0];
    expect(sock.send).toHaveBeenCalledWith(JSON.stringify({ action: 'subscribe', tickers: ['PETR4.SA'] }));

    // WebSocket message: price UP -> flash & clear timeout
    React.act(() => {
      sock.onmessage?.({
        data: JSON.stringify({
          type: 'quote',
          data: { ticker: 'PETR4.SA', price: 42.0, change: 3.0, change_percent: 7.6, high: 42, low: 39, volume: 200, currency: 'BRL' },
        }),
      });
    });
    await React.act(async () => {
      vi.advanceTimersByTime(1050);
    });

    // WebSocket message: price DOWN, same price, different ticker, invalid JSON
    React.act(() => {
      sock.onmessage?.({
        data: JSON.stringify({
          type: 'quote',
          data: { ticker: 'PETR4.SA', price: 39.0, change: 0, change_percent: 0, high: 42, low: 39, volume: 200, currency: 'BRL' },
        }),
      });
      sock.onmessage?.({
        data: JSON.stringify({
          type: 'quote',
          data: { ticker: 'PETR4.SA', price: 39.0, change: 0, change_percent: 0, high: 42, low: 39, volume: 200, currency: 'BRL' },
        }),
      });
      sock.onmessage?.({
        data: JSON.stringify({
          type: 'quote',
          data: { ticker: 'VALE3.SA', price: 70.0, change: 0, change_percent: 0, high: 70, low: 70, volume: 100, currency: 'BRL' },
        }),
      });
      sock.onmessage?.({ data: '{invalid-json' });
    });

    // Trigger onerror and onclose reconnect
    React.act(() => {
      sock.onerror?.();
      sock.onclose?.();
      vi.advanceTimersByTime(5100);
    });

    // Toggle favorite add (wl-1)
    fireEvent.click(screen.getByLabelText('Adicionar aos Favoritos'));
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/watchlists/wl-1/items', expect.objectContaining({ method: 'POST' }));
    });

    // Switch watchlist to wl-2 (which contains PETR4.SA), then remove favorite (DELETE)
    fireEvent.change(screen.getByLabelText('Selecionar lista de favoritos'), { target: { value: 'wl-2' } });
    await waitFor(() => {
      expect(screen.getByLabelText('Remover dos Favoritos')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByLabelText('Remover dos Favoritos'));
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/watchlists/wl-2/items/PETR4.SA', expect.objectContaining({ method: 'DELETE' }));
    });

    // Change chart period, select portfolio, click refresh
    fireEvent.click(screen.getByRole('button', { name: 'MudarPeríodo5A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Consolidado (Todas)' }));
    fireEvent.click(screen.getByRole('button', { name: /🔄 Atualizar/i }));

    // Select ticker via quick search
    const heroSearch = screen.getByPlaceholderText(/Pesquise ativos/i);
    fireEvent.change(heroSearch, { target: { value: 'AAPL' } });
    await React.act(async () => {
      vi.advanceTimersByTime(360);
    });
    fireEvent.click(screen.getByText('Apple Inc.'));
    expect(mockPush).toHaveBeenCalledWith('/dashboard/assets/AAPL');

    // Back button when window.history.length > 1 and <= 1
    Object.defineProperty(window.history, 'length', { value: 3, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: /← Voltar/i }));
    expect(mockBack).toHaveBeenCalled();

    Object.defineProperty(window.history, 'length', { value: 1, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: /← Voltar/i }));
    expect(mockPush).toHaveBeenCalledWith('/dashboard/portfolio');
  });

  it('handles Alert modal submit (success, empty guard, API error, network error) and Transaction modal flows (BRL, USD, validation, submit, error)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ThemeProvider>
        <AssetDetailPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'PETR4.SA' })).toBeInTheDocument();
      expect(screen.getByText('🟢 Em Carteira')).toBeInTheDocument();
    });

    // 1. Open alert modal, change price & condition, submit with API error
    fireEvent.click(screen.getByRole('button', { name: /🔔 Criar Alerta/i }));
    const alertPriceInput = screen.getByPlaceholderText('Ex: 38.50');
    const condSelect = alertPriceInput.closest('form')!.querySelector('select')!;

    // Empty price guard
    fireEvent.change(alertPriceInput, { target: { value: '' } });
    fireEvent.submit(alertPriceInput.closest('form')!);

    fireEvent.change(condSelect, { target: { value: 'BELOW' } });
    fireEvent.change(alertPriceInput, { target: { value: '35.0' } });

    (apiFetch as any).mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Limite de alertas atingido' }) });
    fireEvent.submit(alertPriceInput.closest('form')!);
    await waitFor(() => {
      expect(screen.getByText(/Limite de alertas atingido/i)).toBeInTheDocument();
    });

    // Network reject on alert
    (apiFetch as any).mockRejectedValueOnce(new Error('offline'));
    fireEvent.submit(alertPriceInput.closest('form')!);
    await waitFor(() => {
      expect(screen.getByText(/Falha ao se conectar com o servidor/i)).toBeInTheDocument();
    });

    // Success alert + 2500ms auto close
    (apiFetch as any).mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'al-ok' }) });
    fireEvent.submit(alertPriceInput.closest('form')!);
    await waitFor(() => {
      expect(screen.getByText(/Alerta configurado com sucesso/i)).toBeInTheDocument();
    });
    await React.act(async () => {
      vi.advanceTimersByTime(2600);
    });
    expect(screen.queryByText(/Alerta configurado com sucesso/i)).toBeNull();

    // Re-open alert modal and close manually
    fireEvent.click(screen.getByRole('button', { name: /🔔 Criar Alerta/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    // 2. Transaction modal: invalid inputs alert, search AAPL inside modal (USD FX ok + error), submit success + errors
    fireEvent.click(screen.getByRole('button', { name: /\+ Lançar Operação/i }));
    expect(screen.getByText(/➕ Nova Transação/i)).toBeInTheDocument();

    // Switch portfolio dropdown inside modal
    fireEvent.change(screen.getByLabelText('Carteira de Destino'), { target: { value: 'p2' } });

    // Submit without quantity -> alert validation
    const submitTxForm = screen.getByText('Lançar').closest('form')!;
    fireEvent.submit(submitTxForm);
    expect(window.alert).toHaveBeenCalledWith('Preencha todos os campos obrigatórios corretamente.');

    // Search AAPL inside modal
    const modalSearch = screen.getByPlaceholderText(/Pesquise o ticker/i);
    fireEvent.change(modalSearch, { target: { value: 'AAPL' } });
    await React.act(async () => {
      vi.advanceTimersByTime(360);
    });
    fireEvent.click(screen.getByText('Apple Inc.'));
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/quotes/USDBRL=X', { cache: 'no-store' });
    });

    // Trigger rejected modal search
    (apiFetch as any).mockRejectedValueOnce(new Error('search fail'));
    fireEvent.change(modalSearch, { target: { value: 'MSFT' } });
    await React.act(async () => {
      vi.advanceTimersByTime(360);
    });

    // Test USDBRL=X non-ok and reject fallbacks via selecting from dropdown
    fireEvent.change(modalSearch, { target: { value: 'AAPL2' } });
    await React.act(async () => {
      vi.advanceTimersByTime(360);
    });
    (apiFetch as any).mockImplementation((u: string, o?: any) => {
      if (u === '/quotes/AAPL') return Promise.resolve({ ok: true, json: async () => ({ ticker: 'AAPL', price: 0, currency: 'USD' }) });
      if (u === '/quotes/USDBRL=X') return Promise.resolve({ ok: false, json: async () => ({}) });
      if (u.endsWith('/transactions')) return Promise.resolve({ ok: false, json: async () => ({ error: 'Saldo insuficiente' }) });
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    fireEvent.click(screen.getByText('Apple Inc.'));

    // Fill quantity & price -> API error on POST transaction
    fireEvent.change(screen.getByLabelText(/Quantidade/i), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText(/Preço Unitário/i), { target: { value: '50,00' } });
    fireEvent.submit(submitTxForm);
    await waitFor(() => {
      expect(window.alert).toHaveBeenCalledWith('Saldo insuficiente');
    });

    // Network error on POST transaction
    (apiFetch as any).mockRejectedValueOnce(new Error('net err'));
    fireEvent.submit(submitTxForm);
    await waitFor(() => {
      expect(window.alert).toHaveBeenCalledWith('Falha ao conectar com o servidor.');
    });

    // Successful POST transaction (reloads custody and dividends and closes modal)
    (apiFetch as any).mockImplementation((u: string) => {
      if (u.endsWith('/custody')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            resolved_ticker: 'PETR4.SA',
            asset_name: 'Petrobras PN',
            asset_type: 'STOCK_BR',
            currency: 'BRL',
            portfolios: [],
            consolidated: makePortfolioPos(),
          }),
        });
      }
      if (u.endsWith('/dividends')) {
        return Promise.resolve({ ok: true, json: async () => [] });
      }
      return Promise.resolve({ ok: true, json: async () => ({ id: 'tx-ok' }) });
    });
    fireEvent.submit(submitTxForm);
    await waitFor(() => {
      expect(screen.queryByText(/➕ Nova Transação/i)).toBeNull();
    });

    // Trigger toggleFavorite error catch
    (apiFetch as any).mockRejectedValueOnce(new Error('fav fail'));
    fireEvent.click(screen.getByLabelText('Adicionar aos Favoritos'));
    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalled();
    });
    consoleSpy.mockRestore();
  });

  it('covers API error responses, malformed ticker decoding, USD FX catch fallback, and network rejections', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockParamsValue = { ticker: '%E0%A4%A' };
    mockSearchValue = '';

    // First: all non-quote endpoints fail / reject while quoteError is rendered
    (apiFetch as any).mockImplementation((url: string) => {
      if (url.startsWith('/quotes/') && url.endsWith('/history?range=1Y')) {
        return Promise.resolve({ ok: false, json: async () => ({}) });
      }
      if (url.endsWith('/fundamentals')) {
        return Promise.resolve({ ok: false, json: async () => ({}) });
      }
      if (url.endsWith('/dividends')) {
        return Promise.resolve({ ok: false, json: async () => ({}) });
      }
      if (url.endsWith('/custody')) {
        return Promise.resolve({ ok: false, json: async () => ({}) });
      }
      if (url === '/watchlists') {
        return Promise.reject(new Error('wl fail'));
      }
      return Promise.resolve({ ok: false, json: async () => ({ error: 'Ativo inválido' }) });
    });

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = render(
      <ThemeProvider>
        <AssetDetailPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Ativo inválido/i)).toBeInTheDocument();
      expect(screen.getByText(/Erro ao carregar dados da sua carteira/i)).toBeInTheDocument();
    });
    unmount();

    // Second: valid USD quote with multiple active portfolios (-> CONSOLIDATED) and network rejections on refresh
    mockParamsValue = { ticker: 'NVDA' };
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/quotes/NVDA') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ticker: 'NVDA',
            name: 'Nvidia Corp',
            price: 120.0,
            change: 2.0,
            change_percent: 1.7,
            high: 121,
            low: 118,
            volume: 1000,
            currency: 'USD',
          }),
        });
      }
      if (url.endsWith('/custody')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            resolved_ticker: 'NVDA',
            asset_name: 'Nvidia Corp',
            asset_type: 'STOCK_US',
            currency: 'USD',
            consolidated: makePortfolioPos({ status: 'ACTIVE', currency: 'USD', base_currency: 'USD' }),
            portfolios: [
              makePortfolioPos({ portfolio_id: 'p1', portfolio_name: 'USA 1', is_default: false, status: 'ACTIVE', currency: 'USD' }),
              makePortfolioPos({ portfolio_id: 'p2', portfolio_name: 'USA 2', is_default: false, status: 'ACTIVE', currency: 'USD' }),
            ],
          }),
        });
      }
      if (url === '/quotes/USDBRL=X') {
        return Promise.reject(new Error('fx down'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    render(
      <ThemeProvider>
        <AssetDetailPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'NVDA' })).toBeInTheDocument();
    });

    // Open USD transaction modal -> exercises USDBRL=X catch fallback (5.25)
    fireEvent.click(screen.getByRole('button', { name: /\+ Lançar Operação/i }));
    await waitFor(() => {
      expect(screen.getByDisplayValue('5.25')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('✕'));

    // Trigger network rejections across all loaders on refresh
    (apiFetch as any).mockRejectedValue(new Error('network down'));
    fireEvent.click(screen.getByRole('button', { name: /🔄 Atualizar/i }));
    await waitFor(() => {
      expect(screen.getByText(/Falha ao recuperar custódia do ativo/i)).toBeInTheDocument();
    });
    consoleSpy.mockRestore();
  });

  it('covers remaining portfolio auto-selection branches and /portfolios submit fallback', async () => {
    mockSearchValue = '';

    const runScenario = async (custodyPayload: any, extraPortfoliosResp: any[] = []) => {
      (apiFetch as any).mockImplementation((url: string) => {
        if (url === '/quotes/PETR4.SA') {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              ticker: 'PETR4.SA',
              name: 'Petrobras PN',
              price: 40.0,
              change: 0.5,
              change_percent: 1.25,
              high: 40.5,
              low: 39.5,
              volume: 50000,
              currency: 'BRL',
            }),
          });
        }
        if (url.includes('/custody')) {
          return Promise.resolve({ ok: true, json: async () => custodyPayload });
        }
        if (url === '/portfolios') {
          return Promise.resolve({ ok: true, json: async () => extraPortfoliosResp });
        }
        return Promise.resolve({ ok: true, json: async () => [] });
      });

      const { unmount } = render(
        <ThemeProvider>
          <AssetDetailPage />
        </ThemeProvider>
      );
      await waitFor(() => {
        expect(screen.getByText('💼 Na Minha Carteira')).toBeInTheDocument();
      });
      return unmount;
    };

    // Single active (no default)
    let unmount = await runScenario({
      resolved_ticker: 'PETR4.SA',
      asset_name: 'Petrobras',
      asset_type: 'STOCK_BR',
      currency: 'BRL',
      consolidated: makePortfolioPos({ status: 'ACTIVE' }),
      portfolios: [makePortfolioPos({ portfolio_id: 'p-one', portfolio_name: 'Única', is_default: false, status: 'ACTIVE' })],
    });
    expect(screen.getByText('🟢 Em Carteira')).toBeInTheDocument();
    unmount();

    // History only (CLOSED, no default)
    unmount = await runScenario({
      resolved_ticker: 'PETR4.SA',
      asset_name: 'Petrobras',
      asset_type: 'STOCK_BR',
      currency: 'BRL',
      consolidated: makePortfolioPos({ status: 'CLOSED' }),
      portfolios: [makePortfolioPos({ portfolio_id: 'p-closed', portfolio_name: 'Antiga', is_default: false, status: 'CLOSED' })],
    });
    expect(screen.getByText('⚪ Posição Encerrada')).toBeInTheDocument();
    unmount();

    // Default NONE (no history anywhere)
    unmount = await runScenario({
      resolved_ticker: 'PETR4.SA',
      asset_name: 'Petrobras',
      asset_type: 'STOCK_BR',
      currency: 'BRL',
      consolidated: makePortfolioPos({ status: 'NONE' }),
      portfolios: [makePortfolioPos({ portfolio_id: 'p-def', portfolio_name: 'Padrão', is_default: true, status: 'NONE' })],
    });
    expect(screen.getByRole('button', { name: 'Padrão' })).toBeInTheDocument();
    unmount();

    // Non-default NONE
    unmount = await runScenario({
      resolved_ticker: 'PETR4.SA',
      asset_name: 'Petrobras',
      asset_type: 'STOCK_BR',
      currency: 'BRL',
      consolidated: makePortfolioPos({ status: 'NONE' }),
      portfolios: [makePortfolioPos({ portfolio_id: 'p-first', portfolio_name: 'Primeira', is_default: false, status: 'NONE' })],
    });
    expect(screen.getByRole('button', { name: 'Primeira' })).toBeInTheDocument();
    unmount();

    // Empty portfolios -> /portfolios fallback (both empty alert and non-empty submit)
    unmount = await runScenario(
      {
        resolved_ticker: 'PETR4.SA',
        asset_name: 'Petrobras',
        asset_type: 'STOCK_BR',
        currency: 'BRL',
        consolidated: makePortfolioPos({ status: 'NONE' }),
        portfolios: [],
      },
      []
    );
    fireEvent.click(screen.getByRole('button', { name: /\+ Lançar Operação/i }));
    fireEvent.submit(screen.getByText('Lançar').closest('form')!);
    await waitFor(() => {
      expect(window.alert).toHaveBeenCalledWith('Nenhuma carteira disponível para lançar a operação.');
    });

    // Now return a fallback portfolio and SPLIT tx -> tests /portfolios resolution & SPLIT noFee
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/portfolios') return Promise.resolve({ ok: true, json: async () => [{ id: 'p-fb', is_default: false }] });
      if (url.endsWith('/transactions')) return Promise.resolve({ ok: true, json: async () => ({ id: 'tx-fb' }) });
      if (url.endsWith('/custody')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            resolved_ticker: 'PETR4.SA',
            asset_name: 'Petrobras PN',
            asset_type: 'STOCK_BR',
            currency: 'BRL',
            portfolios: [],
            consolidated: makePortfolioPos({ status: 'NONE' }),
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });
    fireEvent.click(screen.getByRole('button', { name: /✂️ SPLIT/i }));
    fireEvent.change(screen.getByLabelText(/Fator/i), { target: { value: '2' } });
    fireEvent.submit(screen.getByText('Lançar').closest('form')!);
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/portfolios/p-fb/transactions', expect.objectContaining({ method: 'POST' }));
    });
    unmount();
  });

  it('covers default ACTIVE portfolio selection, BRL modal search selection and loader network rejections', async () => {
    mockSearchValue = '';
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/quotes/PETR4.SA') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ticker: 'PETR4.SA', name: 'Petrobras PN', price: 40.0, change: 0.5, change_percent: 1.25,
            high: 40.5, low: 39.5, volume: 50000, currency: 'BRL',
          }),
        });
      }
      if (url === '/quotes/PETR4.SA/fundamentals' || url === '/assets/PETR4.SA/dividends' || url === '/watchlists/wl-1') {
        return Promise.reject(new Error('net err'));
      }
      if (url === '/watchlists') {
        return Promise.resolve({
          ok: true,
          json: async () => [{ id: 'wl-1', name: 'Fav', user_id: 'u1', created_at: '2025-01-01', items: [] }],
        });
      }
      if (url.endsWith('/custody')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            resolved_ticker: 'PETR4.SA',
            asset_name: 'Petrobras PN',
            asset_type: 'STOCK_BR',
            currency: 'BRL',
            consolidated: makePortfolioPos(),
            portfolios: [
              makePortfolioPos({ portfolio_id: 'p-def-act', portfolio_name: 'Padrão Ativa', is_default: true, status: 'ACTIVE' }),
            ],
          }),
        });
      }
      if (url.startsWith('/assets/search')) {
        return Promise.resolve({
          ok: true,
          json: async () => [{ ticker: 'VALE3.SA', name: 'Vale ON', exchange: 'B3' }],
        });
      }
      if (url === '/quotes/VALE3.SA') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ticker: 'VALE3.SA', name: 'Vale ON', price: 62.0, currency: 'BRL' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    render(
      <ThemeProvider>
        <AssetDetailPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('🟢 Em Carteira')).toBeInTheDocument();
      expect(consoleSpy).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: /\+ Lançar Operação/i }));
    const modalSearch = screen.getByPlaceholderText(/Pesquise o ticker/i);
    fireEvent.change(modalSearch, { target: { value: 'VALE' } });
    const valeOption = await screen.findByText('Vale ON');
    fireEvent.click(valeOption);
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/quotes/VALE3.SA', { cache: 'no-store' });
    });
    consoleSpy.mockRestore();
  });

  it('blocks SELL submission when quantity exceeds portfolio custody balance', async () => {
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/quotes/PETR4.SA') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ticker: 'PETR4.SA',
            name: 'Petrobras PN',
            price: 40.0,
            change: 1.0,
            change_percent: 2.56,
            high: 40.5,
            low: 38.9,
            volume: 1000000,
            currency: 'BRL',
            suggested_asset_type: 'STOCK_BR',
          }),
        });
      }
      if (url.endsWith('/custody')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            resolved_ticker: 'PETR4.SA',
            asset_name: 'Petrobras PN',
            asset_type: 'STOCK_BR',
            currency: 'BRL',
            consolidated: makePortfolioPos({ portfolio_id: 'CONSOLIDATED', portfolio_name: 'Consolidado', is_default: false }),
            portfolios: [
              makePortfolioPos({
                portfolio_id: 'p1',
                portfolio_name: 'Principal',
                is_default: true,
                status: 'ACTIVE',
                quantity: 100,
                transactions: [
                  {
                    id: 'tx-buy-1',
                    portfolio_id: 'p1',
                    portfolio_name: 'Principal',
                    asset_id: 'a1',
                    ticker: 'PETR4.SA',
                    asset_type: 'STOCK_BR',
                    currency: 'BRL',
                    type: 'BUY',
                    quantity: 100,
                    unit_price: 30,
                    total_cost: 3000,
                    fee: 0,
                    exchange_rate: 1,
                    executed_at: '2025-01-10',
                    created_at: '2025-01-10',
                  },
                ],
              }),
            ],
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    render(
      <ThemeProvider>
        <AssetDetailPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'PETR4.SA' })).toBeInTheDocument();
      expect(screen.getByText('🟢 Em Carteira')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /\+ Lançar Operação/i }));
    fireEvent.click(screen.getByRole('button', { name: /VENDA/i }));
    fireEvent.change(screen.getByLabelText(/Quantidade/i), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText(/Preço Unitário/i), { target: { value: '40,00' } });
    fireEvent.submit(screen.getByText('Lançar').closest('form')!);

    expect(window.alert).toHaveBeenCalledWith('Saldo insuficiente. Você possui apenas 100 cotas.');
  });
});
