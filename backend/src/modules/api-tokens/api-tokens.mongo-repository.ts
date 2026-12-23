import { getDb } from '../../shared/persistence/mongo-client';
import { getActiveSession } from '../../shared/persistence/mongo-transaction';
import { decryptFields, encryptFields } from '../../shared/crypto/field-crypto';
import { ApiToken } from './api-tokens.types';

// Também em ENCRYPTED_FIELDS (migrate-encrypt-fields.ts).
const ENCRYPTED: (keyof ApiToken)[] = ['name'];

let indexed = false;

function fromDb(doc: ApiToken | null): ApiToken | null {
  return doc ? decryptFields(doc, ENCRYPTED) : null;
}

// Fora do MongoStore porque a autenticação busca pelo hash, antes de saber o tenant.
export class ApiTokensMongoRepository {
  private collection() {
    const collection = getDb().collection<ApiToken>('api_tokens');
    // Criar índice no meio de uma transação conflitaria com ela.
    if (!indexed && !getActiveSession()) {
      indexed = true;
      // Não aguarda: criação de índice não deve bloquear a primeira operação.
      for (const key of [{ tokenHash: 1 }, { tenantId: 1, id: 1 }] as const) {
        collection.createIndex(key as never, { unique: true }).catch((err) => {
          console.error('[mongo] Falha ao criar índice em api_tokens:', err);
        });
      }
    }
    return collection;
  }

  async create(token: ApiToken): Promise<void> {
    await this.collection().insertOne(encryptFields({ ...token }, ENCRYPTED) as never, { session: getActiveSession() });
  }

  async findByHash(tokenHash: string): Promise<ApiToken | null> {
    return fromDb((await this.collection().findOne({ tokenHash }, { projection: { _id: 0 } })) as ApiToken | null);
  }

  async findById(id: string, userId: string, tenantId: string): Promise<ApiToken | null> {
    return fromDb(
      (await this.collection().findOne({ id, userId, tenantId }, { projection: { _id: 0 } })) as ApiToken | null,
    );
  }

  async findAllByUser(userId: string, tenantId: string): Promise<ApiToken[]> {
    const docs = (await this.collection()
      .find({ userId, tenantId }, { projection: { _id: 0 }, session: getActiveSession() })
      .toArray()) as ApiToken[];
    return docs.map((doc) => decryptFields(doc, ENCRYPTED));
  }

  /** false quando já estava revogado (mantém a data da primeira revogação). */
  async revoke(id: string, tenantId: string, revokedAt: string): Promise<boolean> {
    const result = await this.collection().updateOne({ id, tenantId, revokedAt: null }, { $set: { revokedAt } });
    return result.modifiedCount > 0;
  }

  /** Condicional para que requisições simultâneas gravem o último uso uma vez só. */
  async touchLastUsed(id: string, tenantId: string, usedAt: string, onlyIfBefore: string): Promise<void> {
    await this.collection().updateOne(
      { id, tenantId, $or: [{ lastUsedAt: null }, { lastUsedAt: { $lt: onlyIfBefore } }] },
      { $set: { lastUsedAt: usedAt } },
    );
  }

  async deleteAllForTenant(tenantId: string): Promise<void> {
    await this.collection().deleteMany({ tenantId });
  }
}
