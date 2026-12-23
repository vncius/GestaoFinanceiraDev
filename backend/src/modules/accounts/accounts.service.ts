import { AppError } from '../../shared/errors/app-error';
import { generateId } from '../../shared/utils/id.utils';
import { nowISO } from '../../shared/utils/date.utils';
import { AccountsRepository } from './accounts.repository';
import { Account } from './accounts.types';
import { CreateAccountInput, UpdateAccountInput } from './accounts.schemas';
import { canHoldReserve, isReserve, reservesHeldIn } from './reserve.utils';
import { closedAccountError, isClosed } from './closed-account.utils';

export class AccountsService {
  constructor(private readonly repo: AccountsRepository) {}

  findAll(tenantId: string): Promise<Account[]> {
    return this.repo.findActive(tenantId);
  }

  async findById(id: string, tenantId: string): Promise<Account> {
    const account = await this.repo.findById(id, tenantId);
    if (account && isClosed(account)) throw closedAccountError(account);
    if (!account || !account.active) {
      throw new AppError('Conta não encontrada', 404, 'account.notFound');
    }
    return account;
  }

  async create(tenantId: string, input: CreateAccountInput): Promise<Account> {
    const now = nowISO();
    const id = generateId();
    const reserve = await this.resolveReserve(id, tenantId, input);
    // Sem validação de origem/destino aqui de propósito: uma regra
    // incompleta (enabled sem target) fica apenas inerte — createIncome/
    // receiveIncome no CashFlowService ignora regras sem target. A
    // validação de fato só entra em update(), quando o usuário configura a
    // regra pela tela de Contas com as duas contas já existentes.
    return this.repo.create({
      id,
      tenantId,
      name: input.name,
      accountTypeId: input.accountTypeId ?? null,
      initialBalance: input.initialBalance ?? 0,
      initialBalanceDate: input.initialBalanceDate ?? now,
      active: true,
      autoReserveEnabled: input.autoReserveEnabled ?? false,
      autoReservePercentage: input.autoReservePercentage ?? 0,
      autoReserveTargetAccountId: input.autoReserveTargetAccountId ?? null,
      invoiceTaxEnabled: input.invoiceTaxEnabled ?? false,
      invoiceTaxDefaultRateBps: input.invoiceTaxDefaultRateBps ?? null,
      invoiceTaxDueDay: input.invoiceTaxDueDay ?? 20,
      ...reserve,
      createdAt: now,
      updatedAt: now,
    });
  }

  async update(id: string, input: UpdateAccountInput, tenantId: string): Promise<Account> {
    const existing = await this.findById(id, tenantId);
    const enabled = input.autoReserveEnabled ?? existing.autoReserveEnabled;
    if (enabled) {
      const targetId = input.autoReserveTargetAccountId !== undefined
        ? input.autoReserveTargetAccountId
        : existing.autoReserveTargetAccountId;
      if (!targetId) {
        throw new AppError(
          'Selecione a conta de destino da reserva automática.',
          400,
          'account.autoReserveTargetRequired',
        );
      }
      if (targetId === id) {
        throw new AppError(
          'A conta de origem e destino da reserva automática devem ser diferentes.',
          400,
          'account.autoReserveSameAccount',
        );
      }
      const target = await this.repo.findById(targetId, tenantId);
      if (!target || !target.active) {
        throw new AppError(
          'Conta de destino da reserva automática não encontrada ou inativa.',
          404,
          'account.autoReserveTargetNotFound',
        );
      }
    }
    const reserve = await this.resolveReserve(id, tenantId, input, existing);
    return this.repo.update(id, { ...input, ...reserve, updatedAt: nowISO() }, tenantId);
  }

  // Marca de reserva e "guardada em", já validados. Sem nenhum dos dois no
  // pedido, não devolve nada: editar outro campo não mexe na reserva.
  private async resolveReserve(
    id: string,
    tenantId: string,
    input: Pick<UpdateAccountInput, 'isReserve' | 'heldInAccountId'>,
    existing?: Account,
  ): Promise<Pick<Account, 'isReserve' | 'heldInAccountId'>> {
    if (input.isReserve === undefined && input.heldInAccountId === undefined) return {};
    const reserve = input.isReserve ?? (existing ? isReserve(existing) : false);
    if (!reserve) return { isReserve: false, heldInAccountId: null };

    const accounts = await this.repo.findActive(tenantId);
    if (!existing || !isReserve(existing)) {
      this.assertHoldsNoReserve(accounts, id);
      if (!accounts.some((a) => a.id !== id && !isReserve(a))) {
        throw new AppError(
          'Você precisa de pelo menos uma conta que não seja reserva.',
          409,
          'account.reserveNeedsAccount',
        );
      }
    }

    const heldInAccountId =
      (input.heldInAccountId !== undefined ? input.heldInAccountId : existing?.heldInAccountId) ?? null;
    // Buscar entre as ativas do próprio tenant já recusa conta inativa ou de outro usuário.
    if (heldInAccountId && !canHoldReserve(accounts.find((a) => a.id === heldInAccountId), id)) {
      throw new AppError(
        'A reserva só pode ser guardada em outra conta ativa que não seja reserva.',
        400,
        'account.reserveHolderInvalid',
      );
    }
    return { isReserve: true, heldInAccountId };
  }

  private assertHoldsNoReserve(accounts: Account[], id: string): void {
    const held = reservesHeldIn(accounts, id);
    if (held.length === 0) return;
    const names = held.map((a) => a.name).join(', ');
    throw new AppError(
      `Esta conta guarda: ${names}. Abra cada reserva em Configurações → Contas e troque o "Guardada em" antes de continuar.`,
      409,
      'account.holdsReservesCannotMark',
      { reserves: names },
    );
  }
}
