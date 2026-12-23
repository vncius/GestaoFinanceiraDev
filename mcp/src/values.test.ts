import { describe, expect, it } from 'vitest';
import { centsToReais } from './money.js';
import { currentMonth, formatMonth, resolveMonth } from './month.js';

describe('centavos para reais', () => {
  it.each([[123456, 1234.56], [1, 0.01], [-2990, -29.9], [0, 0], [-0, 0], [110, 1.1], [999999999999, 9999999999.99]])(
    '%d vira %d',
    (cents, reais) => expect(centsToReais(cents)).toBe(reais),
  );

  it('recusa o que não é centavo inteiro', () => {
    for (const bad of [1.5, NaN, Infinity, undefined, '100']) expect(() => centsToReais(bad as number)).toThrow(TypeError);
  });
});

describe('mês', () => {
  const zone = 'America/Sao_Paulo';
  // Ainda 31/12 em São Paulo, já janeiro em UTC.
  const night = new Date('2027-01-01T01:00:00Z');

  it('usa o mês do fuso do usuário', () => {
    expect(currentMonth(zone, night)).toEqual({ month: 12, year: 2026 });
    expect(resolveMonth(undefined, zone, night)).toEqual({ month: 12, year: 2026 });
    expect(currentMonth('UTC', night)).toEqual({ month: 1, year: 2027 });
  });

  it('abre o passado e 1 mês à frente, inclusive na virada do ano', () => {
    expect(formatMonth(resolveMonth('2020-03', zone, night))).toBe('2020-03');
    expect(formatMonth(resolveMonth('2027-01', zone, night))).toBe('2027-01');
  });

  it('recusa além disso, explicando o motivo', () => {
    expect(() => resolveMonth('2027-02', zone, night)).toThrow(/1 mês à frente.*lançamentos fixos/);
    expect(() => resolveMonth('9999-12', zone, night)).toThrow(/1 mês à frente/);
  });

  it.each(['2026-13', '2026-1', '1999-12', '12/2026', ''])('recusa o formato %j', (value) =>
    expect(() => resolveMonth(value, zone, night)).toThrow(/AAAA-MM/),
  );
});
