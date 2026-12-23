import { Account } from './accounts.types';

// Reserva é uma conta com uma marca (etapa 3 de docs/analise-organizacao/2-proposta.md):
// os lançamentos e o saldo funcionam como em qualquer conta; muda só como ela
// é somada e mostrada. Contas anteriores não têm os campos, e valem como comuns.
type ReserveFields = Pick<Account, 'id' | 'active' | 'isReserve' | 'heldInAccountId'>;

export const isReserve = (a: Pick<Account, 'isReserve'>): boolean => a.isReserve === true;

// Reservas ativas guardadas em uma conta. A soma dos saldos delas é o
// "reservado" da conta; livre + reservado é o que o banco mostra.
export function reservesHeldIn<T extends ReserveFields>(accounts: T[], accountId: string): T[] {
  return accounts.filter((a) => a.active && isReserve(a) && a.heldInAccountId === accountId);
}

// "Guardada em" só pode apontar para outra conta, comum e ativa.
export function canHoldReserve(target: ReserveFields | null | undefined, reserveId: string): boolean {
  return !!target && target.active && !isReserve(target) && target.id !== reserveId;
}

// Para dados vindos de fora (backup): uma referência que não vale vira "fora das
// contas do app", em vez de sumir do "no banco" sem explicação. Conta sem os
// campos (backup antigo) passa intacta.
export function withValidHolder(accounts: Account[]): Account[] {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return accounts.map((a) => {
    if (!a.heldInAccountId) return a;
    const valid = isReserve(a) && canHoldReserve(byId.get(a.heldInAccountId), a.id);
    return valid ? a : { ...a, heldInAccountId: null };
  });
}
