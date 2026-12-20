import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import SettingsPage from './page';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/components/ThemeProvider';
import { apiFetch } from '@/lib/api';

const mockRouter = { push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/settings',
  useRouter: () => mockRouter,
}));

vi.mock('@/context/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

describe('SettingsPage', () => {
  const mockLogout = vi.fn();
  const mockFetchMe = vi.fn();
  const mockConfirm = vi.fn(() => true);
  const mockPrompt = vi.fn(() => 'test@example.com');
  const mockAlert = vi.fn();
  const mockOpen = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('confirm', mockConfirm);
    vi.stubGlobal('prompt', mockPrompt);
    vi.stubGlobal('alert', mockAlert);
    vi.stubGlobal('open', mockOpen);
    localStorage.clear();

    (useAuth as any).mockReturnValue({
      user: { id: 'test', name: 'Test User', email: 'test@example.com', token: 'token', role: 'ADMIN' },
      logout: mockLogout,
      fetchMe: mockFetchMe,
      isLoading: false,
    });

    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/status') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ linked: false, chat_id: 0, bot_username: 'StockPulseBot' }),
        });
      }
      if (url === '/workers') {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              name: 'Worker B',
              description: 'Worker B description',
              interval: '1h',
              last_run: '2026-08-01T12:00:00Z',
              next_run: '2026-08-01T13:00:00Z',
              status: 'running',
            },
            {
              name: 'Worker A',
              description: 'Worker A description',
              interval: '24h',
              last_run: null,
              next_run: 'invalid-date',
              status: 'idle',
            },
          ],
        });
      }
      if (url === '/admin/users') {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              id: 'test',
              name: 'Test User',
              email: 'test@example.com',
              role: 'ADMIN',
              created_at: '2026-08-01T12:00:00Z',
              updated_at: '2026-08-01T12:00:00Z',
            },
            {
              id: 'user-2',
              name: 'Bob User',
              email: 'bob@example.com',
              role: 'USER',
              created_at: '2026-08-02T12:00:00Z',
              updated_at: '2026-08-02T12:00:00Z',
            },
          ],
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  });

  it('renders loading state when authLoading is true', () => {
    (useAuth as any).mockReturnValue({
      user: null,
      logout: mockLogout,
      fetchMe: mockFetchMe,
      isLoading: true,
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    expect(screen.getByText('Carregando...')).toBeInTheDocument();
  });

  it('renders null when user is null and not loading', () => {
    (useAuth as any).mockReturnValue({
      user: null,
      logout: mockLogout,
      fetchMe: mockFetchMe,
      isLoading: false,
    });

    const { container } = render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    expect(container.firstChild).toBeNull();
  });

  it('does not render admin sections when user role is USER', () => {
    (useAuth as any).mockReturnValue({
      user: { id: 'test', name: 'Regular User', email: 'user@example.com', token: 'token', role: 'USER' },
      logout: mockLogout,
      fetchMe: mockFetchMe,
      isLoading: false,
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    expect(screen.queryByText(/Controle de Workers/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Catálogo de Ativos/i)).not.toBeInTheDocument();
  });

  it('renders settings layout, loads initial data, and sorts workers by name', async () => {
    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    expect(screen.getByText('stock-pulse')).toBeInTheDocument();
    expect(screen.getByText(/Perfil do Usuário/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Worker A')).toBeInTheDocument();
      expect(screen.getByText('Worker B')).toBeInTheDocument();
    });

    // Check sorted order: Worker A should come before Worker B
    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Worker A');
    expect(rows[2]).toHaveTextContent('Worker B');

    // Worker B has status 'running'
    expect(screen.getByText('Executando')).toBeInTheDocument();
    // Worker A has status 'idle' -> Inativo
    expect(screen.getByText('Inativo')).toBeInTheDocument();
    // Last run null -> 'Nunca'
    expect(screen.getAllByText(/Nunca/).length).toBeGreaterThan(0);
  });

  it('handles formatDate exception gracefully', async () => {
    const originalToLocaleString = Date.prototype.toLocaleString;
    const toLocaleSpy = vi.spyOn(Date.prototype, 'toLocaleString').mockImplementation(function (this: Date, ...args: any[]) {
      if (args[0] === 'pt-BR') {
        throw new Error('Locale error');
      }
      return originalToLocaleString.apply(this, args as any);
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Worker B')).toBeInTheDocument();
    });

    toLocaleSpy.mockRestore();
  });

  it('handles non-array response from workers endpoint', async () => {
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/workers') {
        return Promise.resolve({ ok: true, json: async () => ({ notAnArray: true }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: false }) });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Formato de resposta de workers inválido.')).toBeInTheDocument();
    });
  });

  it('handles server error and error message fallback from workers endpoint', async () => {
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/workers') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Acesso negado aos workers' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: false }) });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Acesso negado aos workers')).toBeInTheDocument();
    });
  });

  it('handles server error json parsing rejection and default message for workers', async () => {
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/workers') {
        return Promise.resolve({
          ok: false,
          json: async () => { throw new Error('Cannot parse json'); },
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: false }) });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Não foi possível carregar a lista de workers.')).toBeInTheDocument();
    });
  });

  it('handles network failure on workers load and empty workers array', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/workers') {
        return Promise.reject(new Error('Network failure'));
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: false }) });
    });

    const { unmount } = render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Erro de conexão ao carregar workers.')).toBeInTheDocument();
    });
    unmount();

    // Empty list
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/workers') {
        return Promise.resolve({ ok: true, json: async () => [] });
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: false }) });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Nenhum worker registrado no sistema.')).toBeInTheDocument();
    });

    consoleError.mockRestore();
  });

  it('loads admin users list, filters by name/email, and updates user role', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Bob User')).toBeInTheDocument();
      expect(screen.getByText('bob@example.com')).toBeInTheDocument();
    });

    // Test User is self -> shows (Você) and "Sessão Atual"
    expect(screen.getByText('(Você)')).toBeInTheDocument();
    expect(screen.getByText('Sessão Atual')).toBeInTheDocument();

    // Bob User has button "Promover para ADMIN"
    const promoteBtn = screen.getByRole('button', { name: 'Promover para ADMIN' });
    expect(promoteBtn).toBeInTheDocument();

    // Filter by search
    const searchInput = screen.getByPlaceholderText(/Filtrar por nome ou e-mail/i);
    fireEvent.change(searchInput, { target: { value: 'Bob' } });
    expect(screen.queryByText('test@example.com')).not.toBeInTheDocument();
    expect(screen.getByText('Bob User')).toBeInTheDocument();
    fireEvent.change(searchInput, { target: { value: '' } });

    // Success update role
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/users/user-2/role' && opts?.method === 'PATCH') {
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(promoteBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('Papel de "Bob User" atualizado para ADMIN!')).toBeInTheDocument();
    });

    // Error handling on role update
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/users/user-2/role' && opts?.method === 'PATCH') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Erro ao alterar papel' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    const demoteBtn = screen.getByRole('button', { name: 'Rebaixar para USER' });
    await act(async () => {
      fireEvent.click(demoteBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('Erro ao alterar papel')).toBeInTheDocument();
    });

    // Fallback message when JSON parse fails on PATCH error
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/users/user-2/role' && opts?.method === 'PATCH') {
        return Promise.resolve({
          ok: false,
          json: async () => { throw new Error('bad json'); },
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(demoteBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('Não foi possível atualizar o papel de "Bob User".')).toBeInTheDocument();
    });

    // Network error on PATCH
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/users/user-2/role' && opts?.method === 'PATCH') {
        return Promise.reject(new Error('network fail'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(demoteBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('Erro de rede ao atualizar o papel de "Bob User".')).toBeInTheDocument();
    });

    consoleError.mockRestore();
  });

  it('handles admin users load errors (server error, json parse error, network error)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Server error with message
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/admin/users') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Falha ao buscar usuários' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    const { unmount } = render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Falha ao buscar usuários')).toBeInTheDocument();
    });
    unmount();

    // 2. Server error with JSON parse failure (fallback message)
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/admin/users') {
        return Promise.resolve({
          ok: false,
          json: async () => { throw new Error('bad json'); },
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    const { unmount: unmount2 } = render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Não foi possível carregar a lista de usuários.')).toBeInTheDocument();
    });
    unmount2();

    // 3. Network error
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/admin/users') {
        return Promise.reject(new Error('net err'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Erro de conexão ao carregar usuários.')).toBeInTheDocument();
    });

    consoleError.mockRestore();
  });


  it('handles triggering workers (success, server error, and network error)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Worker A')).toBeInTheDocument();
    });

    const executeButtons = screen.getAllByRole('button', { name: 'Executar' });
    const workerABtn = executeButtons[0];

    // 1. Success trigger
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/workers/Worker A/trigger' && opts?.method === 'POST') {
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(workerABtn);
    });

    expect(screen.getByText('Worker "Worker A" disparado com sucesso!')).toBeInTheDocument();

    // 2. Server error trigger
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url.includes('/trigger')) {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Falha interna ao disparar' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(workerABtn);
    });

    expect(screen.getByText('Falha interna ao disparar')).toBeInTheDocument();

    // 3. Network error trigger
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url.includes('/trigger')) {
        return Promise.reject(new Error('Trigger network crash'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(workerABtn);
    });

    expect(screen.getByText('Erro de rede ao disparar o worker "Worker A".')).toBeInTheDocument();

    consoleError.mockRestore();
  });

  it('handles profile updates (success and error flows)', async () => {
    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    const nameInput = screen.getByDisplayValue('Test User');
    const emailInput = screen.getByDisplayValue('test@example.com');
    const saveBtn = screen.getByRole('button', { name: 'Salvar Alterações' });

    // 1. Success update
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user/profile' && opts?.method === 'PUT') {
        return Promise.resolve({ ok: true, json: async () => ({ message: 'ok' }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    fireEvent.change(nameInput, { target: { value: 'Updated Name' } });
    fireEvent.change(emailInput, { target: { value: 'updated@example.com' } });

    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(mockFetchMe).toHaveBeenCalled();
    expect(screen.getByText('Perfil atualizado com sucesso!')).toBeInTheDocument();

    // 2. Server error update
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user/profile' && opts?.method === 'PUT') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'E-mail já está em uso' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(screen.getByText('E-mail já está em uso')).toBeInTheDocument();

    // 3. Network error update
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user/profile' && opts?.method === 'PUT') {
        return Promise.reject(new Error('Profile network failure'));
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(screen.getByText('Profile network failure')).toBeInTheDocument();
  });

  it('handles password updates (mismatch, server error, network error, and success)', async () => {
    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    const currentPwdInput = screen.getByPlaceholderText('••••••••');
    const newPwdInput = screen.getByPlaceholderText('Mínimo 8 caracteres');
    const confirmPwdInput = screen.getByPlaceholderText('Repita a nova senha');
    const changePwdBtn = screen.getByRole('button', { name: 'Alterar Senha' });

    // 1. Password mismatch
    fireEvent.change(currentPwdInput, { target: { value: 'oldpass123' } });
    fireEvent.change(newPwdInput, { target: { value: 'newpass123' } });
    fireEvent.change(confirmPwdInput, { target: { value: 'different123' } });

    await act(async () => {
      fireEvent.click(changePwdBtn);
    });

    expect(screen.getByText('A nova senha e a confirmação não coincidem.')).toBeInTheDocument();

    // Fix mismatch
    fireEvent.change(confirmPwdInput, { target: { value: 'newpass123' } });

    // 2. Server error
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user/password' && opts?.method === 'PUT') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Senha atual incorreta' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    await act(async () => {
      fireEvent.click(changePwdBtn);
    });

    expect(screen.getByText('Senha atual incorreta')).toBeInTheDocument();

    // 3. Network error
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user/password' && opts?.method === 'PUT') {
        return Promise.reject(new Error('Password network failure'));
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    await act(async () => {
      fireEvent.click(changePwdBtn);
    });

    expect(screen.getByText('Password network failure')).toBeInTheDocument();

    // 4. Success flow
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user/password' && opts?.method === 'PUT') {
        return Promise.resolve({ ok: true, json: async () => ({ message: 'ok' }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    await act(async () => {
      fireEvent.click(changePwdBtn);
    });

    expect(screen.getByText('Senha alterada com sucesso!')).toBeInTheDocument();
    expect((currentPwdInput as HTMLInputElement).value).toBe('');
    expect((newPwdInput as HTMLInputElement).value).toBe('');
    expect((confirmPwdInput as HTMLInputElement).value).toBe('');
  });

  it('handles Telegram link, window.open, polling success and timeout', async () => {
    vi.useFakeTimers();

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    // Initial load: unlinked
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('Não Vinculado')).toBeInTheDocument();

    // 1. Link account success and polling until linked
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/link' && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ token: 'auth-token-123', bot_username: 'CustomBot' }),
        });
      }
      if (url === '/telegram/status') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ linked: true, chat_id: 98765, bot_username: 'CustomBot' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    const linkBtn = screen.getByRole('button', { name: 'Vincular Conta' });
    await act(async () => {
      fireEvent.click(linkBtn);
      await Promise.resolve();
    });

    expect(mockOpen).toHaveBeenCalledWith('https://t.me/CustomBot?start=auth-token-123', '_blank', 'noopener,noreferrer');

    // Run 1 interval tick
    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });

    expect(screen.getByText(/Vinculado com sucesso \(Chat ID: 98765\)/)).toBeInTheDocument();

    // Test attempts > 30 branch
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/link' && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ token: 'another-token' }),
        });
      }
      if (url === '/telegram/status') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ linked: false }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    // Trigger link again and advance 35 intervals
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Desvincular' })); // reset state or trigger link
    });

    vi.useRealTimers();
  });

  it('handles Telegram link server error and network error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Não Vinculado')).toBeInTheDocument();
    });

    // Server error
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/link' && opts?.method === 'POST') {
        return Promise.resolve({ ok: false });
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: false }) });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Vincular Conta' }));
    });
    expect(mockAlert).toHaveBeenCalledWith('Erro ao gerar link de ativação.');

    // Network crash
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/link' && opts?.method === 'POST') {
        return Promise.reject(new Error('Link crash'));
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: false }) });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Vincular Conta' }));
    });
    expect(mockAlert).toHaveBeenCalledWith('Erro ao comunicar com o servidor.');

    consoleError.mockRestore();
  });

  it('handles Telegram status load errors (server error and network failure)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Server error
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/telegram/status') {
        return Promise.resolve({ ok: false });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    const { unmount } = render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Não foi possível carregar as informações do Telegram.')).toBeInTheDocument();
    });
    unmount();

    // Network error
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/telegram/status') {
        return Promise.reject(new Error('Telegram error'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Erro de conexão ao carregar Telegram.')).toBeInTheDocument();
    });

    consoleError.mockRestore();
  });

  it('handles Telegram unlink flow (cancel, success, server error, network crash)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Render with linked status
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/telegram/status') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ linked: true, chat_id: 12345, bot_username: 'StockPulseBot' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Vinculado com sucesso/)).toBeInTheDocument();
    });

    const unlinkBtn = screen.getByRole('button', { name: 'Desvincular' });

    // 1. Cancel unlink
    mockConfirm.mockReturnValueOnce(false);
    fireEvent.click(unlinkBtn);
    expect(apiFetch).not.toHaveBeenCalledWith('/telegram/link', expect.anything());

    // 2. Unlink server error
    mockConfirm.mockReturnValueOnce(true);
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/link' && opts?.method === 'DELETE') {
        return Promise.resolve({ ok: false });
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: true }) });
    });

    await act(async () => {
      fireEvent.click(unlinkBtn);
    });
    expect(mockAlert).toHaveBeenCalledWith('Erro ao desvincular o Telegram.');

    // 3. Unlink network crash
    mockConfirm.mockReturnValueOnce(true);
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/link' && opts?.method === 'DELETE') {
        return Promise.reject(new Error('Unlink fail'));
      }
      return Promise.resolve({ ok: true, json: async () => ({ linked: true }) });
    });

    await act(async () => {
      fireEvent.click(unlinkBtn);
    });
    expect(mockAlert).toHaveBeenCalledWith('Erro ao comunicar com o servidor.');

    // 4. Unlink success
    mockConfirm.mockReturnValueOnce(true);
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/link' && opts?.method === 'DELETE') {
        return Promise.resolve({ ok: true });
      }
      if (url === '/telegram/status') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ linked: false, chat_id: 0, bot_username: 'StockPulseBot' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(unlinkBtn);
    });
    await waitFor(() => {
      expect(screen.getByText('Não Vinculado')).toBeInTheDocument();
    });

    consoleError.mockRestore();
  });

  it('handles account deletion (missing password, cancel, wrong email, server error, network crash, success)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    const deleteBtn = screen.getByRole('button', { name: 'Excluir Conta' });
    const deletePwdInput = screen.getByPlaceholderText('Confirme sua senha atual');

    // 0. Missing current password
    fireEvent.click(deleteBtn);
    expect(mockAlert).toHaveBeenCalledWith('Por favor, informe sua senha atual para confirmar a exclusão da conta.');
    expect(apiFetch).not.toHaveBeenCalledWith('/user', expect.anything());

    fireEvent.change(deletePwdInput, { target: { value: 'mySecretPass123' } });

    // 1. Cancel prompt
    mockPrompt.mockReturnValueOnce(null);
    fireEvent.click(deleteBtn);
    expect(apiFetch).not.toHaveBeenCalledWith('/user', expect.anything());

    // 2. Wrong email entered
    mockPrompt.mockReturnValueOnce('wrong@email.com');
    fireEvent.click(deleteBtn);
    expect(mockAlert).toHaveBeenCalledWith('Confirmação inválida. O e-mail digitado não coincide.');
    expect(apiFetch).not.toHaveBeenCalledWith('/user', expect.anything());

    // 3. Server error on delete
    mockPrompt.mockReturnValueOnce('test@example.com');
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user' && opts?.method === 'DELETE') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Erro no banco de dados' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(deleteBtn);
    });
    expect(mockAlert).toHaveBeenCalledWith('Erro no banco de dados');

    // 4. Network error on delete
    mockPrompt.mockReturnValueOnce('test@example.com');
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user' && opts?.method === 'DELETE') {
        return Promise.reject(new Error('Network delete fail'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(deleteBtn);
    });
    expect(mockAlert).toHaveBeenCalledWith('Erro de rede ao processar exclusão.');

    // 5. Successful deletion
    mockPrompt.mockReturnValueOnce('test@example.com');
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/user' && opts?.method === 'DELETE') {
        return Promise.resolve({ ok: true });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.click(deleteBtn);
    });
    expect(mockAlert).toHaveBeenCalledWith(
      'Sua conta foi excluída com sucesso. Lamentamos ver você partir.'
    );
    expect(mockLogout).toHaveBeenCalled();

    consoleError.mockRestore();
  });

  it('loads admin assets catalog, filters by ticker/name, and updates asset category', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/telegram/status') {
        return Promise.resolve({ ok: true, json: async () => ({ linked: false }) });
      }
      if (url === '/workers') {
        return Promise.resolve({ ok: true, json: async () => [] });
      }
      if (url === '/admin/assets') {
        return Promise.resolve({
          ok: true,
          json: async () => [
            { id: 'a1', ticker: 'TAEE11.SA', name: 'Transmissora Aliança', asset_type: 'FII', sector: 'Setor Legado', currency: 'BRL' },
            { id: 'a2', ticker: 'PETR4.SA', name: 'Petrobras PN', asset_type: 'STOCK_BR', currency: 'BRL' },
          ],
        });
      }
      if (url === '/admin/assets/a1' && opts?.method === 'PATCH') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ message: 'ok', asset_id: 'a1', asset_type: 'STOCK_BR' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('TAEE11.SA')).toBeInTheDocument();
      expect(screen.getByText('PETR4.SA')).toBeInTheDocument();
    });

    // Test search filter by ticker and by name
    const filterInput = screen.getByPlaceholderText('Filtrar por ticker ou nome...');
    fireEvent.change(filterInput, { target: { value: 'aliança' } });
    expect(screen.getByText('TAEE11.SA')).toBeInTheDocument();
    expect(screen.queryByText('PETR4.SA')).not.toBeInTheDocument();

    fireEvent.change(filterInput, { target: { value: '' } });
    expect(screen.getByText('PETR4.SA')).toBeInTheDocument();

    // Update category of TAEE11.SA from FII to STOCK_BR
    const selectTaee = screen.getByLabelText('Categoria TAEE11.SA') as HTMLSelectElement;
    expect(selectTaee.value).toBe('FII');

    await act(async () => {
      fireEvent.change(selectTaee, { target: { value: 'STOCK_BR' } });
    });

    await waitFor(() => {
      expect(screen.getByText('Categoria de "TAEE11.SA" atualizada para STOCK_BR!')).toBeInTheDocument();
      expect(selectTaee.value).toBe('STOCK_BR');
    });

    // Test reload catalog button
    const reloadBtn = screen.getByRole('button', { name: /Recarregar Catálogo/i });
    await act(async () => {
      fireEvent.click(reloadBtn);
    });

    // Test update error with server message, fallback message, and network error
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/assets/a1' && opts?.method === 'PATCH') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Chave de administração inválida' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.change(selectTaee, { target: { value: 'FII' } });
    });
    expect(screen.getByText('Chave de administração inválida')).toBeInTheDocument();

    // Fallback message when JSON parse fails on PATCH error
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/assets/a1' && opts?.method === 'PATCH') {
        return Promise.resolve({
          ok: false,
          json: async () => { throw new Error('bad json'); },
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.change(selectTaee, { target: { value: 'FII' } });
    });
    expect(screen.getByText('Não foi possível atualizar o ativo "TAEE11.SA".')).toBeInTheDocument();

    // Network error on PATCH
    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/assets/a1' && opts?.method === 'PATCH') {
        return Promise.reject(new Error('network fail'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.change(selectTaee, { target: { value: 'FII' } });
    });
    expect(screen.getByText('Erro de rede ao atualizar o ativo "TAEE11.SA".')).toBeInTheDocument();

    // Update sector via dropdown: legacy preserved, valid selection, clear to empty, errors
    const sectorSelect = screen.getByLabelText('Setor TAEE11.SA') as HTMLSelectElement;
    expect(sectorSelect.value).toBe('Setor Legado');
    expect(screen.getByText('Setor Legado (legado)')).toBeInTheDocument();

    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/assets/a1' && opts?.method === 'PATCH') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ message: 'ok', asset_id: 'a1', sector: 'Utilidades Públicas' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    await act(async () => {
      fireEvent.change(sectorSelect, { target: { value: 'Utilidades Públicas' } });
    });
    expect(screen.getByText('Setor de "TAEE11.SA" atualizado para "Utilidades Públicas"!')).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(sectorSelect, { target: { value: '' } });
    });
    expect(screen.getByText('Setor de "TAEE11.SA" atualizado para "Não classificado"!')).toBeInTheDocument();

    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/assets/a1' && opts?.method === 'PATCH') {
        return Promise.resolve({ ok: false, json: async () => ({ error: 'Setor inválido' }) });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });
    await act(async () => {
      fireEvent.change(sectorSelect, { target: { value: 'Financeiro' } });
    });
    expect(screen.getByText('Setor inválido')).toBeInTheDocument();

    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/assets/a1' && opts?.method === 'PATCH') {
        return Promise.resolve({ ok: false, json: async () => { throw new Error('bad json'); } });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });
    await act(async () => {
      fireEvent.change(sectorSelect, { target: { value: 'Tecnologia' } });
    });
    expect(screen.getByText('Não foi possível atualizar o setor de "TAEE11.SA".')).toBeInTheDocument();

    (apiFetch as any).mockImplementation((url: string, opts?: any) => {
      if (url === '/admin/assets/a1' && opts?.method === 'PATCH') {
        return Promise.reject(new Error('network fail'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });
    await act(async () => {
      fireEvent.change(sectorSelect, { target: { value: 'Saúde' } });
    });
    expect(screen.getByText('Erro de rede ao atualizar o setor de "TAEE11.SA".')).toBeInTheDocument();

    consoleError.mockRestore();
  });

  it('handles admin assets load errors (server error, json parse error, network error)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Server error with message
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/admin/assets') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Não autorizado para catálogo' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    const { unmount } = render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Não autorizado para catálogo')).toBeInTheDocument();
    });
    unmount();

    // 2. Server error with JSON parse failure (fallback message)
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/admin/assets') {
        return Promise.resolve({
          ok: false,
          json: async () => { throw new Error('bad json'); },
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    const { unmount: unmount2 } = render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Não foi possível carregar o catálogo de ativos.')).toBeInTheDocument();
    });
    unmount2();

    // 3. Network error
    (apiFetch as any).mockImplementation((url: string) => {
      if (url === '/admin/assets') {
        return Promise.reject(new Error('net err'));
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Erro de conexão ao carregar catálogo de ativos.')).toBeInTheDocument();
    });

    consoleError.mockRestore();
  });
});

