import { CashFlowSummary } from '../cash-flow/cash-flow.types';
import { CategoryBreakdownItem, MonthlyEvolutionItem } from '../dashboard/dashboard.types';
import { InvoiceStatus } from '../credit-cards/credit-cards.types';

// Relatório do extrato (docs/plano-relatorio-extrato.md, 4.1): uma só base para
// o XLSX (R2) e a página de impressão (R4). Valores em centavos.

export type StatementLineKind = 'income' | 'payment' | 'extra' | 'invoiceTax';

export interface StatementLine {
  id: string;
  // Data da baixa quando realizada; senão, a prevista.
  date: string;
  kind: StatementLineKind;
  description: string;
  categoryName: string | null;
  accountName: string;
  // Alíquota da NF em pontos percentuais (6 = 6%); null quando não é NF.
  invoiceRatePct: number | null;
  // Sempre positivo: o sinal vem da lista (entradas × saídas).
  amount: number;
  settled: boolean;
  fixed: boolean;
}

export interface StatementPurchase {
  purchaseDate: string;
  description: string;
  categoryName: string | null;
  // "3/10" nas compras parceladas; null nas à vista, fixas e estornos.
  installment: string | null;
  // Com sinal, como na fatura: estorno é negativo, então a soma bate com `total`.
  amount: number;
  refund: boolean;
}

export interface StatementInvoice {
  id: string;
  cardName: string;
  dueDate: string;
  status: InvoiceStatus;
  paymentAccountName: string | null;
  total: number;
  purchases: StatementPurchase[];
}

export interface StatementTransfer {
  id: string;
  date: string;
  description: string;
  // Sob a ótica do escopo: com conta, 'in' entra nela; no consolidado, a perna
  // da conta comum (a contraparte é uma reserva, ou uma conta inativa ou externa).
  direction: 'in' | 'out';
  fromAccountName: string;
  toAccountName: string;
  amount: number;
  settled: boolean;
  autoReserve: boolean;
  // Conta comum ↔ reserva, como na tela: "Guardar: <reserva>" ou "Retirar: <reserva>".
  reserveMove: { kind: 'save' | 'withdraw'; reserveName: string } | null;
}

// Atualização de saldo de uma reserva; a soma por conta explica, com as
// transferências, a diferença entre os saldos inicial e final dela.
export interface StatementAdjustment {
  id: string;
  date: string;
  accountName: string;
  reason: string | null;
  // Com sinal.
  amount: number;
}

export interface StatementAccount {
  id: string;
  name: string;
  // Saldo no início e no fim (realizado) do mês da referência.
  initialBalance: number;
  balance: number;
  isReserve: boolean;
  // Só nas reservas; null = fora das contas do app.
  heldInAccountName: string | null;
}

export interface StatementReport {
  month: number;
  year: number;
  // null = todas as contas.
  scope: { accountId: string | null; accountName: string | null };
  generatedAt: string;
  // O saldo do escopo é o dinheiro livre: há reservas e o escopo não é uma delas.
  showsFree: boolean;
  summary: CashFlowSummary;
  accounts: StatementAccount[];
  // Só o realizado, como no Dashboard (decisão 6).
  categories: { income: CategoryBreakdownItem[]; expenses: CategoryBreakdownItem[] };
  evolution: MonthlyEvolutionItem[];
  incomes: StatementLine[];
  expenses: StatementLine[];
  invoices: StatementInvoice[];
  transfers: StatementTransfer[];
  // De todas as contas do escopo, mesmo no consolidado.
  adjustments: StatementAdjustment[];
}
