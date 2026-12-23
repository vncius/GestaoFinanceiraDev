import type { Statement } from './api-types.js';
import { centsToReais } from './money.js';

export const ITEM_TYPES = [
  'entrada', 'pagamento', 'gasto_extra', 'imposto_nf', 'fatura', 'compra_cartao', 'transferencia', 'atualizacao_saldo',
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

const LINE_TYPES = { income: 'entrada', payment: 'pagamento', extra: 'gasto_extra', invoiceTax: 'imposto_nf' } as const;

export const INVOICE_STATUS: Record<string, string> = {
  OPEN: 'aberta',
  CLOSED: 'fechada',
  PAID: 'paga',
  OVERDUE: 'atrasada',
  CANCELED: 'cancelada',
};

/** Data de calendário: a API manda "AAAA-MM-DD" ou ISO completo. */
export const day = (iso: string): string => iso.slice(0, 10);

export interface Item {
  type: ItemType;
  direction: 'entra' | 'sai';
  date: string;
  /** Com sinal só na compra de cartão (estorno é negativo); nos demais o sentido basta. */
  cents: number;
  settled: boolean;
  category: string | null;
  /** Textos em que a busca procura. */
  texts: (string | null)[];
  /** O que muda de um tipo para outro na resposta. */
  fields: Record<string, string | boolean | null>;
}

/** Junta as listas do relatório numa só, em ordem de data. */
export function toItems(statement: Statement): Item[] {
  const lines = [...statement.incomes, ...statement.expenses].map((line): Item => ({
    type: LINE_TYPES[line.kind],
    direction: line.kind === 'income' ? 'entra' : 'sai',
    date: day(line.date),
    cents: line.amount,
    settled: line.settled,
    category: line.categoryName,
    texts: [line.description, line.accountName],
    fields: { descricao: line.description, conta: line.accountName, ...(line.fixed && { fixo: true }) },
  }));
  const invoices = statement.invoices.flatMap((invoice): Item[] => {
    const settled = invoice.status === 'PAID';
    return [
      {
        type: 'fatura',
        direction: 'sai',
        date: day(invoice.dueDate),
        cents: invoice.total,
        settled,
        category: null,
        texts: [invoice.cardName, invoice.paymentAccountName],
        fields: {
          cartao: invoice.cardName,
          conta: invoice.paymentAccountName,
          situacao: INVOICE_STATUS[invoice.status] ?? invoice.status,
        },
      },
      ...invoice.purchases.map((purchase): Item => ({
        type: 'compra_cartao',
        direction: 'sai',
        date: day(purchase.purchaseDate),
        cents: purchase.amount,
        settled,
        category: purchase.categoryName,
        texts: [purchase.description, invoice.cardName],
        fields: {
          descricao: purchase.description,
          cartao: invoice.cardName,
          ...(purchase.installment && { parcela: purchase.installment }),
          ...(purchase.refund && { estorno: true }),
        },
      })),
    ];
  });
  const transfers = statement.transfers.map((transfer): Item => ({
    type: 'transferencia',
    direction: transfer.direction === 'in' ? 'entra' : 'sai',
    date: day(transfer.date),
    cents: transfer.amount,
    settled: transfer.settled,
    category: null,
    texts: [transfer.description, transfer.fromAccountName, transfer.toAccountName],
    fields: { descricao: transfer.description, de: transfer.fromAccountName, para: transfer.toAccountName },
  }));
  const adjustments = statement.adjustments.map((adjustment): Item => ({
    type: 'atualizacao_saldo',
    direction: adjustment.amount < 0 ? 'sai' : 'entra',
    date: day(adjustment.date),
    cents: Math.abs(adjustment.amount),
    settled: true,
    category: null,
    texts: [adjustment.reason, adjustment.accountName],
    fields: { descricao: adjustment.reason, conta: adjustment.accountName },
  }));
  return [...lines, ...invoices, ...transfers, ...adjustments].sort((a, b) => a.date.localeCompare(b.date));
}

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export interface ItemFilter {
  tipo?: ItemType;
  categoria?: string;
  texto?: string;
}

export function filterItems(items: Item[], { tipo, categoria, texto }: ItemFilter): Item[] {
  return items.filter(
    (item) =>
      (!tipo || item.type === tipo) &&
      (!categoria || (item.category !== null && fold(item.category) === fold(categoria))) &&
      (!texto || item.texts.some((text) => text !== null && fold(text).includes(fold(texto)))),
  );
}

/** Um total por tipo e sentido, para nunca somar o que entra com o que sai. */
export function totalsByType(items: Item[]) {
  const totals = new Map<string, { type: ItemType; direction: string; count: number; settled: number; pending: number }>();
  for (const item of items) {
    const key = `${item.type} ${item.direction}`;
    const total = totals.get(key) ?? { type: item.type, direction: item.direction, count: 0, settled: 0, pending: 0 };
    total.count += 1;
    total[item.settled ? 'settled' : 'pending'] += item.cents;
    totals.set(key, total);
  }
  return [...totals.values()].map((total) => ({
    tipo: total.type,
    sentido: total.direction,
    quantidade: total.count,
    realizadoReais: centsToReais(total.settled),
    pendenteReais: centsToReais(total.pending),
  }));
}
