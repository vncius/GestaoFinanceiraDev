import { randomUUID } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CashFlowService } from '../cash-flow/cash-flow.service';
import { CardEntryType, InstallmentStatus, InvoiceStatus } from '../credit-cards/credit-cards.types';
import { DashboardService } from '../dashboard/dashboard.service';
import { RecurrenceType, TransactionStatus, TransactionType } from '../financial-transactions/financial-transactions.types';
import { categoriesInsightQuerySchema } from './insights.schemas';
import { InsightsService } from './insights.service';

type Doc = Record<string, unknown> & { id: string; tenantId: string };

class Repo {
  items: Doc[] = [];
  writes = 0;
  async findAll(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId); }
  async create(d: Doc) { this.writes++; this.items.push(d); return d; }
  async createMany(d: Doc[]) { this.writes++; this.items.push(...d); return d; }
  async update(id: string, d: object) { this.writes++; return Object.assign(this.items.find((i) => i.id === id) as Doc, d); }
}

const A = 'tenant-a';
const B = 'tenant-b';

function build() {
  const repos = {
    transactions: new Repo(), accounts: new Repo(), invoices: new Repo(), cards: new Repo(),
    installments: new Repo(), entries: new Repo(), categories: new Repo(),
  };
  const insights = new InsightsService(
    repos.transactions as never, repos.invoices as never, repos.installments as never,
    repos.entries as never, repos.categories as never, repos.accounts as never, repos.cards as never,
  );
  const dashboard = new DashboardService(
    new CashFlowService(repos.transactions as never, repos.accounts as never, repos.invoices as never, repos.cards as never),
    repos.categories as never, repos.entries as never, repos.installments as never,
  );
  for (const tenantId of [A, B]) {
    repos.accounts.items.push(
      { id: `conta-${tenantId}`, tenantId, name: 'Conta', initialBalance: 0, active: true },
      { id: `reserva-${tenantId}`, tenantId, name: 'Reserva', initialBalance: 0, active: true, isReserve: true },
    );
    repos.cards.items.push({ id: `cartao-${tenantId}`, tenantId, name: 'Cartão', defaultPaymentAccountId: `conta-${tenantId}` });
    for (const name of ['Mercado', 'Lazer']) repos.categories.items.push({ id: `${name}-${tenantId}`, tenantId, name });
  }

  const expense = (day: string, amount: number, category: string | null = 'Mercado', extra: object = {}, tenantId = A) =>
    repos.transactions.items.push({
      id: randomUUID(), tenantId, type: TransactionType.PAYMENT, description: 'Gasto',
      categoryId: category && `${category}-${tenantId}`, amount, expectedDate: `${day}T00:00:00.000Z`, actualDate: null,
      status: TransactionStatus.PAID, sourceAccountId: `conta-${tenantId}`, targetAccountId: null, originType: null,
      originId: null, transferGroupId: null, notes: null, recurrence: RecurrenceType.UNIQUE, recurringGroupId: null,
      recurringActive: true, createdAt: '', updatedAt: '', ...extra,
    });

  // Fatura com as compras dela e, se paga, o pagamento na conta e o crédito interno.
  const invoice = (month: number, year: number, purchases: [string, number, InstallmentStatus?][], paid = true) => {
    const id = randomUUID();
    const totalAmount = purchases.filter((p) => p[2] !== InstallmentStatus.CANCELED).reduce((s, p) => s + p[1], 0);
    const dueDate = `${year}-${String(month).padStart(2, '0')}-10T00:00:00.000Z`;
    repos.invoices.items.push({
      id, tenantId: A, creditCardId: `cartao-${A}`, month, year, dueDate, totalAmount,
      status: paid ? InvoiceStatus.PAID : InvoiceStatus.OPEN, paymentAccountId: null,
    });
    const line = (entryType: CardEntryType, expenseCategoryId: string, amount: number, status: InstallmentStatus) => {
      const entryId = randomUUID();
      repos.entries.items.push({ id: entryId, tenantId: A, entryType, expenseCategoryId, active: true });
      repos.installments.items.push({
        id: randomUUID(), tenantId: A, creditCardEntryId: entryId, amount, month, year, status, creditCardInvoiceId: id,
      });
    };
    for (const [category, amount, status = InstallmentStatus.OPEN] of purchases) {
      line(CardEntryType.CASH, `${category}-${A}`, amount, status);
    }
    if (!paid) return;
    line(CardEntryType.PAYMENT, '', -totalAmount, InstallmentStatus.PAID);
    expense(dueDate.slice(0, 10), totalAmount, null, { type: TransactionType.CREDIT_CARD_PAYMENT, originId: id });
  };

  return { repos, insights, dashboard, expense, invoice };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-02-10T15:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('GET /insights/categories', () => {
  it('média e variação só com meses fechados, na virada do ano; o mês em andamento fica à parte', async () => {
    const { insights, expense } = build();
    expense('2026-11-05', 10000);
    expense('2026-12-31', 20000);
    expense('2027-01-01', 33000);
    expense('2027-02-01', 999999);

    const result = await insights.getCategories(A, { months: 3 });

    expect(result.closedMonths).toEqual([{ month: 11, year: 2026 }, { month: 12, year: 2026 }, { month: 1, year: 2027 }]);
    expect(result.currentMonth).toEqual({ month: 2, year: 2027 });
    expect(result.categories).toEqual([{
      categoryId: `Mercado-${A}`, categoryName: 'Mercado', byMonth: [10000, 20000, 33000], currentMonth: 999999,
      average: 21000, variation: 12000, variationPercent: 57.1,
    }]);
    expect(result.total).toMatchObject({ byMonth: [10000, 20000, 33000], average: 21000, currentMonth: 999999 });
  });

  it('o mês em andamento é o do fuso do usuário', async () => {
    const { insights } = build();
    vi.setSystemTime(new Date('2027-01-01T01:00:00.000Z'));
    expect((await insights.getCategories(A, { months: 1 }, 'America/Sao_Paulo')).currentMonth).toEqual({ month: 12, year: 2026 });
    expect((await insights.getCategories(A, { months: 1 }, 'UTC')).currentMonth).toEqual({ month: 1, year: 2027 });
  });

  it('totais iguais aos do Dashboard em cada mês, com cartão, estorno, reserva e itens que não contam', async () => {
    const { insights, dashboard, expense, invoice } = build();
    expense('2026-12-03', 15000);
    expense('2026-12-04', 700, null);
    expense('2026-12-05', 900, 'Apagada');
    expense('2026-12-06', 4000, 'Lazer', { sourceAccountId: `reserva-${A}` });
    expense('2026-12-07', 8888, 'Lazer', { status: TransactionStatus.PENDING });
    expense('2026-12-08', 7777, 'Lazer', { status: TransactionStatus.CANCELED });
    expense('2026-12-09', 6666, null, { type: TransactionType.TRANSFER, transferGroupId: 'g' });
    invoice(12, 2026, [['Mercado', 5000], ['Lazer', 3000], ['Lazer', -1000], ['Lazer', 5555, InstallmentStatus.CANCELED]]);
    expense('2027-01-03', 12000, 'Lazer', { type: TransactionType.EXTRA_EXPENSE });
    invoice(1, 2027, [['Mercado', 4444]], false);
    invoice(2, 2027, [['Mercado', 2500]]);

    const result = await insights.getCategories(A, { months: 2 });
    const months = [...result.closedMonths, result.currentMonth];
    expect(months).toHaveLength(3);
    for (const [i, { month, year }] of months.entries()) {
      const fromInsight = (c: { byMonth: number[]; currentMonth: number }) => [...c.byMonth, c.currentMonth][i];
      const { categoryBreakdown, monthlyEvolution } = await dashboard.getDashboard(A, { month, year, upcomingDays: 15, evolutionMonths: 1 });
      const expected = new Map(categoryBreakdown.expenses.map((c) => [c.categoryId, c.amount]));
      const actual = result.categories.filter((c) => fromInsight(c) !== 0).map((c) => [c.categoryId, fromInsight(c)] as const);
      expect(new Map(actual)).toEqual(expected);
      expect(fromInsight(result.total)).toBe(monthlyEvolution[0].expenses);
    }
    // Conferido à mão: 15000 + 700 + 900 + 4000 + (5000 + 3000 − 1000).
    expect(result.total.byMonth).toEqual([27600, 12000]);
    expect(result.total.currentMonth).toBe(2500);
  });

  it('meses antes do primeiro gasto não entram na média; mês vazio no meio conta como zero', async () => {
    const { insights, expense } = build();
    expense('2026-11-05', 9000);
    expense('2027-01-05', 3000);
    const { closedMonths, total } = await insights.getCategories(A, { months: 12 });
    expect(closedMonths).toHaveLength(3);
    expect(total).toMatchObject({ byMonth: [9000, 0, 3000], average: 4000, variation: -1000, variationPercent: -25 });
  });

  it('um mês fechado só: há média, mas não há variação', async () => {
    const { insights, expense } = build();
    expense('2027-01-05', 3000);
    const { total } = await insights.getCategories(A, { months: 6 });
    expect(total).toMatchObject({ average: 3000, variation: null, variationPercent: null });
  });

  it('sem histórico: listas vazias e nenhuma média inventada', async () => {
    const { insights } = build();
    expect(await insights.getCategories(A, { months: 6 })).toEqual({
      closedMonths: [], currentMonth: { month: 2, year: 2027 }, categories: [],
      total: { byMonth: [], currentMonth: 0, average: null, variation: null, variationPercent: null },
    });
  });

  it('não mistura tenants', async () => {
    const { insights, expense } = build();
    expense('2027-01-05', 3000);
    expense('2027-01-05', 50000, 'Mercado', {}, B);
    expect((await insights.getCategories(A, { months: 6 })).total.byMonth).toEqual([3000]);
    expect((await insights.getCategories(B, { months: 6 })).total.byMonth).toEqual([50000]);
  });

  it('não grava nada, mesmo com uma série fixa atrasada', async () => {
    const { repos, insights, expense } = build();
    expense('2026-11-05', 3000, 'Mercado', { recurrence: RecurrenceType.FIXED });
    await insights.getCategories(A, { months: 6 });
    expect(Object.values(repos).reduce((s, r) => s + r.writes, 0)).toBe(0);
    expect(repos.transactions.items).toHaveLength(1);
  });

  it('months: padrão 6, inteiro de 1 a 12', () => {
    expect(categoriesInsightQuerySchema.parse({})).toEqual({ months: 6 });
    expect(categoriesInsightQuerySchema.parse({ months: '12' })).toEqual({ months: 12 });
    for (const months of ['0', '13', '-1', '1.5', 'x', '']) {
      expect(categoriesInsightQuerySchema.safeParse({ months }).success, months).toBe(false);
    }
  });
});
