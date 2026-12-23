import { createHash, randomBytes } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error';
import { runInTransaction } from '../../shared/persistence/mongo-transaction';
import { generateId } from '../../shared/utils/id.utils';
import { AuthService } from '../auth/auth.service';
import { User } from '../auth/auth.types';
import { UsersMongoRepository } from '../auth/users.mongo-repository';
import { ApiTokensMongoRepository } from './api-tokens.mongo-repository';
import { CreateApiTokenInput } from './api-tokens.schemas';
import { ApiToken, ApiTokenStatus, PublicApiToken } from './api-tokens.types';

// 32 bytes em base64url = 43 caracteres. Fora do formato nem consulta o banco.
const TOKEN_PATTERN = /^gfp_[A-Za-z0-9_-]{43}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_USED_INTERVAL_MS = 5 * 60 * 1000;
export const MAX_ACTIVE_API_TOKENS = 10;

/** Quem está criando ou listando: a sessão do navegador já validada. */
export interface ApiTokenOwner {
  userId: string;
  tenantId: string;
  sessionVersion: number;
}

// SHA-256 simples basta: o token tem 256 bits aleatórios, não é senha.
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function statusOf(token: ApiToken, sessionVersion: number): ApiTokenStatus {
  if (token.revokedAt || token.sessionVersion !== sessionVersion) return 'revoked';
  return Date.parse(token.expiresAt) > Date.now() ? 'active' : 'expired';
}

function toPublic(token: ApiToken, sessionVersion: number): PublicApiToken {
  const { id, name, scopes, expiresAt, lastUsedAt, createdAt } = token;
  return { id, name, scopes, status: statusOf(token, sessionVersion), expiresAt, lastUsedAt, createdAt };
}

export class ApiTokensService {
  /** Última criação em andamento de cada usuário. */
  private readonly creating = new Map<string, Promise<unknown>>();

  constructor(
    private readonly repo: ApiTokensMongoRepository,
    private readonly authService: AuthService,
    private readonly usersRepo: UsersMongoRepository,
  ) {}

  /** `token` só existe nesta resposta: o banco guarda apenas o hash. */
  async create(owner: ApiTokenOwner, input: CreateApiTokenInput): Promise<{ token: string; apiToken: PublicApiToken }> {
    const token = `gfp_${randomBytes(32).toString('base64url')}`;
    const now = Date.now();
    const apiToken: ApiToken = {
      id: generateId(),
      tenantId: owner.tenantId,
      userId: owner.userId,
      name: input.name,
      tokenHash: hashToken(token),
      scopes: input.scopes,
      // A da sessão que criou, não a do banco: se "sair de todos" acontecer no
      // meio da criação, o token novo já nasce inválido.
      sessionVersion: owner.sessionVersion,
      expiresAt: new Date(now + input.expiresInDays * DAY_MS).toISOString(),
      lastUsedAt: null,
      revokedAt: null,
      createdAt: new Date(now).toISOString(),
    };
    await this.insertWithinLimit(apiToken);
    return { token, apiToken: toPublic(apiToken, owner.sessionVersion) };
  }

  /**
   * Contar e gravar sem que criações simultâneas passem do limite. A fila em
   * memória resolve num processo só, inclusive sem réplica (sem transação); o
   * lockForApiToken resolve entre processos, como na troca de versão no deploy.
   */
  private async insertWithinLimit(apiToken: ApiToken): Promise<void> {
    const { userId, tenantId, sessionVersion } = apiToken;
    const insert = () =>
      runInTransaction(async () => {
        await this.usersRepo.lockForApiToken(userId);
        const tokens = await this.repo.findAllByUser(userId, tenantId);
        if (tokens.filter((t) => statusOf(t, sessionVersion) === 'active').length >= MAX_ACTIVE_API_TOKENS) {
          throw new AppError('Limite de tokens ativos atingido', 409, 'apiToken.limitReached', {
            max: MAX_ACTIVE_API_TOKENS,
          });
        }
        await this.repo.create(apiToken);
      });

    const run = (this.creating.get(userId) ?? Promise.resolve()).then(insert, insert);
    this.creating.set(userId, run);
    try {
      await run;
    } finally {
      if (this.creating.get(userId) === run) this.creating.delete(userId);
    }
  }

  /** Do mais novo para o mais antigo, inclusive vencidos e revogados. */
  async list(owner: ApiTokenOwner): Promise<PublicApiToken[]> {
    const tokens = await this.repo.findAllByUser(owner.userId, owner.tenantId);
    return tokens
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((token) => toPublic(token, owner.sessionVersion));
  }

  /** Idempotente; devolve false quando já estava revogado. */
  async revoke(owner: ApiTokenOwner, id: string): Promise<boolean> {
    const token = await this.repo.findById(id, owner.userId, owner.tenantId);
    if (!token) throw new AppError('Token não encontrado', 404, 'apiToken.notFound');
    return this.repo.revoke(id, owner.tenantId, new Date().toISOString());
  }

  /**
   * Token + usuário quando o token vale agora; null em qualquer outro caso
   * (inexistente, vencido, revogado, usuário excluído, "sair de todos").
   * O consentimento é conferido pelo authMiddleware, como na sessão.
   */
  async authenticate(token: string): Promise<{ apiToken: ApiToken; user: User } | null> {
    if (!TOKEN_PATTERN.test(token)) return null;
    const apiToken = await this.repo.findByHash(hashToken(token));
    if (!apiToken) return null;
    const user = await this.authService.findActiveUser(apiToken.userId);
    if (!user || user.tenantId !== apiToken.tenantId) return null;
    if (statusOf(apiToken, user.sessionVersion ?? 0) !== 'active') return null;
    return { apiToken, user };
  }

  /** Último uso, no máximo uma gravação a cada 5 minutos. Nunca derruba a requisição. */
  async recordUse(apiToken: ApiToken): Promise<void> {
    const now = Date.now();
    if (apiToken.lastUsedAt && now - Date.parse(apiToken.lastUsedAt) < LAST_USED_INTERVAL_MS) return;
    try {
      await this.repo.touchLastUsed(
        apiToken.id,
        apiToken.tenantId,
        new Date(now).toISOString(),
        new Date(now - LAST_USED_INTERVAL_MS).toISOString(),
      );
    } catch (err) {
      console.error('[api-tokens] Falha ao gravar o último uso:', err);
    }
  }
}
