import { monthKey, monthYearOf } from '../../shared/utils/date.utils';
import {
  FinancialTransaction,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import {
  CardEntryType,
  CreditCardEntry,
  CreditCardInstallment,
  CreditCardInvoice,
  InstallmentStatus,
  InvoiceStatus,
} from '../credit-cards/credit-cards.types';

export const UNCATEGORIZED = 'Sem categoria';

export interface CategoryExpensesSource {
  transactions: FinancialTransaction[];
  invoices: CreditCardInvoice[];
  installments: CreditCardInstallment[];
  entries: CreditCardEntry[];
}

const add = (totals: Map<string, number>, key: string, amount: number) =>
  void totals.set(key, (totals.get(key) ?? 0) + amount);

// Gasto pago de um mês por categoria ('' = sem categoria). Critério único do
// Dashboard e das análises; quem chama já entrega só o que está no escopo dele.
//
// A fatura paga entra pelas compras dela, cada uma na própria categoria: o
// pagamento (CREDIT_CARD_PAYMENT) fica de fora, senão contaria duas vezes.
export function expensesByCategory(source: CategoryExpensesSource, month: number, year: number): Map<string, number> {
  const totals = new Map<string, number>();
  const key = monthKey(month, year);

  for (const t of source.transactions) {
    if (t.status !== TransactionStatus.PAID) continue;
    if (t.type !== TransactionType.PAYMENT && t.type !== TransactionType.EXTRA_EXPENSE) continue;
    const date = monthYearOf(t.expectedDate);
    if (monthKey(date.month, date.year) !== key) continue;
    add(totals, t.categoryId ?? '', t.amount);
  }

  const paidInvoiceIds = new Set(
    source.invoices
      .filter((inv) => inv.status === InvoiceStatus.PAID && monthKey(inv.month, inv.year) === key)
      .map((inv) => inv.id),
  );
  const entryById = new Map(source.entries.map((e) => [e.id, e]));
  for (const inst of source.installments) {
    if (!inst.creditCardInvoiceId || !paidInvoiceIds.has(inst.creditCardInvoiceId)) continue;
    if (inst.status === InstallmentStatus.CANCELED) continue;
    const entry = entryById.get(inst.creditCardEntryId);
    // PAYMENT é o crédito interno do pagamento da fatura, não uma despesa: com
    // ele, o total teria um valor negativo sem categoria de despesa real.
    if (entry?.entryType === CardEntryType.PAYMENT) continue;
    add(totals, entry?.expenseCategoryId ?? '', inst.amount);
  }
  return totals;
}
