import { AdjustmentFlowItem, CardMonthItem, CreditCardInvoice, FinancialTransaction, isInvoiceTaxExpense, TransferFlowItem } from '../../types';

// Lista única de Movimentações (U10 do plano de UX): entradas, pagamentos,
// gastos fora do comum, transferências e faturas viram um único tipo de linha,
// agrupado em "Falta fazer" e "Já aconteceu". Os tipos internos continuam os mesmos (D6) — cada
// item guarda a origem para despachar ações para o handler certo.

export type MovementKind = 'income' | 'payment' | 'extra' | 'transfer' | 'adjustment' | 'invoice' | 'cardItem';

export type MovementSource =
  | { kind: 'income' | 'payment' | 'extra'; item: FinancialTransaction }
  | { kind: 'transfer'; item: TransferFlowItem }
  | { kind: 'adjustment'; item: AdjustmentFlowItem }
  | { kind: 'invoice'; item: CreditCardInvoice }
  | { kind: 'cardItem'; item: CardMonthItem };

export interface MovementItem {
  key: string;
  kind: MovementKind;
  // Entrada soma, saída subtrai. Transferência tem sentido (entra/sai da
  // conta), mas é exibida em tom neutro: não é ganho nem gasto (D2).
  direction: 'in' | 'out';
  description: string;
  // Título da linha quando não é a descrição ("Guardar: Aposentadoria").
  title?: string;
  // Transferência entre conta comum e reserva.
  reserveMove?: 'save' | 'withdraw';
  amount: number;
  date: string;
  // Data mostrada na linha, quando difere da que ordena e define o grupo
  // (compra no cartão: mostra a compra, agrupa pelo vencimento da fatura).
  displayDate?: string;
  // Só nas compras no cartão.
  cardName?: string;
  // Só na visão por categoria: o que as compras não explicam do total da
  // fatura paga (linha só de leitura).
  isDifference?: boolean;
  settled: boolean;
  // Quando foi pago ou recebido de fato; instante do clique ou data pura.
  actualDate: string | null;
  categoryId: string | null;
  isFixed: boolean;
  // Parcela de um parcelamento em conta ("3/48"); ausente nos demais.
  installment?: string;
  isAutoReserve: boolean;
  counterpartAccountName: string | null;
  // Imposto sobre NF (I8): alíquota da entrada NF (marcador "NF 6%"); na
  // despesa "Imposto a pagar", quantas NFs ela soma (null nas demais).
  taxRateBps: number | null;
  invoiceTaxCount: number | null;
  // Não pode ser excluído pela lista: despesa de imposto, ou NF cujo imposto
  // do mês já foi pago.
  locked: boolean;
  // Conta do lançamento (exibida na visão "Todas as contas").
  accountId: string | null;
  // Id usado pelas mutations (transferência usa o transferGroupId).
  actionId: string;
  source: MovementSource;
}

export interface MovementsInput {
  entries: FinancialTransaction[];
  payments: FinancialTransaction[];
  extraExpenses: FinancialTransaction[];
  transfers: TransferFlowItem[];
  // Atualizações de saldo da reserva em tela.
  adjustments?: AdjustmentFlowItem[];
  adjustmentTitle?: string;
  creditCards: CreditCardInvoice[];
  // Compras das faturas: só entram com filtro de categoria aberto pelo Início.
  cardItems?: CardMonthItem[];
  // Faturas do mês, para datar as compras pagas (mesmo quando a fatura não
  // vira linha, como no filtro por categoria).
  cardInvoices?: CreditCardInvoice[];
  // Visão por categoria (splitPaidInvoices).
  differences?: InvoiceDifference[];
  cardNames: Map<string, string>;
  cardFallbackName: string;
  reserveMoveTitle?: (move: 'save' | 'withdraw', reserveName: string) => string;
  // Conta pagadora padrão de cada cartão: fatura ainda não paga não tem
  // paymentAccountId gravado.
  cardPayers?: Map<string, string | null>;
}

function fromTransaction(kind: 'income' | 'payment' | 'extra', t: FinancialTransaction): MovementItem {
  return {
    key: `${kind}:${t.id}`,
    kind,
    direction: kind === 'income' ? 'in' : 'out',
    description: t.description,
    amount: t.amount,
    date: t.expectedDate,
    settled: t.status === 'PAID' || t.status === 'RECEIVED',
    actualDate: t.actualDate,
    categoryId: t.categoryId,
    isFixed: t.recurrence === 'FIXED' && !t.totalInstallments,
    installment: t.totalInstallments ? `${t.installmentNumber}/${t.totalInstallments}` : undefined,
    isAutoReserve: false,
    counterpartAccountName: null,
    taxRateBps: kind === 'income' ? t.taxRateBps ?? null : null,
    invoiceTaxCount: isInvoiceTaxExpense(t) ? t.invoiceTaxCount ?? 0 : null,
    locked: isInvoiceTaxExpense(t) || (kind === 'income' && !!t.invoiceTaxPaid),
    accountId: kind === 'income' ? t.targetAccountId : t.sourceAccountId,
    actionId: t.id,
    source: { kind, item: t },
  };
}

export function toMovements(input: MovementsInput): MovementItem[] {
  const reserveFields = (t: TransferFlowItem) => {
    if (!t.isReserveMove) return {};
    const reserveMove = t.direction === 'OUT' ? ('save' as const) : ('withdraw' as const);
    return { reserveMove, title: input.reserveMoveTitle?.(reserveMove, t.counterpartAccountName) };
  };
  const transfers: MovementItem[] = input.transfers.map((t) => ({
    key: `transfer:${t.id}`,
    kind: 'transfer',
    direction: t.direction === 'IN' ? 'in' : 'out',
    description: t.description,
    ...reserveFields(t),
    amount: t.amount,
    date: t.expectedDate,
    settled: t.status === 'PAID' || t.status === 'RECEIVED',
    actualDate: t.actualDate,
    categoryId: null,
    isFixed: t.recurrence === 'FIXED',
    isAutoReserve: t.isAutoReserve,
    counterpartAccountName: t.counterpartAccountName,
    taxRateBps: null,
    invoiceTaxCount: null,
    locked: false,
    accountId: t.accountId,
    actionId: t.transferGroupId,
    source: { kind: 'transfer', item: t },
  }));

  const adjustments: MovementItem[] = (input.adjustments ?? []).map((a) => ({
    key: `adjustment:${a.id}`,
    kind: 'adjustment',
    direction: a.amount < 0 ? 'out' : 'in',
    title: input.adjustmentTitle,
    description: a.reason ?? '',
    amount: Math.abs(a.amount),
    date: a.date,
    settled: true,
    actualDate: a.date,
    categoryId: null,
    isFixed: false,
    isAutoReserve: false,
    counterpartAccountName: null,
    taxRateBps: null,
    invoiceTaxCount: null,
    locked: false,
    accountId: a.accountId,
    actionId: a.id,
    source: { kind: 'adjustment', item: a },
  }));

  const fromInvoice = (inv: CreditCardInvoice): MovementItem => ({
    key: `invoice:${inv.id}`,
    kind: 'invoice',
    direction: 'out',
    description: input.cardNames.get(inv.creditCardId) ?? input.cardFallbackName,
    amount: inv.totalAmount,
    date: inv.dueDate,
    settled: inv.status === 'PAID',
    actualDate: inv.actualDate ?? null,
    categoryId: null,
    isFixed: false,
    isAutoReserve: false,
    counterpartAccountName: null,
    taxRateBps: null,
    invoiceTaxCount: null,
    locked: false,
    accountId: inv.paymentAccountId ?? input.cardPayers?.get(inv.creditCardId) ?? null,
    actionId: inv.id,
    source: { kind: 'invoice', item: inv },
  });
  // Fatura sem nenhum lançamento (total 0, ainda não paga) não é algo a pagar.
  const invoices = input.creditCards.filter((inv) => inv.totalAmount > 0 || inv.status === 'PAID').map(fromInvoice);
  const differences: MovementItem[] = (input.differences ?? []).map(({ invoice, amount }) => ({
    ...fromInvoice(invoice),
    key: `difference:${invoice.id}`,
    direction: amount < 0 ? 'in' : 'out',
    amount: Math.abs(amount),
    isDifference: true,
    locked: true,
  }));

  const invoicePaidAt = new Map((input.cardInvoices ?? []).map((inv) => [inv.id, inv.actualDate ?? null]));

  const cardItems: MovementItem[] = (input.cardItems ?? []).map((item) => ({
    key: `cardItem:${item.id}`,
    kind: 'cardItem',
    // Estorno devolve dinheiro à categoria.
    direction: item.amount < 0 ? 'in' : 'out',
    description: item.totalInstallments > 1
      ? `${item.description} ${item.installmentNumber}/${item.totalInstallments}`
      : item.description,
    amount: Math.abs(item.amount),
    date: item.dueDate,
    displayDate: item.purchaseDate,
    cardName: input.cardNames.get(item.creditCardId) ?? input.cardFallbackName,
    settled: item.invoicePaid,
    // A compra é paga quando a fatura dela é paga.
    actualDate: invoicePaidAt.get(item.invoiceId) ?? null,
    categoryId: item.categoryId,
    isFixed: false,
    isAutoReserve: false,
    counterpartAccountName: null,
    taxRateBps: null,
    invoiceTaxCount: null,
    locked: true,
    accountId: null,
    actionId: item.id,
    source: { kind: 'cardItem', item },
  }));

  return [
    ...input.entries.map((t) => fromTransaction('income', t)),
    ...input.payments.map((t) => fromTransaction('payment', t)),
    ...input.extraExpenses.map((t) => fromTransaction('extra', t)),
    ...transfers,
    ...adjustments,
    ...invoices,
    ...differences,
    ...cardItems,
  ];
}

export interface InvoiceDifference {
  invoice: CreditCardInvoice;
  // Total da fatura menos a soma das compras (nunca zero).
  amount: number;
}

// Visão por categoria: cada fatura paga dá lugar às próprias compras, para nada
// somar duas vezes. O que as compras não explicam do total vira uma diferença,
// para os subtotais continuarem fechando com "Saiu". `cardItems` precisa vir
// sem filtro: a diferença é da fatura, não da busca.
export function splitPaidInvoices(invoices: CreditCardInvoice[], cardItems: CardMonthItem[]) {
  const paid = new Map(invoices.filter((inv) => inv.status === 'PAID').map((inv) => [inv.id, inv]));
  const purchases = cardItems.filter((item) => paid.has(item.invoiceId));
  const differences: InvoiceDifference[] = [...paid.values()]
    .map((invoice) => ({
      invoice,
      amount: invoice.totalAmount - purchases.reduce((s, i) => s + (i.invoiceId === invoice.id ? i.amount : 0), 0),
    }))
    .filter((d) => d.amount !== 0);
  return { unpaid: invoices.filter((inv) => inv.status !== 'PAID'), purchases, differences };
}

export interface MovementGroups {
  // "Falta fazer": pendentes, o que vence antes primeiro (atrasados no topo).
  pending: MovementItem[];
  // "Já aconteceu": pagos e recebidos, o mais recente primeiro.
  done: MovementItem[];
}

export const dayKey = (iso: string) => iso.slice(0, 10);

export function localDayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Data pura: "AAAA-MM-DD" ou o mesmo dia gravado à meia-noite ou ao meio-dia
// UTC. O resto é um instante (hora do clique em "pago").
const PURE_DATE = /^\d{4}-\d{2}-\d{2}(T(00|12):00:00(\.000)?Z)?$/;

// Dia no fuso do usuário. Data pura não converte: meia-noite UTC viraria o dia
// anterior no Brasil.
export function actualDayKey(iso: string): string {
  return PURE_DATE.test(iso) ? dayKey(iso) : localDayKey(new Date(iso));
}

// Dia que ordena e aparece: o do pagamento real quando já aconteceu; senão (ou
// sem essa informação), o previsto.
export function movementDay(item: MovementItem): string {
  return item.settled && item.actualDate ? actualDayKey(item.actualDate) : dayKey(item.date);
}

export function isOverdue(item: MovementItem, todayKey: string = localDayKey()): boolean {
  return !item.settled && dayKey(item.date) < todayKey;
}

// No mesmo dia, por descrição e depois pela chave: a ordem não depende de como
// o servidor devolveu os itens.
const tieBreak = (a: MovementItem, b: MovementItem) =>
  a.description.localeCompare(b.description) || a.key.localeCompare(b.key);

export function groupBySituation(items: MovementItem[]): MovementGroups {
  return {
    pending: items
      .filter((i) => !i.settled)
      .sort((a, b) => movementDay(a).localeCompare(movementDay(b)) || tieBreak(a, b)),
    done: items
      .filter((i) => i.settled)
      .sort((a, b) => movementDay(b).localeCompare(movementDay(a)) || tieBreak(a, b)),
  };
}

// Quebra uma lista já ordenada em blocos de um dia.
export function splitByDay(items: MovementItem[]): { day: string; items: MovementItem[] }[] {
  const days: { day: string; items: MovementItem[] }[] = [];
  for (const item of items) {
    const day = movementDay(item);
    const last = days[days.length - 1];
    if (last?.day === day) last.items.push(item);
    else days.push({ day, items: [item] });
  }
  return days;
}

// ── Ver por categoria ou conta ────────────────────────────────────────────────

export type ViewBy = 'date' | 'category' | 'account';

export interface ViewGroup {
  key: string;
  // 'transfers' (transferências e aportes) e 'adjustments' (atualizações de
  // saldo) ficam à parte: não são entrada nem saída. 'invoices': faturas em
  // aberto na visão por categoria, inteiras para dar para pagar.
  type: 'category' | 'account' | 'transfers' | 'adjustments' | 'invoices' | 'difference';
  // Categoria ou conta; null = sem categoria / sem conta.
  id: string | null;
  // O que soma em "Entrou" e em "Saiu"; zero nas transferências e atualizações.
  income: number;
  expenses: number;
  // Subtotal do grupo: entrou − saiu; nas transferências, o total movido; nas
  // atualizações, a soma das diferenças, com sinal.
  total: number;
  items: MovementItem[];
}

// Dia mostrado e usado na ordem dentro do grupo: a compra no cartão vale pelo
// dia da compra (todas as da fatura são pagas no mesmo).
export function groupedDay(item: MovementItem): string {
  return item.kind === 'cardItem' ? dayKey(item.displayDate ?? item.date) : movementDay(item);
}

// Reorganiza um bloco ("Falta fazer" ou "Já aconteceu"), na ordem que veio de
// groupBySituation: o pendente segue por vencimento. Os grupos vão do
// maior para o menor valor absoluto; transferências e atualizações de saldo
// ficam por último, porque não entram nos totais.
export function groupByView(
  items: MovementItem[],
  by: Exclude<ViewBy, 'date'>,
  categoryNames: Map<string, string>,
): ViewGroup[] {
  const groups = new Map<string, ViewGroup>();
  for (const item of items) {
    let type: ViewGroup['type'] = by;
    let id: string | null = null;
    // Mesmo critério do resumo: só entrada soma em "Entrou"; o resto (inclusive
    // estorno no cartão, com sinal) é "Saiu".
    const isIncome = item.kind === 'income';
    if (item.kind === 'transfer') type = 'transfers';
    else if (item.kind === 'adjustment') type = 'adjustments';
    else if (by === 'account') id = item.accountId;
    else if (item.isDifference) type = 'difference';
    else if (item.kind === 'invoice') type = 'invoices';
    // Categoria apagada conta como sem categoria.
    else id = item.categoryId && categoryNames.has(item.categoryId) ? item.categoryId : null;

    const key = type === 'category' ? `category:${isIncome ? 'in' : 'out'}:${id}` : `${type}:${id}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, type, id, income: 0, expenses: 0, total: 0, items: [] };
      groups.set(key, group);
    }
    group.items.push(item);
    if (type === 'transfers') group.total += item.amount;
    else if (type === 'adjustments') group.total += item.direction === 'in' ? item.amount : -item.amount;
    else {
      if (isIncome) group.income += item.amount;
      else group.expenses += item.direction === 'in' ? -item.amount : item.amount;
      group.total = group.income - group.expenses;
    }
  }
  const last = (g: ViewGroup) => (g.type === 'transfers' ? 1 : g.type === 'adjustments' ? 2 : 0);
  return [...groups.values()]
    .map((g) => ({
      ...g,
      items: g.items.every((i) => i.settled)
        ? [...g.items].sort((a, b) => groupedDay(b).localeCompare(groupedDay(a)) || tieBreak(a, b))
        : g.items,
    }))
    .sort((a, b) => last(a) - last(b) || Math.abs(b.total) - Math.abs(a.total) || a.key.localeCompare(b.key));
}

// ── Filtro por categoria vindo do Início ──────────────────────────────────────

// Na URL (`/cash-flow?categories=a,b&type=EXPENSE`), "Sem categoria" vira esta
// palavra: um clique no card precisa abrir só o que ele somou.
const NO_CATEGORY = 'none';

export function categoryFocusHref(ids: (string | null)[], type: 'INCOME' | 'EXPENSE'): string {
  const params = new URLSearchParams({ categories: ids.map((id) => id ?? NO_CATEGORY).join(','), type });
  return `/cash-flow?${params}`;
}

export function parseCategoryFocus(param: string | null): Set<string> | null {
  const ids = param?.split(',').filter(Boolean) ?? [];
  return ids.length > 0 ? new Set(ids) : null;
}

export function matchesCategoryFocus(categoryId: string | null, focus: Set<string>): boolean {
  return focus.has(categoryId ?? NO_CATEGORY);
}

export function isNoCategory(id: string): boolean {
  return id === NO_CATEGORY;
}

// Total efetivado do filtro: é o número que aparece no card do Início. Só o
// que já foi pago ou recebido, porque o card não soma o que está pendente.
export function settledTotal(groups: MovementGroups): number {
  const signed = groups.done.reduce((s, i) => s + (i.direction === 'out' ? i.amount : -i.amount), 0);
  return Math.abs(signed);
}

// ── Busca e filtro por tipo (U10b) ────────────────────────────────────────────

export type MovementTag = 'fixed' | 'extra' | 'invoice' | 'transfer';
export const MOVEMENT_TAGS: MovementTag[] = ['fixed', 'extra', 'invoice', 'transfer'];

function hasTag(item: MovementItem, tag: MovementTag): boolean {
  switch (tag) {
    case 'fixed': return item.isFixed;
    case 'extra': return item.kind === 'extra';
    case 'invoice': return item.kind === 'invoice' || item.kind === 'cardItem';
    case 'transfer': return item.kind === 'transfer';
  }
}

// Sem acento e sem caixa: "aluguel" acha "Aluguél", "AGUA" acha "Água".
export function normalizeText(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// Busca casa descrição, nome da categoria e conta da transferência. Tipos
// marcados funcionam como "mostrar só": basta o item ter um deles.
export function filterMovements(
  items: MovementItem[],
  { search, tags, categoryNames }: { search: string; tags: Set<MovementTag>; categoryNames: Map<string, string> },
): MovementItem[] {
  const q = normalizeText(search);
  return items.filter((item) => {
    if (tags.size > 0 && ![...tags].some((tag) => hasTag(item, tag))) return false;
    if (!q) return true;
    const haystack = [
      item.title ?? '',
      item.description,
      item.categoryId ? categoryNames.get(item.categoryId) ?? '' : '',
      item.counterpartAccountName ?? '',
      item.cardName ?? '',
    ].join(' ');
    return normalizeText(haystack).includes(q);
  });
}
