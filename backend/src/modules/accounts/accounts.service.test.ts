import { randomUUID } from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AccountsService } from './accounts.service';
import { AccountsRepository } from './accounts.repository';
import { Account } from './accounts.types';
import { createAccountSchema, updateAccountSchema } from './accounts.schemas';

const TENANT_ID = 'test-tenant-1';

class FakeAccountsRepo implements AccountsRepository {
  items: Account[] = [];

  async findAll(tenantId: string): Promise<Account[]> {
    return this.items.filter((i) => i.tenantId === tenantId);
  }

  async findActive(tenantId: string): Promise<Account[]> {
    return this.items.filter((i) => i.tenantId === tenantId && i.active);
  }

  async findById(id: string, tenantId: string): Promise<Account | null> {
    return this.items.find((i) => i.id === id && i.tenantId === tenantId) ?? null;
  }

  async create(data: Account): Promise<Account> {
    this.items.push(data);
    return data;
  }

  async update(id: string, data: Partial<Account>, tenantId: string): Promise<Account> {
    const index = this.items.findIndex((i) => i.id === id && i.tenantId === tenantId);
    if (index === -1) throw new Error(`not found: ${id}`);
    this.items[index] = { ...this.items[index], ...data };
    return this.items[index];
  }

  async delete(id: string, tenantId: string): Promise<void> {
    this.items = this.items.filter((i) => !(i.id === id && i.tenantId === tenantId));
  }

  async replaceAll(tenantId: string, items: Account[]): Promise<void> {
    const others = this.items.filter((i) => i.tenantId !== tenantId);
    this.items = [...others, ...items];
  }
}

function buildService() {
  const repo = new FakeAccountsRepo();
  const service = new AccountsService(repo);
  return { service, repo };
}

async function seedAccount(repo: FakeAccountsRepo, overrides: Partial<Account> = {}): Promise<Account> {
  const now = new Date().toISOString();
  const account: Account = {
    id: randomUUID(),
    tenantId: TENANT_ID,
    name: 'Conta',
    accountTypeId: null,
    initialBalance: 0,
    initialBalanceDate: now,
    active: true,
    autoReserveEnabled: false,
    autoReservePercentage: 0,
    autoReserveTargetAccountId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  return repo.create(account);
}

describe('AccountsService — Reserva automática (E8)', () => {
  let ctx: ReturnType<typeof buildService>;

  beforeEach(() => {
    ctx = buildService();
  });

  it('create é permissivo: aceita autoReserveEnabled sem target (regra fica inerte, sem validar)', async () => {
    const { service } = ctx;
    const input = createAccountSchema.parse({ name: 'PJ', autoReserveEnabled: true, autoReservePercentage: 30 });
    const account = await service.create(TENANT_ID, input);
    expect(account.autoReserveEnabled).toBe(true);
    expect(account.autoReserveTargetAccountId).toBeNull();
  });

  it('update recusa ativar a regra sem informar conta de destino', async () => {
    const { service, repo } = ctx;
    const account = await seedAccount(repo);
    const input = updateAccountSchema.parse({ autoReserveEnabled: true, autoReservePercentage: 30 });
    await expect(service.update(account.id, input, TENANT_ID)).rejects.toMatchObject({
      code: 'account.autoReserveTargetRequired',
    });
  });

  it('update recusa origem igual ao destino', async () => {
    const { service, repo } = ctx;
    const account = await seedAccount(repo);
    const input = updateAccountSchema.parse({
      autoReserveEnabled: true,
      autoReservePercentage: 30,
      autoReserveTargetAccountId: account.id,
    });
    await expect(service.update(account.id, input, TENANT_ID)).rejects.toMatchObject({
      code: 'account.autoReserveSameAccount',
    });
  });

  it('update recusa destino inexistente ou inativo', async () => {
    const { service, repo } = ctx;
    const account = await seedAccount(repo);
    const inactiveTarget = await seedAccount(repo, { active: false });

    const missingTargetInput = updateAccountSchema.parse({
      autoReserveEnabled: true,
      autoReservePercentage: 30,
      autoReserveTargetAccountId: randomUUID(),
    });
    await expect(service.update(account.id, missingTargetInput, TENANT_ID)).rejects.toMatchObject({
      code: 'account.autoReserveTargetNotFound',
    });

    const inactiveTargetInput = updateAccountSchema.parse({
      autoReserveEnabled: true,
      autoReservePercentage: 30,
      autoReserveTargetAccountId: inactiveTarget.id,
    });
    await expect(service.update(account.id, inactiveTargetInput, TENANT_ID)).rejects.toMatchObject({
      code: 'account.autoReserveTargetNotFound',
    });
  });

  it('update aceita uma regra completa e válida', async () => {
    const { service, repo } = ctx;
    const target = await seedAccount(repo, { name: 'Investimentos' });
    const source = await seedAccount(repo, { name: 'PJ' });

    const input = updateAccountSchema.parse({
      autoReserveEnabled: true,
      autoReservePercentage: 30,
      autoReserveTargetAccountId: target.id,
    });
    const updated = await service.update(source.id, input, TENANT_ID);
    expect(updated.autoReserveEnabled).toBe(true);
    expect(updated.autoReserveTargetAccountId).toBe(target.id);
  });

  it('update não valida destino ao desativar a regra', async () => {
    const { service, repo } = ctx;
    const account = await seedAccount(repo, { autoReserveEnabled: false });
    const input = updateAccountSchema.parse({ autoReserveEnabled: false });
    const updated = await service.update(account.id, input, TENANT_ID);
    expect(updated.autoReserveEnabled).toBe(false);
  });
});

describe('AccountsService — reservas', () => {
  async function setup() {
    const ctx = buildService();
    const main = await seedAccount(ctx.repo, { name: 'Principal' });
    const other = await seedAccount(ctx.repo, { name: 'Caminhão' });
    const update = (a: Account, input: object, tenantId = TENANT_ID) =>
      ctx.service.update(a.id, updateAccountSchema.parse(input), tenantId);
    return { ...ctx, main, other, update };
  }

  it('marca, troca o "guardada em" e desmarca, sem tocar em mais nada', async () => {
    const { repo, main, other, update } = await setup();
    const family = await seedAccount(repo, { name: 'Família', initialBalance: 1234 });
    const before = { ...family };

    expect(await update(family, { isReserve: true })).toMatchObject({ isReserve: true, heldInAccountId: null });
    expect(await update(family, { heldInAccountId: main.id })).toMatchObject({ isReserve: true, heldInAccountId: main.id });
    expect(await update(family, { isReserve: true, heldInAccountId: other.id })).toMatchObject({ heldInAccountId: other.id });
    // Editar outro campo não mexe na reserva.
    expect(await update(family, { name: 'Família' })).toMatchObject({ isReserve: true, heldInAccountId: other.id });
    expect(await update(family, { isReserve: false })).toEqual({
      ...before, isReserve: false, heldInAccountId: null, updatedAt: expect.any(String),
    });
  });

  it('conta que nunca foi reserva não ganha os campos ao ser editada', async () => {
    const { main, update } = await setup();
    expect(await update(main, { name: 'Casa' })).not.toHaveProperty('isReserve');
  });

  it('recusa guardar em si mesma, em outra reserva, em conta inativa, inexistente ou de outro tenant', async () => {
    const { repo, update } = await setup();
    const family = await seedAccount(repo, { name: 'Família' });
    const reserve = await seedAccount(repo, { isReserve: true, heldInAccountId: null });
    const inactive = await seedAccount(repo, { active: false });
    const foreign = await seedAccount(repo, { tenantId: 'outro-tenant' });

    for (const target of [family.id, reserve.id, inactive.id, foreign.id, randomUUID()]) {
      await expect(update(family, { isReserve: true, heldInAccountId: target })).rejects.toMatchObject({
        code: 'account.reserveHolderInvalid',
      });
    }
    expect((await repo.findById(family.id, TENANT_ID))!.isReserve).toBeUndefined();
    await expect(update(foreign, { isReserve: true })).rejects.toMatchObject({ code: 'account.notFound' });
  });

  it('create aceita uma reserva e valida o "guardada em"', async () => {
    const { service, main } = await setup();
    const create = (input: object) => service.create(TENANT_ID, createAccountSchema.parse({ name: 'Nova', ...input }));
    expect(await create({ isReserve: true, heldInAccountId: main.id })).toMatchObject({ isReserve: true, heldInAccountId: main.id });
    expect(await create({})).not.toHaveProperty('isReserve');
    await expect(create({ isReserve: true, heldInAccountId: randomUUID() })).rejects.toMatchObject({
      code: 'account.reserveHolderInvalid',
    });
  });

  it('não marca como reserva a conta que guarda reserva ativa', async () => {
    const { repo, main, update } = await setup();
    const family = await seedAccount(repo, { name: 'Família', isReserve: true, heldInAccountId: main.id });

    await expect(update(main, { isReserve: true })).rejects.toMatchObject({
      code: 'account.holdsReservesCannotMark', statusCode: 409, params: { reserves: 'Família' },
    });

    await update(family, { heldInAccountId: null });
    expect((await update(main, { isReserve: true })).isReserve).toBe(true);
  });

  it('reserva desativada ou de outro tenant não segura a conta', async () => {
    const { repo, main, update } = await setup();
    await seedAccount(repo, { isReserve: true, heldInAccountId: main.id, active: false });
    await seedAccount(repo, { isReserve: true, heldInAccountId: main.id, tenantId: 'outro-tenant' });
    expect((await update(main, { isReserve: true })).isReserve).toBe(true);
  });

  it('a última conta comum não pode virar reserva', async () => {
    const { main, other, update } = await setup();
    await update(main, { isReserve: true });
    await expect(update(other, { isReserve: true })).rejects.toMatchObject({ code: 'account.reserveNeedsAccount' });
  });
});
