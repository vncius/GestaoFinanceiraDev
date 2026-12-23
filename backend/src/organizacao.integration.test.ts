// Cenário completo da reorganização (docs/analise-organizacao/2-proposta.md): as
// sete etapas juntas, de dezembro de 2026 a março de 2027, com dados inventados.
//
// Passa pelo app Express de verdade (rotas, schemas, CSRF, sessão, criptografia)
// sobre um banco em memória. O mesmo cenário roda num MongoDB real e descartável
// com TEST_MONGODB_URI (só localhost, com réplica; o banco é criado e apagado aqui):
//
//   TEST_MONGODB_URI="mongodb://127.0.0.1:27099/?directConnection=true" npx vitest run src/organizacao.integration.test.ts
//
// Os números esperados saem de uma conta independente, feita sobre os lançamentos
// crus do backup, nunca das funções do app.

import { CURRENT_CONSENT_VERSION } from './modules/auth/consent';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { Server } from 'node:http';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Antes de qualquer import do app: nada do .env do projeto entra neste teste.
const env = vi.hoisted(() => {
  const uri = process.env.TEST_MONGODB_URI;
  if (uri && !/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(uri)) {
    throw new Error('TEST_MONGODB_URI só pode apontar para um MongoDB local e descartável.');
  }
  process.env.DOTENV_CONFIG_PATH = 'inexistente.env';
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'teste-forte-com-mais-de-32-bytes-aleatorios-xyz';
  // Em memória, sem cifra (só deixaria o teste lento); no MongoDB, com uma chave inventada.
  if (uri) process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  else delete process.env.ENCRYPTION_KEY;
  process.env.AI_PROVIDER = 'fake';
  process.env.MONGODB_DB_NAME = `teste_organizacao_${process.pid}`;
  if (uri) process.env.MONGODB_URI = uri;
  else delete process.env.MONGODB_URI;
  return { realMongo: !!uri, slowReads: false, collections: new Map<string, Record<string, unknown>[]>() };
});

type Doc = Record<string, unknown>;

vi.mock('./shared/persistence/mongo-client', async (importOriginal) => {
  if (env.realMongo) return importOriginal();

  const matches = (doc: Doc, filter: Doc) => Object.entries(filter).every(([k, v]) => doc[k] === v);
  const read = (doc: Doc | undefined) => {
    if (!doc) return null;
    const { _id: _ignored, ...rest } = doc;
    return rest;
  };
  // Como o driver: undefined vira null, e o documento gravado é uma cópia.
  const written = (doc: Doc) => Object.fromEntries(Object.entries(doc).map(([k, v]) => [k, v === undefined ? null : v]));
  // Leitura com espera de rede: deixa dois pedidos lerem antes de um deles gravar.
  const network = () => (env.slowReads ? new Promise((resolve) => setTimeout(resolve, 5)) : undefined);
  const collection = (name: string) => {
    const docs = () => {
      if (!env.collections.has(name)) env.collections.set(name, []);
      return env.collections.get(name) as Doc[];
    };
    const insert = (doc: Doc) => {
      const repeated = docs().some((d) => d.id !== undefined && d.id === doc.id && d.tenantId === doc.tenantId);
      if (repeated) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      docs().push(written(doc));
    };
    const remove = (filter: Doc) => {
      env.collections.set(name, docs().filter((d) => !matches(d, filter)));
    };
    return {
      createIndex: async () => 'ok',
      find: (filter: Doc) => ({
        toArray: async () => {
          const found = docs().filter((d) => matches(d, filter)).map(read);
          await network();
          return found;
        },
      }),
      findOne: async (filter: Doc) => read(docs().find((d) => matches(d, filter))),
      insertOne: async (doc: Doc) => insert(doc),
      insertMany: async (many: Doc[]) => many.forEach(insert),
      findOneAndUpdate: async (filter: Doc, update: { $set: Doc }) => {
        const doc = docs().find((d) => matches(d, filter));
        if (!doc) return null;
        Object.assign(doc, written(update.$set));
        return read(doc);
      },
      deleteOne: async (filter: Doc) => remove(filter),
      deleteMany: async (filter: Doc) => remove(filter),
    };
  };
  return { getDb: () => ({ collection }), getClient: () => null, connectMongo: async () => undefined, closeMongo: async () => undefined };
});

// ─── App, relógio e sessão ───────────────────────────────────────────────────

const TIME_ZONE = 'America/Sao_Paulo';
let server: Server;
let base: string;
const sessions = new Map<string, string>();

// Só o relógio (Date) é controlado; esperas e rede seguem normais.
const setClock = (iso: string) => vi.setSystemTime(new Date(iso));

async function signIn(name: string): Promise<string> {
  const { getDb } = await import('./shared/persistence/mongo-client');
  const user = {
    id: randomUUID(), tenantId: randomUUID(), email: `${name}@example.com`, name, provider: 'google', providerId: name,
    sessionVersion: 0, consentVersion: CURRENT_CONSENT_VERSION, createdAt: '', updatedAt: '',
  };
  await getDb().collection('users').insertOne({ ...user } as never);
  const token = await new SignJWT({ sub: user.id, tenantId: user.tenantId, sv: 0 })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('10y')
    .sign(new TextEncoder().encode(process.env.JWT_SECRET));
  sessions.set(name, token);
  return user.tenantId;
}

interface CallOptions {
  as?: string;
  timeZone?: string;
  csrf?: boolean;
}

async function request(method: string, path: string, body?: unknown, { as = 'ana', timeZone = TIME_ZONE, csrf = true }: CallOptions = {}) {
  // O relógio anda um pouco a cada pedido, como na vida real (e o limite de
  // requisições por minuto não atrapalha).
  vi.setSystemTime(Date.now() + 200);
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(sessions.has(as) ? { Cookie: `session=${sessions.get(as)}` } : {}),
      ...(csrf ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
      'Content-Type': 'application/json',
      'X-Time-Zone': timeZone,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call<T = any>(method: string, path: string, body?: unknown, options?: CallOptions): Promise<T> {
  const res = await request(method, path, body, options);
  if (res.status >= 300) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as T;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  setClock('2026-12-10T15:00:00Z');
  const mongo = await import('./shared/persistence/mongo-client');
  await mongo.connectMongo();
  const app = (await import('./app')).default;
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await signIn('ana');
});

afterAll(async () => {
  server?.close();
  const mongo = await import('./shared/persistence/mongo-client');
  if (env.realMongo) await mongo.getDb().dropDatabase();
  await mongo.closeMongo();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ─── A conta independente ────────────────────────────────────────────────────

interface Tx {
  id: string; type: string; amount: number; expectedDate: string; actualDate: string | null; status: string;
  sourceAccountId: string | null; targetAccountId: string | null; transferGroupId: string | null;
  recurringGroupId: string | null; recurringMonth?: string | null; originId: string | null; description: string;
}
interface Acc { id: string; name: string; initialBalance: number; active: boolean; closedAt?: string | null; isReserve?: boolean; heldInAccountId?: string | null }
interface Invoice { id: string; month: number; year: number; status: string; totalAmount: number; paymentAccountId: string | null; creditCardId: string }
interface Raw {
  accounts: Acc[]; financialTransactions: Tx[]; creditCardInvoices: Invoice[];
  creditCards: { id: string; defaultPaymentAccountId: string }[];
}
type Summary = Record<string, number>;

const ym = (month: number, year: number) => `${year}-${String(month).padStart(2, '0')}`;
const sum = <T,>(items: T[], pick: (item: T) => number) => items.reduce((s, i) => s + pick(i), 0);
const done = (t: Tx) => t.status === 'PAID' || t.status === 'RECEIVED';
const effect = (t: Tx, id: string) => (t.targetAccountId === id ? t.amount : 0) - (t.sourceAccountId === id ? t.amount : 0);
const inUse = (a: Acc) => a.active || !!a.closedAt;

const MONTHS = [[11, 2026], [12, 2026], [1, 2027], [2, 2027], [3, 2027], [4, 2027], [5, 2027]] as const;
const shuffled = [4, 0, 6, 2, 5, 1, 3];

// Tudo o que as telas mostram de um mês, menos o que depende só de "agora".
async function openMonth(month: number, year: number, accounts: Acc[], as?: string) {
  const q = `month=${month}&year=${year}`;
  const get = (path: string) => call('GET', path, undefined, { as });
  const [all, dashboard, { generatedAt: _generatedAt, ...report }, ...flows] = await Promise.all([
    get(`/cash-flow?${q}`), get(`/dashboard?${q}`), get(`/reports/statement?${q}`),
    ...accounts.map((a) => get(`/cash-flow?${q}&accountId=${a.id}`)),
  ]);
  const perAccount: Record<string, { summary: Summary; transfers: unknown[]; adjustments: { amount: number }[] }> =
    Object.fromEntries(accounts.map((a, i) => [a.id, flows[i]]));
  return { all, perAccount, dashboard, report };
}

const rawData = async (as?: string): Promise<Raw> => (await call('GET', '/backup/export', undefined, { as })).data;

// As linhas do resumo, com sinal, somadas: têm de dar o saldo mostrado.
const lines = (s: Summary) =>
  s.initialBalance + s.receivedIncome - s.paidPayments - s.paidExtraExpenses - s.paidCreditCardInvoices +
  s.transferInflow - s.transferOutflow + s.reserveExpenses - s.reserveIncome + s.adjustments +
  s.advanceIncome - s.advanceExpenses + s.advanceTransferInflow - s.advanceTransferOutflow;
const spent = (s: Summary) => s.paidPayments + s.paidExtraExpenses + s.paidCreditCardInvoices;

// Abre todos os meses, fora de ordem e duas vezes, e confere cada número.
async function verify(today: string, as?: string) {
  const known: Acc[] = [
    ...(await call('GET', '/accounts', undefined, { as })),
    ...(await call('GET', '/accounts/inactive', undefined, { as })),
  ];
  const views = new Map<string, Awaited<ReturnType<typeof openMonth>>>();
  for (const i of shuffled) await call('GET', `/cash-flow?month=${MONTHS[i][0]}&year=${MONTHS[i][1]}`, undefined, { as });
  const before = await rawData(as);
  const opened = await Promise.all(MONTHS.map(([m, y]) => openMonth(m, y, known, as)));
  MONTHS.forEach(([m, y], i) => views.set(ym(m, y), opened[i]));
  const raw = await rawData(as);

  // Nada nasce de novo ao reabrir, e cada série tem uma ocorrência por mês.
  expect(raw.financialTransactions.length).toBe(before.financialTransactions.length);
  const occurrences = raw.financialTransactions
    .filter((t) => t.recurringGroupId)
    .map((t) => `${t.recurringGroupId}|${t.recurringMonth ?? t.expectedDate.slice(0, 7)}|${t.type === 'TRANSFER' ? !!t.sourceAccountId : ''}`);
  expect(new Set(occurrences).size).toBe(occurrences.length);
  const legs = new Map<string, Tx[]>();
  for (const t of raw.financialTransactions) if (t.transferGroupId) legs.set(t.transferGroupId, [...(legs.get(t.transferGroupId) ?? []), t]);
  for (const pair of legs.values()) {
    expect(pair).toHaveLength(2);
    expect(done(pair[0])).toBe(done(pair[1]));
  }

  const invoiceMonth = new Map(raw.creditCardInvoices.map((i) => [i.id, ym(i.month, i.year)]));
  const monthOf = (t: Tx) => (t.type === 'CREDIT_CARD_PAYMENT' ? invoiceMonth.get(t.originId!)! : t.expectedDate.slice(0, 7));
  const live = raw.financialTransactions.filter((t) => t.status !== 'CANCELED' && t.status !== 'REVERSED');
  const confirmed = live.filter(done);
  const now = today.slice(0, 7);
  const realBalance = (a: Acc) => a.initialBalance + sum(confirmed, (t) => effect(t, a.id));
  // Fechamento pela data prevista (etapa 2): o que é de meses seguintes não conta.
  const closingOf = (a: Acc, month: string) => a.initialBalance + sum(confirmed.filter((t) => monthOf(t) <= month), (t) => effect(t, a.id));
  const accounts = raw.accounts.filter(inUse);
  const common = accounts.filter((a) => !a.isReserve);
  const reserveIds = new Set(accounts.filter((a) => a.isReserve).map((a) => a.id));
  const free = sum(common.filter((a) => a.active), realBalance);
  const reserved = sum(accounts.filter((a) => a.isReserve && a.active), realBalance);
  const isSpending = (t: Tx) => ['PAYMENT', 'EXTRA_EXPENSE', 'CREDIT_CARD_PAYMENT'].includes(t.type);
  const payerOf = (inv: Invoice) => inv.paymentAccountId ?? raw.creditCards.find((c) => c.id === inv.creditCardId)!.defaultPaymentAccountId;

  for (const [month, view] of views) {
    const where = `${month} visto em ${today}`;
    const previous = [...views.keys()].filter((k) => k < month).at(-1);
    const { summary } = view.all as { summary: Summary };

    // ── Início: livre, reservado, total e cada conta ──
    const { list, freeBalance, reservedBalance, totalBalance } = view.dashboard.accounts;
    expect({ freeBalance, reservedBalance, totalBalance }, where).toEqual({
      freeBalance: free, reservedBalance: reserved, totalBalance: free + reserved,
    });
    for (const row of list) {
      const account = accounts.find((a) => a.id === row.id)!;
      expect(row.balance, `${account.name}, ${where}`).toBe(realBalance(account));
      expect(row.reserved).toBe(sum(accounts.filter((a) => a.active && a.isReserve && a.heldInAccountId === account.id), realBalance));
    }
    expect(view.dashboard.monthSummary, where).toEqual(summary);
    expect(view.report.summary, where).toEqual(summary);
    const dues = view.dashboard.upcomingDues.map((d: { id: string }) => d.id);
    expect(new Set(dues).size).toBe(dues.length);

    // ── Cada conta ──
    for (const a of accounts) {
      const flow = view.perAccount[a.id];
      const s = flow.summary;
      const label = `${a.name}, ${where}`;
      const own = confirmed.filter((t) => effect(t, a.id) !== 0 && monthOf(t) === month);
      expect(s.realizedBalance, label).toBe(month === now ? realBalance(a) : closingOf(a, month));
      if (previous) expect(s.initialBalance, label).toBe(closingOf(a, previous));
      expect(lines(s), label).toBe(s.realizedBalance);
      expect(s.receivedIncome, label).toBe(sum(own.filter((t) => t.type === 'INCOME'), (t) => t.amount));
      expect(spent(s), label).toBe(sum(own.filter(isSpending), (t) => t.amount));
      expect(sum(flow.adjustments, (x) => x.amount), label).toBe(sum(own.filter((t) => t.type === 'ADJUSTMENT'), (t) => effect(t, a.id)));
      const row = view.report.accounts.find((x: { id: string }) => x.id === a.id);
      if (row) expect([row.initialBalance, row.balance], label).toEqual([s.initialBalance, s.realizedBalance]);
      else expect([a.active, s.initialBalance, s.realizedBalance], label).toEqual([false, 0, 0]);
    }

    // ── Todas as contas ──
    const of = (pick: (s: Summary) => number, list: Acc[]) => sum(list, (a) => pick(view.perAccount[a.id].summary));
    expect(summary.realizedBalance, where).toBe(of((s) => s.realizedBalance, common));
    if (month === now) expect(summary.realizedBalance, where).toBe(free);
    expect(summary.initialBalance, where).toBe(of((s) => s.initialBalance, common));
    expect(lines(summary), where).toBe(summary.realizedBalance);
    const monthTx = confirmed.filter((t) => monthOf(t) === month);
    const income = sum(monthTx.filter((t) => t.type === 'INCOME'), (t) => t.amount);
    const expenses = sum(monthTx.filter(isSpending), (t) => t.amount);
    expect([summary.receivedIncome, spent(summary)], where).toEqual([income, expenses]);

    // Previsto: saldo real de hoje mais tudo o que ainda falta até o mês.
    if (month >= now) {
      const ids = new Set(common.map((a) => a.id));
      const pending = live.filter((t) => !done(t) && monthOf(t) >= now && monthOf(t) <= month);
      const openInvoices = raw.creditCardInvoices.filter(
        (i) => i.status !== 'PAID' && i.status !== 'CANCELED' && ids.has(payerOf(i)) && ym(i.month, i.year) >= now && ym(i.month, i.year) <= month,
      );
      expect(summary.projectedBalance, where).toBe(
        sum(common, realBalance) + sum(pending, (t) => sum(common, (a) => effect(t, a.id))) - sum(openInvoices, (i) => i.totalAmount),
      );
    }
    // Falta guardar: aportes pendentes do mês, de conta comum para reserva.
    const saving = live.filter((t) => t.type === 'TRANSFER' && !done(t) && monthOf(t) === month && t.targetAccountId && reserveIds.has(t.targetAccountId))
      .filter((t) => !reserveIds.has(legs.get(t.transferGroupId!)!.find((l) => l.id !== t.id)!.sourceAccountId!));
    expect([summary.pendingSavings, summary.pendingSavingsCount], where).toEqual([sum(saving, (t) => t.amount), saving.length]);

    // ── Listas, categorias e evolução contam a mesma história ──
    const lists = view.all as Record<string, { id: string; amount: number; status: string }[]>;
    for (const key of ['entries', 'payments', 'extraExpenses', 'transfers', 'creditCards']) {
      expect(new Set(lists[key].map((x) => x.id)).size, `${key}, ${where}`).toBe(lists[key].length);
    }
    expect(sum(view.report.categories.income, (c: { amount: number }) => c.amount), where).toBe(income);
    expect(sum(view.report.categories.expenses, (c: { amount: number }) => c.amount), where).toBe(expenses);
    const point = view.report.evolution.at(-1);
    expect([point.income, point.expenses], where).toEqual([income, expenses]);
  }
  return { raw, views, free, reserved };
}

// ─── Cenário ─────────────────────────────────────────────────────────────────

const at = (day: string) => `${day}T00:00:00.000Z`;

describe('organização: dezembro de 2026 a março de 2027', { timeout: 60_000 }, () => {
  const acc: Record<string, string> = {};
  const cat: Record<string, string> = {};
  let cardId: string;

  const income = (account: string, description: string, amount: number, day: string, extra: object = {}) =>
    call<Tx>('POST', `/cash-flow/income?accountId=${acc[account]}`, { description, categoryId: cat.receita, amount, expectedDate: at(day), ...extra });
  const invoice = (description: string, amount: number, issued: string, day: string) =>
    income('pj', description, amount, day, { taxRateBps: 600, issueDate: at(issued) });
  const expense = (account: string, description: string, amount: number, day: string, extra: object = {}, kind = 'payments') =>
    call<Tx>('POST', `/cash-flow/${kind}?accountId=${acc[account]}`, { description, categoryId: cat.casa, amount, expectedDate: at(day), ...extra });
  const receive = (id: string, actualDate?: string) => call('POST', `/cash-flow/income/${id}/receive`, actualDate ? { actualDate } : {});
  const pay = (id: string, actualDate?: string, kind = 'payments') =>
    call('POST', `/cash-flow/${kind}/${id}/pay`, actualDate ? { actualDate } : {});
  const transfer = async (from: string, to: string, amount: number, day: string, extra: object = {}): Promise<string> =>
    (await call('POST', '/transfers', {
      sourceAccountId: acc[from], targetAccountId: acc[to], amount, date: at(day), description: `${from} para ${to}`, ...extra,
    })).transferGroupId;
  const settle = (group: string, actualDate?: string) => call('POST', `/transfers/${group}/settle`, actualDate ? { actualDate } : {});
  const updateBalance = (reserve: string, balance: number, date: string, reason: string | null = null) =>
    call('POST', `/accounts/${acc[reserve]}/balance-updates`, { balance, date, reason });
  // O item pendente de um mês, achado pela descrição, como quem olha a tela.
  const find = async (month: number, year: number, list: string, description: string) => {
    const flow = await call('GET', `/cash-flow?month=${month}&year=${year}`);
    const found = flow[list].filter((t: Tx) => t.description === description);
    expect(found, `${description} em ${month}/${year}`).toHaveLength(1);
    return found[0];
  };
  // Transferência entre contas comuns não aparece em "Todas": procurar na origem.
  const findTransfer = async (month: number, year: number, from: string, amount: number, day: string) => {
    const flow = await call('GET', `/cash-flow?month=${month}&year=${year}&accountId=${acc[from]}`);
    const found = flow.transfers.filter((t: Tx) => t.amount === amount && t.expectedDate.slice(0, 10) === day);
    expect(found, `${from} ${day}`).toHaveLength(1);
    return found[0].transferGroupId as string;
  };

  it('dezembro: contas, notas, transferências avulsas, reservas marcadas e fatura paga adiantada', async () => {
    const accounts: [string, string, number, object?][] = [
      ['principal', 'Conta Principal', 500_000],
      ['pj', 'Conta PJ', 300_000, { invoiceTaxEnabled: true, invoiceTaxDefaultRateBps: 600, invoiceTaxDueDay: 20 }],
      ['caminhao', 'Caminhão (MEI)', 100_000],
      ['aposentadoria', 'Aposentadoria', 200_000],
      ['familia', 'Reserva da família', 150_000],
      ['reservaCaminhao', 'Reserva do caminhão', 80_000],
      ['marketplace', 'Marketplace', 120_000],
    ];
    for (const [key, name, initialBalance, extra] of accounts) {
      acc[key] = (await call<Acc>('POST', '/accounts', { name, initialBalance, ...extra })).id;
    }
    cat.receita = (await call('POST', '/categories', { name: 'Serviços', type: 'INCOME' })).id;
    cat.casa = (await call('POST', '/categories', { name: 'Moradia', type: 'EXPENSE' })).id;
    cat.mercado = (await call('POST', '/categories', { name: 'Mercado', type: 'EXPENSE' })).id;

    // PJ: nota, imposto e contabilidade fixa. Casa: aluguel fixo.
    await receive((await invoice('Nota de dezembro', 1_000_000, '2026-12-01', '2026-12-08')).id);
    await pay((await expense('pj', 'Contabilidade', 40_000, '2026-12-10', { recurrence: 'FIXED' })).id);
    await pay((await expense('principal', 'Aluguel', 150_000, '2026-12-05', { recurrence: 'FIXED' })).id, '2026-12-05');
    await transfer('pj', 'principal', 400_000, '2026-12-09');

    // Já cadastradas antes de existirem reservas: contas comuns entre si, com data futura.
    await transfer('pj', 'familia', 100_000, '2027-01-15');
    await transfer('pj', 'familia', 100_000, '2027-02-15');
    await transfer('principal', 'reservaCaminhao', 60_000, '2027-01-18');
    await verify('2026-12-10');

    // Cartão pago pela PJ; compra que cai na fatura de janeiro, paga já em dezembro.
    cardId = (await call('POST', '/credit-cards', { name: 'Cartão', bank: 'Banco', closingDay: 5, dueDay: 15, limit: 0, defaultPaymentAccountId: acc.pj })).id;
    await call('POST', `/credit-cards/${cardId}/entries`, {
      description: 'Mercado', expenseCategoryId: cat.mercado, totalAmount: 90_000, purchaseDate: at('2026-12-12'), entryType: 'INSTALLMENT', installmentsCount: 3,
    });
    setClock('2026-12-22T15:00:00Z');
    const january = await call('GET', `/cash-flow?month=1&year=2027&accountId=${acc.pj}`);
    expect(january.creditCards).toHaveLength(1);
    await call('POST', `/credit-cards/${cardId}/invoices/${january.creditCards[0].id}/pay`, { paymentAccountId: acc.pj });
    const paidEarly = await call('GET', '/cash-flow?month=12&year=2026');
    expect(paidEarly.summary.advanceExpenses).toBe(30_000);
    await verify('2026-12-22');

    // Marcar as reservas: o total não muda, só a divisão entre livre e reservado.
    const total = (await call('GET', '/dashboard?month=12&year=2026')).accounts.totalBalance;
    for (const [reserve, holder] of [['aposentadoria', null], ['familia', 'principal'], ['reservaCaminhao', 'caminhao'], ['marketplace', null]] as const) {
      await call('PUT', `/accounts/${acc[reserve]}`, { isReserve: true, heldInAccountId: holder && acc[holder] });
    }
    const { free, reserved } = await verify('2026-12-22');
    expect(free + reserved).toBe(total);
    expect(reserved).toBe(550_000);

    // Séries mensais a partir de janeiro: aporte e as duas do caminhão para a casa.
    const monthly = { recurrence: 'FIXED' };
    await transfer('principal', 'aposentadoria', 50_000, '2027-01-20', monthly);
    await transfer('caminhao', 'principal', 150_000, '2027-01-05', monthly);
    await transfer('caminhao', 'principal', 120_000, '2027-01-20', monthly);

    // O cartão deixa de ser pago pela PJ; a fatura já paga continua dela.
    await call('PUT', `/credit-cards/${cardId}`, { defaultPaymentAccountId: acc.principal });
    setClock('2026-12-31T15:00:00Z');
    await updateBalance('marketplace', 135_000, '2026-12-31', 'Vendas de dezembro');
    const { views } = await verify('2026-12-31');
    // Atualizar o saldo não é entrada.
    expect(views.get('2026-12')!.all.summary.receivedIncome).toBe(1_000_000);
    expect(views.get('2026-12')!.all.summary.adjustments).toBe(0);
  });

  it('janeiro: imposto, aportes, transferências, pagamento em outro dia e gasto direto da reserva', async () => {
    setClock('2027-01-20T15:00:00Z');
    await receive((await invoice('Nota de janeiro', 1_200_000, '2027-01-04', '2027-01-11')).id, '2027-01-12');
    await receive((await income('caminhao', 'Frete', 700_000, '2027-01-08')).id);
    await pay((await expense('caminhao', 'Diesel', 90_000, '2027-01-09')).id);
    const tax = await find(1, 2027, 'payments', 'Imposto a pagar');
    expect(tax.amount).toBe(60_000);
    await pay(tax.id);
    await pay((await find(1, 2027, 'payments', 'Contabilidade')).id);
    await settle(await findTransfer(1, 2027, 'pj', 100_000, '2027-01-15'), '2027-01-16');
    await settle(await findTransfer(1, 2027, 'principal', 60_000, '2027-01-18'));
    await settle(await findTransfer(1, 2027, 'caminhao', 150_000, '2027-01-05'), '2027-01-06');
    await settle(await findTransfer(1, 2027, 'caminhao', 120_000, '2027-01-20'));
    // Conserto pago direto da reserva: conta uma vez em Saiu e não muda o livre.
    const freeBefore = (await call('GET', '/dashboard')).accounts.freeBalance;
    await pay((await expense('reservaCaminhao', 'Conserto', 45_000, '2027-01-19', {}, 'extra-expenses')).id, undefined, 'extra-expenses');
    expect((await call('GET', '/dashboard')).accounts.freeBalance).toBe(freeBefore);
    await verify('2027-01-20');

    setClock('2027-01-31T15:00:00Z');
    await settle(await findTransfer(1, 2027, 'principal', 50_000, '2027-01-20'));
    await updateBalance('marketplace', 128_000, '2027-01-31', 'Compra de estoque');
    await verify('2027-01-31');

    // Aluguel de janeiro pago só em fevereiro: continua sendo de janeiro.
    setClock('2027-02-02T15:00:00Z');
    const rent = await find(1, 2027, 'payments', 'Aluguel');
    await pay(rent.id, '2027-02-01');
    const { raw } = await verify('2027-02-02');
    expect(raw.financialTransactions.find((t) => t.id === rent.id)).toMatchObject({
      expectedDate: expect.stringMatching(/^2027-01-05/), actualDate: '2027-02-01T12:00:00.000Z',
    });
  });

  let closedViews: Awaited<ReturnType<typeof verify>>['views'];

  it('fevereiro: última nota, imposto adiantado, PJ zerada e encerrada sem mudar o passado', async () => {
    setClock('2027-02-26T15:00:00Z');
    await receive((await invoice('Última nota', 800_000, '2027-02-02', '2027-02-09')).id, '2027-02-10');
    await receive((await income('caminhao', 'Frete', 650_000, '2027-02-08')).id);
    await pay((await find(2, 2027, 'payments', 'Imposto a pagar')).id);
    await pay((await find(2, 2027, 'payments', 'Contabilidade')).id);
    // Vencimento em março, pago antes de encerrar.
    const lastTax = await find(3, 2027, 'payments', 'Imposto a pagar');
    expect(lastTax.amount).toBe(48_000);
    await pay(lastTax.id, '2027-02-25');
    await pay((await find(2, 2027, 'payments', 'Aluguel')).id);
    for (const [from, amount, day] of [
      ['pj', 100_000, '2027-02-15'], ['principal', 50_000, '2027-02-20'], ['caminhao', 150_000, '2027-02-05'], ['caminhao', 120_000, '2027-02-20'],
    ] as const) await settle(await findTransfer(2, 2027, from, amount, day));
    const february = await call('GET', '/cash-flow?month=2&year=2027');
    await call('POST', `/credit-cards/${cardId}/invoices/${february.creditCards[0].id}/pay`, { actualDate: '2027-02-16' });
    await updateBalance('marketplace', 128_000, '2027-02-26');
    await verify('2027-02-26');

    // Falta encerrar a contabilidade fixa e zerar o saldo.
    const blockers = async () => (await call('GET', `/accounts/${acc.pj}/closing`)).blockers;
    expect((await blockers()).map((b: { kind: string }) => b.kind)).toEqual(['FIXED_SERIES', 'PENDING_ENTRIES', 'BALANCE']);
    expect((await request('POST', `/accounts/${acc.pj}/close`)).status).toBe(409);
    const next = await find(3, 2027, 'payments', 'Contabilidade');
    await call('DELETE', `/cash-flow/payments/${next.id}?scope=CURRENT_AND_FUTURE&month=3&year=2027`);
    const [left] = await blockers();
    expect(left.kind).toBe('BALANCE');
    await transfer('pj', 'principal', left.amount, '2027-02-26');
    expect(await blockers()).toEqual([]);

    const before = await verify('2027-02-26');
    await call('POST', `/accounts/${acc.pj}/close`);
    const after = await verify('2027-02-26');
    expect(after.free).toBe(before.free);
    // Os meses são os mesmos, número por número e item por item. Só a tabela de
    // contas do Início deixa de trazer a PJ.
    for (const [month, view] of after.views) {
      const old = before.views.get(month)!;
      expect(view.all, month).toEqual(old.all);
      expect(view.perAccount, month).toEqual(old.perAccount);
      expect(view.dashboard.monthlyEvolution, month).toEqual(old.dashboard.monthlyEvolution);
      expect({ ...view.report, accounts: null }, month).toEqual({ ...old.report, accounts: null });
    }
    closedViews = after.views;
  });

  it('março: a PJ não recebe nada e os meses passados continuam iguais', async () => {
    setClock('2027-03-20T15:00:00Z');
    await receive((await income('caminhao', 'Frete', 700_000, '2027-03-08')).id);
    await pay((await find(3, 2027, 'payments', 'Aluguel')).id, '2027-03-04');
    await settle(await findTransfer(3, 2027, 'caminhao', 150_000, '2027-03-05'), '2027-03-05');
    await settle(await findTransfer(3, 2027, 'principal', 50_000, '2027-03-20'));
    await updateBalance('marketplace', 160_000, '2027-03-20', 'Vendas de março');
    // Corrigir uma atualização antiga desloca só o saldo da reserva.
    const history = await call('GET', `/accounts/${acc.marketplace}/balance-updates`);
    expect(history.updates.map((u: { balance: number }) => u.balance)).toEqual([160_000, 128_000, 128_000, 135_000]);

    const { views, raw } = await verify('2027-03-20');
    for (const month of ['2026-11', '2026-12', '2027-01']) {
      expect(views.get(month)!.all, month).toEqual(closedViews.get(month)!.all);
      expect(views.get(month)!.perAccount, month).toEqual(closedViews.get(month)!.perAccount);
      expect(views.get(month)!.report, month).toEqual(closedViews.get(month)!.report);
    }
    // Fevereiro era o mês atual: o resumo é o mesmo, sem as linhas de adiantado.
    const february = views.get('2027-02')!.all.summary;
    const { realizedBalance, advanceExpenses, projectedInitialBalance: _p, projectedBalance: _q, ...rest } = closedViews.get('2027-02')!.all.summary;
    expect(february).toMatchObject({ ...rest, advanceIncome: 0, advanceExpenses: 0, realizedBalance: realizedBalance + advanceExpenses });

    // Encerrada: nem lançamento novo, nem mudança em item antigo.
    const closed = { status: 409, body: { code: 'account.closed' } };
    const refusals = [
      request('POST', `/cash-flow/payments?accountId=${acc.pj}`, { description: 'x', categoryId: cat.casa, amount: 1, expectedDate: at('2027-03-20') }),
      request('POST', '/transfers', { sourceAccountId: acc.principal, targetAccountId: acc.pj, amount: 1, date: at('2027-03-20'), description: 'x' }),
      request('POST', `/cash-flow/payments/${raw.financialTransactions.find((t) => t.type === 'PAYMENT' && t.sourceAccountId === acc.pj && done(t))!.id}/revert`),
    ];
    for (const refused of await Promise.all(refusals)) expect(refused).toMatchObject(closed);
  });

  it('abrir o mesmo mês novo em vários pedidos ao mesmo tempo não duplica nada', async () => {
    const q = 'month=9&year=2027';
    env.slowReads = true;
    await Promise.all([
      call('GET', `/cash-flow?${q}`), call('GET', `/dashboard?${q}`), call('GET', `/reports/statement?${q}`),
      call('GET', `/cash-flow?month=8&year=2027`), call('GET', `/cash-flow?${q}`), call('GET', `/cash-flow?${q}&accountId=${acc.principal}`),
    ]);
    env.slowReads = false;
    const flow = await call('GET', `/cash-flow?${q}`);
    expect(flow.payments.map((t: Tx) => t.description)).toEqual(['Aluguel']);
    const truck = await call('GET', `/cash-flow?${q}&accountId=${acc.caminhao}`);
    expect(truck.transfers).toHaveLength(2);
    await verify('2027-03-20');
  });

  it('backup restaurado em outro usuário e no mesmo mostra os mesmos números', async () => {
    const original = await verify('2027-03-20');
    const bundle = await call('GET', '/backup/export');
    // Como o arquivo baixado: texto JSON.
    const file = JSON.parse(JSON.stringify(bundle));
    await signIn('bia');
    await call('POST', '/backup/import', { confirm: true, bundle: file }, { as: 'bia' });
    await call('POST', '/backup/import', { confirm: true, bundle: file });
    const numbers = (r: typeof original) => [...r.views].map(([month, v]) => ({
      month, summary: v.all.summary, perAccount: v.perAccount, accounts: v.dashboard.accounts, report: v.report,
      evolution: v.dashboard.monthlyEvolution, dues: v.dashboard.upcomingDues,
    }));
    const strip = (value: unknown) => JSON.parse(JSON.stringify(value, (k, v) => (k === 'tenantId' ? undefined : v)));
    expect(strip(numbers(await verify('2027-03-20')))).toEqual(strip(numbers(original)));
    expect(strip(numbers(await verify('2027-03-20', 'bia')))).toEqual(strip(numbers(original)));
    const historyOf = (as?: string) => call('GET', `/accounts/${acc.marketplace}/balance-updates`, undefined, { as });
    expect(await historyOf('bia')).toEqual(await historyOf());
  });
});

// ─── Bordas ──────────────────────────────────────────────────────────────────

describe('fuso do usuário e servidor em fusos diferentes', () => {
  // 1º de abril, 2h UTC: ainda é 31/03 em São Paulo e já é 1º/04 em Tóquio. O
  // servidor pode estar em qualquer fuso; vale o de quem usa.
  const zones = [['America/Sao_Paulo', 3, '2027-03-31'], ['Asia/Tokyo', 4, '2027-04-01']] as const;

  it.each(zones)('%s: "hoje" e o mês atual são os do usuário', async (timeZone, month, today) => {
    const who = `fuso-${month}`;
    const as = { as: who, timeZone };
    setClock('2027-04-01T02:00:00Z');
    await signIn(who);
    const a = await call('POST', '/accounts', { name: 'Conta', initialBalance: 100_000 }, as);
    const b = await call('POST', '/accounts', { name: 'Outra', initialBalance: 0 }, as);
    const category = await call('POST', '/categories', { name: 'Casa', type: 'EXPENSE' }, as);
    const create = (amount: number, day: string) => call('POST', `/cash-flow/payments?accountId=${a.id}`, {
      description: 'Conta', categoryId: category.id, amount, expectedDate: at(day),
    }, as);
    // De maio, paga adiantada: sai do saldo do mês atual, seja ele qual for.
    await call('POST', `/cash-flow/payments/${(await create(30_000, '2027-05-10')).id}/pay`, {}, as);
    const flow = await call('GET', `/cash-flow?month=${month}&year=2027`, undefined, as);
    expect(flow.summary).toMatchObject({ realizedBalance: 70_000, advanceExpenses: 30_000 });
    const { report, dashboard } = {
      report: await call('GET', `/reports/statement?month=${month}&year=2027`, undefined, as),
      dashboard: await call('GET', '/dashboard', undefined, as),
    };
    expect(report.summary.realizedBalance).toBe(70_000);
    expect([dashboard.month, dashboard.monthSummary.realizedBalance, dashboard.accounts.freeBalance]).toEqual([month, 70_000, 70_000]);

    // O que vence hoje não está atrasado.
    await create(5_000, today);
    const { upcomingDues } = await call('GET', '/dashboard', undefined, as);
    expect(upcomingDues).toMatchObject([{ amount: 5_000, overdue: false }]);

    // Transferência com data de amanhã ainda não aconteceu; com a de hoje, sim.
    const tomorrow = today === '2027-03-31' ? '2027-04-01' : '2027-04-02';
    const move = (day: string) => call('POST', '/transfers', {
      sourceAccountId: a.id, targetAccountId: b.id, amount: 1_000, date: at(day), description: 'x',
    }, as);
    expect((await move(tomorrow)).outgoing.status).toBe('PENDING');
    expect((await move(today)).outgoing.status).toBe('PAID');
  });
});

describe('segurança das rotas novas', () => {
  const missing = randomUUID();
  const own: Record<string, string> = {};
  let routes: [method: string, path: string, body?: unknown][];
  const day = { actualDate: '2027-04-10' };

  beforeAll(async () => {
    setClock('2027-04-15T15:00:00Z');
    await signIn('dona');
    await signIn('intrusa');
    const as = { as: 'dona' };
    own.account = (await call('POST', '/accounts', { name: 'Conta', initialBalance: 100_000 }, as)).id;
    own.reserve = (await call('POST', '/accounts', { name: 'Reserva', initialBalance: 0, isReserve: true }, as)).id;
    own.category = (await call('POST', '/categories', { name: 'Casa', type: 'EXPENSE' }, as)).id;
    const salary = (await call('POST', '/categories', { name: 'Salário', type: 'INCOME' }, as)).id;
    const item = (categoryId: string) => ({ description: 'Segredo da dona', notes: 'Nota da dona', categoryId, amount: 1_000, expectedDate: at('2027-04-05') });
    own.income = (await call('POST', `/cash-flow/income?accountId=${own.account}`, item(salary), as)).id;
    own.payment = (await call('POST', `/cash-flow/payments?accountId=${own.account}`, item(own.category), as)).id;
    own.extra = (await call('POST', `/cash-flow/extra-expenses?accountId=${own.account}`, item(own.category), as)).id;
    await call('POST', `/cash-flow/income/${own.income}/receive`, {}, as);
    await call('POST', `/cash-flow/payments/${own.payment}/pay`, {}, as);
    await call('POST', `/cash-flow/extra-expenses/${own.extra}/pay`, {}, as);
    own.transfer = (await call('POST', '/transfers', {
      sourceAccountId: own.account, targetAccountId: own.reserve, amount: 500, date: at('2027-04-20'), description: 'Guardar',
    }, as)).transferGroupId;
    await call('POST', `/accounts/${own.reserve}/balance-updates`, { balance: 700, date: '2027-04-12', reason: 'Motivo da dona' }, as);
    own.update = (await call('GET', `/accounts/${own.reserve}/balance-updates`, undefined, as)).updates[0].id;
    const update = { balance: 900, date: '2027-04-13', reason: 'x' };
    routes = [
      ['GET', `/accounts/${own.account}/closing`],
      ['POST', `/accounts/${own.account}/close`],
      ['POST', `/accounts/${own.account}/reopen`],
      ['GET', `/accounts/${own.reserve}/balance-updates`],
      ['GET', `/accounts/${own.reserve}/balance-updates/preview?date=2027-04-13`],
      ['POST', `/accounts/${own.reserve}/balance-updates`, update],
      ['PUT', `/accounts/${own.reserve}/balance-updates/${own.update}`, update],
      ['DELETE', `/accounts/${own.reserve}/balance-updates/${own.update}`],
      ['PUT', `/cash-flow/income/${own.income}/payment-date`, day],
      ['PUT', `/cash-flow/payments/${own.payment}/payment-date`, day],
      ['PUT', `/cash-flow/extra-expenses/${own.extra}/payment-date`, day],
      ['POST', `/transfers/${own.transfer}/settle`, day],
      ['PUT', `/transfers/${own.transfer}/payment-date`, day],
      ['PUT', `/credit-cards/${missing}/invoices/${missing}/payment-date`, day],
    ];
  });

  const snapshot = async () => (await call('GET', '/backup/export', undefined, { as: 'dona' })).data;

  it('sem sessão, sem o cabeçalho de proteção ou de outro usuário, nada passa nem muda', async () => {
    const before = await snapshot();
    for (const [method, path, body] of routes) {
      expect((await request(method, path, body, { as: 'ninguém' })).status, `${method} ${path} sem sessão`).toBe(401);
      expect((await request(method, path, body, { as: 'intrusa' })).status, `${method} ${path} de outro usuário`).toBe(404);
      if (method === 'GET') continue;
      expect((await request(method, path, body, { as: 'dona', csrf: false })).status, `${method} ${path} sem cabeçalho`).toBe(403);
    }
    expect((await request('GET', '/accounts/inactive', undefined, { as: 'ninguém' })).status).toBe(401);
    expect(await call('GET', '/accounts/inactive', undefined, { as: 'intrusa' })).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it('uma conta não aponta para a de outro usuário', async () => {
    const as = { as: 'intrusa' };
    await call('POST', '/accounts', { name: 'Comum', initialBalance: 0 }, as);
    const mine = (await call('POST', '/accounts', { name: 'Minha', initialBalance: 0, isReserve: true }, as)).id;
    for (const [method, path, body] of [
      ['PUT', `/accounts/${mine}`, { heldInAccountId: own.account }],
      ['POST', '/accounts', { name: 'Outra', initialBalance: 0, isReserve: true, heldInAccountId: own.account }],
      ['POST', '/transfers', { sourceAccountId: own.account, targetAccountId: mine, amount: 1, date: at('2027-04-10'), description: 'x' }],
    ] as const) {
      const { status } = await request(method, path, body, as);
      expect([400, 404], `${method} ${path}`).toContain(status);
    }
  });

  it('entrada inválida é recusada com 400', async () => {
    const as = { as: 'dona' };
    const before = await snapshot();
    const updates = `/accounts/${own.reserve}/balance-updates`;
    const invalid: [string, string, unknown?][] = [
      ['POST', updates, { balance: 1.5, date: '2027-04-13' }],
      ['POST', updates, { balance: -1, date: '2027-04-13' }],
      ['POST', updates, { balance: 1, date: '2027-02-30' }],
      ['POST', updates, { balance: 1, date: '2027-04-16' }],
      ['POST', updates, { balance: 1, date: { $gt: '' } }],
      ['POST', updates, { balance: 1, date: '2027-04-13', reason: 'x'.repeat(501) }],
      ['GET', `${updates}/preview?date=ontem`],
      ['PUT', `/cash-flow/payments/${own.payment}/payment-date`, {}],
      ['PUT', `/cash-flow/payments/${own.payment}/payment-date`, { actualDate: '2027-04-16' }],
      ['PUT', `/cash-flow/payments/${own.payment}/payment-date`, { actualDate: { $ne: null } }],
      ['POST', `/transfers/${own.transfer}/settle`, { actualDate: '2027-04-31' }],
      ['PUT', `/accounts/${own.reserve}`, { heldInAccountId: { $ne: null } }],
    ];
    for (const [method, path, body] of invalid) {
      expect((await request(method, path, body, as)).status, `${method} ${path} ${JSON.stringify(body)}`).toBe(400);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('texto livre não aparece no log e fica criptografado no banco', async () => {
    const logged = JSON.stringify([console.log, console.warn, console.error].flatMap((f) => vi.mocked(f).mock?.calls ?? []));
    expect(logged).not.toMatch(/da dona|dona@example|Salário/);
    if (!env.realMongo) return;
    const { getDb } = await import('./shared/persistence/mongo-client');
    const docs = await getDb().collection('financial_transactions').find({}).toArray();
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) for (const text of [doc.description, doc.notes]) if (text) expect(text).toMatch(/^enc:v1:/);
  });
});
