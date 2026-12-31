import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import CashFlow from './CashFlow';
import { CashFlowService } from '../../services/cash-flow.service';
import { CreditCardsService } from '../../services/credit-cards.service';
import { TransfersService } from '../../services/transfers.service';
import { DialogProvider } from '../../contexts/DialogContext';
import { useAccount } from '../../contexts/AccountContext';
import { CashFlowSummary } from '../../types';

vi.mock('../../services/cash-flow.service', () => ({
  CashFlowService: { get: vi.fn(), payPayment: vi.fn(), updatePayment: vi.fn(), setPaymentDate: vi.fn() },
}));
vi.mock('../../services/transfers.service', () => ({
  TransfersService: { update: vi.fn(), settle: vi.fn(), setPaymentDate: vi.fn() },
}));
vi.mock('../../services/categories.service', () => ({
  CategoriesService: { findAll: async () => [{ id: 'home', name: 'Moradia', type: 'EXPENSE' }, { id: 'food', name: 'Comida', type: 'EXPENSE' }] },
}));
vi.mock('../../services/credit-cards.service', () => ({
  CreditCardsService: {
    findAll: async () => [{ id: 'card', name: 'Nubank', active: true, defaultPaymentAccountId: 'a' }],
    getMonthItems: vi.fn(),
    setInvoicePaymentDate: vi.fn(),
  },
}));
vi.mock('../../services/accounts.service', () => ({
  AccountsService: { findAll: async () => [{ id: 'a', name: 'Principal', active: true }, { id: 'b', name: 'Caminhão', active: true }] },
}));
vi.mock('../../contexts/AccountContext', () => ({ useAccount: vi.fn() }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { tenantId: 't' } }) }));
vi.mock('../../contexts/MonthContext', () => ({ useMonth: () => ({ month: 3, year: 2025 }) }));
vi.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showError: vi.fn() }) }));
vi.mock('../Backup/Backup', () => ({ StatementImportSection: () => null }));

const tx = (id: string, amount: number, data = {}) => ({
  id, type: 'PAYMENT', description: id, categoryId: 'home', amount, expectedDate: '2025-03-10T00:00:00.000Z',
  actualDate: '2025-03-08T12:00:00.000Z', status: 'PAID', sourceAccountId: 'a', targetAccountId: null, originType: null,
  originId: null, notes: null, recurrence: 'UNIQUE', ...data,
});

const response = {
  month: 3, year: 2025, entries: [], extraExpenses: [], transfers: [], summary: {} as CashFlowSummary,
  payments: [tx('Aluguel', 150000), tx('Internet', 10000, { status: 'PENDING', actualDate: null })],
  creditCards: [{
    id: 'inv', creditCardId: 'card', month: 3, year: 2025, dueDate: '2025-03-15T00:00:00.000Z', totalAmount: 30000,
    status: 'PAID', paymentDate: null, paymentAccountId: 'a', actualDate: '2025-03-14T12:00:00.000Z',
  }],
};

function renderPage({ consolidated = true } = {}) {
  vi.mocked(useAccount).mockReturnValue({ accountId: 'a', scopeAccountId: consolidated ? null : 'a', accounts: [] } as never);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DialogProvider><MemoryRouter><CashFlow /></MemoryRouter></DialogProvider>
    </QueryClientProvider>,
  );
}

const row = async (text: string) => (await screen.findByText(text)).closest('li')!;
const dateInput = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const view = (name: string) => within(screen.getByRole('group', { name: 'Ver por' })).queryByRole('button', { name });

describe('Movimentações — Ver por', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(CashFlowService.get).mockResolvedValue(response as never);
    for (const fn of [CashFlowService.payPayment, CashFlowService.updatePayment, CashFlowService.setPaymentDate, CreditCardsService.setInvoicePaymentDate]) {
      vi.mocked(fn).mockResolvedValue({} as never);
    }
    vi.mocked(CreditCardsService.getMonthItems).mockResolvedValue([{
      id: 'p1', creditCardId: 'card', invoiceId: 'inv', description: 'Mercado', amount: 28000, categoryId: 'food',
      purchaseDate: '2025-03-02T00:00:00.000Z', dueDate: '2025-03-15T00:00:00.000Z', installmentNumber: 1,
      totalInstallments: 1, invoicePaid: true,
    }]);
  });

  it('por categoria: compras no lugar da fatura, diferença à parte, e a escolha é lembrada', async () => {
    const page = renderPage();
    await row('Aluguel');
    expect(screen.getByText('Fatura Nubank')).toBeTruthy();
    expect(CreditCardsService.getMonthItems).not.toHaveBeenCalled();

    fireEvent.click(view('Categoria')!);
    await row('Mercado');
    // Um grupo em cada bloco: Falta fazer (Internet) e Já aconteceu (Aluguel).
    const [pending, done] = screen.getAllByRole('heading', { name: 'Moradia (1)' });
    expect(pending.parentElement!.textContent).toContain('100,00');
    expect(done.parentElement!.textContent).toContain('1.500,00');
    expect(screen.getByRole('heading', { name: 'Comida (1)' }).parentElement!.textContent).toContain('280,00');
    expect(screen.getByRole('heading', { name: 'Diferença da fatura (1)' }).parentElement!.textContent).toContain('20,00');
    // A data aparece na linha, uma vez só.
    expect((await row('Aluguel')).textContent).toContain('08/03');
    expect((await row('Mercado')).textContent).toContain('compra 02/03');
    expect((await row('Internet')).textContent!.match(/10\/03/g)).toHaveLength(1);

    page.unmount();
    renderPage();
    await row('Mercado');
    expect(view('Categoria')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('por conta só existe com todas as contas', async () => {
    const page = renderPage();
    await row('Aluguel');
    fireEvent.click(view('Conta')!);
    expect(screen.getByRole('heading', { name: 'Principal (2)' })).toBeTruthy();
    page.unmount();

    renderPage({ consolidated: false });
    await row('Aluguel');
    expect(view('Conta')).toBeNull();
    expect(view('Data')!.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Movimentações — data do pagamento', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(CashFlowService.get).mockResolvedValue(response as never);
  });

  it('o clique simples marca como pago sem informar data', async () => {
    renderPage();
    fireEvent.click(within(await row('Internet')).getByRole('checkbox'));
    await waitFor(() => expect(CashFlowService.payPayment).toHaveBeenCalledWith('Internet', undefined));
  });

  it('marcar pelo formulário com outro dia', async () => {
    renderPage();
    fireEvent.click(await row('Internet'));
    fireEvent.click(await screen.findByText('Pagou em outro dia?'));
    fireEvent.change(dateInput('Dia do pagamento'), { target: { value: '2025-02-27' } });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como pago' }));
    await waitFor(() => expect(CashFlowService.payPayment).toHaveBeenCalledWith('Internet', { actualDate: '2025-02-27' }));
  });

  it('corrigir só a data não edita o lançamento nem pergunta nada', async () => {
    renderPage();
    fireEvent.click(await row('Aluguel'));
    expect(dateInput('Dia do pagamento').value).toBe('2025-03-08');
    fireEvent.change(dateInput('Dia do pagamento'), { target: { value: '2025-03-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(CashFlowService.setPaymentDate).toHaveBeenCalledWith('payment', 'Aluguel', '2025-03-05'));
    expect(CashFlowService.updatePayment).not.toHaveBeenCalled();
    expect(screen.queryByText(/já foi pago/)).toBeNull();
  });

  it('fatura paga: a linha abre a correção da data', async () => {
    renderPage();
    fireEvent.click(await row('Fatura Nubank'));
    expect(dateInput('Dia do pagamento').value).toBe('2025-03-14');
    fireEvent.change(dateInput('Dia do pagamento'), { target: { value: '2025-03-13' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(CreditCardsService.setInvoicePaymentDate).toHaveBeenCalledWith('card', 'inv', '2025-03-13'));
  });

  it('data futura não é enviada', async () => {
    renderPage();
    fireEvent.click(await row('Fatura Nubank'));
    fireEvent.change(dateInput('Dia do pagamento'), { target: { value: '2999-01-01' } });
    expect(screen.getByRole('alert').textContent).toBe('A data de pagamento não pode ser futura.');
    expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Movimentações — data da transferência', () => {
  const transfers = (status: 'PAID' | 'PENDING') => ({
    ...response,
    payments: [], creditCards: [],
    transfers: [{
      id: 'leg', transferGroupId: 'g', accountId: 'a', direction: 'OUT', description: 'Para o caminhão', amount: 500,
      expectedDate: '2025-03-05T00:00:00.000Z', actualDate: status === 'PAID' ? '2025-03-06T12:00:00.000Z' : null, status,
      notes: null, counterpartAccountId: 'b', counterpartAccountName: 'Caminhão', isReserveMove: false,
      isAutoReserve: false, recurrence: 'UNIQUE',
    }],
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(TransfersService.settle).mockResolvedValue({} as never);
    vi.mocked(TransfersService.setPaymentDate).mockResolvedValue({} as never);
  });

  it('efetivar com outro dia', async () => {
    vi.mocked(CashFlowService.get).mockResolvedValue(transfers('PENDING') as never);
    renderPage({ consolidated: false });
    fireEvent.click(await row('Para o caminhão'));
    fireEvent.click(await screen.findByText('Fez em outro dia?'));
    fireEvent.change(dateInput('Dia em que foi feita'), { target: { value: '2025-03-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como feita' }));
    await waitFor(() => expect(TransfersService.settle).toHaveBeenCalledWith('g', '2025-03-01'));
  });

  it('corrigir o dia de uma feita não mexe no resto', async () => {
    vi.mocked(CashFlowService.get).mockResolvedValue(transfers('PAID') as never);
    renderPage({ consolidated: false });
    fireEvent.click(await row('Para o caminhão'));
    fireEvent.change(dateInput('Dia em que foi feita'), { target: { value: '2025-03-04' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(TransfersService.setPaymentDate).toHaveBeenCalledWith('g', '2025-03-04'));
    expect(TransfersService.update).not.toHaveBeenCalled();
  });
});
