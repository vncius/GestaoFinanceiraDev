import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import CashFlow from './CashFlow';
import { CashFlowService } from '../../services/cash-flow.service';
import { AccountsService } from '../../services/accounts.service';
import { DialogProvider } from '../../contexts/DialogContext';
import { useAccount } from '../../contexts/AccountContext';
import { CashFlowSummary } from '../../types';

vi.mock('../../services/cash-flow.service', () => ({ CashFlowService: { get: vi.fn() } }));
vi.mock('../../services/categories.service', () => ({ CategoriesService: { findAll: async () => [] } }));
vi.mock('../../services/credit-cards.service', () => ({
  CreditCardsService: { findAll: async () => [], getMonthItems: async () => [] },
}));
vi.mock('../../services/accounts.service', () => ({
  AccountsService: { findAll: vi.fn(), getReserveHistory: vi.fn(), previewBalanceUpdate: vi.fn() },
}));
vi.mock('../../contexts/AccountContext', () => ({ useAccount: vi.fn() }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { tenantId: 't' } }) }));
vi.mock('../../contexts/MonthContext', () => ({ useMonth: () => ({ month: 3, year: 2027 }) }));
vi.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showError: vi.fn() }) }));
vi.mock('../Backup/Backup', () => ({ StatementImportSection: () => null }));

const main = { id: 'a', name: 'Principal', active: true };
const reserve = { id: 'r', name: 'Marketplace', active: true, isReserve: true };
const closed = { ...reserve, id: 'x', name: 'Antiga', active: false, closedAt: '2027-03-28T15:00:00.000Z' };
const adjustment = (id: string, accountId: string, amount: number, reason: string | null) => ({
  id, accountId, amount, date: '2027-03-31T12:00:00.000Z', reason,
});
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\u00a0/g, ' ') ?? '';

function open(url: string, adjustments = [adjustment('u1', 'r', -5000, 'Taxa'), adjustment('u2', 'r', 0, null)]) {
  vi.mocked(CashFlowService.get).mockResolvedValue({
    month: 3, year: 2027, entries: [], payments: [], extraExpenses: [], creditCards: [], transfers: [], adjustments,
    summary: {} as CashFlowSummary,
  });
  vi.mocked(AccountsService.findAll).mockResolvedValue([main, reserve] as never);
  vi.mocked(AccountsService.getReserveHistory).mockResolvedValue({
    accountId: 'r', currentBalance: 95000, months: [],
    updates: [{ id: 'u1', date: '2027-03-31', previousBalance: 100000, balance: 95000, difference: -5000, reason: 'Taxa' }],
  });
  vi.mocked(AccountsService.previewBalanceUpdate).mockResolvedValue({ previousBalance: 100000, laterMovements: 0 });
  vi.mocked(useAccount).mockReturnValue({
    accountId: 'a', scopeAccountId: null, accounts: [main, reserve], inactiveAccounts: [closed],
  } as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DialogProvider><MemoryRouter initialEntries={[url]}><CashFlow /></MemoryRouter></DialogProvider>
    </QueryClientProvider>,
  );
}

describe('Movimentações — atualização de saldo', () => {
  beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });

  it('aparece em "Já aconteceu", com sinal e motivo, sem marcar como pago', async () => {
    open('/cash-flow?reserve=r');
    const first = (await screen.findByText('Taxa')).closest('li')!;
    const second = screen.getAllByText('Saldo atualizado').map((el) => el.closest('li')!).find((li) => li !== first);
    expect(text(first)).toContain('− R$ 50,00');
    expect(text(first)).toContain('Saldo atualizado');
    expect(text(second)).toMatch(/Saldo atualizadoR\$ 0,00$/);
    expect(within(first).queryByTitle(/Desmarcar|Marcar/)).toBeNull();
  });

  it('por categoria, fica num grupo próprio com o subtotal das diferenças', async () => {
    open('/cash-flow?reserve=r');
    await screen.findAllByText('Saldo atualizado');
    fireEvent.click(within(screen.getByRole('group', { name: 'Ver por' })).getByRole('button', { name: 'Categoria' }));
    expect(text((await screen.findByText(/Atualizações de saldo/)).parentElement)).toBe('Atualizações de saldo (2)− R$ 50,00');
  });

  it('a barra da reserva abre "Atualizar saldo" e o histórico', async () => {
    open('/cash-flow?reserve=r');
    fireEvent.click(await screen.findByRole('button', { name: 'Atualizar saldo' }));
    expect(await screen.findByText('Atualizar saldo: Marketplace')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Histórico' }));
    expect(await screen.findByText('Evolução de Marketplace')).toBeTruthy();
  });

  it('clicar na linha corrige; a lixeira pede confirmação', async () => {
    open('/cash-flow?reserve=r');
    const row = (await screen.findByText('Taxa')).closest('li')!;
    fireEvent.click(row);
    expect(await screen.findByText('Corrigir atualização: Marketplace')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(within(row).getByTitle('Excluir'));
    expect(await screen.findByText(/Excluir a atualização de 31\/03\/2027/)).toBeTruthy();
  });

  it('reserva encerrada: histórico só para consulta, e excluir explica que é preciso reabrir', async () => {
    open('/cash-flow?closed=x', [adjustment('u1', 'x', -5000, null)]);
    const row = (await screen.findByText('Saldo atualizado')).closest('li')!;
    fireEvent.click(within(row).getByTitle('Excluir'));
    expect(await screen.findByText(/A conta Antiga está encerrada/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    fireEvent.click(screen.getByRole('button', { name: 'Histórico' }));
    expect(await screen.findByText(/só para consulta/)).toBeTruthy();
  });
});
