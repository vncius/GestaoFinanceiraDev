import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CashFlowService, CreateIncomePayload, CreateTransactionPayload } from '../../services/cash-flow.service';
import { CreditCardsService } from '../../services/credit-cards.service';
import { CreateTransferPayload, TransferScope, TransfersService } from '../../services/transfers.service';

type ScopedDeleteVars = {
  id: string;
  scope?: 'CURRENT' | 'CURRENT_AND_FUTURE';
  month?: number;
  year?: number;
};

type ScopedUpdateVars<TData> = {
  id: string;
  data: TData;
  scope?: 'CURRENT' | 'CURRENT_AND_FUTURE';
  month?: number;
  year?: number;
};

// Alvo de uma correção do dia do pagamento.
export type PaymentDateTarget =
  | { kind: 'income' | 'payment' | 'extra'; id: string }
  | { kind: 'transfer'; transferGroupId: string }
  | { kind: 'invoice'; cardId: string; invoiceId: string };

// `actualDate` ausente = pago agora.
type SettleVars = { id: string; actualDate?: string };

const dated = (actualDate?: string) => (actualDate ? { actualDate } : undefined);

// Centraliza as ~14 mutations da página de Fluxo de Caixa (entradas,
// pagamentos, gastos extraordinários e faturas de cartão), todas
// invalidando a mesma query key ao final.
export function useCashFlowMutations({
  accountId,
  month,
  year,
  closeModal,
  clearFixedDeleteTarget,
  clearInvoicePayTarget,
}: {
  accountId: string;
  month: number;
  year: number;
  closeModal: () => void;
  clearFixedDeleteTarget: () => void;
  clearInvoicePayTarget: () => void;
}) {
  const qc = useQueryClient();

  // Invalida por PREFIXO (`['cashFlow']`), nunca pela chave completa da
  // referência ativa. Motivo: quase toda mutação daqui pode atingir outros
  // meses — marcar um lançamento como fixo, editar/excluir com escopo
  // CURRENT_AND_FUTURE, transferências e faturas pagas por outra conta.
  // Como o backend materializa a recorrência de forma preguiçosa
  // (`ensureFixedTransactions`, que só roda no GET do mês alvo), um mês
  // futuro já presente no cache nunca era refetchado e o lançamento fixo só
  // aparecia depois de um F5.
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['cashFlow'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['invoiceTax'] });
    // Compras das faturas (visão por categoria): pagar a fatura muda o estado delas.
    qc.invalidateQueries({ queryKey: ['cardItems'] });
  };

  // Uma transferência toca duas contas — mesmo alcance do invalidate acima,
  // que já cobre todas as contas e referências.
  const invalidateTransfer = invalidate;

  // ── Income mutations ─────────────────────────────────────────────────────────
  const createIncome = useMutation({
    mutationFn: (payload: CreateIncomePayload) => CashFlowService.createIncome(accountId, payload),
    onSuccess: () => { invalidate(); closeModal(); },
  });
  const updateIncome = useMutation({
    mutationFn: ({ id, data, scope, month: m, year: y }: ScopedUpdateVars<Partial<CreateIncomePayload>>) =>
      CashFlowService.updateIncome(id, data, scope ? { scope, month: m!, year: y! } : undefined),
    onSuccess: () => { invalidate(); closeModal(); },
  });
  const receiveItem = useMutation({
    mutationFn: ({ id, actualDate }: SettleVars) => CashFlowService.receiveIncome(id, dated(actualDate)),
    onSuccess: invalidate,
  });
  const revertIncome = useMutation({
    mutationFn: CashFlowService.revertIncome,
    onSuccess: invalidate,
  });
  const deleteIncome = useMutation({
    mutationFn: ({ id, scope, month: m, year: y }: ScopedDeleteVars) =>
      CashFlowService.deleteIncome(id, scope ? { scope, month: m!, year: y! } : undefined),
    onSuccess: () => { invalidate(); clearFixedDeleteTarget(); },
  });

  // ── Payment mutations ────────────────────────────────────────────────────────
  const createPayment = useMutation({
    mutationFn: (payload: CreateTransactionPayload) => CashFlowService.createPayment(accountId, payload),
    onSuccess: () => { invalidate(); closeModal(); },
  });
  const updatePayment = useMutation({
    mutationFn: ({ id, data, scope, month: m, year: y }: ScopedUpdateVars<Partial<CreateTransactionPayload>>) =>
      CashFlowService.updatePayment(id, data, scope ? { scope, month: m!, year: y! } : undefined),
    onSuccess: () => { invalidate(); closeModal(); },
  });
  const payPayment = useMutation({
    mutationFn: ({ id, actualDate }: SettleVars) => CashFlowService.payPayment(id, dated(actualDate)),
    onSuccess: invalidate,
  });
  // Baixa do "Imposto a pagar" com o valor real do DAS (A5).
  const payInvoiceTax = useMutation({
    mutationFn: ({ id, amountPaid, actualDate }: { id: string; amountPaid: number; actualDate?: string }) =>
      CashFlowService.payPayment(id, { amountPaid, ...dated(actualDate) }),
    onSuccess: invalidate,
  });
  const revertPayment = useMutation({
    mutationFn: CashFlowService.revertPayment,
    onSuccess: invalidate,
  });
  const deletePayment = useMutation({
    mutationFn: ({ id, scope, month: m, year: y }: ScopedDeleteVars) =>
      CashFlowService.deletePayment(id, scope ? { scope, month: m!, year: y! } : undefined),
    onSuccess: () => { invalidate(); clearFixedDeleteTarget(); },
  });

  // ── Extra expense mutations ──────────────────────────────────────────────────
  const createExtra = useMutation({
    mutationFn: (payload: CreateTransactionPayload) => CashFlowService.createExtraExpense(accountId, payload),
    onSuccess: () => { invalidate(); closeModal(); },
  });
  const updateExtra = useMutation({
    mutationFn: ({ id, data, scope, month: m, year: y }: ScopedUpdateVars<Partial<CreateTransactionPayload>>) =>
      CashFlowService.updateExtraExpense(id, data, scope ? { scope, month: m!, year: y! } : undefined),
    onSuccess: () => { invalidate(); closeModal(); },
  });
  const payExtra = useMutation({
    mutationFn: ({ id, actualDate }: SettleVars) => CashFlowService.payExtraExpense(id, dated(actualDate)),
    onSuccess: invalidate,
  });
  const revertExtra = useMutation({
    mutationFn: CashFlowService.revertExtraExpense,
    onSuccess: invalidate,
  });
  const deleteExtra = useMutation({
    mutationFn: ({ id, scope, month: m, year: y }: ScopedDeleteVars) =>
      CashFlowService.deleteExtraExpense(id, scope ? { scope, month: m!, year: y! } : undefined),
    onSuccess: () => { invalidate(); clearFixedDeleteTarget(); },
  });

  // ── Invoice mutations ────────────────────────────────────────────────────────
  // O pagamento de fatura pode ser debitado de uma conta diferente da ativa
  // (o modal deixa escolher livremente) — invalida como uma transferência,
  // com prefixo amplo, para não deixar o fluxo de caixa da conta pagadora
  // com dados desatualizados.
  const payInvoice = useMutation({
    mutationFn: ({ cardId, invoiceId, accountId, actualDate }: { cardId: string; invoiceId: string; accountId?: string; actualDate?: string }) =>
      CreditCardsService.payInvoice(cardId, invoiceId, { paymentAccountId: accountId, actualDate }),
    onSuccess: () => { invalidateTransfer(); clearInvoicePayTarget(); },
  });
  const revertInvoice = useMutation({
    mutationFn: ({ cardId, invoiceId }: { cardId: string; invoiceId: string }) =>
      CreditCardsService.revertInvoice(cardId, invoiceId),
    onSuccess: invalidateTransfer,
  });

  // ── Transfer mutations ───────────────────────────────────────────────────────
  const createTransfer = useMutation({
    mutationFn: (payload: CreateTransferPayload) => TransfersService.create(payload),
    onSuccess: () => { invalidateTransfer(); closeModal(); },
  });
  const updateTransfer = useMutation({
    mutationFn: ({ transferGroupId, data, scope }: { transferGroupId: string; data: Partial<CreateTransferPayload>; scope?: TransferScope }) =>
      TransfersService.update(transferGroupId, data, scope),
    onSuccess: () => { invalidateTransfer(); closeModal(); },
  });
  const settleTransfer = useMutation({
    mutationFn: ({ transferGroupId, actualDate }: { transferGroupId: string; actualDate?: string }) =>
      actualDate ? TransfersService.settle(transferGroupId, actualDate) : TransfersService.settle(transferGroupId),
    onSuccess: invalidateTransfer,
  });
  const revertTransfer = useMutation({
    mutationFn: (transferGroupId: string) => TransfersService.revert(transferGroupId),
    onSuccess: invalidateTransfer,
  });
  const deleteTransfer = useMutation({
    mutationFn: ({ transferGroupId, scope }: { transferGroupId: string; scope?: TransferScope }) =>
      TransfersService.remove(transferGroupId, scope),
    onSuccess: () => { invalidateTransfer(); clearFixedDeleteTarget(); },
  });

  const setPaymentDate = useMutation({
    mutationFn: ({ target, actualDate }: { target: PaymentDateTarget; actualDate: string }): Promise<unknown> => {
      if (target.kind === 'transfer') return TransfersService.setPaymentDate(target.transferGroupId, actualDate);
      if (target.kind === 'invoice') return CreditCardsService.setInvoicePaymentDate(target.cardId, target.invoiceId, actualDate);
      return CashFlowService.setPaymentDate(target.kind, target.id, actualDate);
    },
    onSuccess: invalidate,
  });

  return {
    setPaymentDate,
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
  };
}
