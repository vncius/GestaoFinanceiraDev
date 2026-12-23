import {
  FinancialTransaction,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { CreditCardEntriesRepository } from '../credit-cards/credit-cards.repository';
import { CreditCardInstallmentsRepository } from '../credit-cards/credit-cards.repository';
import { CardEntryType, CreditCardInvoice, InstallmentStatus, InvoiceStatus } from '../credit-cards/credit-cards.types';
import { CategoriesRepository } from '../categories/categories.repository';
import {
  AlertSeverity,
  AlertType,
  CategoryBreakdownItem,
  DashboardAlert,
  DashboardResponse,
  DueType,
  MonthlyEvolutionItem,
  UpcomingDue,
} from './dashboard.types';
import { DashboardQuery } from './dashboard.schemas';
import { CashFlowService } from '../cash-flow/cash-flow.service';
import { CashFlowDataset } from '../cash-flow/cash-flow.types';
import { isReserve, reservesHeldIn } from '../accounts/reserve.utils';
import { calcAccountBalance } from '../../shared/utils/balance.utils';
import { monthYearOf } from '../../shared/utils/date.utils';
import { todayKey } from '../../shared/utils/user-day.utils';

export class DashboardService {
  // Transações, contas, cartões e faturas vêm do retrato do CashFlowService
  // (loadDataset) — o dashboard não lê essas coleções por conta própria, para
  // não tirar um segundo retrato divergente do primeiro.
  constructor(
    private readonly cashFlowService: CashFlowService,
    private readonly categoriesRepo: CategoriesRepository,
    private readonly cardEntriesRepo: CreditCardEntriesRepository,
    private readonly installmentsRepo: CreditCardInstallmentsRepository,
  ) {}

  // `dataset`: retrato já lido pelo chamador (o relatório do extrato), para não
  // materializar os fixos nem reler as coleções duas vezes na mesma requisição.
  async getDashboard(
    tenantId: string,
    query: DashboardQuery,
    dataset?: CashFlowDataset,
    timeZone?: string,
  ): Promise<DashboardResponse> {
    // Hoje é o dia do usuário, não o do servidor. As datas dos lançamentos são
    // dias puros em UTC; por isso as contas de dias também são em UTC.
    const today = dataset?.today ?? todayKey(timeZone);
    const todayDate = new Date(`${today}T00:00:00.000Z`);
    const month = query.month ?? monthYearOf(today).month;
    const year = query.year ?? monthYearOf(today).year;

    // Escopo decidido pela query (D4 do plano de UX): com accountId, só
    // aquela conta; sem, consolidado de todas as contas ativas. O antigo
    // settings.dashboardScope virou só o valor inicial do seletor no front.
    const accountId = query.accountId ?? null;
    const scopedToAccount = accountId !== null;

    // Um retrato só dos dados do fluxo de caixa, compartilhado entre os
    // cálculos daqui e os resumos por conta lá embaixo. Vem primeiro porque
    // materializa a recorrência fixa da referência: ler as transações antes
    // disso deixaria o dashboard com um retrato sem as ocorrências recém-criadas.
    const cashFlowData: CashFlowDataset =
      dataset ?? (await this.cashFlowService.loadDataset(tenantId, month, year, timeZone));
    const {
      transactions: allTransactions,
      accounts: allAccounts,
      invoices: allInvoices,
      cards: allCards,
    } = cashFlowData;

    const [allCategories, allCardEntries, allInstallments] = await Promise.all([
      this.categoriesRepo.findAll(tenantId),
      this.cardEntriesRepo.findAll(tenantId),
      this.installmentsRepo.findAll(tenantId),
    ]);

    const cardMap = new Map(allCards.map((c) => [c.id, c]));
    const categoryMap = new Map(allCategories.map((c) => [c.id, c]));
    const cardEntryMap = new Map(allCardEntries.map((e) => [e.id, e]));
    const activeAccounts = allAccounts.filter((a) => a.active);

    const invoicePayerAccountId = (inv: CreditCardInvoice): string | null =>
      inv.paymentAccountId ?? cardMap.get(inv.creditCardId)?.defaultPaymentAccountId ?? null;
    // Sem filtro nenhum em modo consolidado; em modo por conta, só passa o
    // que pertence (ou seria debitado/creditado) na conta selecionada.
    const matchesScope = (ownerAccountId: string | null) =>
      !scopedToAccount || ownerAccountId === accountId;

    // Resumo mensal centralizado no CashFlowService (fonte única de verdade):
    // em modo por conta, é o resumo da própria conta; em modo consolidado, o de
    // Movimentações em "Todas as contas" (com as reservas fora do saldo). Os
    // dois caminhos reaproveitam o retrato já lido.
    const { summary: monthSummary } = scopedToAccount
      ? await this.cashFlowService.getCashFlow(tenantId, { month, year, accountId: accountId! }, cashFlowData)
      : await this.cashFlowService.getConsolidatedCashFlow(tenantId, month, year, cashFlowData);

    // ── Saldos atuais das contas (não relativos ao mês) ─────────────────────────
    // Em modo por conta, a conta selecionada e as reservas guardadas nela — em
    // modo consolidado, todas as contas ativas.
    const balanceAccounts = scopedToAccount
      ? activeAccounts.filter((a) => a.id === accountId || (isReserve(a) && a.heldInAccountId === accountId))
      : activeAccounts;
    const accountBalances = balanceAccounts.map((a) => ({
      id: a.id,
      name: a.name,
      balance: calcAccountBalance(a, allTransactions),
      isReserve: isReserve(a),
      heldInAccountId: a.heldInAccountId ?? null,
      reserved: reservesHeldIn(activeAccounts, a.id).reduce(
        (s, r) => s + calcAccountBalance(r, allTransactions),
        0,
      ),
    }));
    const sumBalances = (reserve: boolean) =>
      accountBalances.filter((a) => a.isReserve === reserve).reduce((s, a) => s + a.balance, 0);
    const freeBalance = sumBalances(false);
    const reservedBalance = sumBalances(true);

    // ── Upcoming dues ───────────────────────────────────────────────────────────
    // Tudo que está pendente e venceu (qualquer data antes de hoje) + o que
    // vence nos próximos `upcomingDays` dias: saídas, faturas e — para o
    // "A receber" do Início — entradas. Datas comparadas como YYYY-MM-DD
    // (sem passar por Date) para não sofrer o deslocamento de fuso.
    const dayKey = (iso: string) => iso.slice(0, 10);
    const cutoffKey = dayKey(new Date(todayDate.getTime() + query.upcomingDays * 24 * 60 * 60 * 1000).toISOString());
    const isDueOrOverdue = (iso: string) => dayKey(iso) <= cutoffKey;

    const DUE_TYPE_BY_TX: Partial<Record<TransactionType, DueType>> = {
      [TransactionType.PAYMENT]: DueType.PAYMENT,
      [TransactionType.EXTRA_EXPENSE]: DueType.EXTRA_EXPENSE,
      [TransactionType.INCOME]: DueType.INCOME,
    };

    const upcomingTxDues: UpcomingDue[] = allTransactions
      .filter((t) => {
        if (t.status !== TransactionStatus.PENDING) return false;
        if (!DUE_TYPE_BY_TX[t.type]) return false;
        const owner = t.type === TransactionType.INCOME ? t.targetAccountId : t.sourceAccountId;
        if (!matchesScope(owner)) return false;
        return isDueOrOverdue(t.expectedDate);
      })
      .map((t) => ({
        type: DUE_TYPE_BY_TX[t.type] as DueType,
        id: t.id,
        description: t.description,
        dueDate: t.expectedDate,
        amount: t.amount,
        status: t.status,
        overdue: dayKey(t.expectedDate) < today,
      }));

    const upcomingInvoiceDues: UpcomingDue[] = allInvoices
      .filter((inv) => {
        if (inv.status !== InvoiceStatus.OPEN && inv.status !== InvoiceStatus.OVERDUE) return false;
        if (inv.totalAmount <= 0) return false;
        if (!matchesScope(invoicePayerAccountId(inv))) return false;
        return isDueOrOverdue(inv.dueDate);
      })
      .map((inv) => {
        const card = cardMap.get(inv.creditCardId);
        return {
          type: DueType.CREDIT_CARD_INVOICE,
          id: inv.id,
          description: `Fatura ${card?.name ?? 'cartão'} ${inv.month}/${inv.year}`,
          dueDate: inv.dueDate,
          amount: inv.totalAmount,
          status: inv.status,
          overdue: dayKey(inv.dueDate) < today,
        };
      });

    // Transferências pendentes, uma linha por par: aporte ("Guardar") e entre
    // contas comuns. Retirada de reserva não é uma obrigação e fica de fora.
    const accountById = new Map(allAccounts.map((a) => [a.id, a]));
    const pendingTransfers = allTransactions.filter(
      (t) => t.type === TransactionType.TRANSFER && t.status === TransactionStatus.PENDING && t.transferGroupId,
    );
    const incomingByGroup = new Map(
      pendingTransfers.filter((t) => t.targetAccountId).map((t) => [t.transferGroupId, t]),
    );
    const upcomingTransferDues: UpcomingDue[] = pendingTransfers.flatMap((t) => {
      const source = accountById.get(t.sourceAccountId ?? '');
      const target = accountById.get(incomingByGroup.get(t.transferGroupId)?.targetAccountId ?? '');
      if (!source || !target || isReserve(source) || !isDueOrOverdue(t.expectedDate)) return [];
      const saving = isReserve(target);
      const inScope = scopedToAccount
        ? source.id === accountId || (!saving && target.id === accountId)
        : source.active;
      if (!inScope) return [];
      return [{
        type: saving ? DueType.SAVING : DueType.TRANSFER,
        id: t.transferGroupId as string,
        description: t.description,
        dueDate: t.expectedDate,
        amount: t.amount,
        status: t.status,
        overdue: dayKey(t.expectedDate) < today,
        sourceAccountId: source.id,
        sourceAccountName: source.name,
        targetAccountName: target.name,
      }];
    });

    // Atrasados primeiro; dentro de cada grupo, por data.
    const upcomingDues = [...upcomingTxDues, ...upcomingInvoiceDues, ...upcomingTransferDues].sort(
      (x, y) => Number(y.overdue) - Number(x.overdue) || dayKey(x.dueDate).localeCompare(dayKey(y.dueDate)),
    );

    // ── Alerts ──────────────────────────────────────────────────────────────────
    const alerts: DashboardAlert[] = [];

    const overduePayments = allTransactions.filter(
      (t) =>
        t.status === TransactionStatus.PENDING &&
        (t.type === TransactionType.PAYMENT ||
          t.type === TransactionType.EXTRA_EXPENSE) &&
        matchesScope(t.sourceAccountId) &&
        dayKey(t.expectedDate) < today,
    );
    if (overduePayments.length > 0) {
      alerts.push({
        type: AlertType.OVERDUE_PAYMENT,
        message: `${overduePayments.length} pagamento(s) vencido(s) sem baixa`,
        severity: AlertSeverity.ERROR,
      });
    }

    const overdueReceivables = allTransactions.filter(
      (t) =>
        t.type === TransactionType.INCOME &&
        t.status === TransactionStatus.PENDING &&
        matchesScope(t.targetAccountId) &&
        dayKey(t.expectedDate) < today,
    );
    if (overdueReceivables.length > 0) {
      alerts.push({
        type: AlertType.OVERDUE_RECEIVABLE,
        message: `${overdueReceivables.length} recebimento(s) atrasado(s)`,
        severity: AlertSeverity.WARNING,
      });
    }

    const sevenDaysCutoff = new Date(todayDate.getTime() + 7 * 24 * 60 * 60 * 1000);
    const invoicesDueSoon = allInvoices.filter((inv) => {
      if (inv.status !== InvoiceStatus.OPEN) return false;
      if (!matchesScope(invoicePayerAccountId(inv))) return false;
      const d = new Date(inv.dueDate);
      return d <= sevenDaysCutoff;
    });
    if (invoicesDueSoon.length > 0) {
      alerts.push({
        type: AlertType.INVOICE_DUE_SOON,
        message: `${invoicesDueSoon.length} fatura(s) vencem nos próximos 7 dias`,
        severity: AlertSeverity.WARNING,
      });
    }

    // ── Monthly evolution ────────────────────────────────────────────────────────
    const monthlyEvolution: MonthlyEvolutionItem[] = [];
    for (let i = query.evolutionMonths - 1; i >= 0; i--) {
      const d = new Date(year, month - 1 - i, 1);
      const m = d.getMonth() + 1;
      const y = d.getFullYear();

      const mYM = `${y}-${String(m).padStart(2, '0')}`;

      const mIncome = allTransactions
        .filter((t) => {
          if (t.type !== TransactionType.INCOME || t.status !== TransactionStatus.RECEIVED) return false;
          if (!matchesScope(t.targetAccountId)) return false;
          return t.expectedDate.slice(0, 7) === mYM;
        })
        .reduce((s, t) => s + t.amount, 0);

      const mExpenses = allTransactions
        .filter((t) => {
          if (t.status !== TransactionStatus.PAID) return false;
          if (
            t.type !== TransactionType.PAYMENT &&
            t.type !== TransactionType.EXTRA_EXPENSE
          )
            return false;
          if (!matchesScope(t.sourceAccountId)) return false;
          return t.expectedDate.slice(0, 7) === mYM;
        })
        .reduce((s, t) => s + t.amount, 0);

      const mCreditCards = allInvoices
        .filter(
          (inv) =>
            inv.status === InvoiceStatus.PAID &&
            matchesScope(invoicePayerAccountId(inv)) &&
            inv.month === m &&
            inv.year === y,
        )
        .reduce((s, inv) => s + inv.totalAmount, 0);

      const expenses = mExpenses + mCreditCards;
      monthlyEvolution.push({ month: m, year: y, income: mIncome, expenses, net: mIncome - expenses });
    }

    // ── Category breakdown (mês selecionado) ───────────────────────────────────
    const currentYM = `${year}-${String(month).padStart(2, '0')}`;

    const incomeByCategory = new Map<string, number>();
    for (const t of allTransactions) {
      if (t.type !== TransactionType.INCOME || t.status !== TransactionStatus.RECEIVED) continue;
      if (!matchesScope(t.targetAccountId)) continue;
      if (t.expectedDate.slice(0, 7) !== currentYM) continue;
      const key = t.categoryId ?? '';
      incomeByCategory.set(key, (incomeByCategory.get(key) ?? 0) + t.amount);
    }

    const expensesByCategory = new Map<string, number>();
    for (const t of allTransactions) {
      if (t.status !== TransactionStatus.PAID) continue;
      if (
        t.type !== TransactionType.PAYMENT &&
        t.type !== TransactionType.EXTRA_EXPENSE
      )
        continue;
      if (!matchesScope(t.sourceAccountId)) continue;
      if (t.expectedDate.slice(0, 7) !== currentYM) continue;
      const key = t.categoryId ?? '';
      expensesByCategory.set(key, (expensesByCategory.get(key) ?? 0) + t.amount);
    }

    // Lançamentos de fatura de cartão são atribuídos à categoria do lançamento
    // original (expenseCategoryId), não a um bucket genérico de "cartão".
    const paidInvoiceIds = new Set(
      allInvoices
        .filter(
          (inv) =>
            inv.status === InvoiceStatus.PAID &&
            matchesScope(invoicePayerAccountId(inv)) &&
            inv.month === month &&
            inv.year === year,
        )
        .map((inv) => inv.id),
    );
    for (const inst of allInstallments) {
      if (!inst.creditCardInvoiceId || !paidInvoiceIds.has(inst.creditCardInvoiceId))
        continue;
      if (inst.status === InstallmentStatus.CANCELED) continue;
      const entry = cardEntryMap.get(inst.creditCardEntryId);
      // PAYMENT é o crédito interno do pagamento da fatura, não uma
      // despesa — excluído do breakdown (senão corrompe o total com um
      // valor negativo sem categoria de despesa real).
      if (entry?.entryType === CardEntryType.PAYMENT) continue;
      const key = entry?.expenseCategoryId ?? '';
      expensesByCategory.set(key, (expensesByCategory.get(key) ?? 0) + inst.amount);
    }

    const toBreakdownItems = (
      byCategory: Map<string, number>,
      resolveName: (key: string) => string,
    ): CategoryBreakdownItem[] => {
      const total = [...byCategory.values()].reduce((s, v) => s + v, 0);
      return [...byCategory.entries()]
        .map(([key, amount]) => ({
          categoryId: key === '' ? null : key,
          categoryName: resolveName(key),
          amount,
          percentage: total > 0 ? Math.round((amount / total) * 100) : 0,
        }))
        .sort((a, b) => b.amount - a.amount);
    };

    const categoryBreakdown = {
      income: toBreakdownItems(incomeByCategory, (key) =>
        key === '' ? 'Sem categoria' : categoryMap.get(key)?.name ?? 'Sem categoria',
      ),
      expenses: toBreakdownItems(expensesByCategory, (key) =>
        key === '' ? 'Sem categoria' : categoryMap.get(key)?.name ?? 'Sem categoria',
      ),
    };

    return {
      month,
      year,
      accounts: {
        list: accountBalances,
        totalBalance: freeBalance + reservedBalance,
        freeBalance,
        reservedBalance,
      },
      monthSummary,
      upcomingDues,
      alerts,
      monthlyEvolution,
      categoryBreakdown,
    };
  }

}
