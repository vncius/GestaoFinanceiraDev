import { randomUUID } from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { calcAccountBalance } from '../../shared/utils/balance.utils';
import { Account } from '../accounts/accounts.types';
import { BackupService } from '../backup/backup.service';
import { backupBundleSchema } from '../backup/backup.schemas';
import { CashFlowService } from '../cash-flow/cash-flow.service';
import { CashFlowSummary } from '../cash-flow/cash-flow.types';
import { DashboardService } from '../dashboard/dashboard.service';
import { DueType } from '../dashboard/dashboard.types';
import {
  FinancialTransaction,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { TransfersService } from './transfers.service';

// Transferência fixa mensal (etapa 4 de docs/analise-organizacao/2-proposta.md):
// da criação até Movimentações, Início e backup.

const TENANT = 'tenant-a';

// Como o MongoStore: { tenantId, id } é único e a segunda gravação falha com 11000.
class Repo<T extends { id: string; tenantId: string }> {
  items: T[] = [];
  rejected = 0;
  async findAll(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId); }
  async findActive(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId && (i as { active?: boolean }).active); }
  async findById(id: string, tenantId: string) { return this.items.find((i) => i.id === id && i.tenantId === tenantId) ?? null; }
  async create(d: T) { await this.createMany([d]); return d; }
  async createMany(d: T[]) {
    await Promise.resolve();
    for (const item of d) {
      if (this.items.some((i) => i.id === item.id && i.tenantId === item.tenantId)) {
        this.rejected++;
        throw Object.assign(new Error('duplicate key'), { code: 11000 });
      }
      this.items.push(item);
    }
    return d;
  }
  async update(id: string, d: Partial<T>, tenantId: string) {
    const i = this.items.findIndex((x) => x.id === id && x.tenantId === tenantId);
    if (i < 0) throw new Error(`not found: ${id}`);
    this.items[i] = { ...this.items[i], ...d };
    return this.items[i];
  }
  async replaceAll(tenantId: string, items: T[]) { this.items = [...this.items.filter((i) => i.tenantId !== tenantId), ...items]; }
  async findByTransferGroup(tenantId: string, g: string) {
    return this.items.filter((t) => t.tenantId === tenantId && (t as unknown as FinancialTransaction).transferGroupId === g);
  }
}

const at = (offset = 0) => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return { month: d.getMonth() + 1, year: d.getFullYear() };
};
const iso = (offset: number, day = 10) => {
  const { month, year } = at(offset);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00.000Z`;
};

function build() {
  const transactions = new Repo<FinancialTransaction>();
  const accounts = new Repo<Account>();
  const empty = () => new Repo<never>() as never;
  const service = new TransfersService(transactions as never, accounts as never);
  const flow = new CashFlowService(transactions as never, accounts as never, undefined, undefined, service);
  const dashboard = new DashboardService(flow, empty(), empty(), empty());
  const settings = { get: async () => null, upsert: async () => undefined };
  const backup = new BackupService(
    accounts as never, empty(), empty(), settings as never, transactions as never,
    empty(), empty(), empty(), empty(), empty(), empty(),
  );

  const account = (name: string, initialBalance = 0, data: Partial<Account> = {}): Account => {
    const a: Account = {
      id: randomUUID(), tenantId: TENANT, name, accountTypeId: null, initialBalance, initialBalanceDate: '', active: true,
      autoReserveEnabled: false, autoReservePercentage: 0, autoReserveTargetAccountId: null, createdAt: '', updatedAt: '', ...data,
    };
    accounts.items.push(a);
    return a;
  };
  const reserve = (name: string, data: Partial<Account> = {}) => account(name, 0, { isReserve: true, heldInAccountId: null, ...data });
  const input = (from: Account, to: Account, amount: number, date: string) => ({
    sourceAccountId: from.id, targetAccountId: to.id, amount, date, description: `${from.name} para ${to.name}`,
  });
  const monthly = (from: Account, to: Account, amount: number, date = iso(0), tenant = TENANT) =>
    service.createTransfer(tenant, { ...input(from, to, amount, date), recurrence: RecurrenceType.FIXED });
  const once = (from: Account, to: Account, amount: number, date: string) =>
    service.createTransfer(TENANT, input(from, to, amount, date));

  const all = (offset = 0, tenant = TENANT) => flow.getConsolidatedCashFlow(tenant, at(offset).month, at(offset).year);
  const one = (a: Account, offset = 0) =>
    flow.getCashFlow(TENANT, { month: at(offset).month, year: at(offset).year, accountId: a.id });
  const openMonth = (month: number, year: number) => flow.getConsolidatedCashFlow(TENANT, month, year);
  const home = (a?: Account) =>
    dashboard.getDashboard(TENANT, { ...at(), accountId: a?.id, upcomingDays: 15, evolutionMonths: 1 });

  // Pares da série, por mês, já conferindo que nenhuma perna ficou sozinha ou
  // diferente da irmã.
  const pairs = (tenant = TENANT) => {
    const groups = new Map<string, FinancialTransaction[]>();
    for (const t of transactions.items.filter((x) => x.tenantId === tenant && x.type === TransactionType.TRANSFER)) {
      groups.set(t.transferGroupId as string, [...(groups.get(t.transferGroupId as string) ?? []), t]);
    }
    return [...groups.values()].map((legs) => {
      expect(legs).toHaveLength(2);
      const out = legs.find((t) => t.sourceAccountId)!;
      const inn = legs.find((t) => t.targetAccountId)!;
      expect(out && inn, 'par completo').toBeTruthy();
      for (const k of ['amount', 'description', 'notes', 'expectedDate', 'recurringGroupId', 'recurringMonth', 'recurringDay', 'recurringActive'] as const) {
        expect(inn[k], k).toBe(out[k]);
      }
      const done = [TransactionStatus.PAID, TransactionStatus.RECEIVED];
      expect(done.includes(inn.status)).toBe(done.includes(out.status));
      expect(inn.status === TransactionStatus.CANCELED).toBe(out.status === TransactionStatus.CANCELED);
      return { groupId: out.transferGroupId as string, date: out.expectedDate.slice(0, 10), amount: out.amount, status: out.status, out, inn };
    }).sort((a, b) => a.date.localeCompare(b.date));
  };
  const live = () => pairs().filter((p) => p.status !== TransactionStatus.CANCELED);
  const real = (a: Account) => calcAccountBalance(a, transactions.items);
  return { transactions, accounts, service, flow, backup, account, reserve, monthly, once, all, one, openMonth, home, pairs, live, real };
}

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

let b: ReturnType<typeof build>;
let main: Account;
let truck: Account;
let retirement: Account;
beforeEach(() => {
  b = build();
  main = b.account('Principal', 500000);
  truck = b.account('Caminhão', 100000);
  retirement = b.reserve('Aposentadoria');
});

describe('Transferência fixa — geração', () => {
  it('cada mês ganha um par completo, pendente, com grupo próprio e a mesma série', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(3);

    const list = b.pairs();
    expect(list.map((p) => p.date)).toEqual([0, 1, 2, 3].map((o) => iso(o).slice(0, 10)));
    expect(list.every((p) => p.status === TransactionStatus.PENDING && p.out.actualDate === null)).toBe(true);
    expect(new Set(list.map((p) => p.groupId)).size).toBe(4);
    expect(new Set(list.map((p) => p.out.recurringGroupId)).size).toBe(1);
    expect(new Set(b.transactions.items.map((t) => t.id)).size).toBe(8);
  });

  it('nasce pendente mesmo com data de hoje ou passada, e vale entre contas comuns', async () => {
    await b.monthly(truck, main, 30000, iso(-1));
    await b.all();
    expect(b.pairs().map((p) => p.status)).toEqual(['PENDING', 'PENDING']);
    expect([b.real(main), b.real(truck)]).toEqual([500000, 100000]);
  });

  it('abrir o mesmo mês várias vezes não duplica', async () => {
    await b.monthly(main, retirement, 20000);
    for (const o of [2, 0, 1, 2, 2]) { await b.all(o); await b.one(main, o); await b.one(retirement, o); }
    await b.home();
    expect(b.pairs()).toHaveLength(3);
  });

  it('pedidos simultâneos deixam um par só por mês', async () => {
    await b.monthly(main, retirement, 20000);
    const results = await Promise.all([b.all(2), b.all(2), b.one(main, 2), b.one(retirement, 1), b.all(1)]);
    expect(b.pairs()).toHaveLength(3);
    // Houve disputa de verdade, e quem perdeu respondeu normalmente.
    expect(b.transactions.rejected).toBeGreaterThan(0);
    expect(results[0].transfers).toHaveLength(1);
  });

  it('erro que não é de duplicidade não é engolido', async () => {
    await b.monthly(main, retirement, 20000);
    b.transactions.createMany = async () => { throw new Error('banco fora do ar'); };
    await expect(b.all(1)).rejects.toThrow('banco fora do ar');
  });

  it.each([
    [31, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']],
    [30, ['2027-01-30', '2027-02-28', '2027-03-30', '2027-04-30', '2027-05-30']],
    [29, ['2027-01-29', '2027-02-28', '2027-03-29', '2027-04-29', '2027-05-29']],
  ])('dia %i em mês curto cai no último dia e volta ao normal depois', async (day, dates) => {
    await b.monthly(main, retirement, 20000, `2027-01-${day}T00:00:00.000Z`);
    // Um mês por vez: o ajuste de fevereiro não pode encurtar os seguintes.
    for (const m of [2, 3, 4, 5]) await b.openMonth(m, 2027);
    expect(b.pairs().map((p) => p.date)).toEqual(dates);
  });

  it('ano bissexto tem 29/02', async () => {
    await b.monthly(main, retirement, 20000, '2028-01-31T00:00:00.000Z');
    await b.openMonth(2, 2028);
    expect(b.pairs()[1].date).toBe('2028-02-29');
  });

  it('transferência avulsa continua igual: sem repetição e feita na hora quando a data já chegou', async () => {
    await b.once(main, retirement, 5000, iso(-1));
    await b.once(main, retirement, 7000, iso(1));
    const before = structuredClone(b.transactions.items);
    await b.all(4);
    expect(b.transactions.items).toEqual(before);
    expect(b.pairs().map((p) => [p.status, p.out.recurrence, p.out.recurringGroupId])).toEqual([
      ['PAID', 'UNIQUE', null], ['PENDING', 'UNIQUE', null],
    ]);
    await expect(b.service.updateTransfer(b.pairs()[1].groupId, TENANT, { amount: 1 })).resolves.toBeTruthy();
    await expect(b.service.deleteTransfer(b.pairs()[1].groupId, TENANT)).resolves.toBeUndefined();
  });

  it('não mistura usuários, mesmo com a mesma série restaurada nos dois', async () => {
    await b.monthly(main, retirement, 20000);
    for (const a of [main, retirement]) b.accounts.items.push({ ...a, tenantId: 'tenant-b' });
    b.transactions.items.push(...b.transactions.items.map((t) => ({ ...t, tenantId: 'tenant-b' })));

    await b.all(2);
    expect([b.pairs().length, b.pairs('tenant-b').length]).toEqual([3, 1]);
    await b.all(1, 'tenant-b');
    expect([b.pairs().length, b.pairs('tenant-b').length]).toEqual([3, 2]);
    await b.service.deleteTransfer(b.pairs()[0].groupId, TENANT, 'CURRENT_AND_FUTURE');
    expect(b.pairs('tenant-b').every((p) => p.status === 'PENDING' && p.out.recurringActive)).toBe(true);
    await expect(b.service.updateTransfer(b.pairs()[0].groupId, 'tenant-c', { amount: 1 }, 'CURRENT')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('Transferência fixa — marcar, editar e excluir', () => {
  it('marcar e desmarcar um mês vale para o par e não afeta os outros', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(2);
    const [, second] = b.pairs();
    await b.service.settleTransfer(second.groupId, TENANT);
    expect(b.pairs().map((p) => [p.out.status, p.inn.status])).toEqual([
      ['PENDING', 'PENDING'], ['PAID', 'RECEIVED'], ['PENDING', 'PENDING'],
    ]);
    expect([b.real(main), b.real(retirement)]).toEqual([480000, 20000]);
    await b.service.revertTransfer(second.groupId, TENANT);
    expect(b.pairs().every((p) => p.status === 'PENDING')).toBe(true);
    expect(b.real(main)).toBe(500000);
  });

  it('sem escopo, editar e excluir são recusados', async () => {
    const { transferGroupId } = await b.monthly(main, retirement, 20000);
    await expect(b.service.updateTransfer(transferGroupId, TENANT, { amount: 1 })).rejects.toMatchObject({ code: 'transaction.updateScopeRequired' });
    await expect(b.service.deleteTransfer(transferGroupId, TENANT)).rejects.toMatchObject({ code: 'transaction.deleteScopeRequired' });
    expect(b.pairs()).toMatchObject([{ amount: 20000, status: 'PENDING' }]);
  });

  it('editar só este não passa para os próximos, mesmo sendo o último mês gerado', async () => {
    const { transferGroupId } = await b.monthly(main, retirement, 20000);
    await b.service.updateTransfer(transferGroupId, TENANT, { amount: 50000, date: iso(0, 15), targetAccountId: truck.id }, 'CURRENT');
    await b.all(2);
    expect(b.pairs().map((p) => [p.date, p.amount, p.inn.targetAccountId])).toEqual([
      [iso(0, 15).slice(0, 10), 50000, truck.id],
      [iso(1).slice(0, 10), 20000, retirement.id],
      [iso(2).slice(0, 10), 20000, retirement.id],
    ]);
  });

  it('levar um mês para outro mês não pula nem duplica nenhum', async () => {
    const { transferGroupId } = await b.monthly(main, retirement, 20000);
    await b.service.updateTransfer(transferGroupId, TENANT, { date: iso(3, 2) }, 'CURRENT');
    await b.all(3);
    expect(b.pairs().map((p) => p.date)).toEqual([iso(1), iso(2), iso(3, 2), iso(3)].map((d) => d.slice(0, 10)));
  });

  it('editar este e os próximos muda as duas pontas daqui em diante, inclusive os meses que ainda vão nascer', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(2);
    const second = b.pairs()[1];
    await b.service.updateTransfer(second.groupId, TENANT, {
      amount: 35000, description: 'Previdência', notes: 'nova', sourceAccountId: truck.id, targetAccountId: retirement.id, date: iso(1, 5),
    }, 'CURRENT_AND_FUTURE');
    await b.all(3);
    expect(b.pairs().map((p) => [p.date, p.amount, p.out.description, p.out.sourceAccountId])).toEqual([
      [iso(0).slice(0, 10), 20000, 'Principal para Aposentadoria', main.id],
      ...[1, 2, 3].map((o) => [iso(o, 5).slice(0, 10), 35000, 'Previdência', truck.id]),
    ]);
  });

  it('salvar sem mexer na data em mês curto não troca o dia da série', async () => {
    await b.monthly(main, retirement, 20000, '2027-01-31T00:00:00.000Z');
    await b.openMonth(2, 2027);
    const feb = b.pairs()[1];
    await b.service.updateTransfer(feb.groupId, TENANT, { amount: 25000, date: '2027-02-28T00:00:00.000Z' }, 'CURRENT_AND_FUTURE');
    await b.openMonth(3, 2027);
    expect(b.pairs().map((p) => [p.date, p.amount])).toEqual([['2027-01-31', 20000], ['2027-02-28', 25000], ['2027-03-31', 25000]]);
  });

  it('o que já foi feito não muda ao editar ou excluir este e os próximos', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(1);
    const [first, second] = b.pairs();
    await b.service.settleTransfer(first.groupId, TENANT);
    await b.service.settleTransfer(second.groupId, TENANT);

    // Todos os meses gerados já feitos: o valor novo vale a partir do seguinte.
    await b.service.updateTransfer(first.groupId, TENANT, { amount: 99900 }, 'CURRENT_AND_FUTURE');
    await b.all(3);
    expect(b.pairs().map((p) => [p.amount, p.status])).toEqual([
      [20000, 'PAID'], [20000, 'PAID'], [99900, 'PENDING'], [99900, 'PENDING'],
    ]);

    await b.service.deleteTransfer(first.groupId, TENANT, 'CURRENT_AND_FUTURE');
    await b.all(5);
    expect(b.live().map((p) => [p.amount, p.status])).toEqual([[20000, 'PAID'], [20000, 'PAID']]);
    expect(b.real(main)).toBe(460000);
  });

  it('corrigir só este num mês já feito não o desmarca', async () => {
    await b.monthly(main, retirement, 20000, iso(1));
    const [p] = b.pairs();
    await b.service.settleTransfer(p.groupId, TENANT);
    await b.service.updateTransfer(p.groupId, TENANT, { amount: 21000, date: iso(1) }, 'CURRENT');
    expect(b.pairs()[0]).toMatchObject({ amount: 21000, status: 'PAID' });
  });

  it('um mês excluído sozinho não volta, e os seguintes continuam', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(1);
    const second = b.pairs()[1];
    await b.service.deleteTransfer(second.groupId, TENANT, 'CURRENT');
    for (const o of [1, 1, 3, 1]) await b.all(o);
    expect(b.live().map((p) => p.date)).toEqual([0, 2, 3].map((o) => iso(o).slice(0, 10)));
    expect((await b.all(1)).transfers).toEqual([]);
  });

  it('editar os próximos depois de excluir o último mês gerado vale para os que nascem', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(1);
    const [first, second] = b.pairs();
    await b.service.deleteTransfer(second.groupId, TENANT, 'CURRENT');
    await b.service.updateTransfer(first.groupId, TENANT, { amount: 30000 }, 'CURRENT_AND_FUTURE');
    await b.all(3);
    expect(b.live().map((p) => p.amount)).toEqual([30000, 30000, 30000]);
  });

  it('excluir este e os próximos encerra a série', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(3);
    await b.service.deleteTransfer(b.pairs()[1].groupId, TENANT, 'CURRENT_AND_FUTURE');
    await b.all(6);
    expect(b.live().map((p) => p.date)).toEqual([iso(0).slice(0, 10)]);
    expect(b.pairs()).toHaveLength(4);
  });

  it('um mês feito não é excluído sem desmarcar antes', async () => {
    await b.monthly(main, retirement, 20000);
    const [p] = b.pairs();
    await b.service.settleTransfer(p.groupId, TENANT);
    await expect(b.service.deleteTransfer(p.groupId, TENANT, 'CURRENT')).rejects.toMatchObject({ code: 'transfer.settledCannotDelete' });
  });

  it('"Limpar mês": excluir um item da série que já saiu junto com outro não dá erro', async () => {
    await b.monthly(main, retirement, 20000);
    const [first] = b.pairs();
    await b.service.updateTransfer(first.groupId, TENANT, { date: iso(1, 2) }, 'CURRENT');
    const list = (await b.all(1)).transfers;
    expect(list).toHaveLength(2);
    for (const t of list) await b.service.deleteTransfer(t.transferGroupId, TENANT, 'CURRENT_AND_FUTURE');
    expect((await b.all(1)).transfers).toEqual([]);
    await b.all(4);
    expect(b.live()).toEqual([]);
  });
});

describe('Transferência fixa — conta inativa e backup', () => {
  it('conta desativada, de qualquer ponta, para a geração e não deixa perna sozinha', async () => {
    await b.monthly(main, retirement, 20000);
    await b.monthly(truck, main, 30000);
    await b.all(1);
    retirement.active = false;
    truck.active = false;
    await b.all(4);
    expect(b.pairs()).toHaveLength(4);
    // O que já existia continua excluível dos dois lados.
    for (const p of b.pairs().slice(0, 2)) await b.service.deleteTransfer(p.groupId, TENANT, 'CURRENT_AND_FUTURE');
    expect(b.live()).toEqual([]);
  });

  it('exportar e restaurar mantém a série e não duplica os meses', async () => {
    await b.monthly(main, retirement, 20000, iso(0, 31 > new Date(at().year, at().month, 0).getDate() ? 28 : 31));
    await b.all(1);
    await b.service.deleteTransfer(b.pairs()[1].groupId, TENANT, 'CURRENT');
    const bundle = JSON.parse(JSON.stringify(await b.backup.exportBackup(TENANT)));
    const before = b.pairs();
    await b.backup.importBackup(TENANT, backupBundleSchema.parse(bundle) as never);
    expect(b.pairs()).toEqual(before);
    await b.all(2);
    expect(b.pairs()).toHaveLength(3);
    expect(b.live()).toHaveLength(2);
  });

  const restoreWithout = async (drop: (t: FinancialTransaction) => boolean) => {
    const bundle = await b.backup.exportBackup(TENANT);
    bundle.data.financialTransactions = bundle.data.financialTransactions.filter((t) => !drop(t));
    return b.backup.importBackup(TENANT, bundle);
  };

  it('backup com perna pendente sem par: ela sai e o mês nasce de novo completo', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(1);
    const incoming = b.pairs()[1].inn.id;
    const { counts } = await restoreWithout((t) => t.id === incoming);
    expect(counts.financialTransactions).toBe(2);
    await b.all(2);
    expect(b.pairs().map((p) => p.status)).toEqual(['PENDING', 'PENDING', 'PENDING']);
  });

  it('backup com perna já feita sem par: o saldo fica e o mês não é gerado por cima', async () => {
    await b.monthly(main, retirement, 20000);
    await b.all(1);
    await b.service.settleTransfer(b.pairs()[1].groupId, TENANT);
    const incoming = b.pairs()[1].inn.id;
    await restoreWithout((t) => t.id === incoming);
    await b.all(2);
    expect(b.real(main)).toBe(480000);
    expect(b.transactions.items.filter((t) => t.expectedDate.slice(0, 7) === iso(1).slice(0, 7))).toHaveLength(1);
    expect(b.transactions.items.filter((t) => t.expectedDate.slice(0, 7) === iso(2).slice(0, 7))).toHaveLength(2);
  });

  it('série sem nenhum par completo não gera nada', async () => {
    await b.monthly(main, retirement, 20000);
    await b.service.settleTransfer(b.pairs()[0].groupId, TENANT);
    await restoreWithout((t) => !!t.targetAccountId);
    await b.all(3);
    expect(b.transactions.items).toHaveLength(1);
  });

  it('backup recusa mês e dia da série inválidos', () => {
    const bundle = (extra: object) => ({
      version: 1, exportedAt: '', data: { accounts: [], categories: [], settings: [], creditCards: [], creditCardEntries: [], creditCardInstallments: [], creditCardInvoices: [], financialTransactions: [{ id: 't', ...extra }] },
    });
    expect(backupBundleSchema.safeParse(bundle({ recurringMonth: '2027-02', recurringDay: 31 })).success).toBe(true);
    expect(backupBundleSchema.safeParse(bundle({})).success).toBe(true);
    expect(backupBundleSchema.safeParse(bundle({ recurringMonth: '2027-13' })).success).toBe(false);
    expect(backupBundleSchema.safeParse(bundle({ recurringDay: 0 })).success).toBe(false);
  });
});

describe('Falta guardar e previsto', () => {
  it('soma só os aportes pendentes do mês, por conta e em "Todas"', async () => {
    const family = b.reserve('Família', { heldInAccountId: main.id });
    await b.monthly(main, retirement, 20000);
    await b.monthly(truck, family, 5000);
    await b.monthly(truck, main, 30000);
    await b.once(retirement, main, 9000, iso(1));

    const pick = (s: CashFlowSummary) => [s.pendingSavings, s.pendingSavingsCount, s.pendingExpenses];
    // Mês seguinte: tem também uma retirada pendente, que não abate.
    for (const o of [0, 1]) {
      expect(pick((await b.all(o)).summary)).toEqual([25000, 2, 0]);
      expect(pick((await b.one(main, o)).summary)).toEqual([20000, 1, 0]);
      expect(pick((await b.one(truck, o)).summary)).toEqual([5000, 1, 0]);
      expect(pick((await b.one(retirement, o)).summary)).toEqual([0, 0, 0]);
    }
    const saving = (await b.all()).transfers.find((t) => t.counterpartAccountId === retirement.id)!;
    expect(saving.recurrence).toBe('FIXED');
    await b.service.settleTransfer(saving.transferGroupId, TENANT);
    expect(pick((await b.all()).summary)).toEqual([5000, 1, 0]);
  });

  it('o previsto conta cada aporte uma vez, inclusive o adiantado, e as somas fecham', async () => {
    await b.monthly(main, retirement, 20000);
    await b.monthly(truck, main, 30000);

    const check = async () => {
      for (const o of [-1, 0, 1, 2]) {
        for (const r of [await b.all(o), await b.one(main, o), await b.one(truck, o), await b.one(retirement, o)]) expectClosed(r.summary);
      }
    };
    await check();
    // Livre: 600.000 hoje; 20.000 a menos por mês. A transferência entre comuns se anula.
    const projected = async () => [(await b.all(0)).summary.projectedBalance, (await b.all(1)).summary.projectedBalance, (await b.all(2)).summary.projectedBalance];
    expect(await projected()).toEqual([580000, 560000, 540000]);
    expect((await b.one(main, 2)).summary.projectedBalance).toBe(500000 - 3 * 20000 + 3 * 30000);

    const next = b.pairs().find((p) => p.inn.targetAccountId === retirement.id && p.date === iso(1).slice(0, 10))!;
    await b.service.settleTransfer(next.groupId, TENANT);
    await check();
    expect(await projected()).toEqual([560000, 560000, 540000]);
    expect((await b.all()).summary).toMatchObject({ realizedBalance: 580000, advanceReserveTransfers: -20000, pendingSavings: 20000 });
  });
});

describe('Início — aportes e transferências pendentes', () => {
  const day = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T00:00:00.000Z`;
  };

  it('aparecem uma vez por par, identificados e fora dos totais a pagar', async () => {
    await b.monthly(main, retirement, 20000, day(-3));
    await b.monthly(truck, main, 30000, day(2));
    await b.once(retirement, main, 9000, day(1));
    await b.once(main, retirement, 1000, day(40));

    const { upcomingDues, monthSummary, alerts } = await b.home();
    const transfers = upcomingDues.filter((d) => d.dueDate <= day(15));
    expect(transfers.slice(0, 2).map((d) => [d.type, d.sourceAccountName, d.targetAccountName, d.amount, d.overdue])).toEqual([
      [DueType.SAVING, 'Principal', 'Aposentadoria', 20000, true],
      [DueType.TRANSFER, 'Caminhão', 'Principal', 30000, false],
    ]);
    expect(upcomingDues.some((d) => d.amount === 9000 || d.amount === 1000)).toBe(false);
    expect([monthSummary.pendingExpenses, monthSummary.pendingExpensesCount, alerts]).toEqual([0, 0, []]);
  });

  it('por conta: o aporte só na conta de onde sai; entre contas comuns, nas duas', async () => {
    await b.monthly(main, retirement, 20000, day(1));
    await b.monthly(truck, main, 30000, day(2));
    const types = async (a: Account) => [...new Set((await b.home(a)).upcomingDues.map((d) => d.type))];
    expect(await types(main)).toEqual([DueType.SAVING, DueType.TRANSFER]);
    expect(await types(truck)).toEqual([DueType.TRANSFER]);
  });

  it('feito, some da lista', async () => {
    const { transferGroupId } = await b.monthly(main, retirement, 20000, day(1));
    await b.service.settleTransfer(transferGroupId, TENANT);
    expect((await b.home()).upcomingDues.filter((d) => d.id === transferGroupId)).toEqual([]);
  });
});
