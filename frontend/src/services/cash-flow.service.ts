import { api } from './api';
import { CashFlowResponse, FinancialTransaction, InvoiceTaxDetail, RecurrenceType } from '../types';

export interface CreateTransactionPayload {
  description: string;
  categoryId: string;
  amount: number;
  expectedDate: string;
  sourceAccountId?: string | null;
  notes?: string | null;
  recurrence?: RecurrenceType;
  // Só na criação: gera a série inteira, com `amount` em cada parcela.
  installmentsCount?: number;
}

export interface CreateIncomePayload {
  description: string;
  categoryId: string;
  amount: number;
  expectedDate: string;
  targetAccountId?: string | null;
  notes?: string | null;
  recurrence?: RecurrenceType;
  // Só na criação: gera a série inteira, com `amount` em cada parcela.
  installmentsCount?: number;
  // Nota fiscal (imposto sobre NF): alíquota e emissão andam juntas.
  taxRateBps?: number | null;
  issueDate?: string | null;
}

export interface PayTransactionPayload {
  actualDate?: string;
  amountPaid?: number;
}

export interface ReceiveIncomePayload {
  actualDate?: string;
  amountReceived?: number;
}

const DATED_PATH = { income: 'income', payment: 'payments', extra: 'extra-expenses' } as const;

export interface DeleteScopeParams {
  scope: 'CURRENT' | 'CURRENT_AND_FUTURE';
  month: number;
  year: number;
}

export const CashFlowService = {
  // Sem accountId: todas as contas ativas (U17).
  get: (month: number, year: number, accountId?: string | null): Promise<CashFlowResponse> =>
    api.get<CashFlowResponse>('/cash-flow', { params: { month, year, accountId: accountId ?? undefined } }).then((r) => r.data),

  // Despesa "Imposto a pagar" com as NFs que ela soma.
  getInvoiceTax: (id: string): Promise<InvoiceTaxDetail> =>
    api.get<InvoiceTaxDetail>(`/cash-flow/invoice-tax/${id}`).then((r) => r.data),

  // Corrige só o dia do pagamento (AAAA-MM-DD) de algo já pago ou recebido.
  setPaymentDate: (kind: keyof typeof DATED_PATH, id: string, actualDate: string): Promise<FinancialTransaction> =>
    api.put<FinancialTransaction>(`/cash-flow/${DATED_PATH[kind]}/${id}/payment-date`, { actualDate }).then((r) => r.data),

  // Income
  createIncome: (accountId: string, payload: CreateIncomePayload): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>('/cash-flow/income', payload, { params: { accountId } }).then((r) => r.data),

  updateIncome: (id: string, payload: Partial<CreateIncomePayload>, scopeParams?: DeleteScopeParams): Promise<FinancialTransaction> =>
    api.put<FinancialTransaction>(`/cash-flow/income/${id}`, payload, { params: scopeParams }).then((r) => r.data),

  deleteIncome: (id: string, scopeParams?: DeleteScopeParams): Promise<void> =>
    api.delete(`/cash-flow/income/${id}`, { params: scopeParams }).then(() => undefined),

  receiveIncome: (id: string, payload?: ReceiveIncomePayload): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>(`/cash-flow/income/${id}/receive`, payload ?? {}).then((r) => r.data),

  revertIncome: (id: string): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>(`/cash-flow/income/${id}/revert`).then((r) => r.data),

  // Payments
  createPayment: (accountId: string, payload: CreateTransactionPayload): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>('/cash-flow/payments', payload, { params: { accountId } }).then((r) => r.data),

  updatePayment: (id: string, payload: Partial<CreateTransactionPayload>, scopeParams?: DeleteScopeParams): Promise<FinancialTransaction> =>
    api.put<FinancialTransaction>(`/cash-flow/payments/${id}`, payload, { params: scopeParams }).then((r) => r.data),

  deletePayment: (id: string, scopeParams?: DeleteScopeParams): Promise<void> =>
    api.delete(`/cash-flow/payments/${id}`, { params: scopeParams }).then(() => undefined),

  payPayment: (id: string, payload?: PayTransactionPayload): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>(`/cash-flow/payments/${id}/pay`, payload ?? {}).then((r) => r.data),

  revertPayment: (id: string): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>(`/cash-flow/payments/${id}/revert`).then((r) => r.data),

  // Extra expenses
  createExtraExpense: (accountId: string, payload: CreateTransactionPayload): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>('/cash-flow/extra-expenses', payload, { params: { accountId } }).then((r) => r.data),

  updateExtraExpense: (id: string, payload: Partial<CreateTransactionPayload>, scopeParams?: DeleteScopeParams): Promise<FinancialTransaction> =>
    api.put<FinancialTransaction>(`/cash-flow/extra-expenses/${id}`, payload, { params: scopeParams }).then((r) => r.data),

  deleteExtraExpense: (id: string, scopeParams?: DeleteScopeParams): Promise<void> =>
    api.delete(`/cash-flow/extra-expenses/${id}`, { params: scopeParams }).then(() => undefined),

  payExtraExpense: (id: string, payload?: PayTransactionPayload): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>(`/cash-flow/extra-expenses/${id}/pay`, payload ?? {}).then((r) => r.data),

  revertExtraExpense: (id: string): Promise<FinancialTransaction> =>
    api.post<FinancialTransaction>(`/cash-flow/extra-expenses/${id}/revert`).then((r) => r.data),
};
