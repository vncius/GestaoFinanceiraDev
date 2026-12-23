import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import CashFlow from './CashFlow';
import { CashFlowService } from '../../services/cash-flow.service';
import { TransfersService } from '../../services/transfers.service';
import { DialogProvider } from '../../contexts/DialogContext';
import { useAccount } from '../../contexts/AccountContext';
import { CashFlowSummary, TransferFlowItem } from '../../types';

vi.mock('../../services/cash-flow.service', () => ({ CashFlowService: { get: vi.fn() } }));
vi.mock('../../services/transfers.service', () => ({
  TransfersService: { create: vi.fn(), update: vi.fn(), remove: vi.fn(), settle: vi.fn(), revert: vi.fn() },
}));
vi.mock('../../services/categories.service', () => ({ CategoriesService: { findAll: async () => [] } }));
vi.mock('../../services/credit-cards.service', () => ({ CreditCardsService: { findAll: async () => [] } }));
vi.mock('../../services/accounts.service', () => ({
  AccountsService: { findAll: async () => [{ id: 'a', name: 'Principal', active: true }, { id: 'r', name: 'Aposentadoria', active: true, isReserve: true }] },
}));
vi.mock('../../contexts/AccountContext', () => ({ useAccount: vi.fn() }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { tenantId: 't' } }) }));
vi.mock('../../contexts/MonthContext', () => ({ useMonth: () => ({ month: 3, year: 2027 }) }));
vi.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showError: vi.fn() }) }));
vi.mock('../Backup/Backup', () => ({ StatementImportSection: () => null }));

const item = (data: Partial<TransferFlowItem> = {}): TransferFlowItem => ({
  id: 'leg', transferGroupId: 'g', accountId: 'a', direction: 'OUT', description: 'Aporte do mês', amount: 20000,
  expectedDate: '2027-03-05T00:00:00.000Z', actualDate: null, status: 'PENDING', notes: null,
  counterpartAccountId: 'r', counterpartAccountName: 'Aposentadoria', isReserveMove: true, isAutoReserve: false, recurrence: 'FIXED', ...data,
});

async function renderPage(...transfers: TransferFlowItem[]) {
  renderFlow('/cash-flow', transfers);
  const [title] = await screen.findAllByText('Guardar: Aposentadoria');
  return title.closest('li')!;
}

function renderFlow(url: string, transfers: TransferFlowItem[]) {
  vi.mocked(CashFlowService.get).mockResolvedValue({
    month: 3, year: 2027, entries: [], payments: [], extraExpenses: [], creditCards: [], transfers, adjustments: [], summary: {} as CashFlowSummary,
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DialogProvider><MemoryRouter initialEntries={[url]}><CashFlow /></MemoryRouter></DialogProvider>
    </QueryClientProvider>,
  );
}

const PAID = { status: 'PAID' as const, actualDate: '2027-03-05T00:00:00.000Z' };

describe('Movimentações — transferência que repete todo mês', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(TransfersService)) vi.mocked(fn).mockResolvedValue({} as never);
    vi.mocked(useAccount).mockReturnValue({ accountId: 'a', scopeAccountId: 'a', accounts: [] } as never);
  });

  it('editar pergunta o escopo e envia a resposta', async () => {
    const row = await renderPage(item());
    expect(within(row).getByText('Fixo')).toBeTruthy();
    fireEvent.click(row);
    fireEvent.click(await screen.findByText('Salvar'));
    expect(await screen.findByText('Alterar transferência fixa')).toBeTruthy();
    expect(TransfersService.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Esta e as futuras'));
    await waitFor(() => expect(TransfersService.update).toHaveBeenCalledWith('g', expect.objectContaining({ amount: 20000 }), 'CURRENT_AND_FUTURE'));
  });

  it('excluir pergunta o escopo; "só este" num mês feito desmarca antes', async () => {
    const row = await renderPage(item(PAID));
    fireEvent.click(within(row).getByTitle('Excluir'));
    expect(await screen.findByText(/já foi feita neste mês/)).toBeTruthy();
    fireEvent.click(screen.getByText('Só este mês'));
    await waitFor(() => expect(TransfersService.remove).toHaveBeenCalledWith('g', 'CURRENT'));
    expect(TransfersService.revert).toHaveBeenCalledTimes(1);
  });

  it('"esta e as futuras" num mês feito não o desmarca', async () => {
    const row = await renderPage(item(PAID));
    fireEvent.click(within(row).getByTitle('Excluir'));
    fireEvent.click(await screen.findByText('Esta e as futuras'));
    await waitFor(() => expect(TransfersService.remove).toHaveBeenCalledWith('g', 'CURRENT_AND_FUTURE'));
    expect(TransfersService.revert).not.toHaveBeenCalled();
  });

  it('avulsa continua sem pergunta de escopo', async () => {
    const row = await renderPage(item({ recurrence: 'UNIQUE' }));
    fireEvent.click(row);
    fireEvent.click(await screen.findByText('Salvar'));
    await waitFor(() => expect(TransfersService.update).toHaveBeenCalledWith('g', expect.anything(), undefined));
    expect(screen.queryByText('Alterar transferência fixa')).toBeNull();
  });

  it('"Limpar mês" pergunta o escopo e o usa só nas fixas', async () => {
    await renderPage(item(), item({ id: 'leg2', transferGroupId: 'g2', recurrence: 'UNIQUE' }));
    fireEvent.click(screen.getByLabelText('Ações do mês'));
    fireEvent.click(await screen.findByText(/Limpar/));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    fireEvent.click(await screen.findByText('Esta e as futuras'));
    await waitFor(() => expect(TransfersService.remove).toHaveBeenCalledTimes(2));
    expect(vi.mocked(TransfersService.remove).mock.calls).toEqual([['g', 'CURRENT_AND_FUTURE'], ['g2', undefined]]);
  });
});

describe('Movimentações — conta encerrada', () => {
  const closed = { id: 'x', name: 'Empresa', active: false, closedAt: '2027-02-28T15:00:00.000Z', lastMovementMonth: '2027-02' };
  const old = item({
    ...PAID, id: 'legx', transferGroupId: 'gx', recurrence: 'UNIQUE', description: 'Saldo final', direction: 'IN',
    counterpartAccountId: 'x', counterpartAccountName: 'Empresa', isReserveMove: false,
  });
  const mockScope = (scopeAccountId: string | null) =>
    vi.mocked(useAccount).mockReturnValue({ accountId: 'a', scopeAccountId, accounts: [], inactiveAccounts: [closed] } as never);

  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(TransfersService)) vi.mocked(fn).mockResolvedValue({} as never);
  });

  it('?closed= mostra só ela, com a data, e sem criar nem limpar o mês', async () => {
    mockScope(null);
    renderFlow('/cash-flow?closed=x', [old]);
    expect(await screen.findByText('Movimentações de Empresa')).toBeTruthy();
    expect(screen.getByText('Conta encerrada em 28/02/2027')).toBeTruthy();
    expect(vi.mocked(CashFlowService.get).mock.calls.every(([, , id]) => id === 'x')).toBe(true);
    expect(screen.queryByRole('button', { name: /Novo/ })).toBeNull();
    fireEvent.click(screen.getByText('Voltar às contas'));
    await waitFor(() => expect(vi.mocked(CashFlowService.get).mock.lastCall?.[2]).toBeNull());
  });

  it('excluir ou desmarcar uma transferência antiga com ela explica e não chama o servidor', async () => {
    mockScope('a');
    renderFlow('/cash-flow', [old]);
    const row = (await screen.findByText(/Saldo final/)).closest('li')!;
    fireEvent.click(within(row).getByTitle('Excluir'));
    expect(await screen.findByText(/A conta Empresa está encerrada/)).toBeTruthy();
    expect(TransfersService.revert).not.toHaveBeenCalled();
    expect(TransfersService.remove).not.toHaveBeenCalled();
  });

  it('abrir a transferência antiga trava contas, valor e data', async () => {
    mockScope('a');
    renderFlow('/cash-flow', [old]);
    fireEvent.click((await screen.findByText(/Saldo final/)).closest('li')!);
    const dialog = await screen.findByRole('dialog');
    const from = within(dialog).getAllByRole('combobox')[0] as HTMLSelectElement;
    expect(from.selectedOptions[0].textContent).toBe('Empresa');
    expect(from.closest('fieldset')?.disabled).toBe(true);
    expect(within(dialog).queryByText(/Desmarcar|Reverter/)).toBeNull();
    fireEvent.click(within(dialog).getByText('Salvar'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(TransfersService.update).toHaveBeenCalledWith(
      'gx', expect.objectContaining({ sourceAccountId: 'x', targetAccountId: 'a', amount: 20000 }), undefined,
    ));
  });

  it('"Limpar mês" deixa a transferência com conta encerrada', async () => {
    mockScope('a');
    renderFlow('/cash-flow', [old, item({ recurrence: 'UNIQUE' })]);
    await screen.findByText(/Saldo final/);
    fireEvent.click(screen.getByLabelText('Ações do mês'));
    fireEvent.click(await screen.findByText(/Limpar/));
    expect(await screen.findByText(/1 transferência com conta encerrada fica/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(TransfersService.remove).toHaveBeenCalledTimes(1));
    expect(vi.mocked(TransfersService.remove).mock.calls[0][0]).toBe('g');
  });
});
