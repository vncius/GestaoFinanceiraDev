import { AppError } from '../../shared/errors/app-error';
import { runInTransaction } from '../../shared/persistence/mongo-transaction';
import { nowISO } from '../../shared/utils/date.utils';
import { groupFixedSeries } from '../cash-flow/fixed-series.utils';
import { parseInvoiceTaxOriginId } from '../cash-flow/invoice-tax.utils';
import { FinancialTransactionsRepository } from '../financial-transactions/financial-transactions.repository';
import {
  FinancialTransaction,
  OriginType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { AccountClosingService } from './account-closing.service';
import { AccountsRepository } from './accounts.repository';
import { Account, AccountClosing, ClosingBlockerKind } from './accounts.types';

// Só o que o reset não consegue resolver sozinho sem mexer em outro cadastro.
const RESET_BLOCKERS: ClosingBlockerKind[] = ['PAYS_CARDS', 'PENDING_INVOICES', 'LAST_ACCOUNT'];

const isSettled = (t: FinancialTransaction) =>
  t.status === TransactionStatus.PAID || t.status === TransactionStatus.RECEIVED;

interface ResetPlan {
  removeIds: string[];
  // Imposto pendente das notas de outra conta, que esta pagaria: volta para a conta das notas.
  movedTaxes: { id: string; sourceAccountId: string }[];
  // Séries que continuariam gerando meses a partir do que sobrou.
  endedSeriesIds: string[];
}

// O que apagar e o que fica. Fica só o que também é história de outro lugar:
// transferência já feita (as duas pontas, para a outra conta manter saldo e nome),
// fatura paga e imposto pago das notas de outra conta.
export function planAccountReset(accountId: string, all: FinancialTransaction[]): ResetPlan {
  const touches = (t: FinancialTransaction) => t.sourceAccountId === accountId || t.targetAccountId === accountId;
  const taxOwner = (t: FinancialTransaction) =>
    t.originType === OriginType.INVOICE_TAX ? parseInvoiceTaxOriginId(t.originId ?? '')?.accountId ?? null : null;

  const isTransfer = (t: FinancialTransaction) => t.type === TransactionType.TRANSFER && !!t.transferGroupId;
  const groups = new Set(all.filter((t) => isTransfer(t) && touches(t)).map((t) => t.transferGroupId));
  const settledGroups = new Set(all.filter((t) => isTransfer(t) && isSettled(t)).map((t) => t.transferGroupId));

  const remove = new Set<string>();
  const movedTaxes: ResetPlan['movedTaxes'] = [];
  for (const t of all) {
    if (isTransfer(t)) {
      if (groups.has(t.transferGroupId) && !settledGroups.has(t.transferGroupId)) remove.add(t.id);
      continue;
    }
    const owner = taxOwner(t);
    if (owner && owner !== accountId) {
      if (touches(t) && !isSettled(t)) movedTaxes.push({ id: t.id, sourceAccountId: owner });
      continue;
    }
    if (owner === accountId) {
      // Já pago por outra conta: saiu do saldo dela e fica.
      if (touches(t) || !isSettled(t)) remove.add(t.id);
      continue;
    }
    if (!touches(t)) continue;
    if (t.type === TransactionType.CREDIT_CARD_PAYMENT && isSettled(t)) continue;
    remove.add(t.id);
  }

  const ended = new Set<string>();
  for (const { latest, occurrences } of groupFixedSeries(all)) {
    if (remove.has(latest.id)) occurrences.forEach((t) => ended.add(t.id));
  }
  // Transferência mensal: vale a conta do último mês, como nas séries fixas. Mês
  // antigo com esta conta numa série que já é de outras não encerra a série.
  const lastBySeries = new Map<string, string>();
  for (const t of all) {
    if (!isTransfer(t) || !t.recurringGroupId) continue;
    const month = t.recurringMonth ?? t.expectedDate.slice(0, 7);
    if (month > (lastBySeries.get(t.recurringGroupId) ?? '')) lastBySeries.set(t.recurringGroupId, month);
  }
  const endedTransferSeries = new Set(
    all
      .filter(
        (t) =>
          isTransfer(t) &&
          t.recurringGroupId &&
          groups.has(t.transferGroupId) &&
          (t.recurringMonth ?? t.expectedDate.slice(0, 7)) === lastBySeries.get(t.recurringGroupId),
      )
      .map((t) => t.recurringGroupId),
  );
  for (const t of all) if (isTransfer(t) && endedTransferSeries.has(t.recurringGroupId)) ended.add(t.id);

  return {
    removeIds: [...remove],
    movedTaxes,
    endedSeriesIds: all.filter((t) => ended.has(t.id) && !remove.has(t.id) && t.recurringActive !== false).map((t) => t.id),
  };
}

// Resetar uma conta: apaga os lançamentos dela e a desativa (sem `closedAt`, então
// fora dos consolidados), sem mudar o saldo nem o histórico das outras.
export class AccountResetService {
  constructor(
    private readonly accountsRepo: AccountsRepository,
    private readonly transactionsRepo: Pick<FinancialTransactionsRepository, 'findAll' | 'update' | 'deleteMany'>,
    private readonly closing: Pick<AccountClosingService, 'getClosing'>,
  ) {}

  async getBlockers(id: string, tenantId: string): Promise<AccountClosing> {
    const { blockers } = await this.closing.getClosing(id, tenantId);
    // Trocar a conta do cartão já leva as faturas em aberto junto.
    const paysCards = blockers.some((b) => b.kind === 'PAYS_CARDS');
    return {
      accountId: id,
      blockers: blockers.filter((b) => RESET_BLOCKERS.includes(b.kind) && !(paysCards && b.kind === 'PENDING_INVOICES')),
    };
  }

  async reset(id: string, tenantId: string): Promise<Account> {
    const { blockers } = await this.getBlockers(id, tenantId);
    if (blockers.length > 0) {
      throw new AppError(
        'Ainda há algo a resolver nesta conta antes de resetar.',
        409,
        'account.resetBlocked',
        { count: blockers.length },
      );
    }

    return runInTransaction(async () => {
      const now = nowISO();
      const plan = planAccountReset(id, await this.transactionsRepo.findAll(tenantId));
      await this.transactionsRepo.deleteMany(plan.removeIds, tenantId);
      for (const { id: taxId, sourceAccountId } of plan.movedTaxes) {
        await this.transactionsRepo.update(taxId, { sourceAccountId, updatedAt: now }, tenantId);
      }
      for (const seriesId of plan.endedSeriesIds) {
        await this.transactionsRepo.update(seriesId, { recurringActive: false, updatedAt: now }, tenantId);
      }

      for (const other of await this.accountsRepo.findAll(tenantId)) {
        if (other.id === id) continue;
        const patch: Partial<Account> = {
          ...(other.heldInAccountId === id ? { heldInAccountId: null } : {}),
          ...(other.autoReserveTargetAccountId === id
            ? { autoReserveEnabled: false, autoReserveTargetAccountId: null }
            : {}),
        };
        if (Object.keys(patch).length > 0) {
          await this.accountsRepo.update(other.id, { ...patch, updatedAt: now }, tenantId);
        }
      }

      return this.accountsRepo.update(
        id,
        {
          active: false,
          closedAt: null,
          initialBalance: 0,
          autoReserveEnabled: false,
          autoReserveTargetAccountId: null,
          updatedAt: now,
        },
        tenantId,
      );
    });
  }
}
