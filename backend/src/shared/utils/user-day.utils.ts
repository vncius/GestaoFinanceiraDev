// Dia do pagamento (`actualDate`) no fuso do usuário. O fuso vem do navegador no
// cabeçalho X-Time-Zone; o fuso da máquina do servidor nunca entra na conta.
import { AppError } from '../errors/app-error';

export const TIME_ZONE_HEADER = 'x-time-zone';
const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

// Data pura: "AAAA-MM-DD" ou o mesmo dia gravado à meia-noite ou ao meio-dia
// UTC. O resto é um instante (hora do clique em "pago"). Mesma regra de
// `actualDayKey` no frontend (pages/CashFlow/movements.ts).
const PURE_DATE = /^\d{4}-\d{2}-\d{2}(T(00|12):00:00(\.000)?Z)?$/;

export const isPureDate = (iso: string): boolean => PURE_DATE.test(iso);

export function resolveTimeZone(header: string | undefined): string {
  if (!header) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: header });
    return header;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

// "AAAA-MM-DD" do instante no fuso do usuário; data pura não converte.
export function userDayKey(iso: string, timeZone: string): string {
  if (PURE_DATE.test(iso)) return iso.slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

// "Hoje" do usuário: decide o mês atual e o que está atrasado ou no futuro.
export function todayKey(timeZone: string = DEFAULT_TIME_ZONE): string {
  return userDayKey(new Date().toISOString(), timeZone);
}

// Dia já acontecido, no fuso do usuário: "AAAA-MM-DD", ou o motivo da recusa.
export function checkPastDay(input: string, timeZone: string = DEFAULT_TIME_ZONE): string | 'invalid' | 'future' {
  const day = /^\d{4}-\d{2}-\d{2}/.test(input) && !Number.isNaN(Date.parse(input)) ? userDayKey(input, timeZone) : null;
  // Date.parse aceita 31/02 e o empurra para março: conferir de volta.
  if (!day || new Date(`${day}T12:00:00.000Z`).toISOString().slice(0, 10) !== day) return 'invalid';
  return day > todayKey(timeZone) ? 'future' : day;
}

// Data de pagamento informada pelo usuário, pronta para gravar em `actualDate`.
// Meio-dia UTC: continua sendo o mesmo dia em qualquer leitura.
export function paymentDate(input: string, timeZone: string = DEFAULT_TIME_ZONE): string {
  const day = checkPastDay(input, timeZone);
  if (day === 'invalid') {
    throw new AppError('Data de pagamento inválida.', 400, 'transaction.invalidPaymentDate');
  }
  if (day === 'future') {
    throw new AppError('A data de pagamento não pode ser futura.', 400, 'transaction.paymentDateInFuture');
  }
  return `${day}T12:00:00.000Z`;
}
