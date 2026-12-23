import { api } from './api';
import { FinancialTransaction, RecurrenceType } from '../types';

export interface CreateTransferPayload {
  sourceAccountId: string;
  targetAccountId: string;
  amount: number;
  date: string;
  description: string;
  notes?: string | null;
  // FIXED = repete todo mês; só vale na criação.
  recurrence?: RecurrenceType;
}

// Obrigatório ao editar ou excluir uma transferência que repete todo mês.
export type TransferScope = 'CURRENT' | 'CURRENT_AND_FUTURE';

export interface TransferPair {
  transferGroupId: string;
  outgoing: FinancialTransaction;
  incoming: FinancialTransaction;
}

export const TransfersService = {
  create: (payload: CreateTransferPayload): Promise<TransferPair> =>
    api.post<TransferPair>('/transfers', payload).then((r) => r.data),

  update: (transferGroupId: string, payload: Partial<CreateTransferPayload>, scope?: TransferScope): Promise<TransferPair> =>
    api.put<TransferPair>(`/transfers/${transferGroupId}`, payload, { params: { scope } }).then((r) => r.data),

  remove: (transferGroupId: string, scope?: TransferScope): Promise<void> =>
    api.delete(`/transfers/${transferGroupId}`, { params: { scope } }).then(() => undefined),

  settle: (transferGroupId: string, actualDate?: string): Promise<TransferPair> =>
    api.post<TransferPair>(`/transfers/${transferGroupId}/settle`, actualDate ? { actualDate } : undefined).then((r) => r.data),

  setPaymentDate: (transferGroupId: string, actualDate: string): Promise<TransferPair> =>
    api.put<TransferPair>(`/transfers/${transferGroupId}/payment-date`, { actualDate }).then((r) => r.data),

  revert: (transferGroupId: string): Promise<TransferPair> =>
    api.post<TransferPair>(`/transfers/${transferGroupId}/revert`).then((r) => r.data),
};
