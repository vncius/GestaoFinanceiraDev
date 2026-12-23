import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import Dashboard, { topWithOthers } from './Dashboard';
import { DashboardService } from '../../services/dashboard.service';
import { useAccount } from '../../contexts/AccountContext';
import { useMonth } from '../../contexts/MonthContext';
import { CashFlowSummary, DashboardResponse } from '../../types';

vi.mock('../../services/dashboard.service', () => ({ DashboardService: { get: vi.fn() } }));
vi.mock('../../contexts/AccountContext', () => ({ useAccount: vi.fn() }));
vi.mock('../../contexts/MonthContext', () => ({ useMonth: vi.fn() }));
vi.mock('../../components/onboarding/OnboardingBanner', () => ({ default: () => null }));

const now = new Date();
const month = now.getMonth() + 1;
const year = now.getFullYear();

const summary: CashFlowSummary = {
  initialBalance: 100000, projectedInitialBalance: 150000, receivedIncome: 80000, expectedIncome: 20000,
  paidPayments: 30000, expectedPayments: 10000, paidExtraExpenses: 0, expectedExtraExpenses: 0,
  paidCreditCardInvoices: 0, creditCardInvoices: 0, pendingIncome: 20000, pendingIncomeCount: 1,
  pendingExpenses: 10000, pendingExpensesCount: 1, pendingSavings: 0, pendingSavingsCount: 0, transferInflow: 0, transferOutflow: 0,
  expectedTransferInflow: 0, expectedTransferOutflow: 0, advanceIncome: 0, advanceExpenses: 0, advanceTransferInflow: 0, advanceTransferOutflow: 0, reserveTransfers: 0, expectedReserveTransfers: 0, advanceReserveTransfers: 0, reserveIncome: 0, expectedReserveIncome: 0, reserveExpenses: 0, expectedReserveExpenses: 0, adjustments: 0, realizedBalance: 150000, projectedBalance: 160000,
};

function response(): DashboardResponse {
  return {
    month, year,
    accounts: { list: [{ id: 'a', name: 'Conta A', balance: 150000, isReserve: false, heldInAccountId: null, reserved: 0 }], totalBalance: 150000, freeBalance: 150000, reservedBalance: 0 },
    monthSummary: summary,
    upcomingDues: [
      { type: 'PAYMENT', id: '1', description: 'Aluguel', dueDate: '2020-01-05T12:00:00.000Z', amount: 10000, status: 'PENDING', overdue: true },
      { type: 'INCOME', id: '2', description: 'Salário', dueDate: `${year}-${String(month).padStart(2, '0')}-28T12:00:00.000Z`, amount: 20000, status: 'PENDING', overdue: false },
    ],
    alerts: [{ type: 'OVERDUE_PAYMENT', message: 'BANNER DE ALERTA ANTIGO', severity: 'ERROR' }],
    monthlyEvolution: [],
    categoryBreakdown: {
      income: [],
      expenses: [{ categoryId: 'c1', categoryName: 'Moradia', amount: 30000, percentage: 100 }],
    },
  };
}

function renderDashboard() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Início', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(DashboardService.get).mockResolvedValue(response());
    vi.mocked(useAccount).mockReturnValue({ scopeAccountId: null, accounts: [{ id: 'a', name: 'Conta A' }] } as never);
    vi.mocked(useMonth).mockReturnValue({ month, year, setMonthYear: vi.fn() } as never);
  });

  it('mostra saldo de hoje, previsto, entrou/saiu/sobrou e a receber/a pagar', async () => {
    renderDashboard();
    expect(await screen.findByText('Saldo hoje')).toBeTruthy();
    expect(screen.getByText(/Previsto para/)).toBeTruthy();
    expect(screen.getByText('Entrou')).toBeTruthy();
    expect(screen.getByText('Sobrou')).toBeTruthy();
    expect(screen.getByText('A receber')).toBeTruthy();
    expect(screen.getByText('A pagar')).toBeTruthy();
  });

  it('alertas viram itens atrasados da lista, sem banner', async () => {
    renderDashboard();
    expect(await screen.findByText(/Atrasado desde/)).toBeTruthy();
    expect(screen.queryByText('BANNER DE ALERTA ANTIGO')).toBeNull();
    expect(screen.getByText('Salário')).toBeTruthy();
  });

  it('cada categoria de "Para onde foi o dinheiro" leva a Movimentações filtrada', async () => {
    renderDashboard();
    const link = await screen.findByRole('link', { name: /Moradia/ });
    expect(link.getAttribute('href')).toBe('/cash-flow?categories=c1&type=EXPENSE');
  });

  it('análise completa começa recolhida e abre sob demanda', async () => {
    renderDashboard();
    fireEvent.click(await screen.findByText('Ver análise completa'));
    expect(screen.getByText('Saldo no início do mês')).toBeTruthy();
    expect(screen.getByText('Relatório para impressão')).toBeTruthy();
    expect(screen.queryByText(/adiantado/i)).toBeNull();
  });

  it('a análise completa mostra o que foi recebido adiantado', async () => {
    const r = response();
    vi.mocked(DashboardService.get).mockResolvedValue({ ...r, monthSummary: { ...summary, advanceIncome: 12345 } });
    renderDashboard();
    fireEvent.click(await screen.findByText('Ver análise completa'));
    expect(screen.getByText('Recebido adiantado de outros meses').closest('div')!.textContent).toContain('123,45');
    expect(screen.queryByText('Pago adiantado de outros meses')).toBeNull();
  });
});

describe('Início com reservas', () => {
  const list = [
    { id: 'a', name: 'Conta A', balance: 150000, isReserve: false, heldInAccountId: null, reserved: 40000 },
    { id: 'b', name: 'Conta B', balance: -2000, isReserve: false, heldInAccountId: null, reserved: 0 },
    { id: 'r1', name: 'Aposentadoria', balance: 40000, isReserve: true, heldInAccountId: 'a', reserved: 0 },
    { id: 'r2', name: 'Viagem', balance: 10000, isReserve: true, heldInAccountId: null, reserved: 0 },
  ];

  beforeEach(() => {
    localStorage.clear();
    const r = response();
    vi.mocked(DashboardService.get).mockResolvedValue({
      ...r,
      accounts: { list, freeBalance: 148000, reservedBalance: 50000, totalBalance: 198000 },
      monthSummary: { ...summary, realizedBalance: 148000, transferOutflow: 5000, reserveTransfers: -5000, reserveExpenses: 3000 },
    });
    vi.mocked(useAccount).mockReturnValue({ scopeAccountId: null, accounts: list } as never);
    vi.mocked(useMonth).mockReturnValue({ month, year, setMonthYear: vi.fn() } as never);
  });

  // Intl usa espaço não separável entre "R$" e o número.
  const text = (el: Element | null | undefined) => el?.textContent?.replace(/\u00a0/g, ' ') ?? '';

  it('mostra o livre como principal, a divisão por conta, o reservado e o total', async () => {
    renderDashboard();
    const hero = (await screen.findByText('Livre hoje')).closest('section')!;
    expect(screen.queryByText('Saldo hoje')).toBeNull();
    expect(text(hero)).toContain('R$ 1.480,00');
    expect(text(hero)).toContain('No banco R$ 1.900,00 · reservado R$ 400,00');
    expect(text(screen.getByText('Reservado').closest('div'))).toContain('500,00');
    expect(text(screen.getByText('Total').closest('div'))).toContain('1.980,00');
  });

  it('avisa a conta com livre negativo', async () => {
    renderDashboard();
    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(text(alerts[0])).toContain('O livre de Conta B está negativo');
  });

  it('lista as reservas, dizendo onde estão e abrindo as movimentações de cada uma', async () => {
    renderDashboard();
    const inside = await screen.findByRole('link', { name: /Aposentadoria/ });
    expect(inside.getAttribute('href')).toBe('/cash-flow?reserve=r1');
    expect(text(inside)).toContain('Guardada em Conta A');
    expect(text(screen.getByRole('link', { name: /Viagem/ }))).toContain('Fora das contas do app');
  });

  it('cada reserva permite atualizar o saldo e ver o histórico; a encerrada, só o histórico', async () => {
    const accounts = list.map((a) => ({ ...a, active: true }));
    vi.mocked(useAccount).mockReturnValue({
      scopeAccountId: null, accounts: accounts.slice(0, 3), inactiveAccounts: [{ ...accounts[3], active: false }],
    } as never);
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Atualizar saldo de Aposentadoria' }));
    expect(screen.getByRole('dialog').textContent).toContain('Atualizar saldo: Aposentadoria');
    expect(screen.queryByRole('button', { name: 'Atualizar saldo de Viagem' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Histórico de Viagem' })).toBeTruthy();
  });

  it('mostra "Falta guardar" separado de "A pagar" e os aportes na lista, sem sinal de gasto', async () => {
    const r = response();
    const due = { dueDate: '2020-01-06T00:00:00.000Z', status: 'PENDING', overdue: true };
    vi.mocked(DashboardService.get).mockResolvedValue({
      ...r,
      monthSummary: { ...summary, pendingSavings: 25000, pendingSavingsCount: 2 },
      upcomingDues: [
        ...r.upcomingDues,
        { ...due, type: 'SAVING', id: 'g1', description: 'aporte', amount: 20000, sourceAccountId: 'a', sourceAccountName: 'Conta A', targetAccountName: 'Aposentadoria' },
        { ...due, type: 'TRANSFER', id: 'g2', description: 'Meu salário', amount: 30000, sourceAccountId: 'b', sourceAccountName: 'Conta B', targetAccountName: 'Conta A' },
      ],
    });
    const setAccountId = vi.fn();
    const setViewAll = vi.fn();
    vi.mocked(useAccount).mockReturnValue({ scopeAccountId: null, accounts: list, setAccountId, setViewAll } as never);
    renderDashboard();

    expect(text((await screen.findByText('Falta guardar')).closest('div'))).toBe('Falta guardarR$ 250,002 itens');
    expect(text(screen.getByText('A pagar').closest('div'))).toContain('R$ 100,00');
    const saving = screen.getByText('Guardar: Aposentadoria').closest('li')!;
    expect(text(saving)).toMatch(/06\/01\/2020R\$ 200,00$/);
    const transfer = screen.getByText('Meu salário').closest('li')!;
    expect(text(transfer)).toContain('Conta B → Conta A');
    expect(text(transfer)).not.toMatch(/[−+]/);

    // Em "Todas" ela não aparece na lista: abre a conta de origem.
    fireEvent.click(saving);
    expect(setAccountId).not.toHaveBeenCalled();
    fireEvent.click(transfer);
    expect([setAccountId.mock.calls, setViewAll.mock.calls]).toEqual([[['b']], [[false]]]);
  });

  it('sem nada para guardar, não mostra "Falta guardar"', async () => {
    renderDashboard();
    await screen.findByText('A pagar');
    expect(screen.queryByText('Falta guardar')).toBeNull();
  });

  it('explica o que foi guardado e o que a reserva pagou', async () => {
    renderDashboard();
    expect(await screen.findByText(/Guardado em reservas/)).toBeTruthy();
    expect(screen.getByText(/foi pago direto das reservas/)).toBeTruthy();
    expect(screen.queryByText(/Movimentado entre suas contas/)).toBeNull();
  });
});

describe('topWithOthers', () => {
  it('agrupa o que passa das 5 maiores em "Outros"', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ categoryId: `c${i}`, categoryName: `C${i}`, amount: 100, percentage: 12 }));
    const out = topWithOthers(items, 'Outros');
    expect(out).toHaveLength(6);
    expect(out[5]).toMatchObject({ categoryName: 'Outros', amount: 300, percentage: 36, groupedIds: ['c5', 'c6', 'c7'] });
  });
});
