import { AppError } from '../../shared/errors/app-error';
import { generateId } from '../../shared/utils/id.utils';
import { monthKey, monthYearOf, nowISO, toDateOnly } from '../../shared/utils/date.utils';
import { paymentDate, todayKey } from '../../shared/utils/user-day.utils';
import { FinancialTransactionsRepository } from '../financial-transactions/financial-transactions.repository';
import {
  FinancialTransaction,
  OriginType,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
} from '../financial-transactions/financial-transactions.types';
import { runInTransaction } from '../../shared/persistence/mongo-transaction';
import { AccountsRepository } from '../accounts/accounts.repository';
import { assertAccountsOpen, closedAccountError, findClosedAccount } from '../accounts/closed-account.utils';
import { CreateTransferInput, UpdateTransferInput } from './transfers.schemas';
import { TransferPair } from './transfers.types';
import {
  buildOccurrence,
  formatRecurringMonth,
  groupTransferSeries,
  isMonthlyTransfer,
  isPendingPair,
  occurrenceDate,
  occurrenceKey,
  TransferSeries,
} from './transfer-series.utils';
import { DeleteScope } from '../../shared/types/recurrence.types';

export class TransfersService {
  constructor(
    private readonly transactionsRepo: FinancialTransactionsRepository,
    private readonly accountsRepo: AccountsRepository,
  ) {}

  async createTransfer(tenantId: string, input: CreateTransferInput, timeZone?: string): Promise<TransferPair> {
    await this.assertDifferentActiveAccounts(tenantId, input.sourceAccountId, input.targetAccountId);
    return this.createTransferPair(tenantId, {
      ...input,
      originType: OriginType.TRANSFER,
      originId: null,
    }, timeZone);
  }

  // Reserva automática (E8): mesma mecânica de par de transações, mas
  // originada pelo recebimento de uma entrada (originType/originId ligam de
  // volta a ela para o cascade de reversão em applyAutoReserve/cascadeRevertForOrigin).
  // Não valida contas aqui — quem decide se a regra é aplicável é o chamador
  // (CashFlowService), que já leu a conta de origem para calcular o valor.
  async createAutoReserveTransfer(
    tenantId: string,
    input: {
      sourceAccountId: string;
      targetAccountId: string;
      amount: number;
      date: string;
      description: string;
      originId: string;
    },
  ): Promise<TransferPair> {
    return this.createTransferPair(tenantId, {
      ...input,
      notes: null,
      originType: OriginType.AUTO_RESERVE,
      originId: input.originId,
      settled: true,
    });
  }

  private async createTransferPair(
    tenantId: string,
    input: {
      sourceAccountId: string;
      targetAccountId: string;
      amount: number;
      date: string;
      description: string;
      notes?: string | null;
      originType: OriginType;
      originId: string | null;
      // Força o par a nascer efetivado independente da data — usado pela
      // reserva automática, que deriva de uma entrada já recebida.
      settled?: boolean;
      recurrence?: RecurrenceType;
    },
    timeZone?: string,
  ): Promise<TransferPair> {
    const now = nowISO();
    const transferGroupId = generateId();
    const outgoingId = generateId();
    const incomingId = generateId();
    const monthly = input.recurrence === RecurrenceType.FIXED;
    const { month, year, day } = monthYearOf(input.date);
    const base = {
      tenantId,
      type: TransactionType.TRANSFER,
      description: input.description,
      categoryId: null,
      amount: input.amount,
      expectedDate: input.date,
      originType: input.originType,
      originId: input.originId,
      transferGroupId,
      notes: input.notes ?? null,
      recurrence: monthly ? RecurrenceType.FIXED : RecurrenceType.UNIQUE,
      recurringGroupId: monthly ? outgoingId : null,
      recurringActive: true,
      ...(monthly ? { recurringMonth: formatRecurringMonth(month, year), recurringDay: day } : {}),
      createdAt: now,
      updatedAt: now,
    };

    // Com data de hoje ou passada as duas pernas nascem já efetivadas (D5):
    // uma transferência entre contas próprias representa um movimento que já
    // aconteceu. Com data futura é uma programação — nasce PREVISTA (PENDING
    // nas duas pernas), fica fora dos saldos realizados e só entra neles
    // quando o usuário a efetiva pelo joinha (settleTransfer).
    // A fixa mensal é uma obrigação: nasce pendente em qualquer data.
    const settled = input.settled ?? (!monthly && !this.isScheduledForFuture(input.date, timeZone));

    // As duas pernas nascem juntas ou não nascem: sem a transação, uma falha
    // entre os dois inserts deixaria metade de uma transferência no banco.
    return runInTransaction(async () => {
      const outgoing = await this.transactionsRepo.create({
        ...base,
        id: outgoingId,
        status: settled ? TransactionStatus.PAID : TransactionStatus.PENDING,
        actualDate: settled ? input.date : null,
        sourceAccountId: input.sourceAccountId,
        targetAccountId: null,
      });
      const incoming = await this.transactionsRepo.create({
        ...base,
        id: incomingId,
        status: settled ? TransactionStatus.RECEIVED : TransactionStatus.PENDING,
        actualDate: settled ? input.date : null,
        sourceAccountId: null,
        targetAccountId: input.targetAccountId,
      });

      return { transferGroupId, outgoing, incoming };
    });
  }

  async updateTransfer(
    transferGroupId: string,
    tenantId: string,
    input: UpdateTransferInput,
    scope?: DeleteScope,
    timeZone?: string,
  ): Promise<TransferPair> {
    const [outgoing, incoming] = await this.getLegsChecked(transferGroupId, tenantId);

    const nextSourceAccountId = input.sourceAccountId ?? outgoing.sourceAccountId!;
    const nextTargetAccountId = input.targetAccountId ?? incoming.targetAccountId!;
    const closed = await findClosedAccount(this.accountsRepo, tenantId, [outgoing.sourceAccountId, incoming.targetAccountId]);
    if (closed) {
      // Só o que não mexe no saldo dela: a tela reenvia valor, contas e data.
      const movesMoney =
        nextSourceAccountId !== outgoing.sourceAccountId ||
        nextTargetAccountId !== incoming.targetAccountId ||
        (input.amount !== undefined && input.amount !== outgoing.amount) ||
        (input.date !== undefined &&
          input.date.slice(0, 10) !== outgoing.expectedDate.slice(0, 10) &&
          this.isScheduledForFuture(input.date, timeZone));
      if (movesMoney) throw closedAccountError(closed);
      // "Este e os próximos" não pode levar a conta encerrada aos meses que já são de outra.
      input = { ...input, sourceAccountId: undefined, targetAccountId: undefined };
    } else if (input.sourceAccountId || input.targetAccountId) {
      await this.assertDifferentActiveAccounts(tenantId, nextSourceAccountId, nextTargetAccountId);
    }

    if (isMonthlyTransfer(outgoing)) {
      if (!scope) {
        throw new AppError(
          'Informe se deseja alterar apenas a referência atual ou também as futuras.',
          400,
          'transaction.updateScopeRequired',
        );
      }
      await this.keepSeriesValues(tenantId, outgoing, input, scope);
      if (scope === 'CURRENT_AND_FUTURE') return this.updateSeriesFrom(outgoing, incoming, tenantId, input);
    }

    const now = nowISO();
    const sharedPatch: Partial<FinancialTransaction> = { updatedAt: now };
    if (input.description !== undefined) sharedPatch.description = input.description;
    if (input.amount !== undefined) sharedPatch.amount = input.amount;
    if (input.notes !== undefined) sharedPatch.notes = input.notes ?? null;
    // A tela reenvia a data sem mudança: não é motivo para desmarcar o que foi
    // feito adiantado nem para trocar o dia do pagamento.
    const dateKept = input.date?.slice(0, 10) === outgoing.expectedDate.slice(0, 10);
    if (input.date !== undefined && !dateKept) {
      sharedPatch.expectedDate = input.date;
      if (this.isScheduledForFuture(input.date, timeZone)) {
        // Empurrar a transferência para o futuro a devolve à condição de
        // prevista nas duas pontas — senão o valor continuaria pesando no
        // saldo realizado de um movimento que ainda não aconteceu.
        sharedPatch.status = TransactionStatus.PENDING;
        sharedPatch.actualDate = null;
      } else if (outgoing.actualDate?.slice(0, 10) === outgoing.expectedDate.slice(0, 10)) {
        // Feita no próprio dia previsto: mover a data move os dois. Um dia de
        // pagamento diferente foi informado (ou marcado) à parte e fica.
        sharedPatch.actualDate = input.date;
      }
    }

    return runInTransaction(async () => {
      const updatedOutgoing = await this.transactionsRepo.update(
        outgoing.id,
        { ...sharedPatch, sourceAccountId: nextSourceAccountId },
        tenantId,
      );
      const updatedIncoming = await this.transactionsRepo.update(
        incoming.id,
        { ...sharedPatch, targetAccountId: nextTargetAccountId },
        tenantId,
      );

      return { transferGroupId, outgoing: updatedOutgoing, incoming: updatedIncoming };
    });
  }

  async deleteTransfer(transferGroupId: string, tenantId: string, scope?: DeleteScope): Promise<void> {
    const group = await this.transactionsRepo.findByTransferGroup(tenantId, transferGroupId);
    const [leg] = group;
    await this.assertLegsOpen(tenantId, group.filter((t) => t.status !== TransactionStatus.CANCELED));
    if (leg && isMonthlyTransfer(leg)) {
      if (!scope) {
        throw new AppError(
          'Informe se deseja excluir apenas a referência atual ou também as futuras.',
          400,
          'transaction.deleteScopeRequired',
        );
      }
      if (scope === 'CURRENT_AND_FUTURE') return this.endSeriesFrom(leg, tenantId);
      // Já excluída junto com outro mês da série ("Limpar mês"): nada a fazer.
      if (leg.status === TransactionStatus.CANCELED) return;
    }

    const legs = await this.getLegsChecked(transferGroupId, tenantId);
    if (legs.some((leg) => leg.status !== TransactionStatus.PENDING)) {
      throw new AppError(
        'Transferências já efetivadas não podem ser excluídas. Reverta primeiro.',
        400,
        'transfer.settledCannotDelete',
      );
    }

    const now = nowISO();
    await runInTransaction(async () => {
      for (const leg of legs) {
        await this.transactionsRepo.update(leg.id, { status: TransactionStatus.CANCELED, updatedAt: now }, tenantId);
      }
    });
  }

  // Efetivação pelo joinha, espelhando payPayment/receiveIncome: as duas
  // pernas passam a PAID/RECEIVED na mesma operação, para que origem e
  // destino nunca fiquem com status divergentes.
  async settleTransfer(transferGroupId: string, tenantId: string, actualDate?: string, timeZone?: string): Promise<TransferPair> {
    const [outgoing, incoming] = await this.getLegsChecked(transferGroupId, tenantId);
    if (this.isSettled(outgoing) && this.isSettled(incoming)) {
      throw new AppError('Transferência já foi efetivada.', 400, 'transfer.alreadySettled');
    }
    await this.assertLegsOpen(tenantId, [outgoing, incoming]);

    const now = nowISO();
    // A data informada é a do pagamento: o mês do par (expectedDate e
    // recurringMonth) não muda.
    const paidAt = actualDate ? paymentDate(actualDate, timeZone) : now;
    return runInTransaction(async () => {
      const updatedOutgoing = await this.transactionsRepo.update(
        outgoing.id,
        { status: TransactionStatus.PAID, actualDate: paidAt, updatedAt: now },
        tenantId,
      );
      const updatedIncoming = await this.transactionsRepo.update(
        incoming.id,
        { status: TransactionStatus.RECEIVED, actualDate: paidAt, updatedAt: now },
        tenantId,
      );
      return { transferGroupId, outgoing: updatedOutgoing, incoming: updatedIncoming };
    });
  }

  async revertTransfer(transferGroupId: string, tenantId: string): Promise<TransferPair> {
    const [outgoing, incoming] = await this.getLegsChecked(transferGroupId, tenantId);
    if (!this.isSettled(outgoing) || !this.isSettled(incoming)) {
      throw new AppError(
        'Apenas transferências efetivadas podem ser revertidas.',
        400,
        'transfer.notSettledCannotRevert',
      );
    }

    await this.assertLegsOpen(tenantId, [outgoing, incoming]);
    const [updatedOutgoing, updatedIncoming] = await this.setLegsPending(outgoing, incoming, tenantId);
    return { transferGroupId, outgoing: updatedOutgoing, incoming: updatedIncoming };
  }

  // Corrige o dia de uma transferência já feita, nas duas pontas.
  async setPaymentDate(transferGroupId: string, tenantId: string, actualDate: string, timeZone?: string): Promise<TransferPair> {
    const [outgoing, incoming] = await this.getLegsChecked(transferGroupId, tenantId);
    if (!this.isSettled(outgoing) || !this.isSettled(incoming)) {
      throw new AppError('Só dá para corrigir a data do que já foi pago ou recebido.', 400, 'transaction.notSettledCannotDate');
    }
    const patch = { actualDate: paymentDate(actualDate, timeZone), updatedAt: nowISO() };
    return runInTransaction(async () => ({
      transferGroupId,
      outgoing: await this.transactionsRepo.update(outgoing.id, patch, tenantId),
      incoming: await this.transactionsRepo.update(incoming.id, patch, tenantId),
    }));
  }

  // ─── Transferência fixa mensal ───────────────────────────────────────────────

  // Cria os pares que faltam até o mês pedido, como as séries fixas do fluxo de
  // caixa. `all` é o que o chamador já leu do tenant.
  async ensureMonthlyTransfers(
    tenantId: string,
    month: number,
    year: number,
    all: FinancialTransaction[],
  ): Promise<void> {
    const targetKey = monthKey(month, year);
    const due = groupTransferSeries(all).filter((s) => s.active && s.lastKey < targetKey);
    for (const series of due) {
      const last = series.occurrences.at(-1);
      // Sem nenhum par completo não dá para saber a outra conta.
      if (!last) continue;
      if (!(await this.areActive(tenantId, last.outgoing.sourceAccountId, last.incoming.targetAccountId))) continue;
      await this.generateThrough(series, targetKey);
    }
  }

  private async generateThrough(series: TransferSeries, targetKey: number): Promise<void> {
    const source = series.occurrences.at(-1);
    if (!source) return;
    for (let key = series.lastKey + 1; key <= targetKey; key++) {
      const pair = buildOccurrence(source, key, nowISO());
      try {
        await runInTransaction(() => this.transactionsRepo.createMany(pair));
      } catch (err) {
        // Outro pedido gerou este mês ao mesmo tempo: o par dele já serve.
        if ((err as { code?: number } | null)?.code !== 11000) throw err;
      }
    }
  }

  // Os meses novos copiam o último mês da série. Antes de uma edição que tiraria
  // dele os valores certos, garante um mês pendente adiante:
  // - "só este" no último mês: sem isso, a mudança passaria para os próximos;
  // - "este e os próximos" com o último já feito ou excluído: ele não muda, e os
  //   próximos nasceriam com os valores antigos.
  private async keepSeriesValues(
    tenantId: string,
    leg: FinancialTransaction,
    input: UpdateTransferInput,
    scope: DeleteScope,
  ): Promise<void> {
    const series = await this.loadSeries(tenantId, leg);
    const last = series?.occurrences.at(-1);
    if (!series?.active || !last) return;
    const current = scope === 'CURRENT';
    const needed = current ? last.outgoing.transferGroupId === leg.transferGroupId : !isPendingPair(last);
    if (!needed) return;
    const next = current ? {} : input;
    const active = await this.areActive(
      tenantId,
      next.sourceAccountId ?? last.outgoing.sourceAccountId,
      next.targetAccountId ?? last.incoming.targetAccountId,
    );
    if (active) await this.generateThrough(series, series.lastKey + 1);
  }

  // "Este e os próximos": muda os pares pendentes do mês escolhido em diante, nas
  // duas pontas. O que já foi feito não muda, nem o próprio mês escolhido.
  private async updateSeriesFrom(
    outgoing: FinancialTransaction,
    incoming: FinancialTransaction,
    tenantId: string,
    input: UpdateTransferInput,
  ): Promise<TransferPair> {
    const fromKey = occurrenceKey(outgoing);
    const pairs = ((await this.loadSeries(tenantId, outgoing))?.occurrences ?? []).filter(
      (o) => o.key >= fromKey && isPendingPair(o),
    );

    const patch: Partial<FinancialTransaction> = { updatedAt: nowISO() };
    if (input.description !== undefined) patch.description = input.description;
    if (input.amount !== undefined) patch.amount = input.amount;
    if (input.notes !== undefined) patch.notes = input.notes ?? null;

    // Mudar o dia vale para os próximos; levar este para outro mês, só para ele.
    // A tela reenvia a data mesmo sem mudança (28/02 numa série do dia 31).
    const newDate =
      input.date !== undefined && input.date.slice(0, 10) !== outgoing.expectedDate.slice(0, 10)
        ? input.date
        : null;
    const parts = newDate ? monthYearOf(newDate) : null;
    const newDay = parts && monthKey(parts.month, parts.year) === fromKey ? parts.day : null;

    const result: TransferPair = { transferGroupId: outgoing.transferGroupId as string, outgoing, incoming };
    await runInTransaction(async () => {
      for (const pair of pairs) {
        const chosen = pair.outgoing.id === outgoing.id;
        const shared = {
          ...patch,
          ...(newDay ? { recurringDay: newDay, expectedDate: occurrenceDate(pair.key, newDay) } : {}),
          ...(chosen && newDate ? { expectedDate: newDate } : {}),
        };
        const updatedOutgoing = await this.transactionsRepo.update(
          pair.outgoing.id,
          { ...shared, ...(input.sourceAccountId ? { sourceAccountId: input.sourceAccountId } : {}) },
          tenantId,
        );
        const updatedIncoming = await this.transactionsRepo.update(
          pair.incoming.id,
          { ...shared, ...(input.targetAccountId ? { targetAccountId: input.targetAccountId } : {}) },
          tenantId,
        );
        if (chosen) Object.assign(result, { outgoing: updatedOutgoing, incoming: updatedIncoming });
      }
    });
    return result;
  }

  // Encerra a série: exclui os pendentes do mês escolhido em diante e não gera
  // mais nenhum. O que já foi feito fica.
  private async endSeriesFrom(leg: FinancialTransaction, tenantId: string): Promise<void> {
    const series = await this.loadSeries(tenantId, leg);
    if (!series) return;
    const fromKey = occurrenceKey(leg);
    const settledGroups = new Set(series.legs.filter((t) => this.isSettled(t)).map((t) => t.transferGroupId));
    const now = nowISO();
    await runInTransaction(async () => {
      for (const t of series.legs) {
        const cancel =
          t.status === TransactionStatus.PENDING &&
          occurrenceKey(t) >= fromKey &&
          !settledGroups.has(t.transferGroupId);
        if (!cancel && t.recurringActive === false) continue;
        await this.transactionsRepo.update(
          t.id,
          { recurringActive: false, ...(cancel ? { status: TransactionStatus.CANCELED } : {}), updatedAt: now },
          tenantId,
        );
      }
    });
  }

  private async loadSeries(tenantId: string, leg: FinancialTransaction): Promise<TransferSeries | undefined> {
    const all = await this.transactionsRepo.findAll(tenantId);
    return groupTransferSeries(all.filter((t) => t.recurringGroupId === leg.recurringGroupId))[0];
  }

  private async areActive(tenantId: string, ...accountIds: (string | null)[]): Promise<boolean> {
    const accounts = await Promise.all(accountIds.map((id) => (id ? this.accountsRepo.findById(id, tenantId) : null)));
    return accounts.every((a) => a?.active);
  }

  // ─── Reserva automática (E8) ─────────────────────────────────────────────────

  // Desfazer ou excluir uma entrada desfaz a reserva automática dela. Se a
  // reserva foi para uma conta já encerrada, a entrada também fica travada.
  async assertOriginOpen(tenantId: string, originId: string): Promise<void> {
    const legs = await this.transactionsRepo.findByOrigin(tenantId, OriginType.AUTO_RESERVE, originId);
    await this.assertLegsOpen(tenantId, legs.filter((t) => t.status !== TransactionStatus.CANCELED));
  }

  // Estorno/reversão da entrada que originou a reserva: desfaz a
  // transferência em cascata. Tolerante (nunca lança) — chamado
  // automaticamente pelo CashFlowService, não por uma ação explícita do
  // usuário sobre a própria transferência.
  async cascadeRevertForOrigin(tenantId: string, originId: string): Promise<void> {
    const legs = (await this.transactionsRepo.findByOrigin(tenantId, OriginType.AUTO_RESERVE, originId)).filter(
      (t) => t.type === TransactionType.TRANSFER && t.status !== TransactionStatus.CANCELED,
    );
    const outgoing = legs.find((t) => t.sourceAccountId !== null);
    const incoming = legs.find((t) => t.targetAccountId !== null);
    if (!outgoing || !incoming) return;
    if (!this.isSettled(outgoing) || !this.isSettled(incoming)) return;
    await this.setLegsPending(outgoing, incoming, tenantId);
  }

  // Exclusão da entrada que originou a reserva: cancela as duas pernas em
  // cascata. Sem isso elas sobrariam órfãs — sem origem, previstas para
  // sempre e somando nos previstos dos dois fluxos de caixa. Tolerante
  // (nunca lança), como cascadeRevertForOrigin.
  async cascadeCancelForOrigin(tenantId: string, originId: string): Promise<void> {
    const legs = (await this.transactionsRepo.findByOrigin(tenantId, OriginType.AUTO_RESERVE, originId)).filter(
      (t) => t.type === TransactionType.TRANSFER && t.status !== TransactionStatus.CANCELED,
    );
    const now = nowISO();
    await runInTransaction(async () => {
      for (const leg of legs) {
        await this.transactionsRepo.update(leg.id, { status: TransactionStatus.CANCELED, updatedAt: now }, tenantId);
      }
    });
  }

  // Reaplica a reserva ligada a uma entrada: cria o par na primeira vez;
  // numa entrada recebida -> revertida -> recebida de novo, reconfirma o par
  // já existente (com valor/data atualizados) em vez de duplicar.
  async resettleByOrigin(
    tenantId: string,
    originId: string,
    input: { sourceAccountId: string; targetAccountId: string; amount: number; date: string; description: string },
  ): Promise<TransferPair> {
    // Pernas canceladas ficam de fora: se o usuário excluiu a reserva, um
    // novo recebimento gera um par novo em vez de ressuscitar o excluído.
    const legs = (await this.transactionsRepo.findByOrigin(tenantId, OriginType.AUTO_RESERVE, originId)).filter(
      (t) => t.type === TransactionType.TRANSFER && t.status !== TransactionStatus.CANCELED,
    );
    const outgoing = legs.find((t) => t.sourceAccountId !== null);
    const incoming = legs.find((t) => t.targetAccountId !== null);
    if (!outgoing || !incoming) {
      return this.createAutoReserveTransfer(tenantId, { ...input, originId });
    }
    // Já feita com uma conta que foi encerrada depois: fica como está.
    if (await findClosedAccount(this.accountsRepo, tenantId, [outgoing.sourceAccountId, incoming.targetAccountId])) {
      return { transferGroupId: outgoing.transferGroupId as string, outgoing, incoming };
    }

    const now = nowISO();
    return runInTransaction(async () => {
      const updatedOutgoing = await this.transactionsRepo.update(
        outgoing.id,
        { status: TransactionStatus.PAID, amount: input.amount, expectedDate: input.date, actualDate: input.date, updatedAt: now },
        tenantId,
      );
      const updatedIncoming = await this.transactionsRepo.update(
        incoming.id,
        { status: TransactionStatus.RECEIVED, amount: input.amount, expectedDate: input.date, actualDate: input.date, updatedAt: now },
        tenantId,
      );
      return { transferGroupId: outgoing.transferGroupId as string, outgoing: updatedOutgoing, incoming: updatedIncoming };
    });
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  private isSettled(t: FinancialTransaction): boolean {
    return t.status === TransactionStatus.PAID || t.status === TransactionStatus.RECEIVED;
  }

  // Compara só a parte YYYY-MM-DD (como balance.utils) para não sofrer o
  // offset UTC-vs-local: "2026-08-10T00:00:00Z" é 09/08 21:00 em UTC-3 e uma
  // comparação por Date classificaria a data de hoje como passada. Hoje é o
  // dia do usuário, não o do servidor.
  private isScheduledForFuture(date: string, timeZone?: string): boolean {
    return toDateOnly(date) > todayKey(timeZone);
  }

  private async setLegsPending(
    outgoing: FinancialTransaction,
    incoming: FinancialTransaction,
    tenantId: string,
  ): Promise<[FinancialTransaction, FinancialTransaction]> {
    const now = nowISO();
    return runInTransaction(async () => {
      const updatedOutgoing = await this.transactionsRepo.update(
        outgoing.id,
        { status: TransactionStatus.PENDING, actualDate: null, updatedAt: now },
        tenantId,
      );
      const updatedIncoming = await this.transactionsRepo.update(
        incoming.id,
        { status: TransactionStatus.PENDING, actualDate: null, updatedAt: now },
        tenantId,
      );
      return [updatedOutgoing, updatedIncoming] as [FinancialTransaction, FinancialTransaction];
    });
  }

  private async assertDifferentActiveAccounts(
    tenantId: string,
    sourceAccountId: string,
    targetAccountId: string,
  ): Promise<void> {
    if (sourceAccountId === targetAccountId) {
      throw new AppError('A conta de origem e destino devem ser diferentes.', 400, 'transfer.sameAccount');
    }
    await assertAccountsOpen(this.accountsRepo, tenantId, [sourceAccountId, targetAccountId]);
    const [source, target] = await Promise.all([
      this.accountsRepo.findById(sourceAccountId, tenantId),
      this.accountsRepo.findById(targetAccountId, tenantId),
    ]);
    if (!source || !source.active) {
      throw new AppError('Conta de origem não encontrada ou inativa.', 404, 'transfer.sourceAccountNotFound');
    }
    if (!target || !target.active) {
      throw new AppError('Conta de destino não encontrada ou inativa.', 404, 'transfer.targetAccountNotFound');
    }
  }

  private assertLegsOpen(tenantId: string, legs: FinancialTransaction[]): Promise<void> {
    return assertAccountsOpen(this.accountsRepo, tenantId, legs.flatMap((t) => [t.sourceAccountId, t.targetAccountId]));
  }

  private async getLegsChecked(
    transferGroupId: string,
    tenantId: string,
  ): Promise<[FinancialTransaction, FinancialTransaction]> {
    const legs = (await this.transactionsRepo.findByTransferGroup(tenantId, transferGroupId)).filter(
      (t) => t.type === TransactionType.TRANSFER,
    );
    const outgoing = legs.find((t) => t.sourceAccountId !== null);
    const incoming = legs.find((t) => t.targetAccountId !== null);
    if (legs.length !== 2 || !outgoing || !incoming) {
      throw new AppError('Transferência não encontrada.', 404, 'transfer.notFound');
    }
    if (outgoing.status === TransactionStatus.CANCELED || incoming.status === TransactionStatus.CANCELED) {
      throw new AppError('Transferências excluídas não podem ser alteradas.', 400, 'transfer.canceledCannotEdit');
    }
    return [outgoing, incoming];
  }
}
