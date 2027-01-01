import { randomUUID } from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { calcAccountBalance } from '../../shared/utils/balance.utils';
import { AccountType } from '../account-types/account-types.types';
import { BackupService } from '../backup/backup.service';
import { backupBundleSchema } from '../backup/backup.schemas';
import { CashFlowService } from '../cash-flow/cash-flow.service';
import { invoiceTaxOriginId } from '../cash-flow/invoice-tax.utils';
import { CategoryType } from '../categories/categories.types';
import { CreditCardsService } from '../credit-cards/credit-cards.service';
import {
  CardEntryType,
  CreditCard,
  CreditCardEntry,
  CreditCardInstallment,
  CreditCardInvoice,
  InvoiceStatus,
} from '../credit-cards/credit-cards.types';
import { DashboardService } from '../dashboard/dashboard.service';
import {
  FinancialTransaction,
  OriginType,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { ReportsService } from '../reports/reports.service';
import { TransfersService } from '../transfers/transfers.service';
import { AccountClosingService } from './account-closing.service';
import { AccountResetService } from './account-reset.service';
import { AccountsService } from './accounts.service';
import { Account } from './accounts.types';

// Encerrar conta (etapa 6 de docs/analise-organizacao/2-proposta.md): os
// impedimentos, o que fica travado e o histórico que não pode mudar.

const TENANT = 'tenant-a';
const OTHER = 'tenant-b';

class Repo<T extends { id: string; tenantId: string }> {
  items: T[] = [];
  async findAll(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId); }
  async findActive(tenantId: string) { return (await this.findAll(tenantId)).filter((i) => (i as { active?: boolean }).active); }
  async findById(id: string, tenantId: string) { return this.items.find((i) => i.id === id && i.tenantId === tenantId) ?? null; }
  async create(d: T) { this.items.push(d); return d; }
  async createMany(d: T[]) { this.items.push(...d); return d; }
  async update(id: string, d: Partial<T>, tenantId: string) {
    const i = this.items.findIndex((x) => x.id === id && x.tenantId === tenantId);
    if (i < 0) throw new Error(`not found: ${id}`);
    this.items[i] = { ...this.items[i], ...d };
    return this.items[i];
  }
  async replaceAll(tenantId: string, items: T[]) { this.items = [...this.items.filter((i) => i.tenantId !== tenantId), ...items]; }
  protected async where(tenantId: string, match: Partial<T>) {
    return (await this.findAll(tenantId)).filter((i) => Object.entries(match).every(([k, v]) => i[k as keyof T] === v));
  }
}
class Transactions extends Repo<FinancialTransaction> {
  async deleteMany(ids: string[], tenantId: string) { this.items = this.items.filter((t) => t.tenantId !== tenantId || !ids.includes(t.id)); }
  findByTransferGroup(t: string, transferGroupId: string) { return this.where(t, { transferGroupId }); }
  findByOrigin(t: string, originType: OriginType, originId: string) { return this.where(t, { originType, originId }); }
}
class Entries extends Repo<CreditCardEntry> {
  findByCardId(t: string, creditCardId: string) { return this.where(t, { creditCardId }); }
}
class Installments extends Repo<CreditCardInstallment> {
  findByEntryId(t: string, creditCardEntryId: string) { return this.where(t, { creditCardEntryId }); }
  findByInvoiceId(t: string, creditCardInvoiceId: string) { return this.where(t, { creditCardInvoiceId }); }
  findByMonth(t: string, month: number, year: number) { return this.where(t, { month, year }); }
}
class Invoices extends Repo<CreditCardInvoice> {
  async findByCardAndMonth(t: string, creditCardId: string, month: number, year: number) {
    return (await this.where(t, { creditCardId, month, year }))[0] ?? null;
  }
}

const at = (offset = 0) => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return { month: d.getMonth() + 1, year: d.getFullYear() };
};
const iso = (offset = 0, day = 10) => {
  const { month, year } = at(offset);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00.000Z`;
};

function build() {
  const accounts = new Repo<Account>();
  const transactions = new Transactions();
  const cards = new Repo<CreditCard>();
  const entries = new Entries();
  const installments = new Installments();
  const invoices = new Invoices();
  const categories = new Repo<never>();
  const empty = () => new Repo<never>() as never;
  const category = randomUUID();
  const cat = (id: string, type: CategoryType) => ({ id, tenantId: TENANT, name: type, type, active: true }) as never;
  categories.items.push(cat(category, CategoryType.EXPENSE));

  const transfers = new TransfersService(transactions as never, accounts as never);
  const flow = new CashFlowService(transactions as never, accounts as never, invoices as never, cards as never, transfers);
  const dashboard = new DashboardService(flow, categories as never, entries as never, installments as never);
  const reports = new ReportsService(flow, dashboard, categories as never, entries as never, installments as never);
  const accountsService = new AccountsService(accounts as never);
  const closing = new AccountClosingService(accounts as never, transactions as never, cards as never, invoices as never);
  const resetService = new AccountResetService(accounts as never, transactions as never, closing);
  const creditCards = new CreditCardsService(
    cards as never, entries as never, installments as never, invoices as never, transactions as never, categories as never, accounts as never,
  );
  const backup = new BackupService(
    accounts as never, new Repo<AccountType>() as never, categories as never,
    { get: async () => null, upsert: async () => undefined } as never,
    transactions as never, cards as never, entries as never, installments as never, invoices as never, empty(), empty(),
  );

  const account = (name: string, data: Partial<Account> = {}): Account => {
    const a: Account = {
      id: randomUUID(), tenantId: TENANT, name, accountTypeId: null, initialBalance: 0, initialBalanceDate: '', active: true,
      autoReserveEnabled: false, autoReservePercentage: 0, autoReserveTargetAccountId: null, createdAt: '', updatedAt: '', ...data,
    };
    accounts.items.push(a);
    return a;
  };
  const get = (a: Account) => accounts.items.find((x) => x.id === a.id)!;
  const tx = (type: TransactionType, amount: number, data: Partial<FinancialTransaction>): FinancialTransaction => {
    const t: FinancialTransaction = {
      id: randomUUID(), tenantId: TENANT, type, description: type, categoryId: category, amount, expectedDate: iso(),
      actualDate: null, status: type === TransactionType.INCOME ? TransactionStatus.RECEIVED : TransactionStatus.PAID,
      sourceAccountId: null, targetAccountId: null, originType: null, originId: null, transferGroupId: null, notes: null,
      recurrence: RecurrenceType.UNIQUE, recurringGroupId: null, recurringActive: true, createdAt: '', updatedAt: '', ...data,
    };
    transactions.items.push(t);
    return t;
  };
  const pay = (a: Account, amount: number, offset = 0, data: Partial<FinancialTransaction> = {}) =>
    tx(TransactionType.PAYMENT, amount, { sourceAccountId: a.id, expectedDate: iso(offset), ...data });
  const receive = (a: Account, amount: number, offset = 0, data: Partial<FinancialTransaction> = {}) =>
    tx(TransactionType.INCOME, amount, { targetAccountId: a.id, expectedDate: iso(offset), ...data });
  const transfer = async (from: Account, to: Account, amount: number, offset = 0, fixed = false) =>
    (await transfers.createTransfer(TENANT, {
      sourceAccountId: from.id, targetAccountId: to.id, amount, date: iso(offset, 1), description: `${from.name} para ${to.name}`,
      ...(fixed ? { recurrence: RecurrenceType.FIXED } : {}),
    })).transferGroupId;
  const card = (name: string, payer: Account, data: Partial<CreditCard> = {}): CreditCard => {
    const c: CreditCard = {
      id: randomUUID(), tenantId: TENANT, name, bank: '', closingDay: 28, dueDay: 5, limit: 0,
      defaultPaymentAccountId: payer.id, active: true, createdAt: '', updatedAt: '', ...data,
    };
    cards.items.push(c);
    return c;
  };
  const buy = (c: CreditCard, totalAmount: number, offset = 0) =>
    creditCards.createEntry(c.id, TENANT, {
      description: 'Compra', expenseCategoryId: category, totalAmount, purchaseDate: iso(offset, 2), entryType: CardEntryType.CASH,
    });

  const blockers = async (a: Account) => (await closing.getClosing(a.id, TENANT)).blockers;
  const close = (a: Account) => closing.close(a.id, TENANT);
  const all = (offset = 0) => flow.getConsolidatedCashFlow(TENANT, at(offset).month, at(offset).year);
  const one = (a: Account, offset = 0) => flow.getCashFlow(TENANT, { ...at(offset), accountId: a.id });
  const home = (offset = 0) => dashboard.getDashboard(TENANT, { ...at(offset), upcomingDays: 15, evolutionMonths: 3 });
  const report = (offset = 0, a?: Account) => reports.getStatement(TENANT, { ...at(offset), accountId: a?.id });
  return {
    accounts, transactions, cards, entries, installments, invoices, category, transfers, flow, accountsService, closing, resetService, creditCards, backup,
    account, get, tx, pay, receive, transfer, card, buy, blockers, close, all, one, home, report,
  };
}

const PENDING = { status: TransactionStatus.PENDING };
const FIXED = { recurrence: RecurrenceType.FIXED };
const CLOSED = { code: 'account.closed', statusCode: 409, params: { account: 'PJ' } };

let b: ReturnType<typeof build>;
let main: Account;
let pj: Account;
beforeEach(() => {
  b = build();
  main = b.account('Principal', { initialBalance: 100000 });
  pj = b.account('PJ');
});

describe('Encerrar conta — cada impedimento sozinho', () => {
  // Confere a lista, que o servidor recusa e que nada foi gravado.
  const expectOnly = async (a: Account, blocker: object) => {
    expect(await b.blockers(a)).toEqual([expect.objectContaining(blocker)]);
    await expect(b.close(a)).rejects.toMatchObject({ code: 'account.closeBlocked', statusCode: 409 });
    expect(b.get(a)).toMatchObject({ active: true });
    expect(b.get(a).closedAt).toBeUndefined();
  };

  it('saldo diferente de zero, para cima ou para baixo', async () => {
    b.receive(pj, 500);
    await expectOnly(pj, { kind: 'BALANCE', amount: 500 });
    b.pay(pj, 800);
    await expectOnly(pj, { kind: 'BALANCE', amount: -300 });
  });

  it('lançamentos pendentes em qualquer mês, com o primeiro mês', async () => {
    b.pay(pj, 100, 8, PENDING);
    b.receive(pj, 100, -7, PENDING);
    b.tx(TransactionType.EXTRA_EXPENSE, 100, { sourceAccountId: pj.id, ...PENDING });
    await expectOnly(pj, { kind: 'PENDING_ENTRIES', count: 3, ...at(-7) });
  });

  it('transferência pendente, de qualquer ponta, conta uma vez por par', async () => {
    await b.transfer(pj, main, 100, 2);
    await b.transfer(main, pj, 100, 3);
    await expectOnly(pj, { kind: 'PENDING_TRANSFERS', count: 2, ...at(2) });
  });

  it('imposto pendente das notas dela, mesmo pago por outra conta', async () => {
    const tax = b.pay(main, 600, 1, {
      ...PENDING, originType: OriginType.INVOICE_TAX, originId: invoiceTaxOriginId(pj.id, at(0)),
    });
    await expectOnly(pj, { kind: 'PENDING_TAXES', count: 1, accountId: main.id, ...at(1) });
    await b.transactions.update(tax.id, { sourceAccountId: pj.id, originId: invoiceTaxOriginId(main.id, at(0)) }, TENANT);
    await expectOnly(pj, { kind: 'PENDING_TAXES', count: 1, accountId: pj.id });
  });

  it('fatura em aberto, inclusive de cartão já removido', async () => {
    const card = b.card('Nubank', pj);
    await b.buy(card, 900, -1);
    await b.creditCards.softDelete(card.id, TENANT);
    await expectOnly(pj, { kind: 'PENDING_INVOICES', count: 1, ...at(-1) });

    // E dá para resolver: a fatura do cartão removido ainda pode ser paga.
    await b.creditCards.payInvoice(card.id, b.invoices.items[0].id, TENANT, {});
    b.receive(pj, 900);
    expect(await b.blockers(pj)).toEqual([]);
  });

  it('fatura sem valor não impede', async () => {
    const card = b.card('Nubank', pj);
    const { entry } = await b.buy(card, 900);
    await b.creditCards.deleteEntry(card.id, entry.id, TENANT);
    await b.creditCards.softDelete(card.id, TENANT);
    expect(await b.blockers(pj)).toEqual([]);
  });

  it('série fixa ativa com tudo feito: aponta o mês seguinte, onde ela pode ser encerrada', async () => {
    b.receive(pj, 100);
    b.pay(pj, 100, 0, { ...FIXED, recurringGroupId: 'g', description: 'Contador' });
    await expectOnly(pj, { kind: 'FIXED_SERIES', count: 1, items: [{ id: expect.any(String), name: 'Contador' }], ...at(1) });

    await b.all(1); // abrir o mês cria a ocorrência pendente
    const next = b.transactions.items.find((t) => t.status === TransactionStatus.PENDING)!;
    await b.flow.deletePayment(next.id, TENANT, 'CURRENT_AND_FUTURE', at(1).month, at(1).year);
    expect(await b.blockers(pj)).toEqual([]);
  });

  it('série fixa que passou para outra conta não impede', async () => {
    b.receive(pj, 100, -1);
    b.pay(pj, 100, -1, { ...FIXED, recurringGroupId: 'g' });
    b.pay(main, 100, 0, { ...FIXED, recurringGroupId: 'g' });
    expect(await b.blockers(pj)).toEqual([]);
  });

  it.each(['origem', 'destino'])('transferência mensal com a conta na ponta %s', async (end) => {
    const from = end === 'origem' ? pj : main;
    const to = end === 'origem' ? main : pj;
    await b.transfers.settleTransfer(await b.transfer(from, to, 100, 0, true), TENANT);
    await b.transfer(to, from, 100);
    await expectOnly(pj, { kind: 'MONTHLY_TRANSFERS', count: 1, ...at(1) });

    await b.all(1);
    const next = b.transactions.items.find((t) => t.status === TransactionStatus.PENDING)!;
    await b.transfers.deleteTransfer(next.transferGroupId!, TENANT, 'CURRENT_AND_FUTURE');
    expect(await b.blockers(pj)).toEqual([]);
  });

  it('cartão ativo que a usa como pagadora', async () => {
    const card = b.card('Nubank', pj);
    await expectOnly(pj, { kind: 'PAYS_CARDS', count: 1, items: [{ id: card.id, name: 'Nubank' }] });
    await b.creditCards.update(card.id, { defaultPaymentAccountId: main.id }, TENANT);
    expect(await b.blockers(pj)).toEqual([]);
  });

  it('reserva guardada nela', async () => {
    const family = b.account('Família', { isReserve: true, heldInAccountId: pj.id });
    await expectOnly(pj, { kind: 'HOLDS_RESERVES', count: 1, items: [{ id: family.id, name: 'Família' }] });
  });

  it('reserva automática que sai dela ou entra nela', async () => {
    const auto = (to: Account) => ({ autoReserveEnabled: true, autoReservePercentage: 10, autoReserveTargetAccountId: to.id });
    await b.accounts.update(pj.id, auto(main), TENANT);
    await expectOnly(pj, { kind: 'AUTO_RESERVE', items: [{ id: pj.id, name: 'PJ' }] });
    await b.accounts.update(pj.id, { autoReserveEnabled: false }, TENANT);
    await b.accounts.update(main.id, auto(pj), TENANT);
    await expectOnly(pj, { kind: 'AUTO_RESERVE', items: [{ id: main.id, name: 'Principal' }] });
  });

  it('a última conta comum, mesmo havendo reserva; a reserva pode ser encerrada', async () => {
    const family = b.account('Família', { isReserve: true });
    await b.close(pj);
    await b.accounts.update(main.id, { initialBalance: 0 }, TENANT);
    await expectOnly(main, { kind: 'LAST_ACCOUNT', count: 1 });
    expect(await b.close(family)).toMatchObject({ active: false, closedAt: expect.any(String) });
  });

  it('reserva com saldo ou com transferência pendente não encerra', async () => {
    const family = b.account('Família', { isReserve: true, heldInAccountId: main.id });
    await b.transfer(main, family, 500);
    await expectOnly(family, { kind: 'BALANCE', amount: 500 });
    await b.transfer(family, main, 500);
    await b.transfer(main, family, 100, 1);
    await expectOnly(family, { kind: 'PENDING_TRANSFERS', count: 1 });
  });

  it('canceladas, estornadas e de outro tenant não contam', async () => {
    b.pay(pj, 100, 0, { status: TransactionStatus.CANCELED });
    b.pay(pj, 100, 0, { status: TransactionStatus.REVERSED });
    b.pay(pj, 100, 0, { ...PENDING, tenantId: OTHER });
    expect(await b.blockers(pj)).toEqual([]);
  });
});

// PJ com vida no mês passado e no atual, terminando em zero.
async function live() {
  b.receive(pj, 50000, -1);
  b.pay(pj, 20000, -1);
  await b.transfer(pj, main, 25000, -1);
  b.receive(pj, 1000);
  b.pay(pj, 2000);
  const drain = await b.transfer(pj, main, 4000);
  b.pay(main, 700);
  return { drain };
}

describe('Encerrar conta — histórico', () => {
  it('não muda nenhum número: por conta, consolidado, Início e relatório', async () => {
    await live();
    // Movimento com conta desativada antes desta etapa: segue contando como hoje.
    const old = b.account('Antiga', { active: false });
    b.pay(old, 300, -1);

    const strip = <T extends object>(r: T) => ({ ...r, generatedAt: null });
    const snapshot = async () => {
      const months = [];
      for (const offset of [-1, 0]) {
        const { accounts, ...home } = await b.home(offset);
        months.push({
          all: await b.all(offset), pj: await b.one(pj, offset), main: await b.one(main, offset), home,
          totals: [accounts.totalBalance, accounts.freeBalance, accounts.reservedBalance],
          report: strip(await b.report(offset)), reportPj: strip(await b.report(offset, pj)),
        });
      }
      return JSON.parse(JSON.stringify(months));
    };
    const before = await snapshot();
    await b.close(pj);
    expect(await snapshot()).toEqual(before);
    expect(before[0].all.summary).toMatchObject({ receivedIncome: 50000, paidPayments: 20000 });
    expect(before[0].all.transfers).toEqual([]);
  });

  it('some dos saldos do Início e, sem movimento, da tabela de contas do relatório', async () => {
    await live();
    await b.close(pj);
    expect((await b.home()).accounts.list.map((a) => a.name)).toEqual(['Principal']);
    expect((await b.report(0)).accounts.map((a) => a.name)).toEqual(['Principal', 'PJ']);
    expect((await b.report(1)).accounts.map((a) => a.name)).toEqual(['Principal']);
    expect(await b.accountsService.findAll(TENANT)).toHaveLength(1);
  });

  it('reserva encerrada: guardar e resgatar dos meses antigos continuam iguais', async () => {
    const family = b.account('Família', { isReserve: true, heldInAccountId: main.id });
    await b.transfer(main, family, 5000, -1);
    await b.transfer(family, main, 5000);
    const before = [await b.all(-1), await b.all(0)];
    await b.close(family);
    expect([await b.all(-1), await b.all(0)]).toEqual(before);
    expect(before[0].transfers).toHaveLength(1);
  });

  it('conta desativada antiga fica fora do consolidado, como hoje, e pode ser reaberta', async () => {
    const old = b.account('Antiga', { active: false });
    b.receive(old, 900, -1);
    expect((await b.all(-1)).summary.receivedIncome).toBe(0);
    await expect(b.closing.getClosing(old.id, TENANT)).rejects.toMatchObject({ code: 'account.notFound' });
    await expect(b.close(old)).rejects.toMatchObject({ code: 'account.notFound' });
    await b.closing.reopen(old.id, TENANT);
    expect(b.get(old)).toMatchObject({ active: true, closedAt: null });
    expect((await b.all(-1)).summary.receivedIncome).toBe(900);
  });

  it('lista encerradas e desativadas com o último mês de movimento', async () => {
    await live();
    await b.close(pj);
    b.account('Antiga', { active: false });
    b.account('Alheia', { active: false, tenantId: OTHER });
    const { month, year } = at();
    expect(await b.closing.findInactive(TENANT)).toEqual([
      expect.objectContaining({ name: 'PJ', closedAt: expect.any(String), lastMovementMonth: `${year}-${String(month).padStart(2, '0')}` }),
      expect.objectContaining({ name: 'Antiga', lastMovementMonth: null }),
    ]);
  });
});

describe('Conta encerrada — bloqueios', () => {
  it('não aceita lançamento nem transferência nova', async () => {
    await b.close(pj);
    const input = { description: 'x', categoryId: b.category, amount: 100, expectedDate: iso(), recurrence: RecurrenceType.UNIQUE };
    const before = b.transactions.items.length;
    await expect(b.flow.createIncome(TENANT, pj.id, input)).rejects.toMatchObject(CLOSED);
    await expect(b.flow.createPayment(TENANT, pj.id, input)).rejects.toMatchObject(CLOSED);
    await expect(b.flow.createExtraExpense(TENANT, main.id, { ...input, sourceAccountId: pj.id })).rejects.toMatchObject(CLOSED);
    await expect(b.transfer(main, pj, 100)).rejects.toMatchObject(CLOSED);
    await expect(b.transfer(pj, main, 100)).rejects.toMatchObject(CLOSED);
    expect(b.transactions.items).toHaveLength(before);
  });

  it('não recebe item de outra conta por edição', async () => {
    const mine = b.pay(main, 100, 0, PENDING);
    const group = await b.transfer(main, b.account('Outra'), 100);
    await b.close(pj);
    await expect(b.flow.updatePayment(mine.id, { sourceAccountId: pj.id }, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.transfers.updateTransfer(group, TENANT, { targetAccountId: pj.id })).rejects.toMatchObject(CLOSED);
  });

  it('item antigo: não reverte, não exclui, não muda valor nem conta; texto e data do pagamento mudam', async () => {
    await live();
    const income = b.transactions.items.find((t) => t.targetAccountId === pj.id && t.type === TransactionType.INCOME)!;
    const paid = b.transactions.items.find((t) => t.sourceAccountId === pj.id && t.type === TransactionType.PAYMENT)!;
    await b.close(pj);
    const before = JSON.stringify(b.transactions.items);

    await expect(b.flow.revertIncome(income.id, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.flow.revertPayment(paid.id, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.flow.deletePayment(paid.id, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.flow.updatePayment(paid.id, { amount: 1 }, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.flow.updatePayment(paid.id, { sourceAccountId: main.id }, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.flow.updateIncome(income.id, { taxRateBps: 600, issueDate: iso(-1) }, TENANT)).rejects.toMatchObject(CLOSED);
    expect(JSON.stringify(b.transactions.items)).toBe(before);

    // O formulário reenvia tudo; o que não mudou não atrapalha.
    const edited = await b.flow.updatePayment(
      paid.id, { description: 'Novo nome', amount: paid.amount, sourceAccountId: pj.id, categoryId: paid.categoryId! }, TENANT,
    );
    expect(edited).toMatchObject({ description: 'Novo nome', amount: paid.amount, sourceAccountId: pj.id });
    await b.flow.setPaymentDate(paid.id, TransactionType.PAYMENT, TENANT, iso(-1, 3).slice(0, 10));
    expect(calcAccountBalance(b.get(pj), b.transactions.items)).toBe(0);
  });

  it('transferência antiga: recusa pelas duas pontas, e a outra conta também não mexe nela', async () => {
    const { drain } = await live();
    await b.close(pj);
    await expect(b.transfers.revertTransfer(drain, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.transfers.deleteTransfer(drain, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.transfers.updateTransfer(drain, TENANT, { amount: 1 })).rejects.toMatchObject(CLOSED);
    await expect(b.transfers.updateTransfer(drain, TENANT, { sourceAccountId: b.account('Outra').id })).rejects.toMatchObject(CLOSED);
    await expect(b.transfers.updateTransfer(drain, TENANT, { date: iso(2) })).rejects.toMatchObject(CLOSED);
    const same = { sourceAccountId: pj.id, targetAccountId: main.id, amount: 4000, description: 'Saldo final' };
    expect((await b.transfers.updateTransfer(drain, TENANT, same)).outgoing).toMatchObject({ description: 'Saldo final', amount: 4000 });
    expect(calcAccountBalance(b.get(pj), b.transactions.items)).toBe(0);
  });

  it('"este e os próximos" numa ocorrência antiga não leva a conta encerrada aos meses de outra', async () => {
    b.receive(pj, 100, -1);
    const old = b.pay(pj, 100, -1, { ...FIXED, recurringGroupId: 'g' });
    const next = b.pay(main, 100, 0, { ...FIXED, ...PENDING, recurringGroupId: 'g' });
    await b.close(pj);
    await b.flow.updatePayment(
      old.id, { description: 'Aluguel', sourceAccountId: pj.id }, TENANT, 'CURRENT_AND_FUTURE', at(-1).month, at(-1).year,
    );
    expect(await b.transactions.findById(next.id, TENANT)).toMatchObject({ description: 'Aluguel', sourceAccountId: main.id });
  });

  it('entrada de outra conta cuja reserva automática foi para ela também fica travada', async () => {
    const income = b.receive(main, 1000);
    const auto = { originType: OriginType.AUTO_RESERVE, originId: income.id, transferGroupId: 'auto' };
    b.tx(TransactionType.TRANSFER, 100, { sourceAccountId: main.id, ...auto });
    b.tx(TransactionType.TRANSFER, 100, { targetAccountId: pj.id, status: TransactionStatus.RECEIVED, ...auto });
    b.pay(pj, 100);
    await b.close(pj);
    await expect(b.flow.revertIncome(income.id, TENANT)).rejects.toMatchObject(CLOSED);
    expect(await b.transactions.findById(income.id, TENANT)).toMatchObject({ status: TransactionStatus.RECEIVED });
  });

  it('fatura: não paga por ela, e a já paga por ela não reabre nem muda de valor', async () => {
    const card = b.card('Nubank', pj);
    const { entry } = await b.buy(card, 900, -1);
    const [invoice] = b.invoices.items;
    await b.creditCards.payInvoice(card.id, invoice.id, TENANT, {});
    b.receive(pj, 900, -1);
    await b.creditCards.update(card.id, { defaultPaymentAccountId: main.id }, TENANT);
    await b.close(pj);
    const dump = () => JSON.stringify([b.transactions.items, b.invoices.items, b.installments.items, b.entries.items]);
    const before = dump();

    await expect(b.creditCards.revertInvoice(card.id, invoice.id, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.creditCards.deleteEntry(card.id, entry.id, TENANT)).rejects.toMatchObject(CLOSED);
    await expect(b.creditCards.updateEntry(card.id, entry.id, TENANT, { totalAmount: 1 })).rejects.toMatchObject(CLOSED);
    await expect(b.buy(card, 50, -1)).rejects.toMatchObject(CLOSED);
    await expect(b.creditCards.update(card.id, { defaultPaymentAccountId: pj.id }, TENANT)).rejects.toMatchObject(CLOSED);
    expect(dump()).toBe(before);

    await b.buy(card, 50, 0);
    const open = b.invoices.items.find((i) => i.status === InvoiceStatus.OPEN)!;
    await expect(b.creditCards.payInvoice(card.id, open.id, TENANT, { paymentAccountId: pj.id })).rejects.toMatchObject(CLOSED);
    await expect(b.creditCards.updateEntry(card.id, entry.id, TENANT, { description: 'Só o nome' })).resolves.toMatchObject({ description: 'Só o nome' });
  });

  it('não encerra duas vezes nem aceita edição do cadastro', async () => {
    await b.close(pj);
    await expect(b.close(pj)).rejects.toMatchObject(CLOSED);
    await expect(b.accountsService.update(pj.id, { initialBalance: 5 } as never, TENANT)).rejects.toMatchObject(CLOSED);
  });
});

describe('Reabrir conta', () => {
  it('volta como era e aceita lançamento de novo', async () => {
    await live();
    const before = { ...b.get(pj) };
    await b.close(pj);
    await b.closing.reopen(pj.id, TENANT);
    expect(b.get(pj)).toEqual({ ...before, closedAt: null, updatedAt: expect.any(String) });
    await b.transfer(main, pj, 100);
    await expect(b.closing.reopen(pj.id, TENANT)).rejects.toMatchObject({ code: 'account.alreadyOpen' });
  });

  it('reserva cujo "guardada em" foi encerrado volta como fora das contas', async () => {
    const family = b.account('Família', { isReserve: true, heldInAccountId: pj.id });
    await b.close(family);
    await b.close(pj);
    await b.closing.reopen(family.id, TENANT);
    expect(b.get(family)).toMatchObject({ active: true, heldInAccountId: null });
  });
});

describe('Encerrar conta — tenants e backup', () => {
  it('outro tenant não vê, não encerra e não reabre', async () => {
    await expect(b.closing.getClosing(pj.id, OTHER)).rejects.toMatchObject({ code: 'account.notFound' });
    await expect(b.closing.close(pj.id, OTHER)).rejects.toMatchObject({ code: 'account.notFound' });
    await b.close(pj);
    await expect(b.closing.reopen(pj.id, OTHER)).rejects.toMatchObject({ code: 'account.notFound' });
    expect(await b.closing.findInactive(OTHER)).toEqual([]);
    expect(b.get(pj).active).toBe(false);
  });

  it('backup novo leva o encerramento e os números; o antigo, sem o campo, é aceito', async () => {
    await live();
    await b.close(pj);
    const before = (await b.all(-1)).summary;
    const bundle = JSON.parse(JSON.stringify(await b.backup.exportBackup(TENANT)));

    await b.backup.importBackup(TENANT, backupBundleSchema.parse(bundle) as never);
    const restored = b.accounts.items.find((a) => a.name === 'PJ')!;
    expect(restored).toMatchObject({ active: false, closedAt: expect.any(String) });
    expect((await b.all(-1)).summary).toEqual(before);

    for (const a of bundle.data.accounts) delete a.closedAt;
    await b.backup.importBackup(TENANT, backupBundleSchema.parse(bundle) as never);
    expect(b.accounts.items.find((a) => a.name === 'PJ')!.closedAt ?? null).toBeNull();
    expect((await b.closing.findInactive(TENANT)).map((a) => a.name)).toEqual(['PJ']);
  });
});

describe('Resetar conta', () => {
  const reset = () => b.resetService.reset(pj.id, TENANT);
  const has = (t: FinancialTransaction) => b.transactions.items.some((x) => x.id === t.id);
  const saldo = (a: Account) => calcAccountBalance(b.get(a), b.transactions.items);

  it('apaga os lançamentos, mantém as transferências feitas e não muda a outra conta', async () => {
    const gone = [
      b.receive(pj, 50000), b.pay(pj, 700), b.pay(pj, 900, 3, PENDING),
      b.tx(TransactionType.ADJUSTMENT, 30, { targetAccountId: pj.id, status: TransactionStatus.RECEIVED }),
    ];
    const kept = b.pay(main, 1234);
    await b.transfer(pj, main, 20000);
    await b.transfer(main, pj, 3000, -1);
    await b.transfer(main, pj, 4000, 2); // futura: pendente
    const before = [saldo(main), (await b.one(main)).transfers, (await b.one(main, -1)).transfers];

    expect(await reset()).toMatchObject({ active: false, closedAt: null, initialBalance: 0 });

    expect(gone.some(has)).toBe(false);
    expect(has(kept)).toBe(true);
    const transfers = b.transactions.items.filter((t) => t.type === TransactionType.TRANSFER);
    expect(transfers).toHaveLength(4);
    expect(transfers.some((t) => t.status === TransactionStatus.PENDING)).toBe(false);
    expect([saldo(main), (await b.one(main)).transfers, (await b.one(main, -1)).transfers]).toEqual(before);
    // Fora de "Todas as contas": só a movimentação da conta que ficou.
    expect((await b.all()).entries).toEqual([]);
  });

  it('não gera de novo séries fixas nem transferências mensais, e preserva as que já são de outra conta', async () => {
    b.pay(main, 10, -2, { ...FIXED, recurringGroupId: 'volta' });
    b.pay(pj, 10, -1, { ...FIXED, recurringGroupId: 'volta' });
    b.pay(pj, 20, -1, { ...FIXED, recurringGroupId: 'mudou' });
    b.pay(main, 20, 0, { ...FIXED, recurringGroupId: 'mudou' });
    await b.transfers.settleTransfer(await b.transfer(pj, main, 100, 0, true), TENANT);
    await reset();
    await b.all(2);
    const pending = b.transactions.items.filter((t) => t.status === TransactionStatus.PENDING);
    expect(pending.map((t) => [t.recurringGroupId, t.sourceAccountId])).toEqual([['mudou', main.id], ['mudou', main.id]]);
  });

  it('desliga reserva automática e "guardada em" que apontavam para ela', async () => {
    const trip = b.account('Viagem', { isReserve: true, heldInAccountId: pj.id });
    await b.accounts.update(main.id, { autoReserveEnabled: true, autoReserveTargetAccountId: pj.id }, TENANT);
    await reset();
    expect(b.get(trip).heldInAccountId).toBeNull();
    expect(b.get(main)).toMatchObject({ active: true, autoReserveEnabled: false, autoReserveTargetAccountId: null });
  });

  it('imposto: apaga o das notas dela, devolve o que pagaria por outra e mantém o já pago por outra', async () => {
    const tax = (payer: Account, owner: Account, offset: number, data = {}) =>
      b.pay(payer, 60, offset, { originType: OriginType.INVOICE_TAX, originId: invoiceTaxOriginId(owner.id, at(offset)), ...data });
    const own = tax(main, pj, 0, PENDING);
    const paidByMain = tax(main, pj, -1);
    const forMain = tax(pj, main, 0, PENDING);
    await reset();
    expect(has(own)).toBe(false);
    expect(has(paidByMain)).toBe(true);
    expect(b.transactions.items.find((t) => t.id === forMain.id)).toMatchObject({ sourceAccountId: main.id, amount: 60 });
  });

  it('fatura paga por ela continua paga', async () => {
    const card = b.card('Nubank', pj);
    await b.buy(card, 900, -1);
    await b.creditCards.payInvoice(card.id, b.invoices.items[0].id, TENANT, {});
    await b.cards.update(card.id, { defaultPaymentAccountId: main.id }, TENANT);
    await reset();
    expect(b.invoices.items[0]).toMatchObject({ status: InvoiceStatus.PAID, paymentAccountId: pj.id });
    expect(b.transactions.items).toHaveLength(1);
  });

  it('recusa com cartão pago por ela ou sendo a última conta comum, sem apagar nada', async () => {
    const entry = b.pay(pj, 100);
    const card = b.card('Nubank', pj);
    await b.buy(card, 900, -1);
    expect((await b.resetService.getBlockers(pj.id, TENANT)).blockers.map((x) => x.kind)).toEqual(['PAYS_CARDS']);
    await expect(reset()).rejects.toMatchObject({ code: 'account.resetBlocked', statusCode: 409 });
    await b.cards.update(card.id, { defaultPaymentAccountId: main.id }, TENANT);
    await b.accounts.update(main.id, { active: false }, TENANT);
    expect((await b.resetService.getBlockers(pj.id, TENANT)).blockers.map((x) => x.kind)).toEqual(['LAST_ACCOUNT']);
    expect(has(entry)).toBe(true);
    expect(b.get(pj).active).toBe(true);
  });

  it('não alcança conta nem lançamentos de outro usuário', async () => {
    await expect(b.resetService.reset(pj.id, OTHER)).rejects.toMatchObject({ statusCode: 404 });
  });
});
