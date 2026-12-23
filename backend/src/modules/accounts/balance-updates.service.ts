import { AppError } from '../../shared/errors/app-error';
import { runInTransaction } from '../../shared/persistence/mongo-transaction';
import { nowISO } from '../../shared/utils/date.utils';
import { generateId } from '../../shared/utils/id.utils';
import { checkPastDay, resolveTimeZone, userDayKey } from '../../shared/utils/user-day.utils';
import { FinancialTransactionsRepository } from '../financial-transactions/financial-transactions.repository';
import {
  FinancialTransaction,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { AccountsRepository } from './accounts.repository';
import { BalanceUpdateInput } from './accounts.schemas';
import { Account, BalanceUpdate, BalanceUpdatePreview, ReserveHistory } from './accounts.types';
import { closedAccountError, isClosed } from './closed-account.utils';
import { isBalanceUpdate, monthlyEvolution, ReserveMove, reserveTimeline, signedAmount } from './reserve-history.utils';
import { isReserve } from './reserve.utils';

const DESCRIPTION = 'Saldo atualizado';
const FIRST_DAY = '2000-01-01';

// "Atualizar saldo" de uma reserva (etapa 7 de docs/analise-organizacao/2-proposta.md):
// o usuário informa quanto há nela e o app grava a diferença num ADJUSTMENT já
// efetivado, que não é entrada nem gasto.
export class BalanceUpdatesService {
  constructor(
    private readonly accountsRepo: Pick<AccountsRepository, 'findById'>,
    private readonly transactionsRepo: Pick<FinancialTransactionsRepository, 'findAll' | 'findById' | 'create' | 'update'>,
  ) {}

  // Vale também para reserva encerrada: é só leitura.
  async getHistory(accountId: string, tenantId: string, timeZone = resolveTimeZone(undefined)): Promise<ReserveHistory> {
    const account = await this.accountsRepo.findById(accountId, tenantId);
    if (!account) throw new AppError('Conta não encontrada', 404, 'account.notFound');
    const moves = reserveTimeline(account, await this.transactionsRepo.findAll(tenantId), timeZone);
    return {
      accountId,
      currentBalance: moves.at(-1)?.after ?? account.initialBalance,
      updates: moves.filter((m) => isBalanceUpdate(m.tx)).map(toUpdate).reverse(),
      months: monthlyEvolution(account.initialBalance, moves, userDayKey(nowISO(), timeZone)),
    };
  }

  // O que a tela mostra antes de salvar. `updateId`: a atualização em correção,
  // que não conta para o próprio saldo anterior.
  async preview(
    accountId: string,
    tenantId: string,
    date: string,
    updateId?: string,
    timeZone = resolveTimeZone(undefined),
  ): Promise<BalanceUpdatePreview> {
    const account = await this.getOpenReserve(accountId, tenantId);
    const existing = updateId ? await this.getUpdate(updateId, account, tenantId) : null;
    const day = this.pastDay(date, timeZone);
    const draft = this.build(account, day, 0, null, existing);
    return this.measure(account, draft, tenantId, timeZone);
  }

  async create(
    accountId: string,
    tenantId: string,
    input: BalanceUpdateInput,
    timeZone = resolveTimeZone(undefined),
  ): Promise<BalanceUpdate> {
    const account = await this.getOpenReserve(accountId, tenantId);
    return this.save(account, tenantId, input, timeZone, null);
  }

  async update(
    accountId: string,
    updateId: string,
    tenantId: string,
    input: BalanceUpdateInput,
    timeZone = resolveTimeZone(undefined),
  ): Promise<BalanceUpdate> {
    const account = await this.getOpenReserve(accountId, tenantId);
    return this.save(account, tenantId, input, timeZone, await this.getUpdate(updateId, account, tenantId));
  }

  // Não exige que a conta ainda seja reserva: quem desmarcou precisa poder
  // desfazer uma atualização antiga.
  async remove(accountId: string, updateId: string, tenantId: string): Promise<void> {
    const account = await this.getOpen(accountId, tenantId);
    await this.getUpdate(updateId, account, tenantId);
    await this.transactionsRepo.update(updateId, { status: TransactionStatus.CANCELED, updatedAt: nowISO() }, tenantId);
  }

  private save(
    account: Account,
    tenantId: string,
    input: BalanceUpdateInput,
    timeZone: string,
    existing: FinancialTransaction | null,
  ): Promise<BalanceUpdate> {
    const day = this.pastDay(input.date, timeZone);
    const reason = input.reason?.trim() || null;
    return runInTransaction(async () => {
      // A diferença é sempre medida aqui, nunca recebida da tela: algo pode ter
      // mudado desde a prévia, e o saldo final tem de ser o informado.
      const { previousBalance } = await this.measure(account, this.build(account, day, 0, reason, existing), tenantId, timeZone);
      const tx = this.build(account, day, input.balance - previousBalance, reason, existing);
      if (existing) {
        const { id, tenantId: _tenant, createdAt: _created, ...patch } = tx;
        await this.transactionsRepo.update(id, patch, tenantId);
      } else {
        await this.transactionsRepo.create(tx);
      }
      return toUpdate({ tx, day, delta: signedAmount(tx, account.id), before: previousBalance, after: input.balance });
    });
  }

  private async measure(
    account: Account,
    draft: FinancialTransaction,
    tenantId: string,
    timeZone: string,
  ): Promise<BalanceUpdatePreview> {
    const others = (await this.transactionsRepo.findAll(tenantId)).filter((t) => t.id !== draft.id);
    const moves = reserveTimeline(account, [...others, draft], timeZone);
    const { before } = moves.find((m) => m.tx.id === draft.id) as ReserveMove;
    return { previousBalance: before, laterMovements: moves[moves.length - 1].after - before };
  }

  private build(
    account: Account,
    day: string,
    difference: number,
    reason: string | null,
    existing: FinancialTransaction | null,
  ): FinancialTransaction {
    const now = nowISO();
    const date = `${day}T12:00:00.000Z`;
    const down = difference < 0;
    return {
      id: existing?.id ?? generateId(),
      tenantId: account.tenantId,
      type: TransactionType.ADJUSTMENT,
      description: DESCRIPTION,
      categoryId: null,
      amount: Math.abs(difference),
      expectedDate: date,
      actualDate: date,
      status: down ? TransactionStatus.PAID : TransactionStatus.RECEIVED,
      sourceAccountId: down ? account.id : null,
      targetAccountId: down ? null : account.id,
      originType: null,
      originId: null,
      transferGroupId: null,
      notes: reason,
      recurrence: RecurrenceType.UNIQUE,
      recurringGroupId: null,
      recurringActive: true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
  }

  private pastDay(date: string, timeZone: string): string {
    const day = checkPastDay(date, timeZone);
    if (day === 'future') {
      throw new AppError('A data da atualização não pode ser futura.', 400, 'account.balanceUpdateInFuture');
    }
    if (day === 'invalid' || day < FIRST_DAY) {
      throw new AppError('Data inválida.', 400, 'account.balanceUpdateInvalidDate');
    }
    return day;
  }

  private async getOpen(id: string, tenantId: string): Promise<Account> {
    const account = await this.accountsRepo.findById(id, tenantId);
    if (account && isClosed(account)) throw closedAccountError(account);
    if (!account || !account.active) throw new AppError('Conta não encontrada', 404, 'account.notFound');
    return account;
  }

  private async getOpenReserve(id: string, tenantId: string): Promise<Account> {
    const account = await this.getOpen(id, tenantId);
    if (!isReserve(account)) {
      throw new AppError('Só o saldo de uma reserva pode ser atualizado.', 400, 'account.balanceUpdateNotReserve');
    }
    return account;
  }

  private async getUpdate(id: string, account: Account, tenantId: string): Promise<FinancialTransaction> {
    const tx = await this.transactionsRepo.findById(id, tenantId);
    const owned = tx && isBalanceUpdate(tx) && (tx.sourceAccountId ?? tx.targetAccountId) === account.id;
    if (!owned || tx.status === TransactionStatus.CANCELED) {
      throw new AppError('Atualização de saldo não encontrada.', 404, 'account.balanceUpdateNotFound');
    }
    return tx;
  }
}

function toUpdate({ tx, day, delta, before, after }: ReserveMove): BalanceUpdate {
  return { id: tx.id, date: day, previousBalance: before, balance: after, difference: delta, reason: tx.notes };
}
