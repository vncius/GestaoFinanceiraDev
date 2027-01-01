// Todos os valores em centavos.

export interface InsightMonth {
  month: number;
  year: number;
}

export interface SpendingComparison {
  // Gasto de cada mês de `closedMonths`, na mesma ordem.
  byMonth: number[];
  // Mês em andamento: parcial, fora da média e da variação.
  currentMonth: number;
  // Média de `byMonth`; null sem nenhum mês fechado.
  average: number | null;
  // Último mês fechado contra a média; null com menos de dois meses fechados.
  variation: number | null;
  // Em %, uma casa decimal; null também quando a média não é positiva.
  variationPercent: number | null;
}

export interface CategoryComparison extends SpendingComparison {
  categoryId: string | null;
  categoryName: string;
}

export interface CategoriesInsight {
  // Do mais antigo ao mais recente. Começa no primeiro mês com gasto pago, então
  // pode ter menos meses do que o pedido, ou nenhum.
  closedMonths: InsightMonth[];
  currentMonth: InsightMonth;
  total: SpendingComparison;
  // Maior média primeiro.
  categories: CategoryComparison[];
}

// ─── /insights/recurring ─────────────────────────────────────────────────────

export type RecurringSourceKind = 'ACCOUNT' | 'CARD';

interface RecurringOrigin {
  description: string;
  source: RecurringSourceKind;
  sourceName: string; // conta ou cartão
  categoryId: string | null;
  categoryName: string;
}

export interface FixedItem extends RecurringOrigin {
  // Valor que os próximos meses vão copiar.
  amount: number;
  // Dia combinado; no cartão, o vencimento da fatura.
  day: number;
}

export interface OpenInstallments extends RecurringOrigin {
  totalInstallments: number;
  // Próxima parcela sem pagamento (a mais antiga, se houver atrasada).
  nextNumber: number;
  nextMonth: InsightMonth;
  amount: number;
  // Ainda não pagas, com as atrasadas e a do mês em andamento.
  remainingCount: number;
  remainingAmount: number;
  // Das que faltam, quantas são de meses anteriores ao atual.
  overdueCount: number;
  endMonth: InsightMonth;
}

export type TransferDirection = 'TO_RESERVE' | 'FROM_RESERVE' | 'BETWEEN_ACCOUNTS';

export interface FixedTransferItem {
  description: string;
  amount: number;
  day: number;
  direction: TransferDirection;
  fromAccountName: string;
  toAccountName: string;
}

export interface UpcomingMonth extends InsightMonth {
  // fixedExpenses + installments. Os demais campos ficam fora do total.
  total: number;
  fixedExpenses: number;
  installments: number;
  // Entradas fixas e parcelas a receber.
  income: number;
  toReserves: number;
  fromReserves: number;
  betweenAccounts: number;
}

export interface RecurringInsight {
  currentMonth: InsightMonth;
  // Séries que continuam, do maior para o menor valor.
  fixedIncome: FixedItem[];
  fixedExpenses: FixedItem[];
  // Maior valor restante primeiro.
  installments: OpenInstallments[];
  // Vendas e outras entradas a receber em parcelas.
  incomeInstallments: OpenInstallments[];
  fixedTransfers: FixedTransferItem[];
  // Do mês seguinte ao atual em diante.
  upcomingMonths: UpcomingMonth[];
}
