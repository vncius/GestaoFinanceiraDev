import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import Settings from './Settings';
import { DialogProvider } from '../../contexts/DialogContext';
import { ToastProvider } from '../../contexts/ToastContext';
import { AccountsService } from '../../services/accounts.service';

vi.mock('../../services/accounts.service', () => ({
  AccountsService: {
    findAll: vi.fn(), create: vi.fn(), update: vi.fn(), findInactive: vi.fn(), getClosing: vi.fn(), close: vi.fn(), reopen: vi.fn(), getReset: vi.fn(), reset: vi.fn(),
  },
}));
const nav = vi.hoisted(() => ({ setAccountId: vi.fn(), setViewAll: vi.fn(), setMonthYear: vi.fn() }));
vi.mock('../../contexts/AccountContext', () => ({ useAccount: () => nav }));
vi.mock('../../contexts/MonthContext', () => ({ useMonth: () => nav }));
vi.mock('../../services/account-types.service', () => ({ AccountTypesService: { findAll: vi.fn().mockResolvedValue([]) } }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('../../contexts/LanguageContext', () => ({ useLanguage: () => ({ language: 'pt' }) }));

const account = (id: string, name: string, extra = {}) =>
  ({ id, name, accountTypeId: null, initialBalance: 0, active: true, autoReserveEnabled: false, ...extra }) as never;

const Url = () => { const l = useLocation(); return <output data-testid="url">{l.pathname + l.search}</output>; };
const url = () => screen.getByTestId('url').textContent;

function renderAccounts(accounts: never[], inactive: never[] = []) {
  vi.mocked(AccountsService.findAll).mockResolvedValue(accounts);
  vi.mocked(AccountsService.findInactive).mockResolvedValue(inactive);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><DialogProvider><MemoryRouter initialEntries={['/settings?tab=accounts']}><Settings /><Url /></MemoryRouter></DialogProvider></ToastProvider>
    </QueryClientProvider>,
  );
}

const saved = () => vi.mocked(AccountsService.update).mock.lastCall;

describe('Configurações — reserva', () => {
  beforeEach(() => {
    vi.mocked(AccountsService.update).mockReset().mockResolvedValue({} as never);
  });

  it('marca como reserva e escolhe onde está guardada, só entre contas comuns', async () => {
    renderAccounts([account('pj', 'Empresa'), account('apos', 'Aposentadoria'), account('v', 'Viagem', { isReserve: true })]);
    fireEvent.click(await screen.findByText('Aposentadoria'));
    fireEvent.click(screen.getByLabelText(/É uma reserva/));
    const heldIn = screen.getByLabelText('Guardada em') as HTMLSelectElement;
    expect(within(heldIn).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Fora das contas do app (outro banco, investimento)', 'Empresa',
    ]);
    fireEvent.change(heldIn, { target: { value: 'pj' } });
    fireEvent.click(screen.getByText('Salvar'));
    await waitFor(() => expect(saved()).toEqual(['apos', expect.objectContaining({ isReserve: true, heldInAccountId: 'pj' })]));
  });

  it('desmarcar limpa o "guardada em"', async () => {
    renderAccounts([account('pj', 'Empresa'), account('v', 'Viagem', { isReserve: true, heldInAccountId: 'pj' })]);
    expect(await screen.findByText('Guardada em Empresa')).toBeTruthy();
    fireEvent.click(screen.getByText('Viagem'));
    fireEvent.click(screen.getByLabelText(/É uma reserva/));
    fireEvent.click(screen.getByText('Salvar'));
    await waitFor(() => expect(saved()).toEqual(['v', expect.objectContaining({ isReserve: false, heldInAccountId: null })]));
  });

  it('com uma conta só, não oferece a marca', async () => {
    renderAccounts([account('pj', 'Empresa')]);
    fireEvent.click(await screen.findByText('Empresa'));
    expect(screen.queryByLabelText(/É uma reserva/)).toBeNull();
  });
});

describe('Configurações — encerrar conta', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  const blockers = (...list: object[]) =>
    vi.mocked(AccountsService.getClosing).mockResolvedValue({ accountId: 'pj', blockers: list } as never);
  const openClosing = async (name = 'Empresa') => {
    fireEvent.click(await screen.findByText(name));
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Encerrar conta'));
    return screen.findByRole('dialog', { name: `Encerrar ${name}` });
  };
  const confirmButton = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Encerrar conta' }) as HTMLButtonElement;

  it('mostra cada impedimento com quantidade e onde resolver, e não deixa encerrar', async () => {
    blockers(
      { kind: 'PENDING_ENTRIES', count: 2, month: 3, year: 2027 },
      { kind: 'PAYS_CARDS', count: 1, items: [{ id: 'c', name: 'Nubank' }] },
      { kind: 'BALANCE', count: 1, amount: 12345 },
    );
    renderAccounts([account('pj', 'Empresa'), account('p', 'Pessoal')]);
    const dialog = await openClosing();
    expect(await within(dialog).findByText('2 lançamentos pendentes')).toBeTruthy();
    expect(within(dialog).getByText('a partir de Março 2027')).toBeTruthy();
    expect(within(dialog).getByText('1 cartão pago por esta conta')).toBeTruthy();
    expect(within(dialog).getByText('Nubank')).toBeTruthy();
    expect(within(dialog).getByText(/Saldo de R\$\s?123,45/)).toBeTruthy();
    expect(confirmButton(dialog).disabled).toBe(true);

    fireEvent.click(within(dialog).getAllByText('Ver em Movimentações')[0]);
    expect(nav.setMonthYear).toHaveBeenCalledWith(3, 2027);
    expect(nav.setAccountId).toHaveBeenCalledWith('pj');
    expect(nav.setViewAll).toHaveBeenCalledWith(false);
    expect(url()).toBe('/cash-flow');
  });

  it('imposto pago por outra conta abre a conta que vai pagar; reserva abre a visão dela', async () => {
    blockers({ kind: 'PENDING_TAXES', count: 1, month: 4, year: 2027, accountId: 'p' });
    renderAccounts([account('pj', 'Empresa'), account('p', 'Pessoal')]);
    fireEvent.click(await within(await openClosing()).findByText('Ver em Movimentações'));
    expect(nav.setAccountId).toHaveBeenCalledWith('p');
  });

  it('reserva guardada na conta: abre a edição da reserva', async () => {
    blockers({ kind: 'HOLDS_RESERVES', count: 1, items: [{ id: 'v', name: 'Viagem' }] });
    renderAccounts([account('pj', 'Empresa'), account('v', 'Viagem', { isReserve: true, heldInAccountId: 'pj' })]);
    fireEvent.click(await within(await openClosing()).findByText('Editar a reserva'));
    expect((screen.getByLabelText('Guardada em') as HTMLSelectElement).value).toBe('pj');
  });

  it('sem impedimento, encerra', async () => {
    blockers();
    vi.mocked(AccountsService.close).mockResolvedValue(account('pj', 'Empresa'));
    renderAccounts([account('pj', 'Empresa'), account('p', 'Pessoal')]);
    const dialog = await openClosing();
    await within(dialog).findByText('Está tudo resolvido.');
    fireEvent.click(confirmButton(dialog));
    await waitFor(() => expect(vi.mocked(AccountsService.close).mock.lastCall?.[0]).toBe('pj'));
    expect(await screen.findByText('Conta Empresa encerrada.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('recusa do servidor: a lista é conferida de novo e mostra o que apareceu', async () => {
    blockers();
    vi.mocked(AccountsService.close).mockRejectedValue(new Error('recusado'));
    renderAccounts([account('pj', 'Empresa'), account('p', 'Pessoal')]);
    const dialog = await openClosing();
    await within(dialog).findByText('Está tudo resolvido.');
    blockers({ kind: 'PENDING_TRANSFERS', count: 1, month: 3, year: 2027 });
    fireEvent.click(confirmButton(dialog));
    expect(await within(dialog).findByText('1 transferência pendente')).toBeTruthy();
    expect(confirmButton(dialog).disabled).toBe(true);
  });

  it('se a conferência falha, não libera o botão', async () => {
    vi.mocked(AccountsService.getClosing).mockRejectedValue(new Error('x'));
    renderAccounts([account('pj', 'Empresa')]);
    const dialog = await openClosing();
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(confirmButton(dialog).disabled).toBe(true);
  });

  it('separa encerradas de desativadas; abre as movimentações no último mês e reabre', async () => {
    vi.mocked(AccountsService.reopen).mockResolvedValue(account('y', 'Antiga'));
    renderAccounts([account('p', 'Pessoal')], [
      account('pj', 'Empresa', { active: false, closedAt: '2027-02-28T15:00:00.000Z', lastMovementMonth: '2027-02' }),
      account('y', 'Antiga', { active: false, lastMovementMonth: null }),
    ]);
    const closed = await screen.findByRole('region', { name: 'Contas encerradas' });
    const old = screen.getByRole('region', { name: 'Contas desativadas' });
    expect(within(closed).getByText('Encerrada em 28/02/2027')).toBeTruthy();
    expect(within(closed).queryByText('Antiga')).toBeNull();
    expect(within(old).getByText('Antiga')).toBeTruthy();

    fireEvent.click(within(old).getByText('Reabrir conta'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(vi.mocked(AccountsService.reopen).mock.lastCall?.[0]).toBe('y'));

    fireEvent.click(within(closed).getByText('Ver movimentações'));
    expect(nav.setMonthYear).toHaveBeenCalledWith(2, 2027);
    expect(url()).toBe('/cash-flow?closed=pj');
  });
});

describe('Configurações — resetar conta', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  const openReset = async (...blockers: object[]) => {
    vi.mocked(AccountsService.getReset).mockResolvedValue({ accountId: 'pj', blockers } as never);
    renderAccounts([account('pj', 'Empresa'), account('p', 'Pessoal')]);
    fireEvent.click(await screen.findByText('Empresa'));
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Resetar conta'));
    return screen.findByRole('dialog', { name: 'Resetar Empresa' });
  };
  const button = (d: HTMLElement) => within(d).getByRole('button', { name: 'Resetar conta' }) as HTMLButtonElement;

  it('só reseta depois de digitar a palavra', async () => {
    vi.mocked(AccountsService.reset).mockResolvedValue(account('pj', 'Empresa'));
    const dialog = await openReset();
    const input = await within(dialog).findByPlaceholderText('RESETAR');
    expect(button(dialog).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'resetar' } });
    fireEvent.click(button(dialog));
    await waitFor(() => expect(vi.mocked(AccountsService.reset).mock.lastCall?.[0]).toBe('pj'));
    expect(await screen.findByText('Conta Empresa resetada e desativada.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('com impedimento, mostra onde resolver e não pede a palavra', async () => {
    const dialog = await openReset({ kind: 'PAYS_CARDS', count: 1, items: [{ id: 'c', name: 'Nubank' }] });
    expect(await within(dialog).findByText('1 cartão pago por esta conta')).toBeTruthy();
    expect(within(dialog).queryByPlaceholderText('RESETAR')).toBeNull();
    expect(button(dialog).disabled).toBe(true);
    fireEvent.click(within(dialog).getByText('Abrir Cartões'));
    expect(url()).toBe('/settings?tab=cards');
    expect(screen.queryByRole('dialog', { name: 'Resetar Empresa' })).toBeNull();
  });
});
