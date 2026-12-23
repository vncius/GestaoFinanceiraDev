import { randomUUID } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calcAccountBalance } from '../../shared/utils/balance.utils';
import { BackupService } from '../backup/backup.service';
import { backupBundleSchema } from '../backup/backup.schemas';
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
import { AccountClosingService } from './account-closing.service';
import { balanceUpdateSchema } from './accounts.schemas';
import { Account } from './accounts.types';
import { BalanceUpdatesService } from './balance-updates.service';

// "Atualizar saldo" (etapa 7 de docs/analise-organizacao/2-proposta.md).

const TENANT = 'tenant-a';
const OTHER = 'tenant-b';
const TZ = 'America/Sao_Paulo';

class Repo<T extends { id: string; tenantId: string }> {
  items: T[] = [];
  async findAll(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId); }
  async findById(id: string, tenantId: string) { return this.items.find((i) => i.id === id && i.tenantId === tenantId) ?? null; }
  async create(d: T) { this.items.push(d); return d; }
  async update(id: string, d: Partial<T>, tenantId: string) {
    const i = this.items.findIndex((x) => x.id === id && x.tenantId === tenantId);
    if (i < 0) throw new Error(`not found: ${id}`);
    this.items[i] = { ...this.items[i], ...d };
    return this.items[i];
  }
  async replaceAll(tenantId: string, items: T[]) { this.items = [...this.items.filter((i) => i.tenantId !== tenantId), ...items]; }
}

// Quarta, 15/07/2026, 12h em São Paulo.
const setNow = (iso: string) => vi.setSystemTime(new Date(iso));
const TODAY = '2026-07-15';

function build() {
  const accounts = new Repo<Account>();
  const transactions = new Repo<FinancialTransaction>();
  const empty = () => new Repo<never>() as never;
  const service = new BalanceUpdatesService(accounts as never, transactions as never);
  const flow = new CashFlowService(transactions as never, accounts as never, empty(), empty());
  const dashboard = new DashboardService(flow, empty(), empty(), empty());
  const reports = new ReportsService(flow, dashboard, empty(), empty(), empty());
  const closing = new AccountClosingService(accounts as never, transactions as never, empty(), empty());
  const backup = new BackupService(
    accounts as never, empty(), empty(), { get: async () => null, upsert: async () => undefined } as never,
    transactions as never, empty(), empty(), empty(), empty(), empty(), empty(),
  );
  const account = (name: string, initialBalance: number, data: Partial<Account> = {}): Account => {
    const a: Account = {
      id: randomUUID(), tenantId: TENANT, name, accountTypeId: null, initialBalance, initialBalanceDate: '', active: true,
      autoReserveEnabled: false, autoReservePercentage: 0, autoReserveTargetAccountId: null, createdAt: '', updatedAt: '', ...data,
    };
    accounts.items.push(a);
    return a;
  };
  const tx = (type: TransactionType, amount: number, day: string, data: Partial<FinancialTransaction>) => {
    const now = new Date().toISOString();
    const t: FinancialTransaction = {
      id: randomUUID(), tenantId: TENANT, type, description: type, categoryId: null, amount,
      expectedDate: `${day}T00:00:00.000Z`, actualDate: `${day}T12:00:00.000Z`,
      status: data.targetAccountId ? TransactionStatus.RECEIVED : TransactionStatus.PAID,
      sourceAccountId: null, targetAccountId: null, originType: null, originId: null, transferGroupId: null, notes: null,
      recurrence: RecurrenceType.UNIQUE, recurringGroupId: null, recurringActive: true, createdAt: now, updatedAt: now, ...data,
    };
    transactions.items.push(t);
    return t;
  };
  const transfer = (from: Account, to: Account, amount: number, day: string, data: Partial<FinancialTransaction> = {}) => {
    const group = { transferGroupId: randomUUID(), ...data };
    tx(TransactionType.TRANSFER, amount, day, { sourceAccountId: from.id, ...group });
    return tx(TransactionType.TRANSFER, amount, day, { targetAccountId: to.id, ...group });
  };
  const save = (a: Account, balance: number, date = TODAY, reason: string | null = null) =>
    service.create(a.id, TENANT, { balance, date, reason }, TZ);
  const history = (a: Account) => service.getHistory(a.id, TENANT, TZ);
  const real = (a: Account) => calcAccountBalance(a, transactions.items);
  const one = (a: Account, month: number) => flow.getCashFlow(TENANT, { month, year: 2026, accountId: a.id });
  const all = (month: number) => flow.getConsolidatedCashFlow(TENANT, month, 2026);
  const home = () => dashboard.getDashboard(TENANT, { month: 7, year: 2026, upcomingDays: 15, evolutionMonths: 3 });
  const report = (month: number, a?: Account) => reports.getStatement(TENANT, { month, year: 2026, accountId: a?.id }, TZ);
  return { accounts, transactions, service, closing, backup, account, tx, transfer, save, history, real, one, all, home, report };
}

function expectClosed(s: CashFlowSummary) {
  expect(
    s.initialBalance + s.receivedIncome - s.paidPayments - s.paidExtraExpenses - s.paidCreditCardInvoices +
    s.transferInflow - s.transferOutflow + s.reserveExpenses - s.reserveIncome + s.adjustments +
    s.advanceIncome - s.advanceExpenses + s.advanceTransferInflow - s.advanceTransferOutflow,
  ).toBe(s.realizedBalance);
}

let b: ReturnType<typeof build>;
let main: Account;
let shop: Account;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow('2026-07-15T15:00:00.000Z');
  b = build();
  main = b.account('Principal', 1000000);
  shop = b.account('Marketplace', 100000, { isReserve: true });
});
afterEach(() => { vi.useRealTimers(); });

describe('Atualizar saldo — gravação', () => {
  it('aumento, queda e diferença zero viram ADJUSTMENT efetivado, e o saldo é o informado', async () => {
    for (const [balance, difference, status] of [
      [130000, 30000, 'RECEIVED'], [90000, -40000, 'PAID'], [90000, 0, 'RECEIVED'],
    ] as const) {
      const previousBalance = b.real(shop);
      const saved = await b.save(shop, balance, TODAY, '  Conferi  ');
      expect(saved).toMatchObject({ date: TODAY, previousBalance, balance, difference, reason: 'Conferi' });
      expect(b.transactions.items.at(-1)).toMatchObject({
        type: TransactionType.ADJUSTMENT, amount: Math.abs(difference), status, categoryId: null, notes: 'Conferi',
      });
      expect(b.real(shop)).toBe(balance);
      setNow(new Date(Date.now() + 60_000).toISOString());
    }
    expect((await b.history(shop)).updates.map((u) => u.difference)).toEqual([0, -40000, 30000]);
  });

  it('data passada: vale para o que estava feito até ela, e o que veio depois soma por cima', async () => {
    b.transfer(main, shop, 20000, '2026-06-10');
    b.transfer(main, shop, 5000, '2026-07-10');

    expect(await b.service.preview(shop.id, TENANT, '2026-06-30', undefined, TZ)).toEqual({ previousBalance: 120000, laterMovements: 5000 });
    const saved = await b.save(shop, 150000, '2026-06-30');

    expect(saved).toMatchObject({ previousBalance: 120000, difference: 30000 });
    expect(b.real(shop)).toBe(155000);
  });

  it('pendente não conta; feito adiantado conta no dia em que foi feito', async () => {
    b.transfer(main, shop, 7000, '2026-07-05', { status: TransactionStatus.PENDING, actualDate: null });
    // Aporte de agosto já feito em 12/07.
    b.transfer(main, shop, 20000, '2026-08-05', { actualDate: '2026-07-12T12:00:00.000Z' });
    // Reserva automática de uma entrada recebida antes: a data gravada é a prevista.
    b.transfer(main, shop, 1000, '2026-07-25', { actualDate: '2026-07-25T00:00:00.000Z' });

    expect(await b.save(shop, 121000)).toMatchObject({ previousBalance: 121000, difference: 0 });
    setNow('2026-07-28T15:00:00.000Z');
    expect((await b.history(shop)).updates[0]).toMatchObject({ previousBalance: 121000, balance: 121000 });
  });

  it('recusa data futura no fuso do usuário e data inválida', async () => {
    setNow('2026-07-16T01:00:00.000Z'); // ainda 15/07 em São Paulo
    await expect(b.save(shop, 1, '2026-07-16')).rejects.toMatchObject({ code: 'account.balanceUpdateInFuture', statusCode: 400 });
    await expect(b.service.preview(shop.id, TENANT, '2026-07-16', undefined, TZ)).rejects.toMatchObject({ code: 'account.balanceUpdateInFuture' });
    await expect(b.save(shop, 1, '2026-02-31')).rejects.toMatchObject({ code: 'account.balanceUpdateInvalidDate' });
    expect((await b.save(shop, 1, '2026-07-15')).balance).toBe(1);
    expect(balanceUpdateSchema.safeParse({ balance: -1, date: TODAY }).success).toBe(false);
    expect(balanceUpdateSchema.safeParse({ balance: 1.5, date: TODAY }).success).toBe(false);
    expect(balanceUpdateSchema.safeParse({ balance: 1, date: TODAY, reason: 'x'.repeat(501) }).success).toBe(false);
  });

  it('recusa conta comum, encerrada e de outro usuário, sem gravar nada', async () => {
    const closed = b.account('Antiga', 0, { isReserve: true, active: false, closedAt: '2026-07-01T00:00:00.000Z' });
    const foreign = b.account('Alheia', 0, { isReserve: true, tenantId: OTHER });
    await expect(b.save(main, 1)).rejects.toMatchObject({ code: 'account.balanceUpdateNotReserve', statusCode: 400 });
    await expect(b.save(closed, 1)).rejects.toMatchObject({ code: 'account.closed', statusCode: 409, params: { account: 'Antiga' } });
    await expect(b.save(foreign, 1)).rejects.toMatchObject({ code: 'account.notFound', statusCode: 404 });
    await expect(b.history(foreign)).rejects.toMatchObject({ code: 'account.notFound' });
    expect(b.transactions.items).toEqual([]);
  });

  it('isolamento: a atualização de um usuário não é vista, corrigida nem excluída por outro', async () => {
    const { id } = await b.save(shop, 1000);
    const foreign = b.account('Alheia', 0, { isReserve: true, tenantId: OTHER });
    const input = { balance: 5, date: TODAY };
    await expect(b.service.update(shop.id, id, OTHER, input, TZ)).rejects.toMatchObject({ statusCode: 404 });
    await expect(b.service.update(foreign.id, id, OTHER, input, TZ)).rejects.toMatchObject({ code: 'account.balanceUpdateNotFound' });
    await expect(b.service.remove(foreign.id, id, OTHER)).rejects.toMatchObject({ code: 'account.balanceUpdateNotFound' });
    expect((await b.service.getHistory(foreign.id, OTHER, TZ)).updates).toEqual([]);
    expect(b.real(shop)).toBe(1000);
  });
});

describe('Atualizar saldo — histórico', () => {
  it('duas no mesmo dia ficam na ordem em que foram salvas, e o aporte feito depois vem depois', async () => {
    await b.save(shop, 110000);
    setNow('2026-07-15T16:00:00.000Z');
    await b.save(shop, 105000);
    setNow('2026-07-15T17:00:00.000Z');
    // Aporte antigo marcado como feito pelo clique, no mesmo dia.
    b.transfer(main, shop, 50000, TODAY, { actualDate: '2026-07-15T17:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' });

    const { updates, currentBalance } = await b.history(shop);
    expect(updates.map((u) => [u.previousBalance, u.balance])).toEqual([[110000, 105000], [100000, 110000]]);
    expect(currentBalance).toBe(155000);
  });

  it('corrigir ou excluir algo antigo recalcula o que veio depois', async () => {
    const june = await b.save(shop, 120000, '2026-06-30');
    setNow('2026-07-15T15:01:00.000Z');
    await b.save(shop, 150000);

    expect(await b.service.preview(shop.id, TENANT, '2026-06-30', june.id, TZ)).toEqual({ previousBalance: 100000, laterMovements: 30000 });
    await b.service.update(shop.id, june.id, TENANT, { balance: 90000, date: '2026-06-30', reason: 'Digitei errado' }, TZ);
    expect(await b.history(shop)).toMatchObject({
      currentBalance: 120000,
      updates: [
        { previousBalance: 90000, balance: 120000, difference: 30000 },
        { id: june.id, previousBalance: 100000, balance: 90000, difference: -10000, reason: 'Digitei errado' },
      ],
    });

    await b.service.remove(shop.id, june.id, TENANT);
    expect((await b.history(shop)).updates).toMatchObject([{ previousBalance: 100000, balance: 130000, difference: 30000 }]);
    expect(b.real(shop)).toBe(130000);
    await expect(b.service.remove(shop.id, june.id, TENANT)).rejects.toMatchObject({ code: 'account.balanceUpdateNotFound' });
  });

  it('correção que muda a data mede o saldo no fim do novo dia', async () => {
    setNow('2026-07-01T15:00:00.000Z');
    const { id } = await b.save(shop, 100000, '2026-07-01');
    b.transfer(main, shop, 20000, '2026-07-10', { actualDate: '2026-07-10T18:00:00.000Z' });
    setNow('2026-07-15T15:00:00.000Z');

    const saved = await b.service.update(shop.id, id, TENANT, { balance: 125000, date: '2026-07-10' }, TZ);
    expect(saved).toMatchObject({ previousBalance: 120000, difference: 5000 });
    expect(b.real(shop)).toBe(125000);
  });

  it('resumo por mês separa aporte, ajuste e uso direto, com os meses parados', async () => {
    b.transfer(main, shop, 20000, '2026-04-10');
    await b.save(shop, 125000, '2026-04-30');
    b.tx(TransactionType.PAYMENT, 3000, '2026-06-08', { sourceAccountId: shop.id });
    b.transfer(shop, main, 2000, '2026-06-09');
    await b.save(shop, 120000, TODAY);

    const { months } = await b.history(shop);
    expect(months.map((m) => [m.month, m.contributions, m.adjustments, m.direct, m.updatesCount, m.balance])).toEqual([
      [7, 0, 0, 0, 1, 120000],
      [6, -2000, 0, -3000, 0, 120000],
      [5, 0, 0, 0, 0, 125000],
      [4, 20000, 5000, 0, 1, 125000],
    ]);
    // Sem movimento nenhum, só o mês atual com o saldo inicial.
    const fresh = b.account('Nova', 500, { isReserve: true });
    expect((await b.history(fresh)).months).toMatchObject([{ month: 7, year: 2026, balance: 500 }]);
  });
});

describe('Atualizar saldo — demais telas', () => {
  it('fechamentos da reserva em mês passado, atual e futuro, com o ajuste em linha própria', async () => {
    b.transfer(main, shop, 20000, '2026-06-10');
    b.transfer(main, shop, 4000, '2026-08-10', { status: TransactionStatus.PENDING, actualDate: null });
    await b.save(shop, 150000, '2026-06-30', 'Rendeu');
    await b.save(shop, 140000);

    const [june, july, august] = [await b.one(shop, 6), await b.one(shop, 7), await b.one(shop, 8)];
    for (const f of [june, july, august]) {
      expectClosed(f.summary);
      expect([f.summary.receivedIncome, f.summary.paidPayments, f.summary.pendingExpenses, f.summary.pendingSavings]).toEqual([0, 0, 0, 0]);
      expect([f.entries, f.payments, f.extraExpenses]).toEqual([[], [], []]);
    }
    expect(june.summary).toMatchObject({ initialBalance: 100000, transferInflow: 20000, adjustments: 30000, realizedBalance: 150000 });
    expect(june.adjustments).toMatchObject([{ accountId: shop.id, amount: 30000, reason: 'Rendeu' }]);
    expect(july.summary).toMatchObject({ initialBalance: 150000, adjustments: -10000, realizedBalance: 140000, projectedBalance: 140000 });
    expect(august.summary).toMatchObject({ initialBalance: 140000, adjustments: 0, projectedBalance: 144000 });
  });

  it('Início, consolidado e livre não mudam; só a reserva, Reservado e Total', async () => {
    b.tx(TransactionType.PAYMENT, 1000, '2026-07-02', { sourceAccountId: main.id });
    const [flow, home, account] = [await b.all(7), await b.home(), await b.one(main, 7)];
    await b.save(shop, 175000);

    expect(await b.all(7)).toEqual(flow);
    expect(await b.one(main, 7)).toEqual(account);
    const after = await b.home();
    expect(after).toEqual({ ...home, accounts: after.accounts });
    expect(after.accounts).toMatchObject({
      freeBalance: home.accounts.freeBalance, reservedBalance: 175000, totalBalance: home.accounts.totalBalance + 75000,
    });
  });

  it('conta que deixou de ser reserva: o total fecha com a linha própria e a atualização pode ser excluída', async () => {
    const { id } = await b.save(shop, 110000);
    await b.accounts.update(shop.id, { isReserve: false }, TENANT);

    const flow = await b.all(7);
    expectClosed(flow.summary);
    expect(flow).toMatchObject({ adjustments: [], summary: { adjustments: 10000, realizedBalance: 1110000 } });
    await expect(b.service.update(shop.id, id, TENANT, { balance: 1, date: TODAY }, TZ)).rejects.toMatchObject({ code: 'account.balanceUpdateNotReserve' });
    await b.service.remove(shop.id, id, TENANT);
    expect(b.real(shop)).toBe(100000);
  });

  it('relatório: traz os ajustes e o saldo da reserva fecha, nela e em todas as contas', async () => {
    b.transfer(main, shop, 20000, '2026-07-02');
    await b.save(shop, 150000, TODAY, 'Rendeu');

    for (const r of [await b.report(7), await b.report(7, shop)]) {
      expectClosed(r.summary);
      expect(r.adjustments).toMatchObject([{ accountName: 'Marketplace', reason: 'Rendeu', amount: 30000 }]);
      const row = r.accounts.find((a) => a.id === shop.id)!;
      expect(row.initialBalance + 20000 + r.adjustments[0].amount).toBe(row.balance);
      expect([r.incomes, r.expenses, r.categories.income, r.categories.expenses]).toEqual([[], [], [], []]);
    }
    expect((await b.report(7, main)).adjustments).toEqual([]);
  });

  it('zerar pelo ajuste libera o encerramento; depois nada muda sem reabrir, e o histórico segue visível', async () => {
    expect((await b.closing.getClosing(shop.id, TENANT)).blockers).toMatchObject([{ kind: 'BALANCE' }]);
    const { id } = await b.save(shop, 0);
    await b.closing.close(shop.id, TENANT);

    const refused = { code: 'account.closed', statusCode: 409, params: { account: 'Marketplace' } };
    await expect(b.save(shop, 1)).rejects.toMatchObject(refused);
    await expect(b.service.update(shop.id, id, TENANT, { balance: 1, date: TODAY }, TZ)).rejects.toMatchObject(refused);
    await expect(b.service.remove(shop.id, id, TENANT)).rejects.toMatchObject(refused);
    expect((await b.history(shop)).updates).toMatchObject([{ balance: 0, difference: -100000 }]);

    await b.closing.reopen(shop.id, TENANT);
    await b.service.remove(shop.id, id, TENANT);
    expect(b.real(shop)).toBe(100000);
  });

  it('backup leva e devolve as atualizações; um antigo, sem elas, restaura igual', async () => {
    await b.save(shop, 80000, '2026-06-30', 'Vendi menos');
    await b.save(shop, 80000);
    const before = await b.history(shop);
    const bundle = JSON.parse(JSON.stringify(await b.backup.exportBackup(TENANT)));

    b.transactions.items = [];
    await b.backup.importBackup(TENANT, backupBundleSchema.parse(bundle) as never);
    expect(await b.history(shop)).toEqual(before);

    const csv = await b.backup.exportTransactionsCsv(TENANT, { all: true });
    expect(csv).toContain('30/06/2026;Ajuste;Saldo atualizado;;Marketplace;;;-200,00;PAID');

    bundle.data.financialTransactions = [];
    await b.backup.importBackup(TENANT, backupBundleSchema.parse(bundle) as never);
    expect(await b.history(shop)).toMatchObject({ currentBalance: 100000, updates: [] });
  });
});
