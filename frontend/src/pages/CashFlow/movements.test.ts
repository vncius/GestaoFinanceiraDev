import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  actualDayKey,
  categoryFocusHref,
  filterMovements,
  groupBySituation,
  isOverdue,
  movementDay,
  splitByDay,
  matchesCategoryFocus,
  parseCategoryFocus,
  settledTotal,
  toMovements,
} from './movements';
import { CardMonthItem, CreditCardInvoice, FinancialTransaction, TransferFlowItem } from '../../types';

function tx(id: string, date: string, status: FinancialTransaction['status'], extra: Partial<FinancialTransaction> = {}): FinancialTransaction {
  return {
    id, type: 'PAYMENT', description: id, categoryId: 'cat', amount: 1000, expectedDate: `${date}T12:00:00.000Z`,
    actualDate: null, status, sourceAccountId: 'a', targetAccountId: null, originType: null, originId: null,
    notes: null, recurrence: 'UNIQUE', recurringGroupId: null, recurringActive: true, createdAt: '', updatedAt: '',
    ...extra,
  } as FinancialTransaction;
}

const transfer: TransferFlowItem = {
  id: 't1', transferGroupId: 'g1', accountId: 'a', direction: 'OUT', description: 'Para reserva', amount: 500,
  expectedDate: '2026-10-02T12:00:00.000Z', actualDate: null, status: 'PAID', notes: null,
  counterpartAccountId: 'b', counterpartAccountName: 'Reserva', isAutoReserve: true, isReserveMove: false, recurrence: 'UNIQUE',
};

const invoice = (id: string, total: number, status: CreditCardInvoice['status']): CreditCardInvoice => ({
  id, creditCardId: 'card', month: 10, year: 2026, dueDate: '2026-10-15T12:00:00.000Z', totalAmount: total,
  status, paymentDate: null, paymentAccountId: null, createdAt: '', updatedAt: '',
});

describe('toMovements', () => {
  const items = toMovements({
    entries: [tx('Salário', '2026-10-05', 'RECEIVED', { type: 'INCOME' })],
    payments: [tx('Aluguel', '2026-10-10', 'PENDING', { recurrence: 'FIXED' })],
    extraExpenses: [tx('Conserto', '2026-10-20', 'PENDING', { type: 'EXTRA_EXPENSE' })],
    transfers: [transfer],
    creditCards: [invoice('i1', 30000, 'OPEN'), invoice('vazia', 0, 'OPEN')],
    cardNames: new Map([['card', 'Nubank']]),
    cardFallbackName: 'Cartão',
  });

  it('transferência que repete todo mês ganha a marca de fixo', () => {
    const [row] = toMovements({
      entries: [], payments: [], extraExpenses: [], creditCards: [], cardNames: new Map(), cardFallbackName: '',
      transfers: [{ ...transfer, recurrence: 'FIXED' }],
    });
    expect(row.isFixed).toBe(true);
    expect(items.find((i) => i.kind === 'transfer')!.isFixed).toBe(false);
  });

  it('une os cinco tipos com sentido e marcadores', () => {
    const byKey = Object.fromEntries(items.map((i) => [i.key, i]));
    expect(byKey['income:Salário']).toMatchObject({ direction: 'in', settled: true });
    expect(byKey['payment:Aluguel']).toMatchObject({ direction: 'out', isFixed: true, settled: false });
    expect(byKey['extra:Conserto'].kind).toBe('extra');
    expect(byKey['transfer:t1']).toMatchObject({ direction: 'out', actionId: 'g1', isAutoReserve: true, counterpartAccountName: 'Reserva' });
    expect(byKey['invoice:i1']).toMatchObject({ description: 'Nubank', amount: 30000, settled: false });
  });

  it('transferência com reserva vira "Guardar"/"Retirar" e é achada pelo título e pela descrição', () => {
    const moves = toMovements({
      entries: [], payments: [], extraExpenses: [], creditCards: [], cardNames: new Map(), cardFallbackName: '',
      transfers: [
        { ...transfer, isReserveMove: true },
        { ...transfer, id: 't2', direction: 'IN', isReserveMove: true },
        { ...transfer, id: 't3' },
      ],
      reserveMoveTitle: (move, name) => `${move === 'save' ? 'Guardar' : 'Retirar'}: ${name}`,
    });
    expect(moves.map((m) => [m.reserveMove, m.title])).toEqual([
      ['save', 'Guardar: Reserva'], ['withdraw', 'Retirar: Reserva'], [undefined, undefined],
    ]);
  });

  it('ignora fatura vazia ainda não paga', () => {
    expect(items.some((i) => i.key === 'invoice:vazia')).toBe(false);
  });
});

describe('compras no cartão', () => {
  const cardItem = (id: string, extra: Partial<CardMonthItem> = {}): CardMonthItem => ({
    id, creditCardId: 'card', invoiceId: 'i1', description: id, amount: 5000, categoryId: 'cat',
    purchaseDate: '2026-09-20T12:00:00.000Z', dueDate: '2026-10-15T12:00:00.000Z',
    installmentNumber: 1, totalInstallments: 1, invoicePaid: false, ...extra,
  });
  const build = (cardItems: CardMonthItem[]) => toMovements({
    entries: [], payments: [], extraExpenses: [], transfers: [], creditCards: [], cardItems,
    cardNames: new Map([['card', 'Nubank']]), cardFallbackName: 'Cartão',
  });

  it('mostra a parcela, a data da compra e o cartão', () => {
    const [item] = build([cardItem('TV', { installmentNumber: 3, totalInstallments: 10 })]);
    expect(item).toMatchObject({ kind: 'cardItem', description: 'TV 3/10', cardName: 'Nubank', displayDate: '2026-09-20T12:00:00.000Z' });
  });

  it('estorno vira crédito com valor positivo', () => {
    const [item] = build([cardItem('Estorno', { amount: -2000 })]);
    expect(item).toMatchObject({ direction: 'in', amount: 2000 });
  });

  it('agrupa pelo vencimento da fatura, não pela data da compra', () => {
    const [item] = build([cardItem('Compra antiga')]);
    expect(movementDay(item)).toBe('2026-10-15');
    expect(isOverdue(item, '2026-10-01')).toBe(false);
  });

  it('paga, leva o dia em que a fatura foi paga', () => {
    const [item] = toMovements({
      entries: [], payments: [], extraExpenses: [], transfers: [], creditCards: [],
      cardItems: [cardItem('TV', { invoicePaid: true })],
      cardInvoices: [{ ...invoice('i1', 5000, 'PAID'), actualDate: '2026-10-09' }],
      cardNames: new Map(), cardFallbackName: 'Cartão',
    });
    expect(movementDay(item)).toBe('2026-10-09');
  });

  it('soma no total do filtro só o efetivado, descontando estornos', () => {
    const groups = groupBySituation(build([
      cardItem('Paga', { amount: 10000, invoicePaid: true }),
      cardItem('Estorno', { amount: -2000, invoicePaid: true }),
      cardItem('Aberta', { amount: 7000 }),
    ]));
    expect(settledTotal(groups)).toBe(8000);
  });
});

describe('filtro por categoria vindo do Início', () => {
  it('leva "Sem categoria" e várias categorias pela URL', () => {
    const href = categoryFocusHref(['a', null], 'EXPENSE');
    const focus = parseCategoryFocus(new URL(href, 'http://x').searchParams.get('categories'));
    expect(href).toContain('type=EXPENSE');
    expect(focus && matchesCategoryFocus('a', focus)).toBe(true);
    expect(focus && matchesCategoryFocus(null, focus)).toBe(true);
    expect(focus && matchesCategoryFocus('b', focus)).toBe(false);
  });

  it('sem parâmetro não há filtro', () => {
    expect(parseCategoryFocus(null)).toBeNull();
    expect(parseCategoryFocus('')).toBeNull();
  });
});

describe('groupBySituation', () => {
  const build = (payments: FinancialTransaction[], creditCards: CreditCardInvoice[] = []) => toMovements({
    entries: [], payments, extraExpenses: [], transfers: [], creditCards,
    cardNames: new Map([['card', 'Nubank']]), cardFallbackName: 'Cartão',
  });
  const names = (items: { description: string }[]) => items.map((i) => i.description);

  it('"Falta fazer" junta atrasados e a vencer, o que vence antes primeiro', () => {
    const g = groupBySituation(build([
      tx('C', '2026-10-25', 'PENDING'),
      tx('A', '2026-10-01', 'PENDING'),
      tx('Hoje', '2026-10-13', 'PENDING'),
      tx('Pago', '2026-10-03', 'PAID'),
    ]));
    expect(names(g.pending)).toEqual(['A', 'Hoje', 'C']);
    expect(g.pending.map((i) => isOverdue(i, '2026-10-13'))).toEqual([true, false, false]);
    expect(names(g.done)).toEqual(['Pago']);
  });

  it('"Já aconteceu" ordena pelo dia do pagamento, o mais recente primeiro', () => {
    const g = groupBySituation(build(
      [
        tx('Sem data real', '2026-10-12', 'PAID'),
        tx('Adiantado', '2026-10-25', 'PAID', { actualDate: '2026-10-05' }),
        tx('Atrasado', '2026-10-01', 'PAID', { actualDate: '2026-10-20' }),
      ],
      [{ ...invoice('i1', 30000, 'PAID'), actualDate: '2026-10-08' }],
    ));
    expect(names(g.done)).toEqual(['Atrasado', 'Sem data real', 'Nubank', 'Adiantado']);
    expect(splitByDay(g.done).map((d) => d.day)).toEqual(['2026-10-20', '2026-10-12', '2026-10-08', '2026-10-05']);
  });

  it('pendente ignora a data de pagamento', () => {
    const [item] = build([tx('Estornado', '2026-10-25', 'PENDING', { actualDate: '2026-10-05' })]);
    expect(movementDay(item)).toBe('2026-10-25');
  });

  it('no mesmo dia, a ordem não depende da ordem de chegada', () => {
    const same = [tx('B', '2026-10-05', 'PAID'), tx('A', '2026-10-05', 'PAID'),
      tx('x2', '2026-10-05', 'PAID', { description: 'C' }), tx('x1', '2026-10-05', 'PAID', { description: 'C' })];
    const keys = (items: typeof same) => groupBySituation(build(items)).done.map((i) => i.key);
    expect(keys(same)).toEqual(['payment:A', 'payment:B', 'payment:x1', 'payment:x2']);
    expect(keys([...same].reverse())).toEqual(keys(same));
  });
});

describe('actualDayKey', () => {
  beforeAll(() => { vi.stubEnv('TZ', 'America/Sao_Paulo'); });
  afterAll(() => { vi.unstubAllEnvs(); });

  it('instante do clique vira o dia no fuso do usuário', () => {
    // 01:30 UTC do dia 19 ainda é 22:30 do dia 18 no Brasil.
    expect(actualDayKey('2026-03-19T01:30:12.345Z')).toBe('2026-03-18');
    expect(actualDayKey('2026-03-18T15:00:00.000Z')).toBe('2026-03-18');
  });

  it('data pura não muda de dia', () => {
    expect(actualDayKey('2026-03-18')).toBe('2026-03-18');
    expect(actualDayKey('2026-03-18T00:00:00.000Z')).toBe('2026-03-18');
    expect(actualDayKey('2026-03-18T12:00:00.000Z')).toBe('2026-03-18');
  });
});

describe('filterMovements', () => {
  const items = toMovements({
    entries: [tx('Salário', '2026-10-05', 'PENDING', { type: 'INCOME', categoryId: 'renda' })],
    payments: [tx('Aluguél', '2026-10-10', 'PENDING', { recurrence: 'FIXED', categoryId: 'moradia' })],
    extraExpenses: [tx('Conserto', '2026-10-20', 'PENDING', { type: 'EXTRA_EXPENSE' })],
    transfers: [transfer],
    creditCards: [invoice('i1', 30000, 'OPEN')],
    cardNames: new Map([['card', 'Nubank']]),
    cardFallbackName: 'Cartão',
  });
  const categoryNames = new Map([['moradia', 'Moradia'], ['renda', 'Rendimento']]);
  const names = (opts: { search?: string; tags?: string[] }) =>
    filterMovements(items, { search: opts.search ?? '', tags: new Set(opts.tags ?? []) as never, categoryNames }).map((i) => i.description);

  it('sem busca nem tipo, devolve tudo', () => {
    expect(names({})).toHaveLength(5);
  });

  it('busca ignora acento e caixa e também olha categoria e conta da transferência', () => {
    expect(names({ search: 'ALUGUEL' })).toEqual(['Aluguél']);
    expect(names({ search: 'moradia' })).toEqual(['Aluguél']);
    expect(names({ search: 'reserva' })).toEqual(['Para reserva']);
  });

  it('tipos marcados mostram só os itens que têm algum deles', () => {
    expect(names({ tags: ['fixed'] })).toEqual(['Aluguél']);
    expect(names({ tags: ['extra', 'invoice'] }).sort()).toEqual(['Conserto', 'Nubank']);
  });

  it('busca e tipo combinam', () => {
    expect(names({ search: 'conserto', tags: ['fixed'] })).toEqual([]);
  });
});

describe('toMovements — conta de cada lançamento (U17)', () => {
  it('entrada usa a conta de destino, saída a de origem, transferência a da perna', () => {
    const items = toMovements({
      entries: [tx('E', '2026-10-05', 'PENDING', { type: 'INCOME', targetAccountId: 'pj', sourceAccountId: null })],
      payments: [tx('P', '2026-10-05', 'PENDING', { sourceAccountId: 'pf' })],
      extraExpenses: [],
      transfers: [{ ...transfer, accountId: 'pj' }],
      creditCards: [],
      cardNames: new Map(),
      cardFallbackName: '',
    });
    expect(items.map((i) => i.accountId)).toEqual(['pj', 'pf', 'pj']);
  });
});

describe('toMovements — imposto sobre NF (I8)', () => {
  const items = toMovements({
    entries: [
      tx('NF', '2026-10-05', 'PENDING', { type: 'INCOME', taxRateBps: 600 }),
      tx('NF paga', '2026-10-06', 'RECEIVED', { type: 'INCOME', taxRateBps: 600, invoiceTaxPaid: true }),
    ],
    payments: [
      tx('Imposto a pagar', '2026-10-20', 'PENDING', { originType: 'INVOICE_TAX', originId: 'a:2026-09', invoiceTaxCount: 3 }),
      tx('Aluguel', '2026-10-10', 'PENDING'),
    ],
    extraExpenses: [],
    transfers: [],
    creditCards: [],
    cardNames: new Map(),
    cardFallbackName: 'Cartão',
  });
  const byKey = Object.fromEntries(items.map((i) => [i.key, i]));

  it('NF leva a alíquota; com imposto pago fica travada', () => {
    expect(byKey['income:NF']).toMatchObject({ taxRateBps: 600, locked: false, invoiceTaxCount: null });
    expect(byKey['income:NF paga']).toMatchObject({ taxRateBps: 600, locked: true });
  });

  it('despesa de imposto leva a contagem de NFs e fica travada', () => {
    expect(byKey['payment:Imposto a pagar']).toMatchObject({ invoiceTaxCount: 3, locked: true, taxRateBps: null });
    expect(byKey['payment:Aluguel']).toMatchObject({ invoiceTaxCount: null, locked: false });
  });
});
