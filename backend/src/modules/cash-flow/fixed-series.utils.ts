import {
  FinancialTransaction,
  RecurrenceType,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';

export interface FixedSeries {
  // Última ocorrência: é dela que o mês seguinte é copiado, e é ela que diz se
  // a série continua (recurringActive).
  latest: FinancialTransaction;
  anchor: FinancialTransaction;
  occurrences: FinancialTransaction[];
}

// Séries fixas de entradas e gastos. Transferência fixa é um par por mês e fica
// em transfers/transfer-series.utils.ts.
export function groupFixedSeries(all: FinancialTransaction[]): FixedSeries[] {
  const groups = new Map<string, FixedSeries>();
  for (const t of all) {
    if (t.recurrence !== RecurrenceType.FIXED || t.type === TransactionType.TRANSFER) continue;
    const id = t.recurringGroupId ?? t.id;
    const series = groups.get(id);
    if (!series) {
      groups.set(id, { latest: t, anchor: t, occurrences: [t] });
      continue;
    }
    series.occurrences.push(t);
    if (t.expectedDate > series.latest.expectedDate) series.latest = t;
    if (t.expectedDate < series.anchor.expectedDate) series.anchor = t;
  }
  return [...groups.values()];
}
