import { CashFlowSummary } from '../types';

// Regra única de leitura do resumo mensal (D2 do plano de simplificação de UX),
// usada por Dashboard, Fluxo de Caixa e Relatório para que os mesmos rótulos
// mostrem sempre os mesmos números.
//
// Transferência não é ganho nem gasto: fica fora de Entradas/Saídas e aparece
// à parte, como saldo líquido "entre suas contas". Os dois fechamentos valem
// sempre:
//   initialBalance + income − expenses + betweenAccounts + reserveTransfers
//     + reserveExpenses − reserveIncome + adjustments
//     + advanceIncome − advanceExpenses + advanceBetweenAccounts + advanceReserveTransfers === balance
//   projectedBase + expectedIncome − expectedExpenses + expectedBetweenAccounts
//     + expectedReserveTransfers + expectedReserveExpenses − expectedReserveIncome === projectedBalance
//
// Com reservas, o saldo é o dinheiro livre. Guardar ou retirar muda o livre
// (reserveTransfers, com sinal). O que foi pago ou recebido direto na reserva
// está em income/expenses, mas o livre não mudou: reserveExpenses e
// reserveIncome desfazem essa parte. Sem reservas, tudo isso é zero.
//
// Atualizar o saldo de uma reserva (adjustments) muda só o saldo dela: não é
// entrada nem saída, e em "Todas as contas" não aparece, porque o livre é o mesmo.
export interface MonthSummaryView {
  initialBalance: number;
  income: number;
  expenses: number;
  betweenAccounts: number;
  // De meses seguintes, já pago/recebido; diferente de zero só no mês atual.
  advanceIncome: number;
  advanceExpenses: number;
  advanceBetweenAccounts: number;
  reserveTransfers: number;
  reserveExpenses: number;
  reserveIncome: number;
  advanceReserveTransfers: number;
  adjustments: number;
  balance: number;

  // Só o mês selecionado (nunca acumulado).
  pendingIncome: number;
  pendingIncomeCount: number;
  pendingExpenses: number;
  pendingExpensesCount: number;
  // "Falta guardar": fora de pendingExpenses, porque não é gasto.
  pendingSavings: number;
  pendingSavingsCount: number;

  // Projeção: em mês futuro os expected* acumulam desde o mês atual.
  projectedBase: number;
  expectedIncome: number;
  expectedExpenses: number;
  expectedBetweenAccounts: number;
  expectedReserveTransfers: number;
  expectedReserveExpenses: number;
  expectedReserveIncome: number;
  projectedBalance: number;
}

export function summarizeMonth(s: CashFlowSummary): MonthSummaryView {
  return {
    initialBalance: s.initialBalance,
    income: s.receivedIncome,
    expenses: s.paidPayments + s.paidExtraExpenses + s.paidCreditCardInvoices,
    betweenAccounts: s.transferInflow - s.transferOutflow - s.reserveTransfers,
    advanceIncome: s.advanceIncome,
    advanceExpenses: s.advanceExpenses,
    advanceBetweenAccounts: s.advanceTransferInflow - s.advanceTransferOutflow - s.advanceReserveTransfers,
    reserveTransfers: s.reserveTransfers,
    reserveExpenses: s.reserveExpenses,
    reserveIncome: s.reserveIncome,
    advanceReserveTransfers: s.advanceReserveTransfers,
    adjustments: s.adjustments,
    balance: s.realizedBalance,

    pendingIncome: s.pendingIncome,
    pendingIncomeCount: s.pendingIncomeCount,
    pendingExpenses: s.pendingExpenses,
    pendingExpensesCount: s.pendingExpensesCount,
    pendingSavings: s.pendingSavings,
    pendingSavingsCount: s.pendingSavingsCount,

    projectedBase: s.projectedInitialBalance,
    expectedIncome: s.expectedIncome,
    expectedExpenses: s.expectedPayments + s.expectedExtraExpenses + s.creditCardInvoices,
    expectedBetweenAccounts: s.expectedTransferInflow - s.expectedTransferOutflow - s.expectedReserveTransfers,
    expectedReserveTransfers: s.expectedReserveTransfers,
    expectedReserveExpenses: s.expectedReserveExpenses,
    expectedReserveIncome: s.expectedReserveIncome,
    projectedBalance: s.projectedBalance,
  };
}

// Linhas de reserva dos detalhes, só as diferentes de zero. O rótulo
// (common:reserves.lines.<key>) já diz o sentido, então o valor é positivo.
export type ReserveLineKey =
  | 'saved' | 'withdrawn' | 'paid' | 'received' | 'advanceSaved' | 'advanceWithdrawn'
  | 'expectedSaved' | 'expectedWithdrawn' | 'expectedPaid' | 'expectedReceived';

export function reserveLines(v: MonthSummaryView, which: 'realized' | 'expected'): { key: ReserveLineKey; value: number }[] {
  const move = (net: number, saved: ReserveLineKey, withdrawn: ReserveLineKey) =>
    ({ key: net < 0 ? saved : withdrawn, value: Math.abs(net) });
  const lines =
    which === 'realized'
      ? [
          move(v.reserveTransfers, 'saved', 'withdrawn'),
          { key: 'paid' as const, value: v.reserveExpenses },
          { key: 'received' as const, value: v.reserveIncome },
          move(v.advanceReserveTransfers, 'advanceSaved', 'advanceWithdrawn'),
        ]
      : [
          move(v.expectedReserveTransfers, 'expectedSaved', 'expectedWithdrawn'),
          { key: 'expectedPaid' as const, value: v.expectedReserveExpenses },
          { key: 'expectedReceived' as const, value: v.expectedReserveIncome },
        ];
  return lines.filter((l) => l.value !== 0);
}

export interface MonthRef {
  month: number;
  year: number;
}

// Em mês futuro, os previstos (expected*/projectedBalance) acumulam desde o
// mês atual até o selecionado — o rótulo precisa dizer o intervalo. Mês
// atual ou passado: null (o previsto é só do próprio mês).
export function projectionRange(month: number, year: number, today: Date = new Date()): { from: MonthRef; to: MonthRef } | null {
  const current = { month: today.getMonth() + 1, year: today.getFullYear() };
  const isFuture = year > current.year || (year === current.year && month > current.month);
  return isFuture ? { from: current, to: { month, year } } : null;
}
