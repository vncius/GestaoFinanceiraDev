// ── Accounts ──────────────────────────────────────────────────────────────────
export interface AccountTypeItem {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Account {
  id: string;
  name: string;
  accountTypeId: string | null;
  initialBalance: number;
  active: boolean;
  autoReserveEnabled: boolean;
  autoReservePercentage: number;
  autoReserveTargetAccountId: string | null;
  invoiceTaxEnabled?: boolean;
  invoiceTaxDefaultRateBps?: number | null;
  invoiceTaxDueDay?: number;
  // Reserva: dinheiro separado. heldInAccountId = conta comum onde está
  // guardada; null = fora das contas do app. Ausentes em contas antigas.
  isReserve?: boolean;
  heldInAccountId?: string | null;
  // Quando foi encerrada. Inativa sem data = desativada antes desse recurso.
  closedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InactiveAccount extends Account {
  lastMovementMonth: string | null; // "AAAA-MM"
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
  amount?: number;
  month?: number;
  year?: number;
  accountId?: string;
  items?: { id: string; name: string }[];
}

export interface AccountClosing {
  accountId: string;
  blockers: ClosingBlocker[];
}

// ── Categories ────────────────────────────────────────────────────────────────
export type CategoryType = 'INCOME' | 'EXPENSE';

export interface Category {
  id: string;
  name: string;
  type: CategoryType;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

// ── Settings ──────────────────────────────────────────────────────────────────
export type DashboardScope = 'CONSOLIDATED' | 'ACCOUNT';

export interface FinancialSettings {
  id: string;
  dashboardScope: DashboardScope;
  createdAt: string;
  updatedAt: string;
}

// ── Financial Transactions ────────────────────────────────────────────────────
export type RecurrenceType = 'UNIQUE' | 'FIXED';

export type TransactionType =
  | 'INCOME'
  | 'PAYMENT'
  | 'EXTRA_EXPENSE'
  | 'CREDIT_CARD_PAYMENT'
  | 'RESERVE'
  | 'TRANSFER'
  | 'ADJUSTMENT';

export type TransactionStatus =
  | 'PENDING'
  | 'PAID'
  | 'RECEIVED'
  | 'CANCELED'
  | 'REVERSED';

export interface FinancialTransaction {
  id: string;
  type: TransactionType;
  description: string;
  categoryId: string | null;
  amount: number;
  expectedDate: string;
  actualDate: string | null;
  status: TransactionStatus;
  sourceAccountId: string | null;
  targetAccountId: string | null;
  originType: string | null;
  originId: string | null;
  taxRateBps?: number | null;
  issueDate?: string | null;
  // Só no GET /cash-flow: na despesa de imposto, quantas NFs ela soma; na NF,
  // se o imposto da competência já foi pago (NF travada).
  invoiceTaxCount?: number;
  invoiceTaxPaid?: boolean;
  notes: string | null;
  recurrence: RecurrenceType;
  recurringGroupId: string | null;
  recurringActive: boolean;
  // Parcelamento em conta: parcela N de um total. Ausentes nos demais.
  installmentNumber?: number | null;
  totalInstallments?: number | null;
  createdAt: string;
  updatedAt: string;
}

// ── Credit Cards ──────────────────────────────────────────────────────────────
export type CardEntryType = 'CASH' | 'FIXED' | 'INSTALLMENT' | 'REFUND' | 'PAYMENT';
export type InstallmentStatus = 'OPEN' | 'PAID' | 'CANCELED';
export type InvoiceStatus = 'OPEN' | 'CLOSED' | 'PAID' | 'OVERDUE' | 'CANCELED';

export interface CreditCard {
  id: string;
  name: string;
  bank: string;
  closingDay: number;
  dueDay: number;
  limit: number;
  defaultPaymentAccountId: string | null;
  active: boolean;
  currentMonth: number;
  currentYear: number;
  currentInvoice: CreditCardInvoice | null;
  currentMonthAmount: number;
  totalOpenAmount: number;
  totalFutureAmount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreditCardEntry {
  id: string;
  creditCardId: string;
  description: string;
  expenseCategoryId: string;
  totalAmount: number;
  purchaseDate: string;
  entryType: CardEntryType;
  installmentsCount: number;
  closingDayUsed: number;
  notes: string | null;
  externalRef: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreditCardInstallment {
  id: string;
  creditCardEntryId: string;
  installmentNumber: number;
  totalInstallments: number;
  amount: number;
  month: number;
  year: number;
  status: InstallmentStatus;
  creditCardInvoiceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreditCardInvoice {
  id: string;
  creditCardId: string;
  month: number;
  year: number;
  dueDate: string;
  totalAmount: number;
  status: InvoiceStatus;
  paymentDate: string | null;
  // Só em Movimentações e só na fatura paga: quando o pagamento foi feito.
  actualDate?: string | null;
  paymentAccountId: string | null;
  createdAt: string;
  updatedAt: string;
}

// Compra de uma fatura do mês, listada por categoria em Movimentações.
export interface CardMonthItem {
  id: string;
  creditCardId: string;
  invoiceId: string;
  description: string;
  amount: number; // negativo em estorno
  categoryId: string | null;
  purchaseDate: string;
  dueDate: string;
  installmentNumber: number;
  totalInstallments: number;
  invoicePaid: boolean;
}

export interface CardFlowResponse {
  card: CreditCard;
  month: number;
  year: number;
  invoice: CreditCardInvoice | null;
  installments: CreditCardInstallment[];
  entries: CreditCardEntry[];
  summary: {
    invoiceTotal: number;
    paidAmount: number;
    openAmount: number;
  };
}

// ── Importação de fatura (OFX) ───────────────────────────────────────────────

export interface InvoiceImportInstallmentInfo {
  current: number;
  total: number;
}

export interface InvoiceImportPreviewEntry {
  key: string;
  date: string;
  description: string;
  amountCents: number;
  suggestedEntryType: 'CASH' | 'INSTALLMENT' | 'REFUND';
  installmentInfo: InvoiceImportInstallmentInfo | null;
  suggestedCategoryId: string | null;
  possibleDuplicate: boolean;
  existingEntryId: string | null;
  possiblePreviousInvoicePayment: boolean;
  externalRef: string | null;
  targetMonth: number;
  targetYear: number;
}

// ── Cash Flow ─────────────────────────────────────────────────────────────────
export interface CashFlowSummary {
  initialBalance: number;
  projectedInitialBalance: number;
  expectedIncome: number;
  receivedIncome: number;
  expectedPayments: number;
  paidPayments: number;
  expectedExtraExpenses: number;
  paidExtraExpenses: number;
  creditCardInvoices: number;
  paidCreditCardInvoices: number;
  // Ainda pendente só no mês selecionado (nunca acumulado): a receber e a
  // pagar (pagamentos + gastos extras + faturas). Sem transferências.
  pendingIncome: number;
  pendingIncomeCount: number;
  pendingExpenses: number;
  pendingExpensesCount: number;
  // "Falta guardar": aportes pendentes do mês (conta comum → reserva).
  pendingSavings: number;
  pendingSavingsCount: number;
  // Pernas de transferência da conta selecionada (entrada/saída, efetiva e
  // prevista). Não entram em Entradas/Saídas: utils/month-summary.ts as
  // exibe à parte, como saldo líquido "entre suas contas".
  transferInflow: number;
  expectedTransferInflow: number;
  transferOutflow: number;
  expectedTransferOutflow: number;
  // Já pago/recebido, mas de meses depois do atual. Só no mês atual; zero nos demais.
  advanceIncome: number;
  advanceExpenses: number;
  advanceTransferInflow: number;
  advanceTransferOutflow: number;
  // Parte das transferências feita com reservas (guardar −, retirar +).
  reserveTransfers: number;
  expectedReserveTransfers: number;
  advanceReserveTransfers: number;
  // Só em "Todas as contas": parte de Entrou/Saiu que foi direto numa reserva e
  // não mexeu no saldo, que é só o livre.
  reserveIncome: number;
  expectedReserveIncome: number;
  reserveExpenses: number;
  expectedReserveExpenses: number;
  // Atualizações de saldo do mês, com sinal: mudam o saldo, mas não são
  // entrada nem saída.
  adjustments: number;
  projectedBalance: number;
  realizedBalance: number;
}

// Perna de transferência (E7) sob a ótica da conta selecionada — já traz a
// contraparte resolvida (a outra perna pertence a outra conta e não aparece
// em nenhuma outra lista desta resposta).
export interface TransferFlowItem {
  id: string;
  transferGroupId: string;
  // Conta desta perna — usada na visão "Todas as contas" (U17).
  accountId: string;
  direction: 'IN' | 'OUT';
  description: string;
  amount: number;
  expectedDate: string;
  actualDate: string | null;
  status: TransactionStatus;
  notes: string | null;
  counterpartAccountId: string;
  counterpartAccountName: string;
  // Conta comum ↔ reserva: OUT guarda, IN retira.
  isReserveMove: boolean;
  isAutoReserve: boolean;
  // FIXED = repete todo mês.
  recurrence: RecurrenceType;
}

// Atualização de saldo de uma reserva ("Atualizar saldo").
export interface AdjustmentFlowItem {
  id: string;
  accountId: string;
  // Diferença com sinal; zero quando o saldo só foi conferido.
  amount: number;
  date: string;
  reason: string | null;
}

// GET /accounts/:id/balance-updates
export interface BalanceUpdate {
  id: string;
  date: string; // AAAA-MM-DD
  previousBalance: number;
  balance: number;
  difference: number;
  reason: string | null;
}

export interface ReserveMonth {
  month: number;
  year: number;
  // Aportes menos retiradas.
  contributions: number;
  adjustments: number;
  // Gasto ou entrada lançado direto na reserva.
  direct: number;
  // Zero = mês sem atualização de saldo.
  updatesCount: number;
  balance: number;
}

export interface ReserveHistory {
  accountId: string;
  currentBalance: number;
  // Da mais recente para a mais antiga, como os meses.
  updates: BalanceUpdate[];
  months: ReserveMonth[];
}

// GET /accounts/:id/balance-updates/preview
export interface BalanceUpdatePreview {
  previousBalance: number;
  // O que já foi feito depois da data informada.
  laterMovements: number;
}

// Despesa "Imposto a pagar" (originType INVOICE_TAX), derivada das NFs.
export const INVOICE_TAX_ORIGIN = 'INVOICE_TAX';
export const isInvoiceTaxExpense = (t: Pick<FinancialTransaction, 'originType'>): boolean =>
  t.originType === INVOICE_TAX_ORIGIN;

// GET /cash-flow/invoice-tax/:id
export interface InvoiceTaxInvoice {
  id: string;
  description: string;
  amount: number;
  taxRateBps: number;
  issueDate: string;
  expectedDate: string;
  status: TransactionStatus;
  tax: number;
}

export interface InvoiceTaxDetail {
  expense: FinancialTransaction;
  invoices: InvoiceTaxInvoice[];
  calculatedTotal: number;
}

export interface CashFlowResponse {
  month: number;
  year: number;
  entries: FinancialTransaction[];
  payments: FinancialTransaction[];
  extraExpenses: FinancialTransaction[];
  transfers: TransferFlowItem[];
  creditCards: CreditCardInvoice[];
  // Vazio em "Todas as contas".
  adjustments: AdjustmentFlowItem[];
  summary: CashFlowSummary;
}

// ── Dashboard ─────────────────────────────────────────────────────────────────
export type AlertType =
  | 'OVERDUE_PAYMENT'
  | 'OVERDUE_RECEIVABLE'
  | 'INVOICE_DUE_SOON';

export type AlertSeverity = 'INFO' | 'WARNING' | 'ERROR';
export type DueType = 'PAYMENT' | 'EXTRA_EXPENSE' | 'CREDIT_CARD_INVOICE' | 'INCOME' | 'SAVING' | 'TRANSFER';

export interface DashboardAlert {
  type: AlertType;
  message: string;
  severity: AlertSeverity;
}

export interface UpcomingDue {
  type: DueType;
  id: string;
  description: string;
  dueDate: string;
  amount: number;
  status: string;
  // Venceu e não foi pago/recebido (qualquer data antes de hoje).
  overdue: boolean;
  // Só em SAVING (destino = a reserva) e TRANSFER; nenhum dos dois é conta a pagar.
  sourceAccountId?: string;
  sourceAccountName?: string;
  targetAccountName?: string;
}

export interface MonthlyEvolutionItem {
  month: number;
  year: number;
  income: number;
  expenses: number;
  net: number;
}

export interface AccountBalance {
  id: string;
  name: string;
  balance: number;
  isReserve: boolean;
  heldInAccountId: string | null;
  // Contas comuns: soma das reservas guardadas nela (o saldo é o livre).
  reserved: number;
}

export interface CategoryBreakdownItem {
  categoryId: string | null;
  categoryName: string;
  amount: number;
  percentage: number;
}

export interface DashboardResponse {
  month: number;
  year: number;
  accounts: {
    list: AccountBalance[];
    totalBalance: number;
    freeBalance: number;
    reservedBalance: number;
  };
  monthSummary: CashFlowSummary;
  upcomingDues: UpcomingDue[];
  alerts: DashboardAlert[];
  monthlyEvolution: MonthlyEvolutionItem[];
  categoryBreakdown: {
    income: CategoryBreakdownItem[];
    expenses: CategoryBreakdownItem[];
  };
}

// Relatório do extrato (GET /reports/statement) — espelha reports.types.ts do backend.
export type StatementLineKind = 'income' | 'payment' | 'extra' | 'invoiceTax';

export interface StatementLine {
  id: string;
  date: string;
  kind: StatementLineKind;
  description: string;
  categoryName: string | null;
  accountName: string;
  invoiceRatePct: number | null;
  amount: number;
  settled: boolean;
  fixed: boolean;
}

export interface StatementPurchase {
  purchaseDate: string;
  description: string;
  categoryName: string | null;
  installment: string | null;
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
  direction: 'in' | 'out';
  fromAccountName: string;
  toAccountName: string;
  amount: number;
  settled: boolean;
  autoReserve: boolean;
  reserveMove: { kind: 'save' | 'withdraw'; reserveName: string } | null;
}

export interface StatementAdjustment {
  id: string;
  date: string;
  accountName: string;
  reason: string | null;
  amount: number;
}

export interface StatementAccount {
  id: string;
  name: string;
  initialBalance: number;
  balance: number;
  isReserve: boolean;
  heldInAccountName: string | null;
}

export interface StatementReport {
  month: number;
  year: number;
  scope: { accountId: string | null; accountName: string | null };
  generatedAt: string;
  showsFree: boolean;
  summary: CashFlowSummary;
  accounts: StatementAccount[];
  categories: { income: CategoryBreakdownItem[]; expenses: CategoryBreakdownItem[] };
  evolution: MonthlyEvolutionItem[];
  incomes: StatementLine[];
  expenses: StatementLine[];
  invoices: StatementInvoice[];
  transfers: StatementTransfer[];
  adjustments: StatementAdjustment[];
}
