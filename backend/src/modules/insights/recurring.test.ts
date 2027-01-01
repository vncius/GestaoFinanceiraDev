import { randomUUID } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CashFlowService } from '../cash-flow/cash-flow.service';
import { CardEntryType, InstallmentStatus, InvoiceStatus } from '../credit-cards/credit-cards.types';
import { RecurrenceType, TransactionStatus, TransactionType } from '../financial-transactions/financial-transactions.types';
import { TransfersService } from '../transfers/transfers.service';
import { recurringInsightQuerySchema } from './insights.schemas';
import { InsightsService } from './insights.service';

type Doc = Record<string, unknown> & { id: string; tenantId: string };

class Repo {
  items: Doc[] = [];
  async findAll(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId); }
  async findById(id: string, tenantId: string) { return this.items.find((i) => i.id === id && i.tenantId === tenantId) ?? null; }
  async create(d: Doc) { this.items.push(d); return d; }
  async createMany(d: Doc[]) { this.items.push(...d); return d; }
}

const A = 'tenant-a';
const B = 'tenant-b';
const { PENDING, PAID, CANCELED } = TransactionStatus;

function build() {
  const repos = {
    transactions: new Repo(), accounts: new Repo(), invoices: new Repo(), cards: new Repo(),
    installments: new Repo(), entries: new Repo(), categories: new Repo(),
  };
  const insights = new InsightsService(
    repos.transactions as never, repos.invoices as never, repos.installments as never, repos.entries as never,
    repos.categories as never, repos.accounts as never, repos.cards as never,
  );
  for (const tenantId of [A, B]) {
    repos.accounts.items.push(
      { id: `conta-${tenantId}`, tenantId, name: 'Conta', active: true },
      { id: `outra-${tenantId}`, tenantId, name: 'Outra', active: true },
      { id: `reserva-${tenantId}`, tenantId, name: 'Reserva', active: true, isReserve: true },
      { id: `antiga-${tenantId}`, tenantId, name: 'Antiga', active: false },
    );
    repos.cards.items.push(
      { id: `cartao-${tenantId}`, tenantId, name: 'Cartão', dueDay: 10, active: true },
      { id: `inativo-${tenantId}`, tenantId, name: 'Inativo', dueDay: 10, active: false },
    );
    repos.categories.items.push({ id: `Casa-${tenantId}`, tenantId, name: 'Casa' });
  }

  const tx = (day: string, amount: number, group: string, extra: object = {}, tenantId = A) =>
    repos.transactions.items.push({
      id: randomUUID(), tenantId, type: TransactionType.PAYMENT, description: group, categoryId: `Casa-${tenantId}`, amount,
      expectedDate: `${day}T00:00:00.000Z`, actualDate: null, status: PENDING, sourceAccountId: `conta-${tenantId}`,
      targetAccountId: null, originType: null, originId: null, transferGroupId: null, notes: null,
      recurrence: RecurrenceType.FIXED, recurringGroupId: group, recurringActive: true, createdAt: '', updatedAt: '', ...extra,
    });
  const income = { type: TransactionType.INCOME, sourceAccountId: null, targetAccountId: `conta-${A}` };
  const transfer = (month: string, amount: number, group: string, from: string, to: string, extra: object = {}) => {
    const shared = {
      type: TransactionType.TRANSFER, categoryId: null, transferGroupId: randomUUID(), recurringMonth: month, recurringDay: 5, ...extra,
    };
    tx(`${month}-05`, amount, group, { ...shared, sourceAccountId: `${from}-${A}` });
    tx(`${month}-05`, amount, group, { ...shared, sourceAccountId: null, targetAccountId: `${to}-${A}` });
  };

  // Compra no cartão com uma parcela por mês a partir de `first`, cada uma na fatura do mês.
  const purchase = (
    entryType: CardEntryType, amount: number, first: [number, number], statuses: InstallmentStatus[],
    extra: object = {}, card = 'cartao',
  ) => {
    const entryId = randomUUID();
    repos.entries.items.push({
      id: entryId, tenantId: A, creditCardId: `${card}-${A}`, description: `compra-${amount}`, expenseCategoryId: `Casa-${A}`,
      totalAmount: amount, entryType, active: true, ...extra,
    });
    statuses.forEach((status, i) => {
      const d = new Date(Date.UTC(first[1], first[0] - 1 + i, 1));
      const [month, year] = [d.getUTCMonth() + 1, d.getUTCFullYear()];
      const id = `fatura-${card}-${year}-${month}`;
      const known = repos.invoices.items.find((inv) => inv.id === id);
      if (!known) repos.invoices.items.push({ id, tenantId: A, creditCardId: `${card}-${A}`, month, year, totalAmount: amount, status: InvoiceStatus.OPEN });
      else known.totalAmount = (known.totalAmount as number) + amount;
      repos.installments.items.push({
        id: randomUUID(), tenantId: A, creditCardEntryId: entryId, installmentNumber: i + 1, totalInstallments: statuses.length,
        amount, month, year, status, creditCardInvoiceId: id,
      });
    });
  };
  const payInvoice = (month: number, year: number) =>
    Object.assign(repos.invoices.items.find((i) => i.id === `fatura-cartao-${year}-${month}`) as Doc, { status: InvoiceStatus.PAID });

  const recurring = (months = 3, tenantId = A) => insights.getRecurring(tenantId, { months });
  const column = async (field: 'total' | 'fixedExpenses' | 'installments' | 'income', months = 3) =>
    (await recurring(months)).upcomingMonths.map((m) => m[field]);
  return { repos, tx, income, transfer, purchase, payInvoice, recurring, column };
}

const { OPEN, CANCELED: CUT } = InstallmentStatus;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-10T15:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('GET /insights/recurring', () => {
  it('sem dados: listas vazias e meses zerados, atravessando o ano', async () => {
    const zero = { total: 0, fixedExpenses: 0, installments: 0, income: 0, toReserves: 0, fromReserves: 0, betweenAccounts: 0 };
    expect(await build().recurring()).toEqual({
      currentMonth: { month: 11, year: 2026 },
      fixedIncome: [], fixedExpenses: [], installments: [], incomeInstallments: [], fixedTransfers: [],
      upcomingMonths: [{ month: 12, year: 2026, ...zero }, { month: 1, year: 2027, ...zero }, { month: 2, year: 2027, ...zero }],
    });
  });

  it('séries fixas ativas: gasto e entrada separados, com o dia da primeira ocorrência', async () => {
    const { tx, income, recurring } = build();
    tx('2026-08-31', 1000, 'aluguel', { status: PAID });
    tx('2026-09-30', 1200, 'aluguel', { status: PAID });
    tx('2026-11-05', 9000, 'salario', income);
    const r = await recurring(2);
    expect(r.fixedExpenses).toEqual([{
      description: 'aluguel', amount: 1200, day: 31, source: 'ACCOUNT', sourceName: 'Conta', categoryId: `Casa-${A}`, categoryName: 'Casa',
    }]);
    expect(r.fixedIncome).toMatchObject([{ description: 'salario', amount: 9000, day: 5 }]);
    expect(r.upcomingMonths).toMatchObject([
      { total: 1200, fixedExpenses: 1200, income: 9000 }, { total: 1200, fixedExpenses: 1200, income: 9000 },
    ]);
  });

  it('série encerrada não continua; o que ela deixou pendente ainda conta', async () => {
    const { tx, recurring, column } = build();
    tx('2026-11-05', 500, 'academia', { recurringActive: false });
    tx('2026-12-05', 500, 'academia', { recurringActive: false });
    expect((await recurring()).fixedExpenses).toEqual([]);
    expect(await column('total')).toEqual([500, 0, 0]);
  });

  it('mês já gravado vale como está: editado, excluído ou pago adiantado', async () => {
    const { tx, column } = build();
    tx('2026-11-05', 1000, 'luz');
    tx('2026-12-05', 1500, 'luz');
    tx('2027-01-05', 1000, 'luz', { status: CANCELED });
    tx('2027-02-05', 1000, 'luz', { status: PAID });
    expect(await column('total', 4)).toEqual([1500, 0, 0, 1000]);
  });

  it('parcela em conta: valor, quantas faltam, atrasadas e término; não gera mês extra', async () => {
    const { tx, income, recurring, column } = build();
    ['2026-09-15', '2026-10-15', '2026-11-15', '2026-12-15', '2027-01-15'].forEach((day, i) =>
      tx(day, 300, 'sofa', { recurringActive: false, installmentNumber: i + 1, totalInstallments: 5, status: i === 0 ? PAID : PENDING }));
    tx('2026-12-20', 700, 'venda', { ...income, recurringActive: false, installmentNumber: 2, totalInstallments: 2 });
    const r = await recurring();
    expect(r.installments).toEqual([{
      description: 'sofa', source: 'ACCOUNT', sourceName: 'Conta', categoryId: `Casa-${A}`, categoryName: 'Casa',
      totalInstallments: 5, amount: 300, nextNumber: 2, nextMonth: { month: 10, year: 2026 },
      remainingCount: 4, remainingAmount: 1200, overdueCount: 1, endMonth: { month: 1, year: 2027 },
    }]);
    expect(r.incomeInstallments).toMatchObject([{ description: 'venda', remainingCount: 1, endMonth: { month: 12, year: 2026 } }]);
    expect(r.fixedExpenses).toEqual([]);
    expect(await column('installments')).toEqual([300, 300, 0]);
    expect(await column('income')).toEqual([700, 0, 0]);
  });

  it('parcela no cartão: fatura paga sai das que faltam, cancelada antecipa o término', async () => {
    const { purchase, payInvoice, recurring, column } = build();
    purchase(CardEntryType.INSTALLMENT, 400, [10, 2026], [OPEN, OPEN, OPEN, OPEN, CUT, CUT]);
    payInvoice(10, 2026);
    expect((await recurring()).installments).toMatchObject([{
      source: 'CARD', sourceName: 'Cartão', amount: 400, totalInstallments: 6, nextNumber: 2, nextMonth: { month: 11, year: 2026 },
      remainingCount: 3, remainingAmount: 1200, overdueCount: 0, endMonth: { month: 1, year: 2027 },
    }]);
    expect(await column('installments')).toEqual([400, 400, 0]);
  });

  it('parcelamento quitado ou todo cancelado não aparece', async () => {
    const { tx, purchase, payInvoice, recurring } = build();
    purchase(CardEntryType.INSTALLMENT, 400, [10, 2026], [OPEN]);
    payInvoice(10, 2026);
    purchase(CardEntryType.INSTALLMENT, 500, [12, 2026], [CUT, CUT], { active: false });
    tx('2026-12-15', 300, 'sofa', { recurringActive: false, installmentNumber: 1, totalInstallments: 2, status: CANCELED });
    expect((await recurring()).installments).toEqual([]);
  });

  it('compra fixa do cartão continua depois da última fatura gravada, sem somar a fatura junto', async () => {
    const { tx, purchase, recurring, column } = build();
    purchase(CardEntryType.FIXED, 50, [11, 2026], [OPEN, OPEN, CUT]);
    purchase(CardEntryType.CASH, 999, [12, 2026], [OPEN]);
    tx('2026-12-10', 1049, 'fatura', { type: TransactionType.CREDIT_CARD_PAYMENT, recurrence: RecurrenceType.UNIQUE });
    expect((await recurring()).fixedExpenses).toMatchObject([{ source: 'CARD', sourceName: 'Cartão', amount: 50, day: 10 }]);
    // Dezembro gravado, janeiro excluído, fevereiro em diante calculado.
    expect(await column('total', 4)).toEqual([50, 0, 50, 50]);
  });

  it('cartão inativo ou compra encerrada: nada novo, mas a parcela já lançada continua devida', async () => {
    const { purchase, recurring, column } = build();
    purchase(CardEntryType.FIXED, 50, [11, 2026], [OPEN], {}, 'inativo');
    purchase(CardEntryType.FIXED, 70, [11, 2026], [OPEN], { active: false });
    purchase(CardEntryType.INSTALLMENT, 400, [11, 2026], [OPEN, OPEN], {}, 'inativo');
    const r = await recurring();
    expect(r.fixedExpenses).toEqual([]);
    expect(r.installments).toMatchObject([{ sourceName: 'Inativo', endMonth: { month: 12, year: 2026 } }]);
    expect(await column('total')).toEqual([400, 0, 0]);
  });

  it('transferências fixas ficam fora do total, separadas por destino', async () => {
    const { transfer, recurring } = build();
    transfer('2026-11', 200, 'guardar', 'conta', 'reserva');
    transfer('2026-11', 30, 'resgatar', 'reserva', 'conta');
    transfer('2026-11', 80, 'mesada', 'conta', 'outra');
    transfer('2026-11', 60, 'encerrada', 'conta', 'outra', { recurringActive: false });
    transfer('2026-11', 90, 'inativa', 'conta', 'antiga');
    const r = await recurring(2);
    expect(r.fixedTransfers).toEqual([
      { description: 'guardar', amount: 200, day: 5, direction: 'TO_RESERVE', fromAccountName: 'Conta', toAccountName: 'Reserva' },
      { description: 'mesada', amount: 80, day: 5, direction: 'BETWEEN_ACCOUNTS', fromAccountName: 'Conta', toAccountName: 'Outra' },
      { description: 'resgatar', amount: 30, day: 5, direction: 'FROM_RESERVE', fromAccountName: 'Reserva', toAccountName: 'Conta' },
    ]);
    for (const m of r.upcomingMonths) expect(m).toMatchObject({ total: 0, toReserves: 200, fromReserves: 30, betweenAccounts: 80 });
  });

  it('conta desativada sem encerramento fica fora, como em "Todas as contas"', async () => {
    const { tx, recurring, column } = build();
    tx('2026-11-05', 500, 'velho', { sourceAccountId: `antiga-${A}` });
    expect((await recurring()).fixedExpenses).toEqual([]);
    expect(await column('total')).toEqual([0, 0, 0]);
  });

  it('não grava nada, e dá o mesmo resultado depois que o app grava os meses', async () => {
    const { repos, tx, income, transfer, purchase, recurring } = build();
    tx('2026-08-31', 1000, 'aluguel');
    tx('2026-11-05', 9000, 'salario', income);
    transfer('2026-10', 200, 'guardar', 'conta', 'reserva');
    purchase(CardEntryType.FIXED, 50, [11, 2026], [OPEN]);
    const count = () => Object.values(repos).map((r) => r.items.length);
    const [before, snapshot] = [count(), JSON.stringify(repos)];
    const calculated = await recurring(4);
    expect(count()).toEqual(before);
    expect(JSON.stringify(repos)).toBe(snapshot);

    const transfers = new TransfersService(repos.transactions as never, repos.accounts as never);
    const cashFlow = new CashFlowService(
      repos.transactions as never, repos.accounts as never, repos.invoices as never, repos.cards as never, transfers,
    );
    await cashFlow.loadDataset(A, 3, 2027);
    expect(repos.transactions.items.length).toBeGreaterThan(before[0]);
    expect(await recurring(4)).toEqual(calculated);
  });

  it('não mistura tenants', async () => {
    const { tx, recurring } = build();
    tx('2026-11-05', 1000, 'aluguel');
    tx('2026-11-05', 7000, 'aluguel', {}, B);
    expect((await recurring(1)).upcomingMonths[0].total).toBe(1000);
    expect((await recurring(1, B)).upcomingMonths[0].total).toBe(7000);
  });

  it('months: padrão 6, inteiro de 1 a 12', () => {
    expect(recurringInsightQuerySchema.parse({})).toEqual({ months: 6 });
    for (const months of ['0', '13', '1.5', 'x']) expect(recurringInsightQuerySchema.safeParse({ months }).success, months).toBe(false);
  });
});
