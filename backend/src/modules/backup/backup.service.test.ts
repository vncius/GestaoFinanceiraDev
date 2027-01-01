import { randomUUID } from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { BackupService } from './backup.service';
import { AccountsRepository } from '../accounts/accounts.repository';
import { Account } from '../accounts/accounts.types';
import { AccountTypesRepository } from '../account-types/account-types.repository';
import { AccountType } from '../account-types/account-types.types';
import { CategoriesRepository } from '../categories/categories.repository';
import { Category, CategoryType } from '../categories/categories.types';
import { SettingsRepository } from '../settings/settings.repository';
import { FinancialSettings } from '../settings/settings.types';
import { FinancialTransactionsRepository } from '../financial-transactions/financial-transactions.repository';
import {
  FinancialTransaction,
  RecurrenceType,
  TransactionStatus,
  TransactionType,
  OriginType,
} from '../financial-transactions/financial-transactions.types';
import {
  CreditCardsRepository,
  CreditCardEntriesRepository,
  CreditCardInstallmentsRepository,
  CreditCardInvoicesRepository,
} from '../credit-cards/credit-cards.repository';
import {
  CreditCard,
  CreditCardEntry,
  CreditCardInstallment,
  CreditCardInvoice,
} from '../credit-cards/credit-cards.types';
import { BackupBundle } from './backup.types';
import { OnboardingStateRepository, OnboardingMessagesRepository } from '../onboarding/onboarding.repository';
import { OnboardingMessage, OnboardingState } from '../onboarding/onboarding.types';

const TENANT_ID = 'tenant-a';
const OTHER_TENANT_ID = 'tenant-b';

class InMemoryRepo<T extends { id: string; tenantId: string }> {
  items: T[] = [];

  async findAll(tenantId: string): Promise<T[]> {
    return this.items.filter((i) => i.tenantId === tenantId);
  }
  async findById(id: string, tenantId: string): Promise<T | null> {
    return this.items.find((i) => i.id === id && i.tenantId === tenantId) ?? null;
  }
  async create(data: T): Promise<T> {
    this.items.push(data);
    return data;
  }
  async createMany(dataList: T[]): Promise<T[]> {
    this.items.push(...dataList);
    return dataList;
  }
  async update(id: string, data: Partial<T>, tenantId: string): Promise<T> {
    const index = this.items.findIndex((i) => i.id === id && i.tenantId === tenantId);
    if (index === -1) throw new Error(`not found: ${id}`);
    this.items[index] = { ...this.items[index], ...data };
    return this.items[index];
  }
  async delete(id: string, tenantId: string): Promise<void> {
    this.items = this.items.filter((i) => !(i.id === id && i.tenantId === tenantId));
  }
  async replaceAll(tenantId: string, items: T[]): Promise<void> {
    const others = this.items.filter((i) => i.tenantId !== tenantId);
    this.items = [...others, ...items];
  }
}

class FakeAccountsRepo extends InMemoryRepo<Account> implements AccountsRepository {
  async findActive(tenantId: string) { return this.items.filter((a) => a.tenantId === tenantId && a.active); }
}

class FakeAccountTypesRepo extends InMemoryRepo<AccountType> implements AccountTypesRepository {
  async findActive(tenantId: string) { return this.items.filter((t) => t.tenantId === tenantId && t.active); }
}

class FakeCategoriesRepo extends InMemoryRepo<Category> implements CategoriesRepository {
  async findActive(tenantId: string) { return this.items.filter((c) => c.tenantId === tenantId && c.active); }
  async findByType(tenantId: string, type: CategoryType) { return this.items.filter((c) => c.tenantId === tenantId && c.type === type); }
}

class FakeSettingsRepo implements SettingsRepository {
  items: FinancialSettings[] = [];
  async get(tenantId: string) { return this.items.find((s) => s.tenantId === tenantId) ?? null; }
  async upsert(data: FinancialSettings) {
    const index = this.items.findIndex((s) => s.tenantId === data.tenantId);
    if (index === -1) { this.items.push(data); return data; }
    this.items[index] = { ...this.items[index], ...data };
    return this.items[index];
  }
  async deleteAll(tenantId: string) {
    this.items = this.items.filter((s) => s.tenantId !== tenantId);
  }
}

class FakeTransactionsRepo extends InMemoryRepo<FinancialTransaction> implements FinancialTransactionsRepository {
  async deleteMany(ids: string[], tenantId: string) {
    this.items = this.items.filter((t) => t.tenantId !== tenantId || !ids.includes(t.id));
  }
  async findByMonth(tenantId: string, month: number, year: number) {
    return this.items.filter((t) => t.tenantId === tenantId && t.expectedDate.slice(5, 7) === String(month).padStart(2, '0') && t.expectedDate.slice(0, 4) === String(year));
  }
  async findByType(tenantId: string, type: TransactionType) { return this.items.filter((t) => t.tenantId === tenantId && t.type === type); }
  async findByStatus(tenantId: string, status: TransactionStatus) { return this.items.filter((t) => t.tenantId === tenantId && t.status === status); }
  async findByOrigin(tenantId: string, originType: never, originId: string) { return this.items.filter((t) => t.tenantId === tenantId && t.originId === originId); }
  async findByTransferGroup(tenantId: string, transferGroupId: string) { return this.items.filter((t) => t.tenantId === tenantId && t.transferGroupId === transferGroupId); }
}

class FakeCreditCardsRepo extends InMemoryRepo<CreditCard> implements CreditCardsRepository {
  async findActive(tenantId: string) { return this.items.filter((c) => c.tenantId === tenantId && c.active); }
}

class FakeCreditCardEntriesRepo extends InMemoryRepo<CreditCardEntry> implements CreditCardEntriesRepository {
  async findByCardId(tenantId: string, creditCardId: string) { return this.items.filter((e) => e.tenantId === tenantId && e.creditCardId === creditCardId); }
  async findActiveByCardId(tenantId: string, creditCardId: string) { return this.items.filter((e) => e.tenantId === tenantId && e.creditCardId === creditCardId && e.active); }
}

class FakeCreditCardInstallmentsRepo extends InMemoryRepo<CreditCardInstallment> implements CreditCardInstallmentsRepository {
  async findByEntryId(tenantId: string, entryId: string) { return this.items.filter((i) => i.tenantId === tenantId && i.creditCardEntryId === entryId); }
  async findByMonth(tenantId: string, month: number, year: number) { return this.items.filter((i) => i.tenantId === tenantId && i.month === month && i.year === year); }
  async findByCardAndMonth(tenantId: string) { return this.items.filter((i) => i.tenantId === tenantId); }
  async findByInvoiceId(tenantId: string, invoiceId: string) { return this.items.filter((i) => i.tenantId === tenantId && i.creditCardInvoiceId === invoiceId); }
}

class FakeCreditCardInvoicesRepo extends InMemoryRepo<CreditCardInvoice> implements CreditCardInvoicesRepository {
  async findByCardId(tenantId: string, creditCardId: string) { return this.items.filter((i) => i.tenantId === tenantId && i.creditCardId === creditCardId); }
  async findByCardAndMonth(tenantId: string, creditCardId: string, month: number, year: number) {
    return this.items.find((i) => i.tenantId === tenantId && i.creditCardId === creditCardId && i.month === month && i.year === year) ?? null;
  }
}

class FakeOnboardingStateRepo implements OnboardingStateRepository {
  items: OnboardingState[] = [];
  async get(tenantId: string) { return this.items.find((s) => s.tenantId === tenantId) ?? null; }
  async upsert(data: OnboardingState) {
    const index = this.items.findIndex((s) => s.tenantId === data.tenantId);
    if (index === -1) { this.items.push(data); return data; }
    this.items[index] = { ...this.items[index], ...data };
    return this.items[index];
  }
  async deleteAll(tenantId: string) {
    this.items = this.items.filter((s) => s.tenantId !== tenantId);
  }
}

class FakeOnboardingMessagesRepo implements OnboardingMessagesRepository {
  items: OnboardingMessage[] = [];
  async findAll(tenantId: string) { return this.items.filter((m) => m.tenantId === tenantId); }
  async create(data: OnboardingMessage) { this.items.push(data); return data; }
  async deleteAll(tenantId: string) {
    this.items = this.items.filter((m) => m.tenantId !== tenantId);
  }
}

function buildService() {
  const accountsRepo = new FakeAccountsRepo();
  const accountTypesRepo = new FakeAccountTypesRepo();
  const categoriesRepo = new FakeCategoriesRepo();
  const settingsRepo = new FakeSettingsRepo();
  const transactionsRepo = new FakeTransactionsRepo();
  const creditCardsRepo = new FakeCreditCardsRepo();
  const creditCardEntriesRepo = new FakeCreditCardEntriesRepo();
  const creditCardInstallmentsRepo = new FakeCreditCardInstallmentsRepo();
  const creditCardInvoicesRepo = new FakeCreditCardInvoicesRepo();
  const onboardingStateRepo = new FakeOnboardingStateRepo();
  const onboardingMessagesRepo = new FakeOnboardingMessagesRepo();

  const service = new BackupService(
    accountsRepo,
    accountTypesRepo,
    categoriesRepo,
    settingsRepo,
    transactionsRepo,
    creditCardsRepo,
    creditCardEntriesRepo,
    creditCardInstallmentsRepo,
    creditCardInvoicesRepo,
    onboardingStateRepo,
    onboardingMessagesRepo,
  );

  return {
    service,
    accountsRepo,
    accountTypesRepo,
    categoriesRepo,
    settingsRepo,
    transactionsRepo,
    onboardingStateRepo,
    onboardingMessagesRepo,
  };
}

function makeAccount(tenantId: string, overrides: Partial<Account> = {}): Account {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    tenantId,
    name: 'Conta Teste',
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
}

function makeCategory(tenantId: string, overrides: Partial<Category> = {}): Category {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    tenantId,
    name: 'Categoria Teste',
    type: CategoryType.EXPENSE,
    active: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeTransaction(tenantId: string, overrides: Partial<FinancialTransaction> = {}): FinancialTransaction {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    tenantId,
    type: TransactionType.PAYMENT,
    description: 'Lançamento teste',
    categoryId: null,
    amount: 1000,
    expectedDate: '2026-03-10',
    actualDate: null,
    status: TransactionStatus.PAID,
    sourceAccountId: null,
    targetAccountId: null,
    originType: null,
    originId: null,
    transferGroupId: null,
    notes: null,
    recurrence: RecurrenceType.UNIQUE,
    recurringGroupId: null,
    recurringActive: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('BackupService — export/import backup', () => {
  let ctx: ReturnType<typeof buildService>;

  beforeEach(() => {
    ctx = buildService();
  });

  it('exports only the requesting tenant\'s data', async () => {
    await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'Minha Conta' }));
    await ctx.accountsRepo.create(makeAccount(OTHER_TENANT_ID, { name: 'Conta de outro tenant' }));

    const bundle = await ctx.service.exportBackup(TENANT_ID);

    expect(bundle.data.accounts).toHaveLength(1);
    expect(bundle.data.accounts[0].name).toBe('Minha Conta');
  });

  it('round-trips: export then import restores the same data for the tenant', async () => {
    await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'Conta A' }));
    await ctx.categoriesRepo.create(makeCategory(TENANT_ID, { name: 'Categoria A' }));
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, { description: 'Pagamento A' }));

    const bundle = await ctx.service.exportBackup(TENANT_ID);

    // Simula perda de dados: outro serviço/repos vazios, depois restaura.
    const fresh = buildService();
    await fresh.service.importBackup(TENANT_ID, bundle);

    const restoredAccounts = await fresh.accountsRepo.findAll(TENANT_ID);
    const restoredCategories = await fresh.categoriesRepo.findAll(TENANT_ID);
    const restoredTransactions = await fresh.transactionsRepo.findAll(TENANT_ID);

    expect(restoredAccounts).toHaveLength(1);
    expect(restoredAccounts[0].name).toBe('Conta A');
    expect(restoredCategories[0].name).toBe('Categoria A');
    expect(restoredTransactions[0].description).toBe('Pagamento A');
  });

  it('import re-stamps every record with the importing tenant, ignoring the tenantId in the file', async () => {
    await ctx.accountsRepo.create(makeAccount(TENANT_ID));
    const bundle = await ctx.service.exportBackup(TENANT_ID);

    // Um bundle "malicioso"/desatualizado com tenantId de outro tenant.
    const tampered: BackupBundle = {
      ...bundle,
      data: {
        ...bundle.data,
        accounts: bundle.data.accounts.map((a) => ({ ...a, tenantId: 'attacker-tenant' })),
      },
    };

    await ctx.service.importBackup(OTHER_TENANT_ID, tampered);

    const otherTenantAccounts = await ctx.accountsRepo.findAll(OTHER_TENANT_ID);
    const attackerAccounts = await ctx.accountsRepo.findAll('attacker-tenant');
    expect(otherTenantAccounts).toHaveLength(1);
    expect(attackerAccounts).toHaveLength(0);
  });

  it('restaura reservas com o "guardada em" apontando para a mesma conta, inclusive em outro tenant', async () => {
    const main = await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'Principal' }));
    await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'Família', isReserve: true, heldInAccountId: main.id }));
    await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'Aposentadoria', isReserve: true, heldInAccountId: null }));
    const bundle = JSON.parse(JSON.stringify(await ctx.service.exportBackup(TENANT_ID))) as BackupBundle;

    for (const tenant of [TENANT_ID, OTHER_TENANT_ID]) {
      const fresh = buildService();
      await fresh.service.importBackup(tenant, bundle);
      const byName = new Map((await fresh.accountsRepo.findAll(tenant)).map((a) => [a.name, a]));
      expect(byName.get('Família')).toMatchObject({ isReserve: true, heldInAccountId: byName.get('Principal')!.id });
      expect(byName.get('Aposentadoria')).toMatchObject({ isReserve: true, heldInAccountId: null });
      expect(byName.get('Principal')!.isReserve).toBeUndefined();
    }
  });

  it('backup antigo, sem os campos de reserva, restaura as contas como estavam', async () => {
    const old = makeAccount(TENANT_ID, { name: 'Antiga' });
    await ctx.accountsRepo.create(old);
    const fresh = buildService();
    await fresh.service.importBackup(TENANT_ID, await ctx.service.exportBackup(TENANT_ID));
    expect(await fresh.accountsRepo.findAll(TENANT_ID)).toEqual([old]);
  });

  it('"guardada em" inválido no arquivo vira "fora das contas do app"', async () => {
    const main = makeAccount(TENANT_ID, { name: 'Principal' });
    const inactive = makeAccount(TENANT_ID, { name: 'Inativa', active: false });
    const reserve = makeAccount(TENANT_ID, { name: 'R0', isReserve: true, heldInAccountId: main.id });
    // R1–R3 em reserva, inativa e inexistente; "Comum" não é reserva.
    const targets = [reserve.id, inactive.id, 'nao-existe'];
    const broken = targets.map((heldInAccountId, i) => makeAccount(TENANT_ID, { name: `R${i + 1}`, isReserve: true, heldInAccountId }));
    const regular = makeAccount(TENANT_ID, { name: 'Comum', heldInAccountId: main.id });
    const bundle = await ctx.service.exportBackup(TENANT_ID);
    bundle.data.accounts = [main, inactive, reserve, ...broken, regular];

    await ctx.service.importBackup(TENANT_ID, bundle);

    const held = (await ctx.accountsRepo.findAll(TENANT_ID)).map((a) => [a.name, a.heldInAccountId ?? null]);
    expect(held).toEqual([
      ['Principal', null], ['Inativa', null], ['R0', main.id], ['R1', null], ['R2', null], ['R3', null], ['Comum', null],
    ]);
  });

  it('import does not touch other tenants\' data in the same store', async () => {
    await ctx.accountsRepo.create(makeAccount(OTHER_TENANT_ID, { name: 'Preservada' }));
    const bundle = await ctx.service.exportBackup(TENANT_ID); // empty for TENANT_ID

    await ctx.service.importBackup(TENANT_ID, bundle);

    const preserved = await ctx.accountsRepo.findAll(OTHER_TENANT_ID);
    expect(preserved).toHaveLength(1);
    expect(preserved[0].name).toBe('Preservada');
  });
});

describe('BackupService — account reset', () => {
  let ctx: ReturnType<typeof buildService>;

  const makeAccountType = (tenantId: string): AccountType => {
    const now = new Date().toISOString();
    return { id: randomUUID(), tenantId, name: 'Corrente', active: true, createdAt: now, updatedAt: now };
  };

  beforeEach(() => {
    ctx = buildService();
  });

  it('wipes all data and settings of the tenant', async () => {
    await ctx.accountsRepo.create(makeAccount(TENANT_ID));
    await ctx.accountTypesRepo.create(makeAccountType(TENANT_ID));
    await ctx.categoriesRepo.create(makeCategory(TENANT_ID));
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID));
    ctx.settingsRepo.items.push({ tenantId: TENANT_ID } as never);
    ctx.onboardingStateRepo.items.push({ tenantId: TENANT_ID } as never);
    ctx.onboardingMessagesRepo.items.push({ tenantId: TENANT_ID } as never);

    await ctx.service.resetTenant(TENANT_ID);

    expect(await ctx.accountsRepo.findAll(TENANT_ID)).toHaveLength(0);
    expect(await ctx.accountTypesRepo.findAll(TENANT_ID)).toHaveLength(0);
    expect(await ctx.categoriesRepo.findAll(TENANT_ID)).toHaveLength(0);
    expect(await ctx.transactionsRepo.findAll(TENANT_ID)).toHaveLength(0);
    expect(await ctx.settingsRepo.get(TENANT_ID)).toBeNull();
    expect(await ctx.onboardingStateRepo.get(TENANT_ID)).toBeNull();
    expect(await ctx.onboardingMessagesRepo.findAll(TENANT_ID)).toHaveLength(0);
  });

  it('does not touch other tenants\' data', async () => {
    await ctx.accountsRepo.create(makeAccount(TENANT_ID));
    await ctx.accountsRepo.create(makeAccount(OTHER_TENANT_ID, { name: 'Preservada' }));
    ctx.settingsRepo.items.push({ tenantId: OTHER_TENANT_ID } as never);
    ctx.onboardingStateRepo.items.push({ tenantId: OTHER_TENANT_ID } as never);

    await ctx.service.resetTenant(TENANT_ID);

    const preserved = await ctx.accountsRepo.findAll(OTHER_TENANT_ID);
    expect(preserved).toHaveLength(1);
    expect(preserved[0].name).toBe('Preservada');
    expect(await ctx.settingsRepo.get(OTHER_TENANT_ID)).not.toBeNull();
    expect(await ctx.onboardingStateRepo.get(OTHER_TENANT_ID)).not.toBeNull();
  });

  it('resets the onboarding status so the tenant can be routed back into onboarding', async () => {
    ctx.onboardingStateRepo.items.push({
      tenantId: TENANT_ID,
      status: 'COMPLETED',
    } as never);

    await ctx.service.resetTenant(TENANT_ID);

    expect(await ctx.onboardingStateRepo.get(TENANT_ID)).toBeNull();
  });
});

describe('BackupService — CSV export', () => {
  let ctx: ReturnType<typeof buildService>;

  beforeEach(() => {
    ctx = buildService();
  });

  it('includes a header row and one row per transaction in range', async () => {
    const conta = await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'Principal' }));
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, {
      description: 'Aluguel',
      amount: 150000,
      expectedDate: '2026-03-10',
      sourceAccountId: conta.id,
    }));
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, {
      type: TransactionType.INCOME,
      description: 'Projeto X',
      amount: 500000,
      expectedDate: '2026-03-12',
      targetAccountId: conta.id,
    }));

    const csv = await ctx.service.exportTransactionsCsv(TENANT_ID, { all: true } as never);
    const lines = csv.split('\r\n');

    expect(lines[0]).toBe('Data;Tipo;Descrição;Categoria;Conta;Contraparte;NF (%);Valor;Status');
    expect(lines).toHaveLength(3);
    // Saída sai negativa, entrada positiva — a coluna Valor é somável.
    expect(lines.some((l) => l.includes('Aluguel') && l.includes('Principal') && l.includes('-1500,00'))).toBe(true);
    expect(lines.some((l) => l.includes('Projeto X') && l.includes('Principal') && l.includes('5000,00'))).toBe(true);
  });

  it('exporta as duas pernas de uma transferência com sinais opostos e a conta contrária', async () => {
    const pj = await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'PJ' }));
    const principal = await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'Principal' }));
    const transferGroupId = randomUUID();
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, {
      type: TransactionType.TRANSFER,
      description: 'Repasse',
      amount: 100000,
      expectedDate: '2026-03-15',
      sourceAccountId: pj.id,
      transferGroupId,
    }));
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, {
      type: TransactionType.TRANSFER,
      description: 'Repasse',
      amount: 100000,
      expectedDate: '2026-03-15',
      targetAccountId: principal.id,
      transferGroupId,
    }));

    const csv = await ctx.service.exportTransactionsCsv(TENANT_ID, { all: true } as never);
    const rows = csv.split('\r\n').slice(1).map((l) => l.split(';'));

    const saida = rows.find((r) => r[4] === 'PJ')!;
    const entrada = rows.find((r) => r[4] === 'Principal')!;
    expect(saida[5]).toBe('Principal');
    expect(saida[7]).toBe('-1000,00');
    expect(entrada[5]).toBe('PJ');
    expect(entrada[7]).toBe('1000,00');

    // As duas pernas se anulam: somar a coluna Valor não infla mais o total.
    const total = rows.reduce((s, r) => s + Number(r[7].replace(',', '.')), 0);
    expect(total).toBe(0);
  });

  it('marca a alíquota da NF e rotula o imposto a pagar', async () => {
    const conta = await ctx.accountsRepo.create(makeAccount(TENANT_ID, { name: 'PJ' }));
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, {
      type: TransactionType.INCOME, description: 'NF Cliente', amount: 100000, expectedDate: '2026-03-12',
      targetAccountId: conta.id, taxRateBps: 650, issueDate: '2026-03-10',
    }));
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, {
      type: TransactionType.PAYMENT, description: 'Imposto a pagar', amount: 6500, expectedDate: '2026-04-20',
      sourceAccountId: conta.id, originType: OriginType.INVOICE_TAX, originId: `${conta.id}:2026-03`,
    }));

    const csv = await ctx.service.exportTransactionsCsv(TENANT_ID, { all: true } as never);
    const rows = csv.split('\r\n').slice(1).map((l) => l.split(';'));

    expect(rows.find((r) => r[2] === 'NF Cliente')![6]).toBe('6,5');
    const tax = rows.find((r) => r[2] === 'Imposto a pagar')!;
    expect(tax[1]).toBe('Imposto a pagar');
    expect(tax[6]).toBe('');
  });

  it('excludes entries outside the requested date range', async () => {
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, { description: 'Dentro', expectedDate: '2026-03-15' }));
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, { description: 'Fora', expectedDate: '2026-04-01' }));

    const csv = await ctx.service.exportTransactionsCsv(TENANT_ID, { from: '2026-03-01', to: '2026-03-31' } as never);

    expect(csv).toContain('Dentro');
    expect(csv).not.toContain('Fora');
  });
});

describe('BackupService — bank statement parsing', () => {
  let ctx: ReturnType<typeof buildService>;

  beforeEach(() => {
    ctx = buildService();
  });

  it('parses a CSV with a recognizable header (PT-BR)', async () => {
    const csv = 'Data;Descrição;Valor\n01/03/2026;Salário;5000,00\n02/03/2026;Supermercado;-350,50';
    const entries = await ctx.service.parseStatement(TENANT_ID, 'extrato.csv', csv);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ date: '2026-03-01', description: 'Salário', amount: 500000, type: 'INCOME' });
    expect(entries[1]).toMatchObject({ date: '2026-03-02', description: 'Supermercado', amount: 35050, type: 'EXPENSE' });
  });

  it('parses a headerless CSV assuming date, description, amount order', async () => {
    const csv = '2026-03-05,Pix recebido,120.00';
    const entries = await ctx.service.parseStatement(TENANT_ID, 'extrato.csv', csv);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ date: '2026-03-05', description: 'Pix recebido', amount: 12000, type: 'INCOME' });
  });

  it('parses OFX 1.x STMTTRN blocks', async () => {
    const ofx = `
      <OFX>
      <BANKTRANLIST>
      <STMTTRN>
      <TRNTYPE>DEBIT
      <DTPOSTED>20260310
      <TRNAMT>-89.90
      <NAME>Assinatura Streaming
      </STMTTRN>
      <STMTTRN>
      <TRNTYPE>CREDIT
      <DTPOSTED>20260312
      <TRNAMT>2500.00
      <MEMO>Transferência recebida
      </STMTTRN>
      </BANKTRANLIST>
      </OFX>
    `;
    const entries = await ctx.service.parseStatement(TENANT_ID, 'extrato.ofx', ofx);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ date: '2026-03-10', description: 'Assinatura Streaming', amount: 8990, type: 'EXPENSE' });
    expect(entries[1]).toMatchObject({ date: '2026-03-12', description: 'Transferência recebida', amount: 250000, type: 'INCOME' });
  });

  it('marca saída com cara de pagamento de fatura, mas não entrada nem compra comum', async () => {
    const csv = [
      'Data;Descrição;Valor',
      '01/03/2026;PGTO CARTAO CREDITO;-1000,00',
      '02/03/2026;Pagamento de fatura;-2000,00',
      '03/03/2026;Estorno de fatura;50,00',
      '04/03/2026;Supermercado;-350,50',
    ].join('\n');
    const entries = await ctx.service.parseStatement(TENANT_ID, 'extrato.csv', csv);

    expect(entries.map((e) => e.possibleInvoicePayment)).toEqual([true, true, false, false]);
  });

  it('flags an entry as a possible duplicate when a matching transaction already exists', async () => {
    await ctx.transactionsRepo.create(makeTransaction(TENANT_ID, {
      description: 'Salário',
      amount: 500000,
      expectedDate: '2026-03-01',
    }));

    const csv = 'Data;Descrição;Valor\n01/03/2026;Salário;5000,00';
    const entries = await ctx.service.parseStatement(TENANT_ID, 'extrato.csv', csv);

    expect(entries[0].possibleDuplicate).toBe(true);
  });
});
