import { UserFacingError } from './errors.js';

export interface Month {
  month: number;
  year: number;
}

/** Até quantos meses à frente o MCP abre (docs/plano-mcp.md, 4.4). A API aceita 12. */
export const MAX_MONTHS_AHEAD = 1;

export function currentMonth(timeZone: string, now = new Date()): Month {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { month: part('month'), year: part('year') };
}

const index = ({ month, year }: Month) => year * 12 + month - 1;

/** "AAAA-MM", ou o mês atual quando falta. */
export function resolveMonth(value: string | undefined, timeZone: string, now = new Date()): Month {
  const current = currentMonth(timeZone, now);
  if (value === undefined) return current;
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (!match || Number(match[1]) < 2000) {
    throw new UserFacingError('Mês inválido. Use o formato AAAA-MM, a partir de 2000-01.');
  }
  const asked = { year: Number(match[1]), month: Number(match[2]) };
  if (index(asked) > index(current) + MAX_MONTHS_AHEAD) {
    throw new UserFacingError(
      'Só dá para consultar até 1 mês à frente do atual. Abrir um mês no app cria os lançamentos fixos até ele, ' +
        'e uma consulta não deve gravar meses futuros.',
    );
  }
  return asked;
}

export const formatMonth = ({ month, year }: Month): string => `${year}-${String(month).padStart(2, '0')}`;
