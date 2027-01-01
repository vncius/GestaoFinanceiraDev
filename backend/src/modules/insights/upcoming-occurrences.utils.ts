import { monthKey, monthYearOf } from '../../shared/utils/date.utils';
import { Account } from '../accounts/accounts.types';
import { fixedOccurrencesThrough, groupFixedSeries } from '../cash-flow/fixed-series.utils';
import {
  CardEntryType,
  CreditCard,
  CreditCardEntry,
  CreditCardInstallment,
} from '../credit-cards/credit-cards.types';
import { FinancialTransaction } from '../financial-transactions/financial-transactions.types';
import { buildOccurrence, groupTransferSeries, TransferSeries } from '../transfers/transfer-series.utils';

// Ocorrências futuras que ainda não foram gravadas, calculadas em memória com as
// mesmas regras de quem as grava ao abrir um mês. `untilKey` é um monthKey.

export const dateKey = (iso: string): number => {
  const { month, year } = monthYearOf(iso);
  return monthKey(month, year);
};

// Entradas e gastos fixos (CashFlowService.ensureFixedTransactions).
export function upcomingFixedTransactions(all: FinancialTransaction[], untilKey: number, now: string): FinancialTransaction[] {
  return groupFixedSeries(all).flatMap((series) => fixedOccurrencesThrough(series, untilKey, now));
}

// A série gera meses novos: não foi encerrada, tem um par completo de onde copiar
// e as duas contas ativas (TransfersService.ensureMonthlyTransfers).
export function transferSeriesContinues(series: TransferSeries, accounts: Map<string, Account>): boolean {
  const last = series.occurrences.at(-1);
  const isActive = (id: string | null) => !!id && accounts.get(id)?.active === true;
  return series.active && !!last && isActive(last.outgoing.sourceAccountId) && isActive(last.incoming.targetAccountId);
}

// As duas pernas de cada mês das transferências fixas.
export function upcomingTransferLegs(
  all: FinancialTransaction[],
  accounts: Map<string, Account>,
  untilKey: number,
  now: string,
): FinancialTransaction[] {
  return groupTransferSeries(all)
    .filter((series) => transferSeriesContinues(series, accounts))
    .flatMap((series) => {
      const source = series.occurrences[series.occurrences.length - 1];
      const missing = Math.max(0, untilKey - series.lastKey);
      return Array.from({ length: missing }, (_, i) => buildOccurrence(source, series.lastKey + 1 + i, now)).flat();
    });
}

export interface FixedCardCharge {
  entry: CreditCardEntry;
  key: number; // monthKey da fatura
  amount: number; // centavos
}

// Compra fixa continua enquanto ela e o cartão estiverem ativos.
export function activeFixedCardEntries(entries: CreditCardEntry[], cards: CreditCard[]): CreditCardEntry[] {
  const activeCards = new Set(cards.filter((c) => c.active).map((c) => c.id));
  return entries.filter((e) => e.entryType === CardEntryType.FIXED && e.active && activeCards.has(e.creditCardId));
}

// Compras fixas do cartão, uma por fatura (CreditCardsService.materializeFixedInstallments).
// Parcela cancelada também marca o mês como já gerado: excluir "só este" não o traz de volta.
export function upcomingFixedCardCharges(
  entries: CreditCardEntry[],
  installments: CreditCardInstallment[],
  cards: CreditCard[],
  untilKey: number,
): FixedCardCharge[] {
  const lastKeys = new Map<string, number>();
  for (const i of installments) {
    lastKeys.set(i.creditCardEntryId, Math.max(lastKeys.get(i.creditCardEntryId) ?? 0, monthKey(i.month, i.year)));
  }
  return activeFixedCardEntries(entries, cards).flatMap((entry) => {
    const lastKey = lastKeys.get(entry.id);
    if (lastKey === undefined) return [];
    return Array.from({ length: Math.max(0, untilKey - lastKey) }, (_, i) => ({
      entry,
      key: lastKey + 1 + i,
      amount: entry.totalAmount,
    }));
  });
}
