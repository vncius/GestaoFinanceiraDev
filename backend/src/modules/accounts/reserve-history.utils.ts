import { FinancialTransaction, TransactionStatus, TransactionType } from '../financial-transactions/financial-transactions.types';
import { isPureDate, userDayKey } from '../../shared/utils/user-day.utils';
import { Account } from './accounts.types';

// Linha do tempo de uma reserva (etapa 7 de docs/analise-organizacao/2-proposta.md).
// O lançamento ADJUSTMENT guarda só a diferença; saldo anterior e novo saem sempre
// daqui, calculados dos lançamentos, então corrigir algo antigo corrige o histórico.
//
// A ordem é a do dia em que cada coisa foi feita (não o mês previsto), a mesma
// pergunta que o usuário responde ao informar "quanto há nela hoje".

export interface ReserveMove {
  tx: FinancialTransaction;
  day: string; // "AAAA-MM-DD"
  delta: number;
  before: number;
  after: number;
}

export const isBalanceUpdate = (t: Pick<FinancialTransaction, 'type'>): boolean => t.type === TransactionType.ADJUSTMENT;

const isConfirmed = (t: FinancialTransaction) =>
  t.status === TransactionStatus.RECEIVED || t.status === TransactionStatus.PAID;

// O que o lançamento muda no saldo da conta (mesma conta de calcAccountBalance).
export const signedAmount = (t: FinancialTransaction, accountId: string): number =>
  (t.targetAccountId === accountId ? t.amount : 0) - (t.sourceAccountId === accountId ? t.amount : 0);

const dayOfInstant = (iso: string, timeZone: string): string | null =>
  Number.isNaN(Date.parse(iso)) ? null : userDayKey(iso, timeZone);

// Dia e posição dentro do dia. A atualização vale por tudo o que já estava feito
// quando foi salva: no próprio dia, o que é feito depois vem depois dela; com data
// passada, ela fica no fim daquele dia.
function placeOf(t: FinancialTransaction, timeZone: string, today: string): { day: string; moment: string } {
  const createdOn = dayOfInstant(t.createdAt, timeZone);
  if (isBalanceUpdate(t)) {
    const day = t.expectedDate.slice(0, 10);
    return { day, moment: createdOn === day ? t.createdAt : '~' };
  }
  if (t.actualDate && !isPureDate(t.actualDate)) {
    return { day: userDayKey(t.actualDate, timeZone), moment: new Date(t.actualDate).toISOString() };
  }
  const day = (t.actualDate ?? t.expectedDate).slice(0, 10);
  // Feito antes da data que carrega (reserva automática de uma entrada recebida
  // adiantada): o dinheiro já se moveu, vale o dia em que foi registrado.
  const recordedOn = dayOfInstant(t.updatedAt, timeZone) ?? today;
  if (day > recordedOn) return { day: recordedOn, moment: t.updatedAt };
  return { day, moment: createdOn === day ? t.createdAt : '' };
}

export function reserveTimeline(
  account: Pick<Account, 'id' | 'initialBalance'>,
  transactions: FinancialTransaction[],
  timeZone: string,
): ReserveMove[] {
  const today = userDayKey(new Date().toISOString(), timeZone);
  const placed = transactions
    .filter((t) => isConfirmed(t) && (t.sourceAccountId === account.id || t.targetAccountId === account.id))
    .map((tx) => ({ tx, ...placeOf(tx, timeZone, today) }));
  const keysOf = (p: (typeof placed)[number]) =>
    [p.day, p.moment, isBalanceUpdate(p.tx) ? '1' : '0', p.tx.createdAt, p.tx.id];
  placed.sort((a, b) => {
    const [ka, kb] = [keysOf(a), keysOf(b)];
    const i = ka.findIndex((k, n) => k !== kb[n]);
    return i < 0 ? 0 : ka[i] < kb[i] ? -1 : 1;
  });

  let balance = account.initialBalance;
  return placed.map(({ tx, day }) => {
    const before = balance;
    const delta = signedAmount(tx, account.id);
    balance += delta;
    return { tx, day, delta, before, after: balance };
  });
}

export interface ReserveMonth {
  month: number;
  year: number;
  // Aportes menos retiradas (transferências).
  contributions: number;
  // Soma das diferenças das atualizações.
  adjustments: number;
  // Gasto ou entrada lançado direto na reserva.
  direct: number;
  // Quantas atualizações; com zero, o mês não foi conferido.
  updatesCount: number;
  // Saldo no fim do mês (no mês atual, o de hoje).
  balance: number;
}

// Do primeiro mês com movimento até o atual, do mais recente para o mais antigo.
// Mês sem nada também entra: o saldo dele diz que ficou parado.
export function monthlyEvolution(initialBalance: number, moves: ReserveMove[], today: string): ReserveMonth[] {
  const keyOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  const last = Math.max(keyOf(today), ...moves.map((m) => keyOf(m.day)));
  const months: ReserveMonth[] = [];
  let balance = initialBalance;
  let next = 0;
  for (let key = moves.length > 0 ? keyOf(moves[0].day) : last; key <= last; key++) {
    const row: ReserveMonth = {
      month: (key % 12) + 1, year: Math.floor(key / 12),
      contributions: 0, adjustments: 0, direct: 0, updatesCount: 0, balance,
    };
    for (; next < moves.length && keyOf(moves[next].day) === key; next++) {
      const { tx, delta, after } = moves[next];
      if (isBalanceUpdate(tx)) {
        row.adjustments += delta;
        row.updatesCount++;
      } else if (tx.type === TransactionType.TRANSFER) row.contributions += delta;
      else row.direct += delta;
      balance = after;
    }
    row.balance = balance;
    months.push(row);
  }
  return months.reverse();
}
