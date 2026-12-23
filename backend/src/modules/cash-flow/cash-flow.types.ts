import { FinancialTransaction, RecurrenceType, TransactionStatus } from '../financial-transactions/financial-transactions.types';
import { CreditCard, CreditCardInvoice } from '../credit-cards/credit-cards.types';
import { Account } from '../accounts/accounts.types';

// Retrato dos dados que o fluxo de caixa consome. Existe para que um chamador
// que precise da mesma referência em várias contas (o dashboard consolidado)
// leia cada coleção uma vez só, em vez de uma varredura completa por conta.
export interface CashFlowDataset {
  transactions: FinancialTransaction[];
  accounts: Account[];
  invoices: CreditCardInvoice[];
  cards: CreditCard[];
  // Dia de hoje no fuso do usuário ("AAAA-MM-DD"): define o mês atual.
  today: string;
}

// Resposta de GET /cash-flow/invoice-tax/:id.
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
  // Soma do imposto de cada NF; difere de expense.amount quando o valor real do DAS foi informado.
  calculatedTotal: number;
}

// Perna de transferência (D5) sob a ótica da conta selecionada — não é o
// FinancialTransaction cru porque o frontend precisa da contraparte (a outra
// perna pertence a outra conta, fora do escopo desta resposta) para exibir
// "de/para" sem uma chamada extra.
export interface TransferFlowItem {
  id: string;
  transferGroupId: string;
  // Conta desta perna (a "selecionada"); necessária na visão consolidada.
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
  // Conta comum ↔ reserva: `direction` OUT guarda, IN retira. Falso na visão
  // da própria reserva, onde é uma transferência como as outras.
  isReserveMove: boolean;
  // Perna gerada automaticamente por uma regra de reserva (E8), não por uma
  // transferência manual — badge própria no frontend.
  isAutoReserve: boolean;
  // FIXED = transferência fixa mensal (editar e excluir pedem o escopo).
  recurrence: RecurrenceType;
}

// Atualização de saldo de uma reserva (ADJUSTMENT): não é entrada nem gasto.
export interface AdjustmentFlowItem {
  id: string;
  accountId: string;
  // Diferença com sinal; zero quando o saldo só foi conferido.
  amount: number;
  date: string;
  reason: string | null;
}

export interface CashFlowSummary {
  initialBalance: number;
  // Base da projeção: do mês atual em diante, o saldo real da conta; em mês
  // passado, realizedBalance. projectedBalance = esta base + previstos pendentes.
  projectedInitialBalance: number;
  expectedIncome: number;
  receivedIncome: number;
  expectedPayments: number;
  paidPayments: number;
  expectedExtraExpenses: number;
  paidExtraExpenses: number;
  creditCardInvoices: number;
  paidCreditCardInvoices: number;
  // Ainda pendente só no mês selecionado (nunca acumulado, ao contrário dos
  // expected*): entradas a receber; pagamentos + gastos extras + faturas a
  // pagar. Transferências não entram — não são ganho nem gasto.
  pendingIncome: number;
  pendingIncomeCount: number;
  pendingExpenses: number;
  pendingExpensesCount: number;
  // "Falta guardar": transferências pendentes do mês de conta comum para reserva.
  // Fora de pendingExpenses; retirada pendente não abate. Zero na própria reserva.
  pendingSavings: number;
  pendingSavingsCount: number;
  // Transferências sob a ótica da conta selecionada (perna que entra / que
  // sai, efetiva e prevista). Ficam em campos próprios, fora de
  // receivedIncome/paid*: transferência não é ganho nem gasto. O frontend as
  // exibe como saldo líquido "entre suas contas"; realizedBalance e
  // projectedBalance já as consideram.
  transferInflow: number;
  expectedTransferInflow: number;
  transferOutflow: number;
  expectedTransferOutflow: number;
  // Já pago/recebido, mas de meses depois do atual (transferências à parte).
  // Só no mês atual; zero nos demais. O saldo inicial do mês seguinte não os
  // inclui: lá eles contam no mês a que pertencem.
  advanceIncome: number;
  advanceExpenses: number;
  advanceTransferInflow: number;
  advanceTransferOutflow: number;
  // Parte das transferências acima feita com reservas, com sinal (guardar é
  // negativo, retirar é positivo). Zero na visão da própria reserva.
  reserveTransfers: number;
  expectedReserveTransfers: number;
  advanceReserveTransfers: number;
  // Atualizações de saldo do mês, com sinal: fora de entradas, saídas e
  // transferências, mas dentro do saldo. Em "Todas as contas" as das reservas
  // não contam (o saldo é só o livre).
  adjustments: number;
  // Só em "Todas as contas": parte das entradas e saídas (faturas incluídas) que
  // aconteceu direto numa reserva. Contam em receivedIncome/paid*/pending*, mas
  // não mexem no saldo, que é só o das contas comuns; estes campos fecham a soma.
  reserveIncome: number;
  expectedReserveIncome: number;
  reserveExpenses: number;
  expectedReserveExpenses: number;
  projectedBalance: number;
  // Mês atual: saldo real da conta (igual a calcAccountBalance), já com os
  // adiantados. Demais meses: fechamento do mês pela data prevista.
  realizedBalance: number;
}

// Lançamento do fluxo com as marcas do imposto sobre NF (I8): na despesa de
// imposto, quantas NFs ela soma; na NF, se o imposto da competência já foi pago.
export type CashFlowTransaction = FinancialTransaction & {
  invoiceTaxCount?: number;
  invoiceTaxPaid?: boolean;
};

export interface CashFlowResponse {
  month: number;
  year: number;
  entries: CashFlowTransaction[];
  payments: CashFlowTransaction[];
  extraExpenses: FinancialTransaction[];
  transfers: TransferFlowItem[];
  creditCards: CreditCardInvoice[];
  // Vazio em "Todas as contas".
  adjustments: AdjustmentFlowItem[];
  summary: CashFlowSummary;
}
