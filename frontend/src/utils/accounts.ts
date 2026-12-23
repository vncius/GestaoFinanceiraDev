import { Account } from '../types';

// Reserva é uma conta com uma marca: fica fora do seletor e das listas de contas
// comuns, e aparece como a parte separada do saldo.
export const isReserveAccount = (a: Pick<Account, 'isReserve'>): boolean => a.isReserve === true;

// Contas comuns. `keepId` mantém na lista uma reserva que já é a escolha atual
// (ex.: cartão antigo pago por ela), para um formulário não trocá-la calado.
export function regularAccounts<T extends Pick<Account, 'id' | 'isReserve'>>(accounts: T[], keepId?: string | null): T[] {
  return accounts.filter((a) => !isReserveAccount(a) || a.id === keepId);
}

// Encerrada tem a data; inativa sem ela é uma conta desativada antes de existir
// o encerramento.
export const isClosedAccount = (a: Pick<Account, 'active' | 'closedAt'>): boolean => !a.active && !!a.closedAt;

// Conta encerrada entre os ids dados (as pontas de um item), se houver.
export function closedAmong<T extends Pick<Account, 'id' | 'active' | 'closedAt'>>(
  accounts: T[],
  ...ids: (string | null | undefined)[]
): T | undefined {
  return accounts.find((a) => isClosedAccount(a) && ids.includes(a.id));
}

// "28/02/2027", no dia de quem está usando.
export function closedOn(a: Pick<Account, 'active' | 'closedAt'>): string | null {
  if (!isClosedAccount(a)) return null;
  const d = new Date(a.closedAt as string);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}
