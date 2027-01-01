import { addMonths, monthKey, monthYearOf } from '../../shared/utils/date.utils';
import {
  FinancialTransaction,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { formatRecurringMonth, occurrenceId } from '../transfers/transfer-series.utils';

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

// Data de emissão de outra ocorrência de uma NF fixa: mantém a distância em
// meses entre emissão e recebimento da ocorrência de origem e o dia da emissão
// (com clamp em meses curtos). Sem isso, todas cairiam no mesmo mês de imposto.
export function shiftedIssueDate(source: FinancialTransaction, expectedDate: string, issueDay?: number): string | null {
  if (!source.issueDate) return null;
  const issue = monthYearOf(source.issueDate);
  const from = monthYearOf(source.expectedDate);
  const to = monthYearOf(expectedDate);
  const delta = monthKey(to.month, to.year) - monthKey(from.month, from.year);
  const next = addMonths(issue.month, issue.year, delta, issueDay ?? issue.day);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${next.year}-${pad(next.month)}-${pad(next.day)}T00:00:00.000Z`;
}

// Ocorrências que faltam na série até o mês `targetKey` (monthKey), em ordem, sem
// gravar. Começa no mês seguinte ao de `latest`, então nada já gerado se repete.
// Série encerrada não tem próximas.
export function fixedOccurrencesThrough(
  { latest, anchor }: Pick<FixedSeries, 'latest' | 'anchor'>,
  targetKey: number,
  now: string,
): FinancialTransaction[] {
  if (!latest.recurringActive) return [];

  const occurrences: FinancialTransaction[] = [];
  const anchorDay = monthYearOf(anchor.expectedDate).day;
  // Dia de emissão da âncora, pelo mesmo motivo do anchorDay: o clamp de
  // um mês curto não pode encurtar a emissão dos meses seguintes.
  const anchorIssueDay = anchor.issueDate ? monthYearOf(anchor.issueDate).day : undefined;
  const groupId = latest.recurringGroupId ?? latest.id;
  let { month, year } = monthYearOf(latest.expectedDate);

  while (monthKey(month, year) < targetKey) {
    const next = addMonths(month, year, 1, anchorDay);
    ({ month, year } = next);
    const expectedDate = new Date(next.year, next.month - 1, next.day).toISOString();
    occurrences.push({
      ...latest,
      id: occurrenceId(groupId, formatRecurringMonth(next.month, next.year), 'entry'),
      expectedDate,
      actualDate: null,
      status: TransactionStatus.PENDING,
      recurringGroupId: groupId,
      recurringActive: true,
      ...(latest.issueDate ? { issueDate: shiftedIssueDate(latest, expectedDate, anchorIssueDay) } : {}),
      createdAt: now,
      updatedAt: now,
    });
  }
  return occurrences;
}
