import { randomUUID } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paymentDate, resolveTimeZone, userDayKey } from '../../shared/utils/user-day.utils';
import { calcAccountBalance } from '../../shared/utils/balance.utils';
import { Account } from '../accounts/accounts.types';
import {
  FinancialTransaction,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { TransfersService } from '../transfers/transfers.service';
import { CashFlowService } from './cash-flow.service';

// Data do pagamento (etapa 5 de docs/analise-organizacao/2-proposta.md): grava
// só em actualDate, então o item não troca de mês e a série fixa não duplica.

const TENANT = 'tenant-a';
const TZ = 'America/Sao_Paulo';

class Repo<T extends { id: string; tenantId: string }> {
  items: T[] = [];
  async findAll(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId); }
  async findById(id: string, tenantId: string) { return this.items.find((i) => i.id === id && i.tenantId === tenantId) ?? null; }
  async create(d: T) { this.items.push(d); return d; }
  async createMany(d: T[]) { this.items.push(...d); return d; }
  async update(id: string, d: Partial<T>, tenantId: string) {
    const i = this.items.findIndex((x) => x.id === id && x.tenantId === tenantId);
    if (i < 0) throw new Error(`not found: ${id}`);
    this.items[i] = { ...this.items[i], ...d };
    return this.items[i];
  }
  async findByOrigin() { return []; }
  async findByTransferGroup(tenantId: string, g: string) {
    return this.items.filter((t) => t.tenantId === tenantId && (t as unknown as FinancialTransaction).transferGroupId === g);
  }
}

// Hoje é 15/03/2027, meio-dia em São Paulo.
const NOW = '2027-03-15T15:00:00.000Z';
const day = (month: number, d: number) => `2027-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}T00:00:00.000Z`;

function build() {
  const transactions = new Repo<FinancialTransaction>();
  const accounts = new Repo<Account>();
  const transfers = new TransfersService(transactions as never, accounts as never);
  const flow = new CashFlowService(transactions as never, accounts as never, undefined, undefined, transfers);
  const account = (name: string): Account => {
    const a: Account = {
      id: randomUUID(), tenantId: TENANT, name, accountTypeId: null, initialBalance: 100000,
      initialBalanceDate: day(1, 1), active: true, autoReserveEnabled: false, autoReservePercentage: 0,
      autoReserveTargetAccountId: null, createdAt: NOW, updatedAt: NOW,
    };
    accounts.items.push(a);
    return a;
  };
  const main = account('Principal');
  const other = account('Outra');
  const payment = (month: number, extra: { fixed?: boolean } = {}) =>
    flow.createPayment(TENANT, main.id, {
      description: 'Internet', categoryId: randomUUID(), amount: 10000, expectedDate: day(month, 20),
      recurrence: extra.fixed ? RecurrenceType.FIXED : RecurrenceType.UNIQUE,
    });
  const month = async (m: number) => {
    const data = await flow.getCashFlow(TENANT, { month: m, year: 2027, accountId: main.id });
    return data;
  };
  return { transactions, accounts, transfers, flow, main, other, payment, month };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

describe('dia no fuso do usuário', () => {
  it('22h no Brasil continua no mesmo dia; data pura não converte', () => {
    const at22h = '2027-03-11T01:00:00.000Z';
    expect(userDayKey(at22h, TZ)).toBe('2027-03-10');
    expect(userDayKey(at22h, 'Asia/Tokyo')).toBe('2027-03-11');
    expect(userDayKey('2027-03-11T00:00:00.000Z', TZ)).toBe('2027-03-11');
    expect(userDayKey('2027-03-11', TZ)).toBe('2027-03-11');
  });

  it('cabeçalho ausente ou inválido cai no fuso padrão', () => {
    expect(resolveTimeZone(undefined)).toBe(TZ);
    expect(resolveTimeZone('Marte/Olympus')).toBe(TZ);
    expect(resolveTimeZone('Europe/Madrid')).toBe('Europe/Madrid');
  });

  it('data futura é do fuso do usuário, não do servidor', () => {
    // 22h de 15/03 em São Paulo: em UTC já é dia 16.
    vi.setSystemTime(new Date('2027-03-16T01:00:00.000Z'));
    expect(() => paymentDate('2027-03-16', TZ)).toThrow('não pode ser futura');
    expect(paymentDate('2027-03-16', 'Europe/Madrid')).toBe('2027-03-16T12:00:00.000Z');
    expect(paymentDate('2027-03-15', TZ)).toBe('2027-03-15T12:00:00.000Z');
  });

  it('recusa data que não existe', () => {
    expect(() => paymentDate('2027-02-31', TZ)).toThrow('inválida');
    expect(() => paymentDate('ontem', TZ)).toThrow('inválida');
  });
});

describe('pagar e receber com outra data', () => {
  it('grava só actualDate: o item não troca de mês nem muda o saldo', async () => {
    const b = build();
    const tx = await b.payment(4);
    const paid = await b.flow.payPayment(tx.id, TENANT, { actualDate: '2027-02-27' }, TZ);
    expect(paid).toMatchObject({ expectedDate: day(4, 20), actualDate: '2027-02-27T12:00:00.000Z', status: 'PAID' });
    expect((await b.month(4)).payments).toHaveLength(1);
    expect((await b.month(2)).payments).toHaveLength(0);
    expect(calcAccountBalance(b.main, b.transactions.items)).toBe(90000);
  });

  it('sem data informada continua valendo o instante do clique', async () => {
    const b = build();
    const tx = await b.payment(3);
    const paid = await b.flow.payPayment(tx.id, TENANT, undefined, TZ);
    expect(paid).toMatchObject({ expectedDate: day(3, 20), actualDate: NOW });
  });

  it('entrada e gasto fora do comum seguem a mesma regra', async () => {
    const b = build();
    const data = { categoryId: randomUUID(), amount: 500, expectedDate: day(4, 5), recurrence: RecurrenceType.UNIQUE };
    const income = await b.flow.createIncome(TENANT, b.main.id, { ...data, description: 'Frete' });
    const extra = await b.flow.createExtraExpense(TENANT, b.main.id, { ...data, description: 'Conserto' });
    const received = await b.flow.receiveIncome(income.id, TENANT, { actualDate: '2027-03-01' }, TZ);
    const spent = await b.flow.payExtraExpense(extra.id, TENANT, { actualDate: '2027-03-02' }, TZ);
    expect(received).toMatchObject({ expectedDate: day(4, 5), actualDate: '2027-03-01T12:00:00.000Z' });
    expect(spent).toMatchObject({ expectedDate: day(4, 5), actualDate: '2027-03-02T12:00:00.000Z' });
  });

  it('série fixa não duplica nem pula mês depois de pagar com data de outro mês', async () => {
    const b = build();
    const first = await b.payment(3, { fixed: true });
    await b.flow.payPayment(first.id, TENANT, { actualDate: '2027-02-10' }, TZ);
    for (const m of [3, 4, 5]) await b.month(m);
    await b.month(5);
    const dates = b.transactions.items.map((t) => t.expectedDate.slice(0, 7)).sort();
    expect(dates).toEqual(['2027-03', '2027-04', '2027-05']);
  });

  it('corrige a data do que já foi pago; desmarcar limpa', async () => {
    const b = build();
    const tx = await b.payment(3);
    await b.flow.payPayment(tx.id, TENANT, undefined, TZ);
    const fixed = await b.flow.setPaymentDate(tx.id, TransactionType.PAYMENT, TENANT, '2027-03-02', TZ);
    expect(fixed).toMatchObject({ actualDate: '2027-03-02T12:00:00.000Z', expectedDate: day(3, 20), status: 'PAID' });
    const reverted = await b.flow.revertPayment(tx.id, TENANT);
    expect(reverted).toMatchObject({ actualDate: null, expectedDate: day(3, 20), status: 'PENDING' });
  });

  it('não corrige a data do que está pendente', async () => {
    const b = build();
    const tx = await b.payment(3);
    await expect(b.flow.setPaymentDate(tx.id, TransactionType.PAYMENT, TENANT, '2027-03-02', TZ))
      .rejects.toMatchObject({ code: 'transaction.notSettledCannotDate' });
  });

  it('recusa data futura ao pagar e ao corrigir, sem mudar nada', async () => {
    const b = build();
    const tx = await b.payment(3);
    await expect(b.flow.payPayment(tx.id, TENANT, { actualDate: '2027-03-16' }, TZ))
      .rejects.toMatchObject({ code: 'transaction.paymentDateInFuture' });
    expect(b.transactions.items[0]).toMatchObject({ status: TransactionStatus.PENDING, actualDate: null });
    await b.flow.payPayment(tx.id, TENANT, { actualDate: '2027-03-15' }, TZ);
    await expect(b.flow.setPaymentDate(tx.id, TransactionType.PAYMENT, TENANT, '2027-04-01', TZ))
      .rejects.toMatchObject({ code: 'transaction.paymentDateInFuture' });
    expect(b.transactions.items[0].actualDate).toBe('2027-03-15T12:00:00.000Z');
  });
});

describe('transferência', () => {
  const create = (b: ReturnType<typeof build>, month: number, monthly = false) =>
    b.transfers.createTransfer(TENANT, {
      sourceAccountId: b.main.id, targetAccountId: b.other.id, amount: 20000, date: day(month, 25),
      description: 'Aporte', ...(monthly ? { recurrence: RecurrenceType.FIXED } : {}),
    });

  it('efetivar, corrigir e desmarcar valem para as duas pontas, sem trocar o mês', async () => {
    const b = build();
    const { transferGroupId } = await create(b, 4, true);
    const settled = await b.transfers.settleTransfer(transferGroupId, TENANT, '2027-03-01', TZ);
    for (const leg of [settled.outgoing, settled.incoming]) {
      expect(leg).toMatchObject({ expectedDate: day(4, 25), recurringMonth: '2027-04', actualDate: '2027-03-01T12:00:00.000Z' });
    }

    const corrected = await b.transfers.setPaymentDate(transferGroupId, TENANT, '2027-02-20', TZ);
    expect([corrected.outgoing.actualDate, corrected.incoming.actualDate]).toEqual(
      ['2027-02-20T12:00:00.000Z', '2027-02-20T12:00:00.000Z'],
    );

    // A série segue um mês por vez, a partir do mês dela.
    await b.month(5);
    await b.month(5);
    expect(b.transactions.items.map((t) => t.expectedDate.slice(0, 7)).sort())
      .toEqual(['2027-04', '2027-04', '2027-05', '2027-05']);

    const reverted = await b.transfers.revertTransfer(transferGroupId, TENANT);
    for (const leg of [reverted.outgoing, reverted.incoming]) {
      expect(leg).toMatchObject({ status: 'PENDING', actualDate: null, expectedDate: day(4, 25) });
    }
  });

  it('recusa data futura e correção de pendente', async () => {
    const b = build();
    const { transferGroupId } = await create(b, 4);
    await expect(b.transfers.settleTransfer(transferGroupId, TENANT, '2027-03-16', TZ))
      .rejects.toMatchObject({ code: 'transaction.paymentDateInFuture' });
    await expect(b.transfers.setPaymentDate(transferGroupId, TENANT, '2027-03-01', TZ))
      .rejects.toMatchObject({ code: 'transaction.notSettledCannotDate' });
    expect(b.transactions.items.every((t) => t.status === 'PENDING' && t.actualDate === null)).toBe(true);
  });

  it('editar uma transferência feita não apaga o dia informado', async () => {
    const b = build();
    const { transferGroupId } = await create(b, 3);
    await b.transfers.settleTransfer(transferGroupId, TENANT, '2027-03-10', TZ);
    // A tela reenvia a data prevista sem mudança.
    const same = await b.transfers.updateTransfer(transferGroupId, TENANT, { amount: 30000, date: day(3, 25) });
    expect(same.outgoing).toMatchObject({ status: 'PAID', actualDate: '2027-03-10T12:00:00.000Z' });
    const moved = await b.transfers.updateTransfer(transferGroupId, TENANT, { date: day(3, 12) });
    expect(moved.incoming).toMatchObject({ expectedDate: day(3, 12), actualDate: '2027-03-10T12:00:00.000Z' });
  });

  it('feita no próprio dia previsto: mudar a data leva o dia junto', async () => {
    const b = build();
    const { transferGroupId } = await create(b, 2);
    const moved = await b.transfers.updateTransfer(transferGroupId, TENANT, { date: day(2, 10) });
    expect(moved.outgoing).toMatchObject({ expectedDate: day(2, 10), actualDate: day(2, 10) });
  });
});
