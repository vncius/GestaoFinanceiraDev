import { CashFlowSummary } from './cash-flow.types';

export const ZERO_SUMMARY: CashFlowSummary = {
  initialBalance: 0,
  projectedInitialBalance: 0,
  expectedIncome: 0,
  receivedIncome: 0,
  expectedPayments: 0,
  paidPayments: 0,
  expectedExtraExpenses: 0,
  paidExtraExpenses: 0,
  creditCardInvoices: 0,
  paidCreditCardInvoices: 0,
  pendingIncome: 0,
  pendingIncomeCount: 0,
  pendingExpenses: 0,
  pendingExpensesCount: 0,
  pendingSavings: 0,
  pendingSavingsCount: 0,
  transferInflow: 0,
  expectedTransferInflow: 0,
  transferOutflow: 0,
  expectedTransferOutflow: 0,
  advanceIncome: 0,
  advanceExpenses: 0,
  advanceTransferInflow: 0,
  advanceTransferOutflow: 0,
  reserveTransfers: 0,
  expectedReserveTransfers: 0,
  advanceReserveTransfers: 0,
  adjustments: 0,
  reserveIncome: 0,
  expectedReserveIncome: 0,
  reserveExpenses: 0,
  expectedReserveExpenses: 0,
  projectedBalance: 0,
  realizedBalance: 0,
};

// Resumo de uma reserva visto do consolidado: o que entrou e saiu dela conta uma
// vez, mas o saldo, as transferências e os adiantados não são do dinheiro livre.
export function reserveInConsolidated(s: CashFlowSummary): CashFlowSummary {
  return {
    ...ZERO_SUMMARY,
    expectedIncome: s.expectedIncome,
    receivedIncome: s.receivedIncome,
    expectedPayments: s.expectedPayments,
    paidPayments: s.paidPayments,
    expectedExtraExpenses: s.expectedExtraExpenses,
    paidExtraExpenses: s.paidExtraExpenses,
    creditCardInvoices: s.creditCardInvoices,
    paidCreditCardInvoices: s.paidCreditCardInvoices,
    pendingIncome: s.pendingIncome,
    pendingIncomeCount: s.pendingIncomeCount,
    pendingExpenses: s.pendingExpenses,
    pendingExpensesCount: s.pendingExpensesCount,
    reserveIncome: s.receivedIncome,
    expectedReserveIncome: s.expectedIncome,
    reserveExpenses: s.paidPayments + s.paidExtraExpenses + s.paidCreditCardInvoices,
    expectedReserveExpenses: s.expectedPayments + s.expectedExtraExpenses + s.creditCardInvoices,
  };
}

// Todos os campos do resumo são aditivos; somar pelas chaves de ZERO_SUMMARY
// evita esquecer um campo novo no consolidado (dashboard e Movimentações).
export function sumSummaries(a: CashFlowSummary, b: CashFlowSummary): CashFlowSummary {
  const out = { ...ZERO_SUMMARY };
  for (const key of Object.keys(ZERO_SUMMARY) as (keyof CashFlowSummary)[]) {
    out[key] = a[key] + b[key];
  }
  return out;
}
