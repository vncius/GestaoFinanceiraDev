import type { ReserveMonth } from './reserve-history.utils';

export interface Account {
  id: string;
  tenantId: string;
  name: string;
  accountTypeId: string | null;
  initialBalance: number;      // centavos
  initialBalanceDate: string;  // ISO
  active: boolean;
  autoReserveEnabled: boolean;
  autoReservePercentage: number; // 0-100, só relevante quando autoReserveEnabled
  // Destino da reserva automática (E8) — a própria conta é a origem; ao
  // registrar/receber uma entrada nela, uma % vai automaticamente para esta
  // conta via transferência (originType AUTO_RESERVE). Null quando
  // autoReserveEnabled é false.
  autoReserveTargetAccountId: string | null;
  // Imposto sobre NF (docs/plano-imposto-nf.md); ausentes em contas anteriores.
  invoiceTaxEnabled?: boolean;
  invoiceTaxDefaultRateBps?: number | null; // 600 = 6,00%
  invoiceTaxDueDay?: number;                // 1-28, padrão 20
  // Dinheiro separado (ver reserve.utils.ts); ausentes em contas anteriores.
  isReserve?: boolean;
  // Conta comum onde a reserva está guardada; null = fora das contas do app.
  heldInAccountId?: string | null;
  // Dia em que a conta foi encerrada (closed-account.utils.ts); null ou ausente
  // = nunca encerrada, ou reaberta.
  closedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InactiveAccount extends Account {
  lastMovementMonth: string | null; // "AAAA-MM"
}

// Atualização de saldo de uma reserva. Os saldos são calculados dos lançamentos a
// cada leitura; gravada fica só a diferença.
export interface BalanceUpdate {
  id: string;
  date: string; // "AAAA-MM-DD"
  previousBalance: number;
  balance: number;
  difference: number;
  reason: string | null;
}

export interface BalanceUpdatePreview {
  // Saldo calculado na data, antes da atualização.
  previousBalance: number;
  // Soma do que foi feito depois dela: saldo de hoje = informado + isto.
  laterMovements: number;
}

export interface ReserveHistory {
  accountId: string;
  currentBalance: number;
  updates: BalanceUpdate[]; // mais recente primeiro
  months: ReserveMonth[]; // mais recente primeiro
}

export type ClosingBlockerKind =
  | 'FIXED_SERIES'
  | 'MONTHLY_TRANSFERS'
  | 'PENDING_ENTRIES'
  | 'PENDING_TRANSFERS'
  | 'PENDING_TAXES'
  | 'PENDING_INVOICES'
  | 'PAYS_CARDS'
  | 'HOLDS_RESERVES'
  | 'AUTO_RESERVE'
  | 'BALANCE'
  | 'LAST_ACCOUNT';

// Algo a resolver antes de encerrar a conta.
export interface ClosingBlocker {
  kind: ClosingBlockerKind;
  count: number;
  amount?: number; // só BALANCE (centavos)
  // Primeiro mês onde resolver em Movimentações.
  month?: number;
  year?: number;
  // Conta onde resolver, quando não é a própria (imposto pago por outra).
  accountId?: string;
  // Séries, cartões ou contas, pelo nome.
  items?: { id: string; name: string }[];
}

export interface AccountClosing {
  accountId: string;
  blockers: ClosingBlocker[];
}
