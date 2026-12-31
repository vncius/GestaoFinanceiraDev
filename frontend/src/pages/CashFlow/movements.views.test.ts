import { describe, expect, it } from 'vitest';
import {
  filterMovements,
  groupBySituation,
  groupByView,
  groupedDay,
  matchesCategoryFocus,
  MovementItem,
  MovementTag,
  splitPaidInvoices,
  toMovements,
} from './movements';
import { CardMonthItem, CreditCardInvoice, FinancialTransaction, TransferFlowItem } from '../../types';

// "Ver por" categoria ou conta (etapa 5): os subtotais têm de fechar com
// "Entrou" e "Saiu" do resumo.

const day = (d: number) => `2027-03-${String(d).padStart(2, '0')}T00:00:00.000Z`;

const tx = (id: string, amount: number, data: Partial<FinancialTransaction> = {}): FinancialTransaction => ({
  id, type: 'PAYMENT', description: id, categoryId: null, amount, expectedDate: day(10), actualDate: null,
  status: 'PAID', sourceAccountId: 'main', targetAccountId: null, originType: null, originId: null,
  notes: null, recurrence: 'UNIQUE', recurringGroupId: null, recurringActive: true, createdAt: '', updatedAt: '',
  ...data,
} as FinancialTransaction);

const invoice = (id: string, total: number, data: Partial<CreditCardInvoice> = {}): CreditCardInvoice => ({
  id, creditCardId: 'card', month: 3, year: 2027, dueDate: day(22), totalAmount: total, status: 'PAID',
  paymentDate: day(22), paymentAccountId: 'main', actualDate: day(20), createdAt: '', updatedAt: '', ...data,
});

const purchase = (id: string, invoiceId: string, amount: number, categoryId: string | null, date = 2): CardMonthItem => ({
  id, creditCardId: 'card', invoiceId, description: id, amount, categoryId, purchaseDate: day(date),
  dueDate: day(22), installmentNumber: 1, totalInstallments: 1, invoicePaid: true,
});

const transfer: TransferFlowItem = {
  id: 'leg', transferGroupId: 'g', accountId: 'main', direction: 'OUT', description: 'Aporte', amount: 100000,
  expectedDate: day(10), actualDate: day(10), status: 'PAID', notes: null, counterpartAccountId: 'reserve',
  counterpartAccountName: 'Aposentadoria', isReserveMove: true, isAutoReserve: false, recurrence: 'UNIQUE',
};

const entries = [
  tx('Frete', 700000, { type: 'INCOME', status: 'RECEIVED', targetAccountId: 'truck', sourceAccountId: null, categoryId: 'freight' }),
];
const payments = [
  tx('Aluguel', 150000, { categoryId: 'home' }),
  tx('Luz', 20000, { categoryId: 'home', actualDate: day(12) }),
  tx('Pendente', 999, { status: 'PENDING', categoryId: 'home' }),
  tx('Sem nome', 3000, { categoryId: 'apagada' }),
];
// Gasto direto da reserva.
const extraExpenses = [tx('Conserto', 40000, { type: 'EXTRA_EXPENSE', categoryId: 'truckCat', sourceAccountId: 'reserve' })];
const invoices = [invoice('i1', 80000), invoice('i2', 30000), invoice('open', 5000, { status: 'OPEN', actualDate: null })];
const cardItems = [
  purchase('Mercado', 'i1', 50000, 'food', 3),
  purchase('Feira', 'i1', 35000, 'food', 9),
  purchase('Estorno', 'i1', -5000, 'food'),
  purchase('Remédio', 'i2', 25000, 'health'),
  { ...purchase('Em aberto', 'open', 5000, 'food'), invoicePaid: false },
];

const categoryNames = new Map([
  ['freight', 'Frete'], ['home', 'Moradia'], ['food', 'Mercado'], ['health', 'Saúde'], ['truckCat', 'Caminhão'],
]);

// Os mesmos números que o resumo do mês mostraria.
const ENTROU = 700000;
const SAIU = 150000 + 20000 + 3000 + 40000 + 80000 + 30000;

function done(by: 'category' | 'account', options: { search?: string; tags?: MovementTag[]; focus?: string[] } = {}) {
  const expanded = by === 'category' ? splitPaidInvoices(invoices, cardItems) : null;
  const focus = options.focus && new Set(options.focus);
  const keep = <T extends { categoryId: string | null }>(list: T[]) =>
    focus ? list.filter((i) => matchesCategoryFocus(i.categoryId, focus)) : list;
  const items = toMovements({
    entries: keep(entries),
    payments: keep(payments),
    extraExpenses: keep(extraExpenses),
    transfers: focus ? [] : [transfer],
    creditCards: focus ? [] : expanded ? expanded.unpaid : invoices,
    cardItems: expanded ? keep(expanded.purchases) : [],
    differences: focus ? undefined : expanded?.differences,
    cardInvoices: invoices,
    cardNames: new Map([['card', 'Nubank']]),
    cardFallbackName: 'Cartão',
  });
  return groupBySituation(filterMovements(items, { search: options.search ?? '', tags: new Set(options.tags), categoryNames }));
}

const sum = (groups: ReturnType<typeof groupByView>, key: 'income' | 'expenses') => groups.reduce((s, g) => s + g[key], 0);
const label = (g: ReturnType<typeof groupByView>[number]) => `${g.type}:${g.id}`;
const names = (items: MovementItem[]) => items.map((i) => i.description);

describe('Ver por categoria', () => {
  const groups = groupByView(done('category').done, 'category', categoryNames);

  it('os subtotais fecham com Entrou e Saiu, com cartão, reserva e transferência', () => {
    expect([sum(groups, 'income'), sum(groups, 'expenses')]).toEqual([ENTROU, SAIU]);
  });

  it('do maior para o menor valor, com a diferença da fatura e as transferências à parte', () => {
    expect(groups.map((g) => [label(g), g.total, g.items.length])).toEqual([
      ['category:freight', 700000, 1],
      ['category:home', -170000, 2],
      ['category:food', -80000, 3],
      ['category:truckCat', -40000, 1],
      ['category:health', -25000, 1],
      ['difference:null', -5000, 1],
      ['category:null', -3000, 1],
      ['transfers:null', 100000, 1],
    ]);
  });

  it('dentro do grupo, do mais recente para o mais antigo; a compra vale pelo dia da compra', () => {
    const food = groups.find((g) => g.id === 'food')!;
    expect(names(food.items)).toEqual(['Feira', 'Mercado', 'Estorno']);
    expect(food.items.map(groupedDay)).toEqual(['2027-03-09', '2027-03-03', '2027-03-02']);
    expect(names(groups.find((g) => g.id === 'home')!.items)).toEqual(['Luz', 'Aluguel']);
  });

  it('a fatura em aberto continua em Falta fazer, inteira', () => {
    expect(names(done('category').pending)).toEqual(['Pendente', 'Nubank']);
    expect(names(done('account').pending)).toEqual(['Pendente', 'Nubank']);
  });

  it('Falta fazer também é agrupado: por vencimento no grupo, fatura em aberto à parte', () => {
    const items = toMovements({
      entries: [], extraExpenses: [], transfers: [], cardNames: new Map([['card', 'Nubank']]), cardFallbackName: 'Cartão',
      payments: [
        tx('Internet', 10000, { status: 'PENDING', categoryId: 'home', expectedDate: day(20) }),
        tx('Condomínio', 40000, { status: 'PENDING', categoryId: 'home', expectedDate: day(5) }),
        tx('Remédio', 3000, { status: 'PENDING', categoryId: 'health' }),
        tx('Avulso', 1000, { status: 'PENDING' }),
      ],
      creditCards: splitPaidInvoices(invoices, cardItems).unpaid,
    });
    const pending = groupByView(groupBySituation(items).pending, 'category', categoryNames);
    expect(pending.map((g) => [label(g), g.total, names(g.items)])).toEqual([
      ['category:home', -50000, ['Condomínio', 'Internet']],
      ['invoices:null', -5000, ['Nubank']],
      ['category:health', -3000, ['Remédio']],
      ['category:null', -1000, ['Avulso']],
    ]);
  });

  it('compras maiores que o total da fatura deixam uma diferença positiva', () => {
    const { differences } = splitPaidInvoices([invoice('i1', 70000)], cardItems);
    expect(differences.map((d) => d.amount)).toEqual([-10000]);
    const items = toMovements({
      entries: [], payments: [], extraExpenses: [], transfers: [], creditCards: [], differences,
      cardItems: cardItems.filter((i) => i.invoiceId === 'i1'), cardNames: new Map(), cardFallbackName: 'Cartão',
    });
    expect(sum(groupByView(items, 'category', categoryNames), 'expenses')).toBe(70000);
  });

  it('fatura sem diferença não cria grupo', () => {
    expect(splitPaidInvoices([invoice('i1', 80000)], cardItems).differences).toEqual([]);
  });

  it('busca, tipo e categoria do Início continuam valendo, juntos', () => {
    const search = groupByView(done('category', { search: 'nubank' }).done, 'category', categoryNames);
    expect(search.map(label)).toEqual(['category:food', 'category:health', 'difference:null']);

    const byTag = groupByView(done('category', { tags: ['invoice'], search: 'mercado' }).done, 'category', categoryNames);
    expect(byTag.map((g) => [label(g), g.total])).toEqual([['category:food', -80000]]);

    const focused = groupByView(done('category', { focus: ['food', 'home'], search: 'fei' }).done, 'category', categoryNames);
    expect(focused.map((g) => [label(g), g.total])).toEqual([['category:food', -35000]]);
  });
});

describe('Ver por conta', () => {
  const groups = groupByView(done('account').done, 'account', categoryNames);

  it('a fatura fica na conta que a pagou e o gasto da reserva, na reserva', () => {
    expect(groups.map((g) => [label(g), g.total])).toEqual([
      ['account:truck', 700000],
      ['account:main', -283000],
      ['account:reserve', -40000],
      ['transfers:null', 100000],
    ]);
    expect(names(groups.find((g) => g.id === 'main')!.items).filter((n) => n === 'Nubank')).toHaveLength(2);
  });

  it('os subtotais fecham com Entrou e Saiu', () => {
    expect([sum(groups, 'income'), sum(groups, 'expenses')]).toEqual([ENTROU, SAIU]);
  });
});
