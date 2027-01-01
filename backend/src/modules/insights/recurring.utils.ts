import { monthKey, monthYearOf } from '../../shared/utils/date.utils';
import { Account } from '../accounts/accounts.types';
import { keepsHistory } from '../accounts/closed-account.utils';
import { groupFixedSeries } from '../cash-flow/fixed-series.utils';
import {
  CardEntryType,
  CreditCard,
  CreditCardEntry,
  CreditCardInstallment,
  CreditCardInvoice,
  InstallmentStatus,
  InvoiceStatus,
} from '../credit-cards/credit-cards.types';
import { UNCATEGORIZED } from '../dashboard/category-expenses.utils';
import {
  FinancialTransaction,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { groupTransferSeries, isMonthlyTransfer, monthOfKey } from '../transfers/transfer-series.utils';
import {
  FixedItem,
  FixedTransferItem,
  InsightMonth,
  OpenInstallments,
  RecurringInsight,
  TransferDirection,
  UpcomingMonth,
} from './insights.types';
import {
  activeFixedCardEntries,
  dateKey,
  transferSeriesContinues,
  upcomingFixedCardCharges,
  upcomingFixedTransactions,
  upcomingTransferLegs,
} from './upcoming-occurrences.utils';

export interface RecurringSource {
  transactions: FinancialTransaction[];
  accounts: Account[];
  cards: CreditCard[];
  entries: CreditCardEntry[];
  installments: CreditCardInstallment[];
  invoices: CreditCardInvoice[];
  categoryNames: Map<string, string>;
}

type MonthTotals = Omit<UpcomingMonth, 'month' | 'year' | 'total'>;

interface OpenPart {
  key: number;
  number: number;
  amount: number;
}

const isIncome = (t: FinancialTransaction) => t.type === TransactionType.INCOME;
const isExpense = (t: FinancialTransaction) =>
  t.type === TransactionType.PAYMENT || t.type === TransactionType.EXTRA_EXPENSE;
const isAccountInstallment = (t: FinancialTransaction) => !!t.totalInstallments;
const accountOf = (t: FinancialTransaction) => (isIncome(t) ? t.targetAccountId : t.sourceAccountId);
const byAmount = (a: { amount: number }, b: { amount: number }) => b.amount - a.amount;
const byRemaining = (a: OpenInstallments, b: OpenInstallments) => b.remainingAmount - a.remainingAmount;

export function summarizeRecurring(
  source: RecurringSource,
  current: InsightMonth,
  months: number,
  now: string,
): RecurringInsight {
  const { transactions, cards, entries, installments, categoryNames } = source;
  const currentKey = monthKey(current.month, current.year);
  const lastKey = currentKey + months;
  const accounts = new Map(source.accounts.map((a) => [a.id, a]));
  const cardNames = new Map(cards.map((c) => [c.id, c.name]));
  const entryById = new Map(entries.map((e) => [e.id, e]));
  const categoryOf = (id: string | null) => ({
    categoryId: id || null,
    categoryName: categoryNames.get(id ?? '') ?? UNCATEGORIZED,
  });
  const accountName = (id: string | null) => accounts.get(id ?? '')?.name ?? '';
  // Conta desativada sem encerramento fica fora, como em "Todas as contas".
  const counts = (t: FinancialTransaction) => {
    const account = accounts.get(accountOf(t) ?? '');
    return !!account && keepsHistory(account);
  };

  // ─── O que continua ────────────────────────────────────────────────────────

  const series = groupFixedSeries(transactions).filter(({ latest }) => counts(latest));
  const active = series.filter(({ latest }) => latest.recurringActive && !isAccountInstallment(latest));
  const fixedItem = ({ latest, anchor }: (typeof series)[number]): FixedItem => ({
    description: latest.description,
    amount: latest.amount,
    day: monthYearOf(anchor.expectedDate).day,
    source: 'ACCOUNT',
    sourceName: accountName(accountOf(latest)),
    ...categoryOf(latest.categoryId),
  });
  const cardItems = activeFixedCardEntries(entries, cards).map((e): FixedItem => ({
    description: e.description,
    amount: e.totalAmount,
    day: cards.find((c) => c.id === e.creditCardId)?.dueDay ?? 1,
    source: 'CARD',
    sourceName: cardNames.get(e.creditCardId) ?? '',
    ...categoryOf(e.expenseCategoryId),
  }));

  const direction = (sourceId: string | null, targetId: string | null): TransferDirection => {
    const from = accounts.get(sourceId ?? '')?.isReserve === true;
    const to = accounts.get(targetId ?? '')?.isReserve === true;
    if (from === to) return 'BETWEEN_ACCOUNTS';
    return to ? 'TO_RESERVE' : 'FROM_RESERVE';
  };
  const fixedTransfers = groupTransferSeries(transactions)
    .filter((s) => transferSeriesContinues(s, accounts))
    .map((s): FixedTransferItem => {
      const { outgoing, incoming } = s.occurrences[s.occurrences.length - 1];
      return {
        description: outgoing.description,
        amount: outgoing.amount,
        day: outgoing.recurringDay ?? monthYearOf(outgoing.expectedDate).day,
        direction: direction(outgoing.sourceAccountId, incoming.targetAccountId),
        fromAccountName: accountName(outgoing.sourceAccountId),
        toAccountName: accountName(incoming.targetAccountId),
      };
    })
    .sort(byAmount);

  // ─── Parcelas em aberto ────────────────────────────────────────────────────

  // Pagar a fatura não muda as parcelas dela: o que está pago é a fatura.
  const settledInvoices = new Set(
    source.invoices
      .filter((i) => i.status === InvoiceStatus.PAID || i.status === InvoiceStatus.CANCELED)
      .map((i) => i.id),
  );
  const openCardParts = installments.filter(
    (i) => i.status === InstallmentStatus.OPEN && !settledInvoices.has(i.creditCardInvoiceId ?? ''),
  );
  const openByEntry = new Map<string, CreditCardInstallment[]>();
  for (const i of openCardParts) {
    if (entryById.get(i.creditCardEntryId)?.entryType !== CardEntryType.INSTALLMENT) continue;
    openByEntry.set(i.creditCardEntryId, [...(openByEntry.get(i.creditCardEntryId) ?? []), i]);
  }

  const remaining = (parts: OpenPart[]) => {
    const sorted = [...parts].sort((a, b) => a.key - b.key || a.number - b.number);
    const next = sorted[0];
    return {
      amount: next.amount,
      nextNumber: next.number,
      nextMonth: monthOfKey(next.key),
      remainingCount: sorted.length,
      remainingAmount: sorted.reduce((s, p) => s + p.amount, 0),
      overdueCount: sorted.filter((p) => p.key < currentKey).length,
      endMonth: monthOfKey(sorted[sorted.length - 1].key),
    };
  };
  const accountInstallments = (side: (t: FinancialTransaction) => boolean) => series
    .filter(({ latest }) => isAccountInstallment(latest) && side(latest))
    .flatMap(({ latest, occurrences }): OpenInstallments[] => {
      const open = occurrences.filter((t) => t.status === TransactionStatus.PENDING);
      if (open.length === 0) return [];
      return [{
        description: latest.description,
        source: 'ACCOUNT',
        sourceName: accountName(accountOf(latest)),
        ...categoryOf(latest.categoryId),
        totalInstallments: latest.totalInstallments as number,
        ...remaining(open.map((t) => ({ key: dateKey(t.expectedDate), number: t.installmentNumber ?? 1, amount: t.amount }))),
      }];
    });
  const cardInstallments = [...openByEntry].map(([entryId, open]): OpenInstallments => {
    const entry = entryById.get(entryId) as CreditCardEntry;
    return {
      description: entry.description,
      source: 'CARD',
      sourceName: cardNames.get(entry.creditCardId) ?? '',
      ...categoryOf(entry.expenseCategoryId),
      totalInstallments: open[0].totalInstallments,
      ...remaining(open.map((i) => ({ key: monthKey(i.month, i.year), number: i.installmentNumber, amount: i.amount }))),
    };
  });

  // ─── Comprometido por mês ──────────────────────────────────────────────────

  const totals = Array.from({ length: months }, (): MonthTotals => ({
    fixedExpenses: 0, installments: 0, income: 0, toReserves: 0, fromReserves: 0, betweenAccounts: 0,
  }));
  const add = (key: number, field: keyof MonthTotals, amount: number) => {
    if (key > currentKey && key <= lastKey) totals[key - currentKey - 1][field] += amount;
  };

  // O que já está gravado vale como está (valor editado, mês excluído ou já pago);
  // o restante é calculado a partir do último mês gravado de cada série.
  const pending = [
    ...transactions,
    ...upcomingFixedTransactions(transactions, lastKey, now),
    ...upcomingTransferLegs(transactions, accounts, lastKey, now),
  ].filter((t) => t.status === TransactionStatus.PENDING && t.recurrence === RecurrenceType.FIXED);

  for (const t of pending) {
    if (t.type === TransactionType.TRANSFER || !counts(t)) continue;
    const key = dateKey(t.expectedDate);
    if (isIncome(t)) add(key, 'income', t.amount);
    else if (isExpense(t)) add(key, isAccountInstallment(t) ? 'installments' : 'fixedExpenses', t.amount);
  }

  const FIELD = { TO_RESERVE: 'toReserves', FROM_RESERVE: 'fromReserves', BETWEEN_ACCOUNTS: 'betweenAccounts' } as const;
  for (const { occurrences } of groupTransferSeries(pending.filter(isMonthlyTransfer))) {
    for (const { outgoing, incoming } of occurrences) {
      const field = FIELD[direction(outgoing.sourceAccountId, incoming.targetAccountId)];
      add(dateKey(outgoing.expectedDate), field, outgoing.amount);
    }
  }

  // Pelas compras, nunca pelo total da fatura: as duas coisas contariam em dobro.
  for (const i of openCardParts) {
    const type = entryById.get(i.creditCardEntryId)?.entryType;
    if (type === CardEntryType.FIXED) add(monthKey(i.month, i.year), 'fixedExpenses', i.amount);
    if (type === CardEntryType.INSTALLMENT) add(monthKey(i.month, i.year), 'installments', i.amount);
  }
  for (const c of upcomingFixedCardCharges(entries, installments, cards, lastKey)) add(c.key, 'fixedExpenses', c.amount);

  return {
    currentMonth: current,
    fixedIncome: active.filter((s) => isIncome(s.latest)).map(fixedItem).sort(byAmount),
    fixedExpenses: [...active.filter((s) => isExpense(s.latest)).map(fixedItem), ...cardItems].sort(byAmount),
    installments: [...accountInstallments(isExpense), ...cardInstallments].sort(byRemaining),
    incomeInstallments: accountInstallments(isIncome).sort(byRemaining),
    fixedTransfers,
    upcomingMonths: totals.map((t, i) => ({
      ...monthOfKey(currentKey + 1 + i),
      total: t.fixedExpenses + t.installments,
      ...t,
    })),
  };
}
