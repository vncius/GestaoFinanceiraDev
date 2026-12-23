import { randomUUID } from 'crypto';
import { describe, expect, it } from 'vitest';
import { calcAccountBalance } from '../../shared/utils/balance.utils';
import { CashFlowService } from '../cash-flow/cash-flow.service';
import { CashFlowSummary } from '../cash-flow/cash-flow.types';
import { DashboardService } from '../dashboard/dashboard.service';
import {
  FinancialTransaction,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { ReportsService } from '../reports/reports.service';
import { Account } from './accounts.types';

// Livre × reservado (etapa 3 de docs/analise-organizacao/2-proposta.md), do
// lançamento até Movimentações, Início e relatório.

const TENANT = 'tenant-a';

class Repo<T extends { id: string; tenantId: string }> {
  items: T[] = [];
  async findAll(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId); }
  async findById(id: string, tenantId: string) { return this.items.find((i) => i.id === id && i.tenantId === tenantId) ?? null; }
  async createMany(d: T[]) { this.items.push(...d); return d; }
}

// Relativo a hoje: a regra depende de o mês ser passado, atual ou futuro.
const at = (offset = 0) => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const month = d.getMonth() + 1;
  const year = d.getFullYear();
  return { month, year, iso: `${year}-${String(month).padStart(2, '0')}-10T12:00:00.000Z` };
};

function build() {
  const transactions = new Repo<FinancialTransaction>();
  const accounts = new Repo<Account>();
  const invoices: Record<string, unknown>[] = [];
  const empty = new Repo<never>();
  const invoicesRepo = { findAll: async (t: string) => invoices.filter((i) => i.tenantId === t) };
  const flow = new CashFlowService(transactions as never, accounts as never, invoicesRepo as never, empty as never);
  const dashboard = new DashboardService(flow, empty as never, empty as never, empty as never);
  const reports = new ReportsService(flow, dashboard, empty as never, empty as never, empty as never);

  const account = (name: string, initialBalance: number, data: Partial<Account> = {}): Account => {
    const a: Account = {
      id: randomUUID(), tenantId: TENANT, name, accountTypeId: null, initialBalance, initialBalanceDate: '', active: true,
      autoReserveEnabled: false, autoReservePercentage: 0, autoReserveTargetAccountId: null, createdAt: '', updatedAt: '', ...data,
    };
    accounts.items.push(a);
    return a;
  };
  const reserve = (name: string, initialBalance: number, heldIn: Account | null = null, data: Partial<Account> = {}) =>
    account(name, initialBalance, { isReserve: true, heldInAccountId: heldIn?.id ?? null, ...data });
  const tx = (type: TransactionType, amount: number, data: Partial<FinancialTransaction>) => {
    transactions.items.push({
      id: randomUUID(), tenantId: TENANT, type, description: type, categoryId: null, amount, expectedDate: at().iso,
      actualDate: null, status: data.targetAccountId ? TransactionStatus.RECEIVED : TransactionStatus.PAID,
      sourceAccountId: null, targetAccountId: null, originType: null, originId: null, transferGroupId: null, notes: null,
      recurrence: RecurrenceType.UNIQUE, recurringGroupId: null, recurringActive: true, createdAt: '', updatedAt: '', ...data,
    });
  };
  const PENDING = { status: TransactionStatus.PENDING };
  const transfer = (from: Account, to: Account, amount: number, { offset = 0, pending = false } = {}) => {
    const shared = { transferGroupId: randomUUID(), expectedDate: at(offset).iso, ...(pending ? PENDING : {}) };
    tx(TransactionType.TRANSFER, amount, { sourceAccountId: from.id, ...shared });
    tx(TransactionType.TRANSFER, amount, { targetAccountId: to.id, ...shared });
  };
  const pay = (a: Account, amount: number, { offset = 0, pending = false, type = TransactionType.PAYMENT } = {}) =>
    tx(type, amount, { sourceAccountId: a.id, expectedDate: at(offset).iso, ...(pending ? PENDING : {}) });
  const receive = (a: Account, amount: number, { offset = 0, pending = false } = {}) =>
    tx(TransactionType.INCOME, amount, { targetAccountId: a.id, expectedDate: at(offset).iso, ...(pending ? PENDING : {}) });

  const all = (offset = 0) => flow.getConsolidatedCashFlow(TENANT, at(offset).month, at(offset).year);
  const one = (a: Account, offset = 0) =>
    flow.getCashFlow(TENANT, { month: at(offset).month, year: at(offset).year, accountId: a.id });
  const home = (a?: Account, tenant = TENANT) =>
    dashboard.getDashboard(tenant, { month: at().month, year: at().year, accountId: a?.id, upcomingDays: 15, evolutionMonths: 1 });
  const report = (a?: Account) => reports.getStatement(TENANT, { month: at().month, year: at().year, accountId: a?.id });
  const real = (a: Account) => calcAccountBalance(a, transactions.items);
  return { transactions, accounts, invoices, account, reserve, tx, transfer, pay, receive, all, one, home, report, real };
}

// As duas somas que as telas mostram em "Ver detalhes".
function expectClosed(s: CashFlowSummary) {
  expect(
    s.initialBalance + s.receivedIncome - s.paidPayments - s.paidExtraExpenses - s.paidCreditCardInvoices +
    s.transferInflow - s.transferOutflow + s.reserveExpenses - s.reserveIncome +
    s.advanceIncome - s.advanceExpenses + s.advanceTransferInflow - s.advanceTransferOutflow,
  ).toBe(s.realizedBalance);
  expect(
    s.projectedInitialBalance + s.expectedIncome - s.expectedPayments - s.expectedExtraExpenses - s.creditCardInvoices +
    s.expectedTransferInflow - s.expectedTransferOutflow + s.expectedReserveExpenses - s.expectedReserveIncome,
  ).toBe(s.projectedBalance);
}

describe('Reservas — livre, reservado e no banco', () => {
  it('reserva guardada numa conta: livre + reservado = no banco, e o livre não inclui a reserva', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    const family = b.reserve('Família', 0, main);
    b.transfer(main, family, 200000);

    const { accounts, monthSummary } = await b.home();
    const row = accounts.list.find((a) => a.id === main.id)!;

    expect([row.balance, row.reserved, row.balance + row.reserved]).toEqual([300000, 200000, 500000]);
    expect(accounts).toMatchObject({ freeBalance: 300000, reservedBalance: 200000, totalBalance: 500000 });
    expect(monthSummary.realizedBalance).toBe(300000);
    expect(accounts.list.find((a) => a.id === family.id)).toMatchObject({ isReserve: true, heldInAccountId: main.id, balance: 200000 });
  });

  it('reserva fora das contas entra em Reservado e em Total, mas em nenhum "no banco"', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    b.reserve('Aposentadoria', 100000);

    const { accounts } = await b.home();

    expect(accounts.list.find((a) => a.id === main.id)).toMatchObject({ balance: 500000, reserved: 0 });
    expect(accounts).toMatchObject({ freeBalance: 500000, reservedBalance: 100000, totalBalance: 600000 });
  });

  it('com uma conta selecionada, traz só o livre dela e as reservas guardadas nela', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    b.account('Caminhão', 70000);
    b.reserve('Família', 20000, main);
    b.reserve('Aposentadoria', 100000);

    const { accounts } = await b.home(main);

    expect(accounts.list.map((a) => a.name)).toEqual(['Principal', 'Família']);
    expect(accounts).toMatchObject({ freeBalance: 500000, reservedBalance: 20000, totalBalance: 520000 });
  });

  it('trocar o "guardada em" muda só o no banco, sem lançamento', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    const truck = b.account('Caminhão', 70000);
    const family = b.reserve('Família', 20000, main);
    const before = await b.home();
    family.heldInAccountId = truck.id;
    const after = await b.home();

    const reserved = (r: typeof after) => r.accounts.list.filter((a) => !a.isReserve).map((a) => a.reserved);
    expect([reserved(before), reserved(after)]).toEqual([[20000, 0], [0, 20000]]);
    expect(after.monthSummary).toEqual(before.monthSummary);
    expect(after.accounts.totalBalance).toBe(before.accounts.totalBalance);
    expect(b.transactions.items).toHaveLength(0);
  });

  it('reserva automática sem a marca não vira reserva; a marca é que vale', async () => {
    const b = build();
    const target = b.account('Destino', 0);
    b.account('Principal', 0, { autoReserveEnabled: true, autoReservePercentage: 10, autoReserveTargetAccountId: target.id });
    expect((await b.home()).accounts.list.map((a) => a.isReserve)).toEqual([false, false]);
  });

  it('livre negativo aparece na conta que reservou mais do que tem', async () => {
    const b = build();
    const main = b.account('Principal', 100000);
    b.account('Caminhão', 500000);
    b.transfer(main, b.reserve('Família', 0, main), 150000);

    const { accounts } = await b.home();
    expect(accounts.list[0]).toMatchObject({ name: 'Principal', balance: -50000, reserved: 150000 });
    expect(accounts.freeBalance).toBe(450000);
  });
});

describe('Reservas — "Todas as contas"', () => {
  it('sem reserva marcada, tudo é a soma das contas e os campos de reserva ficam zerados', async () => {
    const b = build();
    const main = b.account('Principal', 100000);
    const other = b.account('Outra', 200000);
    b.transfer(main, other, 30000);
    b.transfer(main, other, 5000, { pending: true });
    b.receive(main, 80000);
    b.pay(other, 10000, { pending: true });
    b.pay(main, 7000, { offset: 1 });

    const [all, x, y] = [await b.all(), await b.one(main), await b.one(other)];

    for (const key of Object.keys(all.summary) as (keyof CashFlowSummary)[]) {
      expect(all.summary[key], key).toBe(x.summary[key] + y.summary[key]);
      if (/reserve/i.test(key)) expect(all.summary[key], key).toBe(0);
    }
    expect(all.transfers).toEqual([]);
    expect(all.summary.realizedBalance).toBe(373000);
    const { accounts } = await b.home();
    expect(accounts).toMatchObject({ totalBalance: 373000, freeBalance: 373000, reservedBalance: 0 });
    expect((await b.report()).showsFree).toBe(false);
    expectClosed(all.summary);
  });

  it('guardar e retirar aparecem uma vez por par, sem somar em Entrou/Saiu', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    const truck = b.account('Caminhão', 100000);
    const family = b.reserve('Família', 0, main);
    b.transfer(main, family, 200000);
    b.transfer(family, truck, 50000);
    b.transfer(main, truck, 10000);

    const { transfers, summary } = await b.all();

    expect(transfers.map((t) => [t.isReserveMove, t.direction, t.counterpartAccountName, t.accountId, t.amount])).toEqual([
      [true, 'OUT', 'Família', main.id, 200000],
      [true, 'IN', 'Família', truck.id, 50000],
    ]);
    expect([summary.receivedIncome, summary.paidPayments, summary.paidExtraExpenses]).toEqual([0, 0, 0]);
    expect(summary.reserveTransfers).toBe(-150000);
    expect(summary.realizedBalance).toBe(b.real(main) + b.real(truck));
    expectClosed(summary);
    // Na visão da própria reserva são transferências comuns.
    const own = await b.one(family);
    expect(own.transfers.map((t) => t.isReserveMove)).toEqual([false, false]);
    expect(own.summary).toMatchObject({ realizedBalance: 150000, reserveTransfers: 0 });
  });

  it('aporte pendente diminui o previsto e não o livre de hoje; efetivado, some do previsto', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    const family = b.reserve('Família', 0, main);
    b.transfer(main, family, 200000, { pending: true });
    b.transfer(main, family, 30000, { pending: true, offset: 1 });

    const now = (await b.all()).summary;
    expect([now.realizedBalance, now.projectedBalance, now.expectedReserveTransfers]).toEqual([500000, 300000, -200000]);
    expect(now.pendingExpenses).toBe(0);
    expectClosed(now);
    const next = (await b.all(1)).summary;
    expect([next.projectedBalance, next.expectedReserveTransfers]).toEqual([270000, -230000]);
    expectClosed(next);
  });

  it('aporte de mês seguinte já feito é adiantado com reservas', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    b.transfer(main, b.reserve('Família', 0, main), 40000, { offset: 1 });

    const { summary } = await b.all();
    expect([summary.realizedBalance, summary.advanceReserveTransfers, summary.reserveTransfers]).toEqual([460000, -40000, 0]);
    expectClosed(summary);
    expect((await b.all(1)).summary.initialBalance).toBe(500000);
  });

  it('gasto direto da reserva conta uma vez e não muda o livre nem o previsto', async () => {
    const b = build();
    b.account('Principal', 500000);
    const truck = b.reserve('Caminhão', 300000);
    b.pay(truck, 80000, { type: TransactionType.EXTRA_EXPENSE });
    b.pay(truck, 20000, { pending: true });
    b.pay(truck, 9000, { offset: 1 });

    const { summary, extraExpenses, payments } = await b.all();

    expect(extraExpenses.map((e) => e.amount)).toEqual([80000]);
    expect(payments.map((p) => p.amount)).toEqual([20000]);
    expect(summary).toMatchObject({
      paidExtraExpenses: 80000, reserveExpenses: 80000, expectedPayments: 20000, expectedReserveExpenses: 20000,
      pendingExpenses: 20000, realizedBalance: 500000, projectedBalance: 500000, advanceExpenses: 0,
    });
    expectClosed(summary);
    const home = await b.home();
    expect(home.monthlyEvolution[0].expenses).toBe(80000);
    expect(home.categoryBreakdown.expenses.reduce((s, c) => s + c.amount, 0)).toBe(80000);
    expect(home.accounts).toMatchObject({ freeBalance: 500000, reservedBalance: 211000 });
  });

  it('entrada e fatura direto na reserva também contam uma vez, com o livre intacto', async () => {
    const b = build();
    b.account('Principal', 500000);
    const market = b.reserve('Marketplace', 100000);
    b.receive(market, 5000);
    b.receive(market, 1000, { pending: true });
    const { month, year, iso } = at();
    b.invoices.push({ id: 'i', tenantId: TENANT, creditCardId: 'c', month, year, dueDate: iso, totalAmount: 7000, status: 'PAID', paymentAccountId: market.id });
    b.tx(TransactionType.CREDIT_CARD_PAYMENT, 7000, { sourceAccountId: market.id, originId: 'i' });

    const { summary, creditCards } = await b.all();

    expect(creditCards).toHaveLength(1);
    expect(summary).toMatchObject({
      receivedIncome: 5000, reserveIncome: 5000, expectedReserveIncome: 1000, paidCreditCardInvoices: 7000, reserveExpenses: 7000,
      realizedBalance: 500000, projectedBalance: 500000,
    });
    expectClosed(summary);
  });

  it('mês passado e seguinte: o livre do início continua sendo o fechamento do anterior', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    const family = b.reserve('Família', 10000, main);
    b.transfer(main, family, 100000, { offset: -1 });
    b.pay(family, 30000, { offset: -1 });
    b.transfer(family, main, 20000);

    const [prev, now, next] = [(await b.all(-1)).summary, (await b.all()).summary, (await b.all(1)).summary];
    expect([prev.realizedBalance, now.initialBalance]).toEqual([400000, 400000]);
    expect([now.realizedBalance, next.initialBalance]).toEqual([420000, 420000]);
    [prev, now, next].forEach(expectClosed);
  });

  it('desmarcar volta tudo ao que era', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    const family = b.account('Família', 0);
    b.transfer(main, family, 200000);
    b.pay(family, 30000);
    const before = [await b.all(), await b.home()];
    Object.assign(family, { isReserve: true, heldInAccountId: main.id });
    expect((await b.all()).summary.realizedBalance).toBe(300000);
    Object.assign(family, { isReserve: false, heldInAccountId: null });
    expect([await b.all(), await b.home()]).toEqual(before);
  });

  it('não mistura tenants: reserva e transferência de outro usuário não aparecem', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    const mine = b.reserve('Família', 0, main);
    b.transfer(main, mine, 1000);
    // De outro tenant, apontando para a conta deste.
    b.reserve('Alheia', 999900, main, { tenantId: 'tenant-b' });

    const { accounts } = await b.home();
    expect(accounts.list.map((a) => a.name)).toEqual(['Principal', 'Família']);
    expect(accounts).toMatchObject({ freeBalance: 499000, reservedBalance: 1000 });
    expect(accounts.list[0].reserved).toBe(1000);
    expect((await b.home(undefined, 'tenant-b')).accounts).toMatchObject({ freeBalance: 0, reservedBalance: 999900 });
  });
});

describe('Reservas — relatório', () => {
  it('repete o resumo da tela, separa contas de reservas e nomeia guardar e retirar', async () => {
    const b = build();
    const main = b.account('Principal', 500000);
    const family = b.reserve('Família', 0, main);
    const retirement = b.reserve('Aposentadoria', 10000);
    b.transfer(main, family, 200000);
    b.transfer(family, main, 5000);
    b.pay(retirement, 3000);

    const [report, screen, home] = [await b.report(), await b.all(), await b.home()];

    expect(report.showsFree).toBe(true);
    expect(report.summary).toEqual(screen.summary);
    expect(report.summary).toEqual(home.monthSummary);
    expect(report.accounts.map((a) => [a.name, a.isReserve, a.heldInAccountName, a.balance])).toEqual([
      ['Principal', false, null, 305000],
      ['Família', true, 'Principal', 195000],
      ['Aposentadoria', true, null, 7000],
    ]);
    expect(report.transfers.map((t) => t.reserveMove)).toEqual([
      { kind: 'save', reserveName: 'Família' },
      { kind: 'withdraw', reserveName: 'Família' },
    ]);
    expect(report.expenses.map((e) => [e.accountName, e.amount])).toEqual([['Aposentadoria', 3000]]);

    const own = await b.report(family);
    expect([own.showsFree, own.accounts[0].balance]).toEqual([false, 195000]);
    expect(own.transfers.every((t) => t.reserveMove === null)).toBe(true);
  });
});
