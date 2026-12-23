import { createHash } from 'crypto';
import { addMonths, monthKey, monthYearOf } from '../../shared/utils/date.utils';
import {
  FinancialTransaction,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';

// Transferência fixa mensal (etapa 4 de docs/analise-organizacao/2-proposta.md).
// Cada mês da série é uma ocorrência: um par completo, com `transferGroupId`
// próprio e o `recurringGroupId` da série. `recurringMonth` diz de qual mês ela
// é, mesmo que a data tenha sido movida; `recurringDay` é o dia combinado, sem o
// ajuste dos meses curtos.

export interface TransferOccurrence {
  key: number; // monthKey do mês da série
  outgoing: FinancialTransaction;
  incoming: FinancialTransaction;
}

export interface TransferSeries {
  groupId: string;
  // Falso quando o usuário encerrou a série ("este e os próximos").
  active: boolean;
  // Todas as pernas, inclusive as canceladas e as sem par vindas de backup.
  legs: FinancialTransaction[];
  // Só os pares completos, em ordem de mês.
  occurrences: TransferOccurrence[];
  // Último mês que a série já tem, contando excluídos e pernas sem par: um mês
  // que existiu nunca é gerado de novo.
  lastKey: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

export const formatRecurringMonth = (month: number, year: number): string => `${year}-${pad(month)}`;

export function monthOfKey(key: number): { month: number; year: number } {
  const month = ((key - 1) % 12) + 1;
  return { month, year: (key - month) / 12 };
}

export function isMonthlyTransfer(t: FinancialTransaction): boolean {
  return t.type === TransactionType.TRANSFER && t.recurrence === RecurrenceType.FIXED && !!t.recurringGroupId;
}

export function occurrenceKey(t: FinancialTransaction): number {
  const { month, year } = monthYearOf(t.recurringMonth ? `${t.recurringMonth}-01` : t.expectedDate);
  return monthKey(month, year);
}

export const isPendingPair = (o: Pick<TransferOccurrence, 'outgoing' | 'incoming'>): boolean =>
  o.outgoing.status === TransactionStatus.PENDING && o.incoming.status === TransactionStatus.PENDING;

export function groupTransferSeries(all: FinancialTransaction[]): TransferSeries[] {
  const legsBySeries = new Map<string, FinancialTransaction[]>();
  for (const t of all) {
    if (!isMonthlyTransfer(t)) continue;
    const legs = legsBySeries.get(t.recurringGroupId as string);
    if (legs) legs.push(t);
    else legsBySeries.set(t.recurringGroupId as string, [t]);
  }

  return [...legsBySeries].map(([groupId, legs]) => {
    const incomingByGroup = new Map(legs.filter((t) => t.targetAccountId).map((t) => [t.transferGroupId, t]));
    const occurrences = legs
      .filter((t) => t.sourceAccountId && t.transferGroupId)
      .flatMap((outgoing) => {
        const incoming = incomingByGroup.get(outgoing.transferGroupId);
        return incoming ? [{ key: occurrenceKey(outgoing), outgoing, incoming }] : [];
      })
      .sort((a, b) => a.key - b.key);
    return {
      groupId,
      // Encerrar marca todas as pernas; basta uma, para que um mês gerado ao
      // mesmo tempo que o encerramento não reabra a série.
      active: legs.every((t) => t.recurringActive !== false),
      legs,
      occurrences,
      lastKey: Math.max(...legs.map(occurrenceKey)),
    };
  });
}

// Data da ocorrência: o dia combinado, ou o último dia em mês curto.
export function occurrenceDate(key: number, recurringDay: number): string {
  const { month, year } = monthOfKey(key);
  const { day } = addMonths(month, year, 0, recurringDay);
  return `${formatRecurringMonth(month, year)}-${pad(day)}T00:00:00.000Z`;
}

// Id que depende só da série e do mês. Dois pedidos simultâneos tentam gravar o
// mesmo id, e o índice único { tenantId, id } deixa passar um par só. Entradas e
// gastos fixos usam o mesmo cálculo ('entry').
export function occurrenceId(groupId: string, recurringMonth: string, part: 'pair' | 'out' | 'in' | 'entry'): string {
  const h = createHash('sha256').update(`${groupId}:${recurringMonth}:${part}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Par pendente de outro mês, com os valores da ocorrência de origem.
export function buildOccurrence(
  source: TransferOccurrence,
  key: number,
  now: string,
): [FinancialTransaction, FinancialTransaction] {
  const { month, year } = monthOfKey(key);
  const recurringMonth = formatRecurringMonth(month, year);
  const groupId = source.outgoing.recurringGroupId as string;
  const recurringDay = source.outgoing.recurringDay ?? monthYearOf(source.outgoing.expectedDate).day;
  const leg = (from: FinancialTransaction, part: 'out' | 'in'): FinancialTransaction => ({
    ...from,
    id: occurrenceId(groupId, recurringMonth, part),
    transferGroupId: occurrenceId(groupId, recurringMonth, 'pair'),
    expectedDate: occurrenceDate(key, recurringDay),
    actualDate: null,
    status: TransactionStatus.PENDING,
    recurringMonth,
    recurringDay,
    recurringActive: true,
    createdAt: now,
    updatedAt: now,
  });
  return [leg(source.outgoing, 'out'), leg(source.incoming, 'in')];
}

// Backup com a série pela metade: perna pendente sem a irmã (ou com a irmã
// excluída) nunca moveu dinheiro, então fica de fora; se era o último mês, a
// série gera o par completo. Perna já feita fica, porque está no saldo da conta.
export function withoutOrphanSeriesLegs(transactions: FinancialTransaction[]): FinancialTransaction[] {
  const legsByGroup = new Map<string, FinancialTransaction[]>();
  for (const t of transactions) {
    if (t.type !== TransactionType.TRANSFER || !t.transferGroupId) continue;
    legsByGroup.set(t.transferGroupId, [...(legsByGroup.get(t.transferGroupId) ?? []), t]);
  }
  return transactions.filter((t) => {
    if (!isMonthlyTransfer(t) || t.status !== TransactionStatus.PENDING) return true;
    return (legsByGroup.get(t.transferGroupId ?? '') ?? []).some(
      (o) =>
        o.status !== TransactionStatus.CANCELED &&
        (t.sourceAccountId ? !!o.targetAccountId : !!o.sourceAccountId),
    );
  });
}
