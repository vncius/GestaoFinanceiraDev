// Só os campos da API que as ferramentas leem (backend/src/modules/*/*.types.ts). Valores em centavos.

export interface CategoryAmount {
  categoryName: string;
  amount: number;
  percentage: number;
}

/** CashFlowSummary: ver frontend/src/utils/month-summary.ts para a leitura de cada campo. */
export type Summary = Record<
  | 'initialBalance' | 'receivedIncome' | 'paidPayments' | 'paidExtraExpenses' | 'paidCreditCardInvoices'
  | 'transferInflow' | 'transferOutflow' | 'reserveTransfers' | 'reserveExpenses' | 'reserveIncome' | 'adjustments'
  | 'advanceIncome' | 'advanceExpenses' | 'advanceTransferInflow' | 'advanceTransferOutflow' | 'advanceReserveTransfers'
  | 'pendingIncome' | 'pendingIncomeCount' | 'pendingExpenses' | 'pendingExpensesCount'
  | 'pendingSavings' | 'pendingSavingsCount' | 'realizedBalance' | 'projectedBalance',
  number
>;

export interface Dashboard {
  accounts: {
    list: { id: string; name: string; balance: number; isReserve: boolean; heldInAccountId: string | null; reserved: number }[];
    totalBalance: number;
    freeBalance: number;
    reservedBalance: number;
  };
  monthSummary: Summary;
  upcomingDues: {
    type: string;
    description: string;
    dueDate: string;
    amount: number;
    overdue: boolean;
    sourceAccountName?: string;
    targetAccountName?: string;
  }[];
  monthlyEvolution: { month: number; year: number; income: number; expenses: number; net: number }[];
  categoryBreakdown: { income: CategoryAmount[]; expenses: CategoryAmount[] };
}

export interface Category {
  id: string;
  name: string;
  type: 'INCOME' | 'EXPENSE';
}

export interface StatementLine {
  date: string;
  kind: 'income' | 'payment' | 'extra' | 'invoiceTax';
  description: string;
  categoryName: string | null;
  accountName: string;
  amount: number;
  settled: boolean;
  fixed: boolean;
}

export interface Statement {
  scope: { accountName: string | null };
  incomes: StatementLine[];
  expenses: StatementLine[];
  invoices: {
    cardName: string;
    dueDate: string;
    status: string;
    paymentAccountName: string | null;
    total: number;
    purchases: {
      purchaseDate: string;
      description: string;
      categoryName: string | null;
      installment: string | null;
      amount: number;
      refund: boolean;
    }[];
  }[];
  transfers: {
    date: string;
    description: string;
    direction: 'in' | 'out';
    fromAccountName: string;
    toAccountName: string;
    amount: number;
    settled: boolean;
  }[];
  adjustments: { date: string; accountName: string; reason: string | null; amount: number }[];
}

export interface Card {
  id: string;
  name: string;
  bank: string;
  closingDay: number;
  dueDay: number;
  limit: number;
}

export interface CardWithSummary extends Card {
  currentInvoice: { dueDate: string; status: string } | null;
  currentMonthAmount: number;
  totalOpenAmount: number;
}

export interface CardFlow {
  card: Card;
  invoice: { dueDate: string; status: string; paymentDate: string | null } | null;
  installments: { creditCardEntryId: string; installmentNumber: number; totalInstallments: number; amount: number }[];
  entries: { id: string; description: string; expenseCategoryId: string; purchaseDate: string; entryType: string }[];
  summary: { invoiceTotal: number; paidAmount: number; openAmount: number };
}
