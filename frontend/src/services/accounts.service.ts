import { api } from './api';
import { Account, AccountClosing, BalanceUpdate, BalanceUpdatePreview, InactiveAccount, ReserveHistory } from '../types';

export interface CreateAccountPayload {
  name: string;
  accountTypeId: string | null;
  initialBalance: number;
  autoReserveEnabled: boolean;
  autoReservePercentage: number;
  autoReserveTargetAccountId?: string | null;
  invoiceTaxEnabled?: boolean;
  invoiceTaxDefaultRateBps?: number | null;
  invoiceTaxDueDay?: number;
  isReserve?: boolean;
  heldInAccountId?: string | null;
}

export interface BalanceUpdatePayload {
  balance: number;
  date: string; // AAAA-MM-DD
  reason: string | null;
}

export const AccountsService = {
  findAll: (): Promise<Account[]> =>
    api.get<Account[]>('/accounts').then((r) => r.data),

  create: (payload: CreateAccountPayload): Promise<Account> =>
    api.post<Account>('/accounts', payload).then((r) => r.data),

  update: (id: string, payload: Partial<CreateAccountPayload>): Promise<Account> =>
    api.put<Account>(`/accounts/${id}`, payload).then((r) => r.data),

  // Encerradas e desativadas.
  findInactive: (): Promise<InactiveAccount[]> =>
    api.get<InactiveAccount[]>('/accounts/inactive').then((r) => r.data),

  getClosing: (id: string): Promise<AccountClosing> =>
    api.get<AccountClosing>(`/accounts/${id}/closing`).then((r) => r.data),

  close: (id: string): Promise<Account> =>
    api.post<Account>(`/accounts/${id}/close`).then((r) => r.data),

  // O que impede o reset da conta; lista vazia = pode resetar.
  getReset: (id: string): Promise<AccountClosing> =>
    api.get<AccountClosing>(`/accounts/${id}/reset`).then((r) => r.data),

  // Apaga os lançamentos da conta e a desativa.
  reset: (id: string): Promise<Account> =>
    api.post<Account>(`/accounts/${id}/reset`, { confirm: true }).then((r) => r.data),

  reopen: (id: string): Promise<Account> =>
    api.post<Account>(`/accounts/${id}/reopen`).then((r) => r.data),

  // "Atualizar saldo" de uma reserva.
  getReserveHistory: (id: string): Promise<ReserveHistory> =>
    api.get<ReserveHistory>(`/accounts/${id}/balance-updates`).then((r) => r.data),

  previewBalanceUpdate: (id: string, date: string, updateId?: string): Promise<BalanceUpdatePreview> =>
    api
      .get<BalanceUpdatePreview>(`/accounts/${id}/balance-updates/preview`, { params: { date, updateId } })
      .then((r) => r.data),

  createBalanceUpdate: (id: string, payload: BalanceUpdatePayload): Promise<BalanceUpdate> =>
    api.post<BalanceUpdate>(`/accounts/${id}/balance-updates`, payload).then((r) => r.data),

  updateBalanceUpdate: (id: string, updateId: string, payload: BalanceUpdatePayload): Promise<BalanceUpdate> =>
    api.put<BalanceUpdate>(`/accounts/${id}/balance-updates/${updateId}`, payload).then((r) => r.data),

  deleteBalanceUpdate: (id: string, updateId: string): Promise<void> =>
    api.delete(`/accounts/${id}/balance-updates/${updateId}`).then(() => undefined),
};
