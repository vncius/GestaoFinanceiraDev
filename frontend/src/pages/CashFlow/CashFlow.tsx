import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useMonth } from '../../contexts/MonthContext';
import { useAccount } from '../../contexts/AccountContext';
import { CashFlowService, CreateIncomePayload, CreateTransactionPayload } from '../../services/cash-flow.service';
import { CreateCardEntryPayload, CreditCardsService } from '../../services/credit-cards.service';
import { invalidateDerivedData } from '../../utils/query-invalidation';
import { CategoriesService } from '../../services/categories.service';
import { AccountsService } from '../../services/accounts.service';
import { CreateTransferPayload } from '../../services/transfers.service';
import { Account, CreditCardInvoice, FinancialTransaction, isInvoiceTaxExpense, TransferFlowItem } from '../../types';
import { ScopedDeleteModal } from '../../components/ui/ScopedDeleteModal';
import { PageLoading } from '../../components/ui/LoadingSpinner';
import { PayInvoiceAccountModal } from '../../components/ui/PayInvoiceAccountModal';
import { monthYearFromDate } from '../../utils/date';
import { ReportsService } from '../../services/reports.service';
import { Modal } from '../../components/ui/Modal';
import { StatementImportSection } from '../Backup/Backup';
import { useDialog } from '../../contexts/DialogContext';
import { useToast } from '../../contexts/ToastContext';
import { ModalKind, CashFlowTypeFilter } from './types';
import { useCashFlowMutations } from './useCashFlowMutations';
import { SummaryBar } from './components/SummaryBar';
import { MovementsList, NewMovementKind, RowBusy } from './components/MovementsList';
import {
  filterMovements,
  groupBySituation,
  groupByView,
  isNoCategory,
  matchesCategoryFocus,
  MovementItem,
  MovementKind,
  MovementTag,
  parseCategoryFocus,
  settledTotal,
  splitPaidInvoices,
  dayKey,
  localDayKey,
  toMovements,
} from './movements';
import { useViewBy } from './useViewBy';
import { PaymentDateModal } from './components/PaymentDateModal';
import { useCollapsibleSections } from './useCollapsibleSections';
import { getAdvancedDetails } from '../../hooks/useAdvancedDetails';
import { MovementFormKind, MovementModal, MovementSubmit } from '../../components/movement/MovementModal';
import { TransferModal } from './components/TransferModal';
import { CashFlowFilterBar } from './components/CashFlowFilterBar';
import { CategoryFocusBar } from './components/CategoryFocusBar';
import { ReserveBar } from './components/ReserveBar';
import { InactiveAccountBar } from './components/InactiveAccountBar';
import { ReserveBalanceModal, ReserveBalanceScreen } from '../../components/reserve/ReserveBalanceModal';
import { closedAmong, isClosedAccount, isReserveAccount } from '../../utils/accounts';
import { InvoiceTaxModal, InvoiceTaxSave } from './components/InvoiceTaxModal';
import { competenceOfIssueDate } from '../../utils/invoice-tax';

// Textos da pergunta "só este ou este e os próximos", por tipo de item.
function scopedText(
  action: 'scopedDelete' | 'scopedEdit',
  target: { kind: 'transfer'; item: TransferFlowItem } | { kind: string; item: FinancialTransaction } | null,
): { title: string; description: string } {
  const text = (title: string, description: string) => ({ title: `page.${action}.${title}`, description: `page.${action}.${description}` });
  if (target?.kind === 'transfer') {
    return text('transferTitle', target.item.status === 'PENDING' ? 'transferDescription' : 'transferDoneDescription');
  }
  const installment = target && 'totalInstallments' in target.item && target.item.totalInstallments;
  return installment ? text('installmentTitle', 'installmentDescription') : text('title', 'description');
}

export default function CashFlow() {
  const { t, i18n } = useTranslation('cashFlow');
  const { month, year } = useMonth();
  // accountId = última conta específica (padrão para criar lançamentos);
  // scopeAccountId = o que a tela mostra (null = todas as contas, U17).
  const { accountId, scopeAccountId: selectedScopeId, accounts: knownAccounts, inactiveAccounts = [] } = useAccount();
  const navigate = useNavigate();
  const qc = useQueryClient();

  // Filtro por categoria aberto pelo Início. A fatura vira as próprias compras,
  // porque o card soma cada compra na categoria dela, não a fatura inteira.
  const [searchParams, setSearchParams] = useSearchParams();
  // Uma reserva não está no seletor: o Início abre as movimentações dela por
  // aqui (?reserve=). Id que não é de uma reserva do usuário é ignorado.
  const reserve = knownAccounts.find((a) => a.id === searchParams.get('reserve') && isReserveAccount(a));
  // Conta encerrada ou desativada, aberta por Configurações (?closed=).
  const inactiveAccount = inactiveAccounts.find((a) => a.id === searchParams.get('closed'));
  const scopeAccountId = reserve?.id ?? inactiveAccount?.id ?? selectedScopeId;
  const consolidated = scopeAccountId === null;
  // Conta sugerida ao lançar um gasto nesta tela.
  const entryAccountId = reserve?.id ?? accountId;
  const closeReserve = () =>
    setSearchParams((prev) => { prev.delete('reserve'); prev.delete('closed'); return prev; }, { replace: true });
  const categoriesParam = searchParams.get('categories');
  const categoryFocus = useMemo(() => parseCategoryFocus(categoriesParam), [categoriesParam]);
  const focused = categoryFocus !== null;

  const { confirm, alert } = useDialog();
  const { showError } = useToast();

  const { data, isLoading } = useQuery({
    queryKey: ['cashFlow', scopeAccountId ?? 'ALL', month, year],
    queryFn: () => CashFlowService.get(month, year, scopeAccountId),
    enabled: !!accountId,
  });

  // "Ver por": "Conta" só existe com todas as contas na tela.
  const [storedView, setViewBy] = useViewBy();
  const viewBy = storedView === 'account' && !consolidated ? 'date' : storedView;

  const cardItemsQuery = useQuery({
    queryKey: ['cardItems', scopeAccountId ?? 'ALL', month, year],
    queryFn: () => CreditCardsService.getMonthItems(month, year, scopeAccountId),
    enabled: focused || viewBy === 'category',
  });
  const cardItems = cardItemsQuery.data;

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: CategoriesService.findAll,
    staleTime: Infinity,
  });

  const { data: cards = [] } = useQuery({
    queryKey: ['creditCards'],
    queryFn: () => CreditCardsService.findAll(),
    staleTime: 60_000,
  });

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: AccountsService.findAll,
    staleTime: Infinity,
  });

  // Compra no cartão pelo formulário único (U18).
  const createCardEntry = useMutation({
    mutationFn: ({ cardId, payload }: { cardId: string; payload: CreateCardEntryPayload }) =>
      CreditCardsService.createEntry(cardId, payload),
    onSuccess: () => { invalidateDerivedData(qc); closeModal(); },
  });

  const cardNames = useMemo(() => new Map(cards.map((c) => [c.id, c.name])), [cards]);
  const cardPayers = useMemo(() => new Map(cards.map((c) => [c.id, c.defaultPaymentAccountId])), [cards]);
  const categoryNames = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  // Com as inativas: o histórico e a edição de um item antigo ainda as citam.
  const allAccounts = useMemo<Account[]>(() => [...accounts, ...inactiveAccounts], [accounts, inactiveAccounts]);
  const accountNames = useMemo(() => new Map(allAccounts.map((a) => [a.id, a.name])), [allAccounts]);

  // ── Summary bar state ────────────────────────────────────────────────────────
  // Vive no componente da página (que não desmonta ao trocar de mês) para que
  // o estado expandido/recolhido sobreviva à troca de referência.
  const [summaryExpanded, setSummaryExpanded] = useState(getAdvancedDetails);

  // Cards recolhíveis: vazios iniciam recolhidos; preferência persistida por tenant.
  const sections = useCollapsibleSections();

  // ── Filter state ─────────────────────────────────────────────────────────────
  const [typeFilter, setTypeFilter] = useState<CashFlowTypeFilter>(() => {
    const type = searchParams.get('type');
    return type === 'INCOME' || type === 'EXPENSE' ? type : 'ALL';
  });
  const clearCategoryFocus = () => {
    setSearchParams({}, { replace: true });
    setTypeFilter('ALL');
  };
  // Com filtro, o que foi pago é o principal da tela: Já aconteceu abre sempre,
  // sem mexer na preferência guardada do grupo.
  const [focusDoneCollapsed, setFocusDoneCollapsed] = useState(false);
  const [excludedCategoryIds, setExcludedCategoryIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState<Set<MovementTag>>(new Set());
  const toggleTag = (tag: MovementTag) =>
    setTagFilter((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  const toggleCategoryFilter = (id: string) =>
    setExcludedCategoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // ── Modal state ─────────────────────────────────────────────────────────────
  const [modal, setModal] = useState<ModalKind | null>(null);
  const closeModal = () => setModal(null);
  const [invoicePayTarget, setInvoicePayTarget] = useState<CreditCardInvoice | null>(null);
  const [fixedDeleteTarget, setFixedDeleteTarget] = useState<
    | { kind: 'income' | 'payment' | 'extra-expense'; item: FinancialTransaction }
    | { kind: 'transfer'; item: TransferFlowItem }
    | null
  >(null);
  const [fixedEditTarget, setFixedEditTarget] = useState<
    | { kind: 'income'; item: FinancialTransaction; payload: CreateIncomePayload; paidOn?: string }
    | { kind: 'payment' | 'extra-expense'; item: FinancialTransaction; payload: CreateTransactionPayload; paidOn?: string }
    | { kind: 'transfer'; item: TransferFlowItem; payload: CreateTransferPayload; paidOn?: string }
    | null
  >(null);
  // Fatura já paga aberta para corrigir o dia do pagamento.
  const [invoiceDateTarget, setInvoiceDateTarget] = useState<CreditCardInvoice | null>(null);
  // Despesa "Imposto a pagar" aberta no modal próprio (I8).
  const [taxTarget, setTaxTarget] = useState<FinancialTransaction | null>(null);
  // Atualizar saldo e histórico de uma reserva.
  const [balanceTarget, setBalanceTarget] = useState<{ account: Account; screen: ReserveBalanceScreen } | null>(null);
  const [clearingAll, setClearingAll] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [showClearAllScope, setShowClearAllScope] = useState(false);

  const {
    createIncome,
    updateIncome,
    receiveItem,
    revertIncome,
    deleteIncome,
    createPayment,
    updatePayment,
    payPayment,
    payInvoiceTax,
    revertPayment,
    deletePayment,
    createExtra,
    updateExtra,
    payExtra,
    revertExtra,
    deleteExtra,
    payInvoice,
    revertInvoice,
    createTransfer,
    updateTransfer,
    settleTransfer,
    revertTransfer,
    deleteTransfer,
    setPaymentDate,
  } = useCashFlowMutations({
    accountId: accountId as string,
    month,
    year,
    closeModal,
    clearFixedDeleteTarget: () => setFixedDeleteTarget(null),
    clearInvoicePayTarget: () => setInvoicePayTarget(null),
  });

  // ── Handlers ─────────────────────────────────────────────────────────────────

  const EFFECTED_CONFIRM = t('page.confirmEdit');
  const EFFECTED_DELETE_CONFIRM = t('page.confirmDeleteEffected');

  async function saveMovement(data: MovementSubmit) {
    const editing = modal && modal.type !== 'transfer' ? modal.item : undefined;

    if (data.kind === 'card') {
      try {
        await createCardEntry.mutateAsync({ cardId: data.cardId, payload: data.payload });
      } catch {
        /* já notificado */
      }
      return;
    }

    if (editing) {
      const settled = editing.status === 'PAID' || editing.status === 'RECEIVED';
      if (settled && !(await confirm(EFFECTED_CONFIRM))) return;
      const { paidOn } = data;
      if (editing.recurrence === 'FIXED') {
        closeModal();
        if (data.kind === 'income') setFixedEditTarget({ kind: 'income', item: editing, payload: data.payload, paidOn });
        else setFixedEditTarget({ kind: data.kind === 'extra' ? 'extra-expense' : 'payment', item: editing, payload: data.payload, paidOn });
        return;
      }
      if (paidOn) setPaymentDate.mutate({ target: { kind: data.kind, id: editing.id }, actualDate: paidOn });
      if (data.kind === 'income') updateIncome.mutate({ id: editing.id, data: data.payload });
      else if (data.kind === 'payment') updatePayment.mutate({ id: editing.id, data: data.payload });
      else updateExtra.mutate({ id: editing.id, data: data.payload });
      return;
    }

    // Criação + "Já paguei/recebi": cria e em seguida efetiva. Erros já viram
    // toast pelo MutationCache global; aqui só não deixamos a promise solta.
    try {
      if (data.kind === 'income') {
        const tx = await createIncome.mutateAsync(data.payload);
        if (data.settleNow) receiveItem.mutate({ id: tx.id, actualDate: data.paidOn });
      } else if (data.kind === 'payment') {
        const tx = await createPayment.mutateAsync(data.payload);
        if (data.settleNow) payPayment.mutate({ id: tx.id, actualDate: data.paidOn });
      } else {
        const tx = await createExtra.mutateAsync(data.payload);
        if (data.settleNow) payExtra.mutate({ id: tx.id, actualDate: data.paidOn });
      }
    } catch {
      /* já notificado */
    }
  }

  function settleFromModal(kind: MovementFormKind, tx: FinancialTransaction, actualDate?: string) {
    const vars = { id: tx.id, actualDate };
    if (kind === 'income') receiveItem.mutate(vars);
    else if (kind === 'payment') payPayment.mutate(vars);
    else payExtra.mutate(vars);
  }

  function deleteFromModal(kind: MovementFormKind, tx: FinancialTransaction) {
    if (kind === 'income') handleDeleteIncome(tx);
    else handleDeleteTransaction(kind === 'extra' ? 'extra-expense' : 'payment', tx);
  }

  // O dia informado vai depois da edição: ela não pode sobrepô-lo.
  async function saveTransferEdit(
    item: TransferFlowItem,
    payload: CreateTransferPayload,
    paidOn?: string,
    scope?: 'CURRENT' | 'CURRENT_AND_FUTURE',
  ) {
    const { transferGroupId } = item;
    try {
      await updateTransfer.mutateAsync({ transferGroupId, data: payload, scope });
    } catch {
      return; /* já notificado */
    }
    // Data empurrada para o futuro devolve a transferência a pendente.
    const movedAhead = dayKey(payload.date) !== dayKey(item.expectedDate) && dayKey(payload.date) > localDayKey();
    if (paidOn && !movedAhead) setPaymentDate.mutate({ target: { kind: 'transfer', transferGroupId }, actualDate: paidOn });
  }

  function runScopedEdit(scope: 'CURRENT' | 'CURRENT_AND_FUTURE') {
    if (!fixedEditTarget) return;
    if (fixedEditTarget.kind === 'transfer') {
      // "Só este" e "este e os próximos" dizem respeito aos valores; o dia em
      // que foi feita é só deste mês.
      void saveTransferEdit(fixedEditTarget.item, fixedEditTarget.payload, fixedEditTarget.paidOn, scope);
      setFixedEditTarget(null);
      return;
    }
    if (fixedEditTarget.paidOn) {
      const kind = fixedEditTarget.kind === 'extra-expense' ? 'extra' : fixedEditTarget.kind;
      setPaymentDate.mutate({ target: { kind, id: fixedEditTarget.item.id }, actualDate: fixedEditTarget.paidOn });
    }
    const { month: m, year: y } = monthYearFromDate(fixedEditTarget.item.expectedDate);
    if (fixedEditTarget.kind === 'income') {
      updateIncome.mutate({ id: fixedEditTarget.item.id, data: fixedEditTarget.payload, scope, month: m, year: y });
    } else if (fixedEditTarget.kind === 'payment') {
      updatePayment.mutate({ id: fixedEditTarget.item.id, data: fixedEditTarget.payload, scope, month: m, year: y });
    } else {
      updateExtra.mutate({ id: fixedEditTarget.item.id, data: fixedEditTarget.payload, scope, month: m, year: y });
    }
    setFixedEditTarget(null);
  }

  function handleOpenInvoice(inv: CreditCardInvoice) {
    navigate('/credit-cards', { state: { cardId: inv.creditCardId } });
  }

  async function saveTransfer(payload: CreateTransferPayload, paidOn?: string) {
    if (modal?.type !== 'transfer') return;
    // A pergunta do escopo já explica o que acontece com um mês feito.
    if (modal.item?.recurrence === 'FIXED') {
      setFixedEditTarget({ kind: 'transfer', item: modal.item, payload, paidOn });
      closeModal();
      return;
    }
    const isSettled = modal.item?.status === 'PAID' || modal.item?.status === 'RECEIVED';
    if (isSettled && !(await confirm(EFFECTED_CONFIRM))) return;
    if (modal.item) {
      await saveTransferEdit(modal.item, payload, paidOn);
    } else {
      createTransfer.mutate(payload);
    }
  }

  // Excluir uma transferência já efetivada primeiro a reverte, para que o
  // valor volte às duas contas (origem e destino) antes de o par ser
  // cancelado — mesmo protocolo das entradas e pagamentos efetivados.
  async function handleDeleteTransfer(item: TransferFlowItem) {
    if (item.recurrence === 'FIXED') { setFixedDeleteTarget({ kind: 'transfer', item }); return; }
    const isSettled = item.status === 'PAID' || item.status === 'RECEIVED';
    if (!(await confirm(isSettled ? EFFECTED_DELETE_CONFIRM : t('page.confirmDelete')))) return;
    if (isSettled) await revertTransfer.mutateAsync(item.transferGroupId);
    deleteTransfer.mutate({ transferGroupId: item.transferGroupId });
  }

  // NF com o imposto do mês pago fica travada (decisão 4); a despesa de imposto
  // nunca é excluída à mão (A3). Avisa em vez de tentar e cair no erro do backend.
  async function blockedByInvoiceTax(item: FinancialTransaction): Promise<boolean> {
    if (isInvoiceTaxExpense(item)) { await alert(t('invoiceTax.cannotDelete')); return true; }
    if (item.invoiceTaxPaid && item.issueDate) {
      await alert(t('invoiceTax.invoiceLocked', { month: competenceOfIssueDate(item.issueDate) }));
      return true;
    }
    return false;
  }

  async function handleDeleteIncome(item: FinancialTransaction) {
    if (await blockedByInvoiceTax(item)) return;
    if (item.recurrence === 'FIXED') { setFixedDeleteTarget({ kind: 'income', item }); return; }
    const isReceived = item.status === 'RECEIVED';
    if (!(await confirm(isReceived ? EFFECTED_DELETE_CONFIRM : t('page.confirmDelete')))) return;
    if (isReceived) await revertIncome.mutateAsync(item.id);
    deleteIncome.mutate({ id: item.id });
  }

  async function handleDeleteTransaction(kind: 'payment' | 'extra-expense', item: FinancialTransaction) {
    if (await blockedByInvoiceTax(item)) return;
    if (item.recurrence === 'FIXED') { setFixedDeleteTarget({ kind, item }); return; }
    const isPaid = item.status === 'PAID';
    if (!(await confirm(isPaid ? EFFECTED_DELETE_CONFIRM : t('page.confirmDelete')))) return;
    if (isPaid) await (kind === 'payment' ? revertPayment : revertExtra).mutateAsync(item.id);
    (kind === 'payment' ? deletePayment : deleteExtra).mutate({ id: item.id });
  }

  async function runScopedDelete(scope: 'CURRENT' | 'CURRENT_AND_FUTURE') {
    if (!fixedDeleteTarget) return;
    if (fixedDeleteTarget.kind === 'transfer') {
      const { transferGroupId, status } = fixedDeleteTarget.item;
      // "Este e os próximos" num mês já feito encerra a série e o deixa como está.
      if (scope === 'CURRENT' && status !== 'PENDING') await revertTransfer.mutateAsync(transferGroupId);
      deleteTransfer.mutate({ transferGroupId, scope });
      return;
    }
    const { month: m, year: y } = monthYearFromDate(fixedDeleteTarget.item.expectedDate);
    if (fixedDeleteTarget.kind === 'income') {
      if (fixedDeleteTarget.item.status === 'RECEIVED') await revertIncome.mutateAsync(fixedDeleteTarget.item.id);
      deleteIncome.mutate({ id: fixedDeleteTarget.item.id, scope, month: m, year: y });
    } else if (fixedDeleteTarget.kind === 'payment') {
      if (fixedDeleteTarget.item.status === 'PAID') await revertPayment.mutateAsync(fixedDeleteTarget.item.id);
      deletePayment.mutate({ id: fixedDeleteTarget.item.id, scope, month: m, year: y });
    } else {
      if (fixedDeleteTarget.item.status === 'PAID') await revertExtra.mutateAsync(fixedDeleteTarget.item.id);
      deleteExtra.mutate({ id: fixedDeleteTarget.item.id, scope, month: m, year: y });
    }
  }

  const showIncome = typeFilter === 'ALL' || typeFilter === 'INCOME';
  const showExpense = typeFilter === 'ALL' || typeFilter === 'EXPENSE';

  const passesCategoryFilters = useMemo(
    () => (item: { categoryId: string | null }) =>
      (!categoryFocus || matchesCategoryFocus(item.categoryId, categoryFocus)) &&
      (!item.categoryId || !excludedCategoryIds.has(item.categoryId)),
    [categoryFocus, excludedCategoryIds],
  );

  const filteredEntries = useMemo(
    () => (showIncome && data ? data.entries.filter(passesCategoryFilters) : []),
    [showIncome, data, passesCategoryFilters],
  );
  const filteredPayments = useMemo(
    () => (showExpense && data ? data.payments.filter(passesCategoryFilters) : []),
    [showExpense, data, passesCategoryFilters],
  );
  const filteredExtraExpenses = useMemo(
    () => (showExpense && data ? data.extraExpenses.filter(passesCategoryFilters) : []),
    [showExpense, data, passesCategoryFilters],
  );
  const filteredCreditCards = useMemo(
    () => (showExpense && data && !focused ? data.creditCards : []),
    [showExpense, data, focused],
  );
  // Por categoria, a fatura paga dá lugar às compras (com filtro do Início as
  // faturas já não aparecem, só as compras).
  const byCategory = viewBy === 'category' && !focused && showExpense;
  const expanded = useMemo(
    () => (byCategory && data && cardItems ? splitPaidInvoices(data.creditCards, cardItems) : null),
    [byCategory, data, cardItems],
  );
  const filteredCardItems = useMemo(
    () => (showExpense && (focused || expanded) ? (expanded?.purchases ?? cardItems ?? []).filter(passesCategoryFilters) : []),
    [showExpense, focused, expanded, cardItems, passesCategoryFilters],
  );

  if (!accountId || isLoading || !data) return <PageLoading />;

  const { summary } = data;

  // ── Limpar referência (entradas, pagamentos, gastos extras e transferências) ─
  // Cartões de crédito têm seu próprio botão de limpeza (fatura), por isso
  // ficam de fora aqui.
  // A despesa de imposto e as NFs com imposto pago ficam (I8): a despesa some
  // sozinha quando as NFs saem, e a NF travada exige desmarcar o imposto antes.
  const allEntries = data.entries.filter((i) => !i.invoiceTaxPaid);
  const allPayments = data.payments.filter((i) => !isInvoiceTaxExpense(i));
  const allExtraExpenses = data.extraExpenses;
  // Transferência com conta encerrada não pode ser desfeita: fica.
  const allTransfers = data.transfers.filter((i) => !closedAmong(inactiveAccounts, i.accountId, i.counterpartAccountId));
  const skippedByClosed = data.transfers.length - allTransfers.length;
  const skippedByInvoiceTax = data.entries.length - allEntries.length + data.payments.length - allPayments.length;
  const clearAllCount =
    allEntries.length + allPayments.length + allExtraExpenses.length + allTransfers.length;
  const hasFixedToClear =
    allEntries.some((i) => i.recurrence === 'FIXED') ||
    allPayments.some((i) => i.recurrence === 'FIXED') ||
    allExtraExpenses.some((i) => i.recurrence === 'FIXED') ||
    allTransfers.some((i) => i.recurrence === 'FIXED');

  async function runClearAll(scope?: 'CURRENT' | 'CURRENT_AND_FUTURE') {
    setClearingAll(true);
    try {
      for (const item of allEntries) {
        if (item.status === 'RECEIVED') await revertIncome.mutateAsync(item.id);
        await deleteIncome.mutateAsync(
          item.recurrence === 'FIXED' ? { id: item.id, scope, month, year } : { id: item.id },
        );
      }
      for (const item of allPayments) {
        if (item.status === 'PAID') await revertPayment.mutateAsync(item.id);
        await deletePayment.mutateAsync(
          item.recurrence === 'FIXED' ? { id: item.id, scope, month, year } : { id: item.id },
        );
      }
      for (const item of allExtraExpenses) {
        if (item.status === 'PAID') await revertExtra.mutateAsync(item.id);
        await deleteExtra.mutateAsync(
          item.recurrence === 'FIXED' ? { id: item.id, scope, month, year } : { id: item.id },
        );
      }
      // A perna excluída aqui leva junto a da outra conta, porque o cancelamento
      // é por transferGroupId.
      for (const item of allTransfers) {
        if (item.status === 'PAID' || item.status === 'RECEIVED') {
          await revertTransfer.mutateAsync(item.transferGroupId);
        }
        await deleteTransfer.mutateAsync({
          transferGroupId: item.transferGroupId,
          scope: item.recurrence === 'FIXED' ? scope : undefined,
        });
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : t('page.clearAllError'));
    } finally {
      setClearingAll(false);
      setShowClearAllScope(false);
    }
  }

  // Relatório do extrato (plano do relatório, R5): conta e mês da tela; os
  // filtros da lista não entram (decisão 3).
  const reportScope = { month, year, accountId: scopeAccountId ?? undefined };

  async function handleExportExcel() {
    setExporting(true);
    try {
      await ReportsService.downloadXlsx(reportScope, i18n.language.slice(0, 2));
    } catch (err) {
      showError(err instanceof Error ? err.message : t('page.exportError'));
    } finally {
      setExporting(false);
    }
  }

  async function handleClearAll() {
    if (clearAllCount === 0) return;
    try {
      const message = t('page.confirmClearAll', { count: clearAllCount });
      const skipped = skippedByInvoiceTax > 0 ? `

${t('invoiceTax.clearAllSkipped', { count: skippedByInvoiceTax })}` : '';
      const kept = skippedByClosed > 0 ? `

${t('closedAccount.clearAllSkipped', { count: skippedByClosed })}` : '';
      if (!(await confirm(message + skipped + kept))) return;
    } catch (err) {
      showError(err instanceof Error ? err.message : t('page.clearAllError'));
      return;
    }
    if (hasFixedToClear) setShowClearAllScope(true);
    else await runClearAll();
  }

  const movementModalKind: MovementFormKind =
    modal?.type === 'income' ? 'income' : modal?.type === 'extra-expense' ? 'extra' : 'payment';
  const movementModalItem =
    modal && modal.type !== 'transfer' && modal.item ? { kind: movementModalKind, tx: modal.item } : undefined;

  const movementSaving =
    createCardEntry.isPending ||
    createIncome.isPending || updateIncome.isPending ||
    createPayment.isPending || updatePayment.isPending ||
    createExtra.isPending || updateExtra.isPending;

  // ── Per-row pending ids (evita clique duplo em ações de linha) ──────────────
  const entriesPendingToggleId =
    (receiveItem.isPending && receiveItem.variables?.id) ||
    (revertIncome.isPending && (revertIncome.variables as string)) ||
    null;
  const entriesPendingDeleteId =
    (deleteIncome.isPending && (deleteIncome.variables?.id as string)) ||
    (revertIncome.isPending && (revertIncome.variables as string)) ||
    null;

  const paymentsPendingToggleId =
    (payPayment.isPending && payPayment.variables?.id) ||
    (payInvoiceTax.isPending && (payInvoiceTax.variables?.id as string)) ||
    (revertPayment.isPending && (revertPayment.variables as string)) ||
    null;
  const paymentsPendingDeleteId =
    (deletePayment.isPending && (deletePayment.variables?.id as string)) ||
    (revertPayment.isPending && (revertPayment.variables as string)) ||
    null;

  const extrasPendingToggleId =
    (payExtra.isPending && payExtra.variables?.id) ||
    (revertExtra.isPending && (revertExtra.variables as string)) ||
    null;
  const extrasPendingDeleteId =
    (deleteExtra.isPending && (deleteExtra.variables?.id as string)) ||
    (revertExtra.isPending && (revertExtra.variables as string)) ||
    null;

  const invoicesPendingRevertId =
    (revertInvoice.isPending && (revertInvoice.variables?.invoiceId as string)) || null;

  const transferSaving = createTransfer.isPending || updateTransfer.isPending;
  // Efetivar e reverter dividem a mesma caixa de pago — qualquer uma das duas
  // mutations em voo trava a linha correspondente.
  const transfersPendingToggleId =
    (settleTransfer.isPending && settleTransfer.variables?.transferGroupId) ||
    (revertTransfer.isPending && (revertTransfer.variables as string)) ||
    null;
  const transfersPendingDeleteId = (deleteTransfer.isPending && (deleteTransfer.variables?.transferGroupId as string)) || null;

  // ── Lista única (U10a) ───────────────────────────────────────────────────────
  // Transferências e atualizações de saldo só aparecem em "Todos": não são
  // entrada nem saída (D2/D8).
  const movementGroups = groupBySituation(
    filterMovements(toMovements({
      entries: filteredEntries,
      payments: filteredPayments,
      extraExpenses: filteredExtraExpenses,
      transfers: typeFilter === 'ALL' && !focused ? data.transfers : [],
      adjustments: typeFilter === 'ALL' && !focused ? data.adjustments : [],
      adjustmentTitle: t('movements.balanceUpdated'),
      creditCards: expanded ? expanded.unpaid : filteredCreditCards,
      cardItems: filteredCardItems,
      differences: expanded?.differences,
      cardInvoices: data.creditCards,
      cardNames,
      cardFallbackName: t('creditCardsGrid.cardFallbackName'),
      reserveMoveTitle: (move, name) => t(`movements.reserveMove.${move}`, { name }),
      cardPayers,
    }), { search, tags: tagFilter, categoryNames }),
  );
  const isFiltering = search.trim() !== '' || tagFilter.size > 0 || focused;
  // Sem as compras, os subtotais por categoria mentiriam: espera por elas.
  const awaitingPurchases =
    byCategory && !cardItems && data.creditCards.some((inv) => inv.status === 'PAID');
  const doneStatus = !awaitingPurchases ? undefined : cardItemsQuery.isError ? 'error' : 'loading';
  const pendingGroups = viewBy === 'date' ? undefined : groupByView(movementGroups.pending, viewBy, categoryNames);
  const doneGroups = viewBy === 'date' ? undefined : groupByView(movementGroups.done, viewBy, categoryNames);
  const focusNames = categoryFocus
    ? [...categoryFocus].map((id) =>
        isNoCategory(id) ? t('movements.focus.noCategory') : categoryNames.get(id) ?? t('movements.focus.noCategory'),
      )
    : [];

  const PENDING_IDS: Record<MovementKind, { toggle: string | null; del: string | null }> = {
    income: { toggle: entriesPendingToggleId, del: entriesPendingDeleteId },
    payment: { toggle: paymentsPendingToggleId, del: paymentsPendingDeleteId },
    extra: { toggle: extrasPendingToggleId, del: extrasPendingDeleteId },
    transfer: { toggle: transfersPendingToggleId, del: transfersPendingDeleteId },
    adjustment: { toggle: null, del: null },
    invoice: { toggle: invoicesPendingRevertId, del: null },
    cardItem: { toggle: null, del: null },
  };
  const rowBusy = (item: MovementItem): RowBusy => {
    const ids = PENDING_IDS[item.kind];
    if (ids.toggle === item.actionId) return 'toggle';
    if (ids.del === item.actionId) return 'delete';
    return null;
  };

  // Desfazer ou excluir um item de conta encerrada: explica antes de tentar (o
  // servidor recusa de qualquer forma).
  function blockedByClosed({ source }: MovementItem): boolean {
    const ids =
      source.kind === 'transfer' ? [source.item.accountId, source.item.counterpartAccountId]
      : source.kind === 'adjustment' ? [source.item.accountId]
      : source.kind === 'invoice' ? [source.item.paymentAccountId]
      : source.kind === 'cardItem' ? []
      : [source.item.sourceAccountId, source.item.targetAccountId];
    const closed = closedAmong(inactiveAccounts, ...ids);
    if (closed) void alert(t('account.closed', { ns: 'errors', account: closed.name }));
    return !!closed;
  }

  // Corrigir só vale em reserva ativa; nas demais contas, o histórico diz o que dá para fazer.
  function openBalance(accountId: string, screen: ReserveBalanceScreen) {
    const account = [...knownAccounts, ...inactiveAccounts].find((a) => a.id === accountId);
    if (!account) return;
    const editable = account.active && isReserveAccount(account);
    setBalanceTarget({ account, screen: screen.type === 'edit' && !editable ? { type: 'history' } : screen });
  }

  function handleToggle(item: MovementItem) {
    const { source, settled } = item;
    if (blockedByClosed(item)) return undefined;
    switch (source.kind) {
      case 'income': return settled ? revertIncome.mutate(source.item.id) : receiveItem.mutate({ id: source.item.id });
      case 'payment':
        if (settled) return revertPayment.mutate(source.item.id);
        // Imposto: abre o modal para informar o valor real do DAS.
        return isInvoiceTaxExpense(source.item) ? setTaxTarget(source.item) : payPayment.mutate({ id: source.item.id });
      case 'extra': return settled ? revertExtra.mutate(source.item.id) : payExtra.mutate({ id: source.item.id });
      case 'transfer':
        return settled
          ? revertTransfer.mutate(source.item.transferGroupId)
          : settleTransfer.mutate({ transferGroupId: source.item.transferGroupId });
      case 'invoice':
        return settled
          ? revertInvoice.mutate({ cardId: source.item.creditCardId, invoiceId: source.item.id })
          : setInvoicePayTarget(source.item);
      case 'adjustment':
      case 'cardItem':
        return undefined;
    }
  }

  function handleEdit({ source, isDifference }: MovementItem) {
    switch (source.kind) {
      case 'income': return setModal({ type: 'income', mode: 'edit', item: source.item });
      case 'payment':
        if (isInvoiceTaxExpense(source.item)) return setTaxTarget(source.item);
        return setModal({ type: 'payment', mode: 'edit', item: source.item });
      case 'extra': return setModal({ type: 'extra-expense', mode: 'edit', item: source.item });
      case 'transfer': return setModal({ type: 'transfer', mode: 'edit', item: source.item });
      case 'adjustment': return openBalance(source.item.accountId, { type: 'edit', updateId: source.item.id });
      case 'invoice':
        // Paga: corrigir o dia do pagamento (de lá também se abre a fatura).
        return source.item.status === 'PAID' && !isDifference
          ? setInvoiceDateTarget(source.item)
          : handleOpenInvoice(source.item);
      case 'cardItem': return navigate('/credit-cards', { state: { cardId: source.item.creditCardId } });
    }
  }

  function handleDelete(item: MovementItem) {
    const { source } = item;
    if (blockedByClosed(item)) return undefined;
    switch (source.kind) {
      case 'income': return handleDeleteIncome(source.item);
      case 'payment': return handleDeleteTransaction('payment', source.item);
      case 'extra': return handleDeleteTransaction('extra-expense', source.item);
      case 'transfer': return handleDeleteTransfer(source.item);
      case 'adjustment': return openBalance(source.item.accountId, { type: 'delete', updateId: source.item.id });
      case 'invoice':
      case 'cardItem':
        return undefined;
    }
  }

  async function saveInvoiceTax(save: InvoiceTaxSave, paidOn?: string) {
    if (!taxTarget) return;
    if (taxTarget.status === 'PAID' && !(await confirm(EFFECTED_CONFIRM))) return;
    try {
      await updatePayment.mutateAsync({ id: taxTarget.id, data: save });
      if (paidOn) await setPaymentDate.mutateAsync({ target: { kind: 'payment', id: taxTarget.id }, actualDate: paidOn });
      setTaxTarget(null);
    } catch {
      /* já notificado */
    }
  }

  async function correctTaxDate(actualDate: string) {
    if (!taxTarget) return;
    try {
      await setPaymentDate.mutateAsync({ target: { kind: 'payment', id: taxTarget.id }, actualDate });
      setTaxTarget(null);
    } catch {
      /* já notificado */
    }
  }

  async function payTaxTarget(amountPaid: number, actualDate?: string) {
    if (!taxTarget) return;
    try {
      await payInvoiceTax.mutateAsync({ id: taxTarget.id, amountPaid, actualDate });
      setTaxTarget(null);
    } catch {
      /* já notificado */
    }
  }

  async function revertTaxTarget() {
    if (!taxTarget) return;
    try {
      await revertPayment.mutateAsync(taxTarget.id);
      setTaxTarget(null);
    } catch {
      /* já notificado */
    }
  }

  function handleNew(kind: NewMovementKind) {
    const type = kind === 'extra' ? 'extra-expense' : kind;
    setModal({ type, mode: 'create' } as ModalKind);
  }

  return (
    <div>
      <div className="space-y-4">
        {reserve && (
          <ReserveBar
            name={reserve.name}
            heldIn={reserve.heldInAccountId ? accountNames.get(reserve.heldInAccountId) ?? null : null}
            onClose={closeReserve}
            onUpdateBalance={() => setBalanceTarget({ account: reserve, screen: { type: 'new' } })}
            onHistory={() => setBalanceTarget({ account: reserve, screen: { type: 'history' } })}
          />
        )}

        {!reserve && inactiveAccount && (
          <InactiveAccountBar
            account={inactiveAccount}
            onClose={closeReserve}
            onHistory={() => setBalanceTarget({ account: inactiveAccount, screen: { type: 'history' } })}
          />
        )}

        {/* Resumo do mês (U9): no topo, antes das listas */}
        <SummaryBar
          summary={summary}
          month={month}
          year={year}
          expanded={summaryExpanded}
          onToggleExpanded={() => setSummaryExpanded((e) => !e)}
          free={
            !isReserveAccount(reserve ?? inactiveAccount ?? {}) &&
            [...knownAccounts, ...inactiveAccounts.filter(isClosedAccount)].some(isReserveAccount)
          }
        />

        {/* Filtros */}
        <CashFlowFilterBar
          typeFilter={typeFilter}
          onTypeChange={setTypeFilter}
          categories={categories}
          excludedCategoryIds={excludedCategoryIds}
          onToggleCategory={toggleCategoryFilter}
          onSelectAllCategories={() => setExcludedCategoryIds(new Set())}
          onClearCategories={() => setExcludedCategoryIds(new Set(categories.map((c) => c.id)))}
          onClearAll={handleClearAll}
          onImportStatement={() => setImportOpen(true)}
          onExportExcel={handleExportExcel}
          onExportPdf={() => navigate(`/report?month=${month}&year=${year}${scopeAccountId ? `&accountId=${scopeAccountId}` : ''}`)}
          exporting={exporting}
          clearingAll={clearingAll}
          // Limpar o mês de todas as contas de uma vez é arriscado demais.
          clearAllDisabled={clearAllCount === 0 || consolidated || !!inactiveAccount}
          search={search}
          onSearchChange={setSearch}
          tags={tagFilter}
          onToggleTag={toggleTag}
          onClearTags={() => setTagFilter(new Set())}
          viewBy={viewBy}
          onViewByChange={setViewBy}
          showAccountView={consolidated}
        />

        {focused && (
          <CategoryFocusBar names={focusNames} total={settledTotal(movementGroups)} onClear={clearCategoryFocus} />
        )}

        {/* Lista única (U10a): entradas, saídas, transferências e faturas
            agrupadas em Falta fazer e Já aconteceu */}
        <MovementsList
          groups={movementGroups}
          categoryNames={categoryNames}
          rowBusy={rowBusy}
          locked={clearingAll}
          doneExpanded={focused ? !focusDoneCollapsed : sections.isExpanded('happened', movementGroups.done.length > 0, true)}
          onToggleDone={() =>
            focused ? setFocusDoneCollapsed((c) => !c) : sections.toggle('happened', movementGroups.done.length > 0, true)
          }
          year={year}
          canTransfer={accounts.length > 1}
          canReceive={!reserve}
          onNew={inactiveAccount && !reserve ? undefined : handleNew}
          onToggle={handleToggle}
          onEdit={handleEdit}
          onDelete={handleDelete}
          emptyMessage={isFiltering ? t('movements.noResults') : undefined}
          accountNames={consolidated ? accountNames : undefined}
          pendingGroups={pendingGroups}
          doneGroups={doneGroups}
          doneStatus={doneStatus}
        />
      </div>


      {/* Importar extrato (menu "⋯") — mesma seção de Configurações → Seus dados */}
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title={t('filterBar.importStatement')} size="xl">
        <StatementImportSection embedded defaultAccountId={accountId} onImported={() => setImportOpen(false)} />
      </Modal>

      {/* Formulário único de entrada/saída (U12) */}
      <MovementModal
        open={!!modal && modal.type !== 'transfer'}
        onClose={closeModal}
        item={movementModalItem}
        initialKind={movementModalKind}
        categories={categories}
        accounts={allAccounts}
        defaultAccountId={entryAccountId}
        month={month}
        year={year}
        saving={movementSaving}
        onSubmit={saveMovement}
        onSettle={settleFromModal}
        onPaymentDate={(kind, tx, actualDate) => setPaymentDate.mutate({ target: { kind, id: tx.id }, actualDate })}
        onDelete={deleteFromModal}
        onTransfer={() => setModal({ type: 'transfer', mode: 'create' })}
        accountProminent={consolidated || !!reserve}
        cards={cards}
      />

      {/* Despesa "Imposto a pagar" (I8) */}
      <InvoiceTaxModal
        open={!!taxTarget}
        onClose={() => setTaxTarget(null)}
        expense={taxTarget}
        accounts={allAccounts}
        saving={updatePayment.isPending}
        paying={payInvoiceTax.isPending || revertPayment.isPending}
        onSave={saveInvoiceTax}
        onPay={payTaxTarget}
        onPaymentDate={correctTaxDate}
        onRevert={revertTaxTarget}
      />

      {balanceTarget && (
        <ReserveBalanceModal
          account={balanceTarget.account}
          initial={balanceTarget.screen}
          onClose={() => setBalanceTarget(null)}
        />
      )}

      {/* Transfer Modal */}
      <TransferModal
        open={modal?.type === 'transfer'}
        onClose={closeModal}
        item={modal?.type === 'transfer' ? modal.item : undefined}
        accountId={accountId}
        defaultTargetId={reserve?.id}
        accounts={allAccounts}
        month={month}
        year={year}
        onSave={saveTransfer}
        isSaving={transferSaving}
        onSettle={(transferGroupId, actualDate) => settleTransfer.mutate({ transferGroupId, actualDate })}
        onPaymentDate={(transferGroupId, actualDate) =>
          setPaymentDate.mutate({ target: { kind: 'transfer', transferGroupId }, actualDate })}
        onRevert={(transferGroupId) => revertTransfer.mutate(transferGroupId)}
        onDelete={handleDeleteTransfer}
      />

      {/* Scoped delete for fixed (recurring) entries */}
      <ScopedDeleteModal
        open={!!fixedDeleteTarget}
        onClose={() => setFixedDeleteTarget(null)}
        title={t(scopedText('scopedDelete', fixedDeleteTarget).title)}
        loading={deleteIncome.isPending || deletePayment.isPending || deleteExtra.isPending || deleteTransfer.isPending || revertTransfer.isPending}
        description={
          <>
            <strong>{fixedDeleteTarget?.item.description}</strong> {t(scopedText('scopedDelete', fixedDeleteTarget).description)}
          </>
        }
        onDeleteCurrent={() => runScopedDelete('CURRENT')}
        onDeleteFuture={() => runScopedDelete('CURRENT_AND_FUTURE')}
      />

      {/* Scoped edit for fixed (recurring) entries */}
      <ScopedDeleteModal
        open={!!fixedEditTarget}
        onClose={() => setFixedEditTarget(null)}
        title={t(scopedText('scopedEdit', fixedEditTarget).title)}
        loading={updateIncome.isPending || updatePayment.isPending || updateExtra.isPending || updateTransfer.isPending}
        description={
          <>
            <strong>{fixedEditTarget?.item.description}</strong> {t(scopedText('scopedEdit', fixedEditTarget).description)}
          </>
        }
        onDeleteCurrent={() => runScopedEdit('CURRENT')}
        onDeleteFuture={() => runScopedEdit('CURRENT_AND_FUTURE')}
      />

      {/* Scoped delete for "clear all" when the reference includes fixed (recurring) entries */}
      <ScopedDeleteModal
        open={showClearAllScope}
        onClose={() => setShowClearAllScope(false)}
        title={t('page.scopedClearAll.title')}
        loading={clearingAll}
        description={t('page.scopedClearAll.description')}
        onDeleteCurrent={() => runClearAll('CURRENT')}
        onDeleteFuture={() => runClearAll('CURRENT_AND_FUTURE')}
      />

      {/* Invoice payment account picker */}
      <PayInvoiceAccountModal
        open={!!invoicePayTarget}
        onClose={() => setInvoicePayTarget(null)}
        accounts={accounts as Account[]}
        // Sugere quem já paga essa fatura (importa na visão "Todas as contas").
        defaultAccountId={
          invoicePayTarget
            ? invoicePayTarget.paymentAccountId ??
              cards.find((c) => c.id === invoicePayTarget.creditCardId)?.defaultPaymentAccountId ??
              accountId
            : accountId
        }
        isPaying={payInvoice.isPending}
        onConfirm={(accountId, actualDate) => {
          if (invoicePayTarget) {
            payInvoice.mutate({
              cardId: invoicePayTarget.creditCardId,
              invoiceId: invoicePayTarget.id,
              accountId,
              actualDate,
            });
          }
        }}
      />

      {/* Fatura paga: corrigir o dia do pagamento */}
      <PaymentDateModal
        invoice={invoiceDateTarget}
        cardName={invoiceDateTarget ? cardNames.get(invoiceDateTarget.creditCardId) ?? t('creditCardsGrid.cardFallbackName') : ''}
        saving={setPaymentDate.isPending}
        onClose={() => setInvoiceDateTarget(null)}
        onOpenInvoice={handleOpenInvoice}
        onSave={async (inv, actualDate) => {
          try {
            await setPaymentDate.mutateAsync({
              target: { kind: 'invoice', cardId: inv.creditCardId, invoiceId: inv.id },
              actualDate,
            });
            setInvoiceDateTarget(null);
          } catch {
            /* já notificado */
          }
        }}
      />
    </div>
  );
}
