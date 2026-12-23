import { AppError } from '../../shared/errors/app-error';
import { Account } from './accounts.types';

// Conta encerrada = inativa com data de encerramento (etapa 6 de
// docs/analise-organizacao/2-proposta.md). Por ser inativa, já some do que só usa
// contas ativas; o histórico continua nos consolidados e nada nela muda até ser
// reaberta. Inativa sem a data é uma conta desativada antes desta etapa.
type StatusFields = Pick<Account, 'active' | 'closedAt'>;

export const isClosed = (a: StatusFields): boolean => !a.active && !!a.closedAt;

// Contas que contam em "Todas as contas" e no relatório.
export const keepsHistory = (a: StatusFields): boolean => a.active || isClosed(a);

interface AccountsReader {
  findById(id: string, tenantId: string): Promise<Account | null>;
}

export async function findClosedAccount(
  repo: AccountsReader,
  tenantId: string,
  ids: (string | null | undefined)[],
): Promise<Account | null> {
  for (const id of new Set(ids)) {
    const account = id ? await repo.findById(id, tenantId) : null;
    if (account && isClosed(account)) return account;
  }
  return null;
}

export function closedAccountError(account: Pick<Account, 'name'>): AppError {
  return new AppError(
    `A conta ${account.name} está encerrada. Para lançar ou mudar algo nela, reabra a conta em Configurações → Contas.`,
    409,
    'account.closed',
    { account: account.name },
  );
}

export async function assertAccountsOpen(
  repo: AccountsReader,
  tenantId: string,
  ids: (string | null | undefined)[],
): Promise<void> {
  const closed = await findClosedAccount(repo, tenantId, ids);
  if (closed) throw closedAccountError(closed);
}
