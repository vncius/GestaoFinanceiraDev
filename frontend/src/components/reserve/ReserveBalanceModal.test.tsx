import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { ReserveBalanceModal, ReserveBalanceScreen } from './ReserveBalanceModal';
import { AccountsService } from '../../services/accounts.service';
import { localDayKey } from '../../pages/CashFlow/movements';
import { ReserveHistory } from '../../types';

vi.mock('../../services/accounts.service', () => ({
  AccountsService: {
    getReserveHistory: vi.fn(),
    previewBalanceUpdate: vi.fn(),
    createBalanceUpdate: vi.fn(),
    updateBalanceUpdate: vi.fn(),
    deleteBalanceUpdate: vi.fn(),
  },
}));

const history: ReserveHistory = {
  accountId: 'r',
  currentBalance: 125000,
  updates: [
    { id: 'u2', date: '2026-03-31', previousBalance: 125000, balance: 125000, difference: 0, reason: null },
    { id: 'u1', date: '2026-02-28', previousBalance: 100000, balance: 95000, difference: -5000, reason: 'Taxa' },
  ],
  months: [
    { month: 4, year: 2026, contributions: 0, adjustments: 0, direct: 0, updatesCount: 0, balance: 125000 },
    { month: 3, year: 2026, contributions: 30000, adjustments: 0, direct: 0, updatesCount: 1, balance: 125000 },
    { month: 2, year: 2026, contributions: 100000, adjustments: -5000, direct: 0, updatesCount: 1, balance: 95000 },
  ],
};
const reserve = { id: 'r', name: 'Marketplace', active: true, isReserve: true };
const onClose = vi.fn();

// Intl usa espaço não separável entre "R$" e o número.
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\u00a0/g, ' ') ?? '';
const dialog = () => screen.getByRole('dialog');
const type = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: /Quanto h/ }), { target: { value } });
const saveButton = () => screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement;

function open(initial: ReserveBalanceScreen, account = reserve) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReserveBalanceModal account={account} initial={initial} onClose={onClose} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(AccountsService.getReserveHistory).mockResolvedValue(history);
  vi.mocked(AccountsService.previewBalanceUpdate).mockResolvedValue({ previousBalance: 125000, laterMovements: 0 });
  vi.mocked(AccountsService.createBalanceUpdate).mockResolvedValue({} as never);
  vi.mocked(AccountsService.updateBalanceUpdate).mockResolvedValue({} as never);
  vi.mocked(AccountsService.deleteBalanceUpdate).mockResolvedValue(undefined);
});

describe('Atualizar saldo', () => {
  it('mostra a diferença antes de salvar, com a data de hoje por padrão', async () => {
    open({ type: 'new' });
    expect(text(dialog())).toContain('Atualizar saldo: Marketplace');
    await screen.findByText(/Saldo no app em/);
    expect(saveButton().disabled).toBe(true);

    type('R$ 1.300,00');
    expect(text(screen.getByText('Diferença').closest('p'))).toBe('Diferença+ R$ 50,00');
    expect(screen.getByText(/Não conta como entrada nem gasto/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/rendimento/), { target: { value: '  Vendas  ' } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(AccountsService.createBalanceUpdate).toHaveBeenCalledWith('r', {
      balance: 130000, date: localDayKey(), reason: 'Vendas',
    }));
    // Depois de salvar, a evolução.
    expect(await screen.findByText('Evolução de Marketplace')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('queda e diferença zero', async () => {
    open({ type: 'new' });
    await screen.findByText(/Saldo no app em/);
    type('R$ 1.200,00');
    expect(text(screen.getByText('Diferença').closest('p'))).toBe('Diferença− R$ 50,00');
    type('R$ 1.250,00');
    expect(screen.getByText(/fica registrado que você conferiu/)).toBeTruthy();
    fireEvent.click(saveButton());
    await waitFor(() => expect(AccountsService.createBalanceUpdate).toHaveBeenCalledWith('r', expect.objectContaining({ balance: 125000, reason: null })));
  });

  it('zero é um saldo válido; campo vazio não salva', async () => {
    open({ type: 'new' });
    await screen.findByText(/Saldo no app em/);
    type('0');
    expect(saveButton().disabled).toBe(false);
    expect(text(screen.getByText('Diferença').closest('p'))).toBe('Diferença− R$ 1.250,00');
    type('');
    expect(saveButton().disabled).toBe(true);
  });

  it('data passada com movimento depois avisa o saldo de hoje', async () => {
    vi.mocked(AccountsService.previewBalanceUpdate).mockResolvedValue({ previousBalance: 100000, laterMovements: 30000 });
    open({ type: 'new' });
    fireEvent.change(screen.getByLabelText('Data'), { target: { value: '2024-02-28' } });
    await waitFor(() => expect(AccountsService.previewBalanceUpdate).toHaveBeenLastCalledWith('r', '2024-02-28', undefined));
    fireEvent.change(screen.getByRole('textbox', { name: 'Quanto havia nesse dia' }), { target: { value: 'R$ 1.100,00' } });
    expect(text(await screen.findByText(/O saldo de hoje será/))).toContain('(+ R$ 300,00). O saldo de hoje será R$ 1.400,00');
  });

  it('recusa data futura', async () => {
    open({ type: 'new' });
    await screen.findByText(/Saldo no app em/);
    type('R$ 1.300,00');
    fireEvent.change(screen.getByLabelText('Data'), { target: { value: '2999-01-01' } });
    expect(screen.getByRole('alert').textContent).toBe('A data não pode ser futura.');
    expect(saveButton().disabled).toBe(true);
    expect(vi.mocked(AccountsService.previewBalanceUpdate).mock.calls.some(([, d]) => d === '2999-01-01')).toBe(false);
  });
});

describe('Histórico da reserva', () => {
  it('mostra o mês a mês em cima e as atualizações embaixo, da mais recente para a mais antiga', async () => {
    open({ type: 'history' });
    const rows = within(await screen.findByRole('table')).getAllByRole('row').map(text);
    // "—" = mês sem atualização; R$ 0,00 = conferido sem diferença.
    expect(rows).toEqual([
      'MêsSaldoAportesVariação',
      'abr/26R$ 1.250,00——',
      'mar/26R$ 1.250,00+ R$ 300,00R$ 0,00',
      'fev/26R$ 950,00+ R$ 1.000,00− R$ 50,00',
    ]);
    const items = screen.getAllByRole('listitem').map(text);
    expect(items[0]).toContain('31/03/2026');
    expect(items[0]).toContain('Conferido, sem diferença');
    expect(items[1]).toContain('De R$ 1.000,00 para R$ 950,00');
    expect(items[1]).toContain('Taxa');
  });

  it('mostra a coluna "Direto" só quando a reserva teve gasto ou entrada próprios', async () => {
    const [april, ...rest] = history.months;
    vi.mocked(AccountsService.getReserveHistory).mockResolvedValue({ ...history, months: [{ ...april, direct: -2000 }, ...rest] });
    open({ type: 'history' });
    expect(await screen.findByRole('columnheader', { name: 'Direto' })).toBeTruthy();
  });

  it('corrigir abre com o que foi informado e envia a mesma atualização', async () => {
    vi.mocked(AccountsService.previewBalanceUpdate).mockResolvedValue({ previousBalance: 100000, laterMovements: 30000 });
    open({ type: 'history' });
    fireEvent.click(await screen.findByTitle('Corrigir atualização de 28/02/2026'));
    expect((screen.getByRole('textbox', { name: /Quanto h/ }) as HTMLInputElement).value).toBe('R$ 950,00');
    await screen.findByText(/O saldo de hoje será/);
    expect(AccountsService.previewBalanceUpdate).toHaveBeenCalledWith('r', '2026-02-28', 'u1');
    type('R$ 980,00');
    fireEvent.click(saveButton());
    await waitFor(() => expect(AccountsService.updateBalanceUpdate).toHaveBeenCalledWith('r', 'u1', {
      balance: 98000, date: '2026-02-28', reason: 'Taxa',
    }));
  });

  it('excluir pede confirmação e volta ao histórico', async () => {
    open({ type: 'history' });
    fireEvent.click(await screen.findByTitle('Excluir atualização de 28/02/2026'));
    expect(text(dialog())).toContain('Excluir a atualização de 28/02/2026 (− R$ 50,00)?');
    expect(AccountsService.deleteBalanceUpdate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(AccountsService.deleteBalanceUpdate).toHaveBeenCalledWith('r', 'u1'));
    expect(await screen.findByText('Evolução de Marketplace')).toBeTruthy();
  });

  it('conta encerrada: só consulta', async () => {
    open({ type: 'history' }, { ...reserve, active: false });
    expect(await screen.findByText(/só para consulta/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Atualizar saldo' })).toBeNull();
    expect(screen.queryByTitle(/Corrigir|Excluir/)).toBeNull();
  });

  it('conta que deixou de ser reserva: só dá para excluir', async () => {
    open({ type: 'history' }, { ...reserve, isReserve: false });
    expect(await screen.findByText(/não é mais uma reserva/)).toBeTruthy();
    expect(screen.queryByTitle(/Corrigir/)).toBeNull();
    expect(screen.getAllByTitle(/Excluir atualização/)).toHaveLength(2);
  });
});
