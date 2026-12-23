import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n';
import { ClaudeAccessTab } from './ClaudeAccessTab';
import { DialogProvider } from '../../../contexts/DialogContext';
import { ToastProvider } from '../../../contexts/ToastContext';
import { ApiTokensService } from '../../../services/api-tokens.service';

vi.mock('../../../services/api-tokens.service', () => ({
  ApiTokensService: { findAll: vi.fn(), create: vi.fn(), revoke: vi.fn() },
}));

const SECRET = 'valor-de-teste';
const item = (id: string, name: string, extra = {}) => ({
  id, name, scopes: ['read' as const], status: 'active' as const, lastUsedAt: null,
  expiresAt: '2027-03-20T12:00:00.000Z', createdAt: '2026-12-20T12:00:00.000Z', ...extra,
});

let client: QueryClient;
function renderTab(tokens: ReturnType<typeof item>[] = []) {
  vi.mocked(ApiTokensService.findAll).mockResolvedValue(tokens);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider><DialogProvider><ClaudeAccessTab /></DialogProvider></ToastProvider>
    </QueryClientProvider>,
  );
}

const openCreate = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Criar token' }));
  return within(screen.getByRole('dialog'));
};

describe('Configurações — Acesso do Claude', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('lista com situação e último uso, e só deixa revogar o ativo', async () => {
    renderTab([
      item('1', 'Notebook', { lastUsedAt: '2026-12-22T12:00:00.000Z' }),
      item('2', 'Antigo', { status: 'revoked' }),
    ]);
    expect(await screen.findByText(/Último uso em 22\/12\/2026/)).toBeTruthy();
    expect(screen.getByText('Ativo')).toBeTruthy();
    expect(screen.getByText('Revogado')).toBeTruthy();
    expect(screen.getByText(/Nunca usado/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Revogar' })).toHaveLength(1);
  });

  it('avisa antes, cria só com leitura, copia e não mostra o token de novo', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    vi.mocked(ApiTokensService.create).mockResolvedValue({ token: SECRET, apiToken: item('1', 'Notebook') });
    renderTab();
    await screen.findByText('Nenhum token criado');

    const dialog = openCreate();
    expect(dialog.getByRole('note').textContent).toContain('vai para a Anthropic');
    fireEvent.change(dialog.getByLabelText('Nome'), { target: { value: ' Notebook ' } });
    expect((dialog.getByLabelText('Validade') as HTMLSelectElement).value).toBe('90');
    fireEvent.click(dialog.getByRole('button', { name: 'Criar token' }));

    expect(((await screen.findByLabelText('Token')) as HTMLInputElement).value).toBe(SECRET);
    expect(ApiTokensService.create).toHaveBeenCalledWith({ name: 'Notebook', expiresInDays: 90, scopes: ['read'] });
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    expect(writeText).toHaveBeenCalledWith(SECRET);
    // Nada do token em cache ou armazenamento.
    const cached = [...client.getQueryCache().getAll(), ...client.getMutationCache().getAll()].map((q) => q.state.data);
    expect(JSON.stringify([cached, localStorage, sessionStorage])).not.toContain(SECRET);

    fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
    expect(openCreate().queryByDisplayValue(SECRET)).toBeNull();
  });

  it('mostra o erro de limite de tokens ativos', async () => {
    const message = 'Você já tem 10 tokens ativos. Revogue um para criar outro.';
    vi.mocked(ApiTokensService.create).mockRejectedValue(new Error(message));
    renderTab();
    const dialog = openCreate();
    fireEvent.change(dialog.getByLabelText('Nome'), { target: { value: 'Outro' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Criar token' }));
    expect((await dialog.findByRole('alert')).textContent).toBe(message);
    expect(dialog.queryByLabelText('Token')).toBeNull();
  });

  it('revoga só depois de confirmar', async () => {
    vi.mocked(ApiTokensService.revoke).mockResolvedValue(undefined);
    renderTab([item('1', 'Notebook')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Revogar' }));
    expect(ApiTokensService.revoke).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revogar' }));
    await waitFor(() => expect(vi.mocked(ApiTokensService.revoke).mock.lastCall?.[0]).toBe('1'));
  });
});
