import { monthYearOf } from '../../shared/utils/date.utils';
import { todayKey } from '../../shared/utils/user-day.utils';
import { CategoriesRepository } from '../categories/categories.repository';
import {
  CreditCardEntriesRepository,
  CreditCardInstallmentsRepository,
  CreditCardInvoicesRepository,
} from '../credit-cards/credit-cards.repository';
import { FinancialTransactionsRepository } from '../financial-transactions/financial-transactions.repository';
import { compareCategories } from './category-comparison.utils';
import { CategoriesInsightQuery } from './insights.schemas';
import { CategoriesInsight } from './insights.types';

// Análises (C4 de docs/plano-mcp.md). Só leitura: lê as coleções direto, sem
// CashFlowService.loadDataset, que grava os lançamentos fixos até o mês pedido.
export class InsightsService {
  constructor(
    private readonly transactionsRepo: FinancialTransactionsRepository,
    private readonly invoicesRepo: CreditCardInvoicesRepository,
    private readonly installmentsRepo: CreditCardInstallmentsRepository,
    private readonly cardEntriesRepo: CreditCardEntriesRepository,
    private readonly categoriesRepo: CategoriesRepository,
  ) {}

  async getCategories(tenantId: string, query: CategoriesInsightQuery, timeZone?: string): Promise<CategoriesInsight> {
    const [transactions, invoices, installments, entries, categories] = await Promise.all([
      this.transactionsRepo.findAll(tenantId),
      this.invoicesRepo.findAll(tenantId),
      this.installmentsRepo.findAll(tenantId),
      this.cardEntriesRepo.findAll(tenantId),
      this.categoriesRepo.findAll(tenantId),
    ]);
    const { month, year } = monthYearOf(todayKey(timeZone));
    return compareCategories(
      { transactions, invoices, installments, entries },
      new Map(categories.map((c) => [c.id, c.name])),
      { month, year },
      query.months,
    );
  }
}
