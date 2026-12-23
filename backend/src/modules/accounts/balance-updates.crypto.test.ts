import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// O motivo é texto livre: grava em `notes`, criptografado. Passa pelo
// repositório de verdade, com uma coleção falsa por baixo.
const db = vi.hoisted(() => ({ docs: [] as Record<string, unknown>[], filters: [] as Record<string, unknown>[] }));
vi.mock('../../shared/persistence/mongo-client', () => ({
  getDb: () => ({
    collection: () => ({
      createIndex: async () => 'ok',
      find: (f: Record<string, unknown>) => { db.filters.push(f); return { toArray: async () => db.docs.map((d) => ({ ...d })) }; },
      findOne: async (f: Record<string, unknown>) => { db.filters.push(f); return { ...db.docs[0] }; },
      insertOne: async (d: Record<string, unknown>) => void db.docs.push({ ...d }),
      findOneAndUpdate: async (f: Record<string, unknown>, u: { $set: object }) => {
        db.filters.push(f);
        return { ...Object.assign(db.docs[0], u.$set) };
      },
    }),
  }),
}));
vi.mock('../../shared/persistence/mongo-transaction', () => ({
  getActiveSession: () => undefined,
  runInTransaction: (fn: () => unknown) => fn(),
}));

import { ENCRYPTED_FIELDS } from '../../shared/migrations/migrate-encrypt-fields';
import { FinancialTransactionsMongoRepository } from '../financial-transactions/financial-transactions.mongo-repository';
import { BalanceUpdatesService } from './balance-updates.service';

const originalKey = process.env.ENCRYPTION_KEY;
beforeAll(() => { process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64'); });
afterAll(() => {
  if (originalKey === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = originalKey;
});

it('motivo fica criptografado no banco, ao criar e ao corrigir, e nunca entra em filtro', async () => {
  const account = { id: 'r', tenantId: 't', name: 'Marketplace', initialBalance: 0, active: true, isReserve: true };
  const service = new BalanceUpdatesService(
    { findById: async () => account as never },
    new FinancialTransactionsMongoRepository(),
  );

  const { id } = await service.create('r', 't', { balance: 1000, date: '2026-01-10', reason: 'Lucro da loja' });
  expect(db.docs[0].notes).toMatch(/^enc:v1:/);
  await service.update('r', id, 't', { balance: 900, date: '2026-01-10', reason: 'Lucro corrigido' });
  expect(db.docs[0].notes).toMatch(/^enc:v1:/);

  expect(JSON.stringify(db.docs)).not.toContain('Lucro');
  expect(JSON.stringify(db.filters)).not.toMatch(/notes|Lucro/);
  expect((await service.getHistory('r', 't')).updates[0].reason).toBe('Lucro corrigido');
  expect(ENCRYPTED_FIELDS.financial_transactions).toContain('notes');
});
