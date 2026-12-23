import { AppError } from '../../shared/errors/app-error';
import { calcAccountBalance } from '../../shared/utils/balance.utils';
import { addMonths, monthKey, monthYearOf, nowISO } from '../../shared/utils/date.utils';
import { groupFixedSeries } from '../cash-flow/fixed-series.utils';
import { parseInvoiceTaxOriginId } from '../cash-flow/invoice-tax.utils';
import { CreditCardInvoicesRepository, CreditCardsRepository } from '../credit-cards/credit-cards.repository';
import { InvoiceStatus } from '../credit-cards/credit-cards.types';
import { FinancialTransactionsRepository } from '../financial-transactions/financial-transactions.repository';
import {
  FinancialTransaction,
  OriginType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { groupTransferSeries, monthOfKey } from '../transfers/transfer-series.utils';
import { AccountsRepository } from './accounts.repository';
import { Account, AccountClosing, ClosingBlocker, ClosingBlockerKind, InactiveAccount } from './accounts.types';
import { closedAccountError, isClosed } from './closed-account.utils';
import { canHoldReserve, isReserve, reservesHeldIn } from './reserve.utils';

type MonthRef = { month: number; year: number };

const earliest = (months: MonthRef[]): MonthRef =>
  months.reduce((a, b) => (monthKey(b.month, b.year) < monthKey(a.month, a.year) ? b : a));

const monthOf = (t: FinancialTransaction): MonthRef => {
  const { month, year } = monthYearOf(t.expectedDate);
  return { month, year };
};

// Encerrar e reabrir conta (etapa 6 de docs/analise-organizacao/2-proposta.md).
export class AccountClosingService {
  constructor(
    private readonly accountsRepo: AccountsRepository,
    private readonly transactionsRepo: Pick<FinancialTransactionsRepository, 'findAll'>,
    private readonly cardsRepo: Pick<CreditCardsRepository, 'findAll'>,
    private readonly invoicesRepo: Pick<CreditCardInvoicesRepository, 'findAll'>,
  ) {}

  // Encerradas e desativadas, com o último mês em que cada uma teve movimento
  // (é nele que a tela abre as movimentações dela).
  async findInactive(tenantId: string): Promise<InactiveAccount[]> {
    const accounts = (await this.accountsRepo.findAll(tenantId)).filter((a) => !a.active);
    if (accounts.length === 0) return [];
    const last = new Map<string, string>();
    for (const t of await this.transactionsRepo.findAll(tenantId)) {
      if (t.status === TransactionStatus.CANCELED || t.status === TransactionStatus.REVERSED) continue;
      const month = t.expectedDate.slice(0, 7);
      for (const id of [t.sourceAccountId, t.targetAccountId]) {
        if (id && month > (last.get(id) ?? '')) last.set(id, month);
      }
    }
    return accounts.map((a) => ({ ...a, lastMovementMonth: last.get(a.id) ?? null }));
  }

  // O que falta resolver para encerrar; lista vazia = pode encerrar.
  async getClosing(id: string, tenantId: string): Promise<AccountClosing> {
    const account = await this.getActive(id, tenantId);
    return { accountId: id, blockers: await this.findBlockers(account, tenantId) };
  }

  async close(id: string, tenantId: string): Promise<Account> {
    const account = await this.getActive(id, tenantId);
    // Conferido de novo aqui: algo pode ter mudado desde que a tela mostrou a lista.
    const blockers = await this.findBlockers(account, tenantId);
    if (blockers.length > 0) {
      throw new AppError(
        'Ainda há algo a resolver nesta conta antes de encerrar.',
        409,
        'account.closeBlocked',
        { count: blockers.length },
      );
    }
    const now = nowISO();
    return this.accountsRepo.update(id, { active: false, closedAt: now, updatedAt: now }, tenantId);
  }

  // Vale para a encerrada e para a desativada antiga. Tudo volta como era, menos
  // um "guardada em" que não pode mais ser usado: a reserva volta como fora das contas.
  async reopen(id: string, tenantId: string): Promise<Account> {
    const account = await this.accountsRepo.findById(id, tenantId);
    if (!account) throw new AppError('Conta não encontrada', 404, 'account.notFound');
    if (account.active) throw new AppError('Esta conta já está aberta.', 409, 'account.alreadyOpen');
    const holder = account.heldInAccountId ? await this.accountsRepo.findById(account.heldInAccountId, tenantId) : null;
    const lostHolder = !!account.heldInAccountId && !canHoldReserve(holder, id);
    return this.accountsRepo.update(
      id,
      { active: true, closedAt: null, ...(lostHolder ? { heldInAccountId: null } : {}), updatedAt: nowISO() },
      tenantId,
    );
  }

  private async getActive(id: string, tenantId: string): Promise<Account> {
    const account = await this.accountsRepo.findById(id, tenantId);
    if (account && isClosed(account)) throw closedAccountError(account);
    if (!account || !account.active) throw new AppError('Conta não encontrada', 404, 'account.notFound');
    return account;
  }

  private async findBlockers(account: Account, tenantId: string): Promise<ClosingBlocker[]> {
    const [accounts, transactions, cards, invoices] = await Promise.all([
      this.accountsRepo.findAll(tenantId),
      this.transactionsRepo.findAll(tenantId),
      this.cardsRepo.findAll(tenantId),
      this.invoicesRepo.findAll(tenantId),
    ]);
    const { id } = account;
    const active = accounts.filter((a) => a.active);
    const activeIds = new Set(active.map((a) => a.id));
    const touches = (t: FinancialTransaction) => t.sourceAccountId === id || t.targetAccountId === id;
    const blockers: ClosingBlocker[] = [];
    const named = (kind: ClosingBlockerKind, items: { id: string; name: string }[]) => {
      if (items.length > 0) {
        blockers.push({ kind, count: items.length, items: items.map((i) => ({ id: i.id, name: i.name })) });
      }
    };

    // ── Séries: vêm antes das pendências porque encerrá-las já exclui as delas ──
    // Só dá para encerrar uma série por um mês pendente: o primeiro que houver ou,
    // se o último já foi feito, o seguinte, que nasce ao abrir a tela.
    const fixed = groupFixedSeries(transactions).filter((s) => s.latest.recurringActive && touches(s.latest));
    if (fixed.length > 0) {
      const resolveIn = fixed.map(({ latest, occurrences }) => {
        const pending = occurrences.filter((t) => t.status === TransactionStatus.PENDING);
        if (pending.length > 0) return earliest(pending.map(monthOf));
        const { month, year } = monthOf(latest);
        return addMonths(month, year, 1, 1);
      });
      blockers.push({
        kind: 'FIXED_SERIES',
        count: fixed.length,
        items: fixed.map((s) => ({ id: s.latest.id, name: s.latest.description })),
        ...pickMonth(earliest(resolveIn)),
      });
    }

    // Com a outra ponta inativa a série já não gera meses e não há como encerrá-la
    // pela tela; o que restar pendente aparece nas transferências.
    const monthly = groupTransferSeries(transactions).filter((s) => {
      const last = s.occurrences.at(-1);
      const ends = last ? [last.outgoing.sourceAccountId, last.incoming.targetAccountId] : [];
      return s.active && ends.includes(id) && ends.every((e) => e && activeIds.has(e));
    });
    if (monthly.length > 0) {
      const resolveIn = monthly.map((s) => {
        const pending = s.legs.filter((t) => t.status === TransactionStatus.PENDING);
        return pending.length > 0 ? earliest(pending.map(monthOf)) : monthOfKey(s.lastKey + 1);
      });
      blockers.push({
        kind: 'MONTHLY_TRANSFERS',
        count: monthly.length,
        items: monthly.map((s) => {
          const { outgoing } = s.occurrences[s.occurrences.length - 1];
          return { id: s.groupId, name: outgoing.description };
        }),
        ...pickMonth(earliest(resolveIn)),
      });
    }

    // ── Pendências, em qualquer mês ─────────────────────────────────────────────
    const pending = transactions.filter((t) => t.status === TransactionStatus.PENDING);
    const isTax = (t: FinancialTransaction) => t.originType === OriginType.INVOICE_TAX;
    const isTransfer = (t: FinancialTransaction) => t.type === TransactionType.TRANSFER;

    const entries = pending.filter((t) => touches(t) && !isTax(t) && !isTransfer(t));
    if (entries.length > 0) {
      blockers.push({ kind: 'PENDING_ENTRIES', count: entries.length, ...pickMonth(earliest(entries.map(monthOf))) });
    }
    // Uma linha por par, mesmo que as duas pernas sejam desta conta.
    const transfers = pending.filter((t) => touches(t) && isTransfer(t));
    if (transfers.length > 0) {
      blockers.push({
        kind: 'PENDING_TRANSFERS',
        count: new Set(transfers.map((t) => t.transferGroupId ?? t.id)).size,
        ...pickMonth(earliest(transfers.map(monthOf))),
      });
    }
    // Imposto que sai desta conta ou que é das notas dela, mesmo pago por outra.
    const taxes = pending.filter(
      (t) => isTax(t) && (touches(t) || parseInvoiceTaxOriginId(t.originId ?? '')?.accountId === id),
    );
    if (taxes.length > 0) {
      const first = taxes.reduce((a, b) => (b.expectedDate < a.expectedDate ? b : a));
      blockers.push({
        kind: 'PENDING_TAXES',
        count: taxes.length,
        ...pickMonth(monthOf(first)),
        accountId: first.sourceAccountId ?? id,
      });
    }
    const cardById = new Map(cards.map((c) => [c.id, c]));
    // Fatura sem valor não é algo a pagar (mesma regra do fluxo de caixa).
    const unpaid = invoices.filter(
      (inv) =>
        inv.status !== InvoiceStatus.PAID &&
        inv.status !== InvoiceStatus.CANCELED &&
        inv.totalAmount > 0 &&
        (inv.paymentAccountId ?? cardById.get(inv.creditCardId)?.defaultPaymentAccountId) === id,
    );
    if (unpaid.length > 0) {
      blockers.push({ kind: 'PENDING_INVOICES', count: unpaid.length, ...pickMonth(earliest(unpaid)) });
    }

    // ── Ligações com outros cadastros ───────────────────────────────────────────
    named('PAYS_CARDS', cards.filter((c) => c.active && c.defaultPaymentAccountId === id));
    named('HOLDS_RESERVES', reservesHeldIn(active, id));
    named(
      'AUTO_RESERVE',
      active.filter(
        (a) => a.autoReserveEnabled && a.autoReserveTargetAccountId && (a.id === id || a.autoReserveTargetAccountId === id),
      ),
    );

    // Depois das pendências: pagar o que falta ainda muda o saldo.
    const balance = calcAccountBalance(account, transactions);
    if (balance !== 0) blockers.push({ kind: 'BALANCE', count: 1, amount: balance });

    if (!isReserve(account) && !active.some((a) => a.id !== id && !isReserve(a))) {
      blockers.push({ kind: 'LAST_ACCOUNT', count: 1 });
    }
    return blockers;
  }
}

function pickMonth({ month, year }: MonthRef): MonthRef {
  return { month, year };
}
