// Token pessoal (C1 de docs/plano-mcp.md) contra o app Express de verdade:
// criação, recusas, lista fechada de rotas, isolamento, limites e auditoria.
//
// Banco em memória por padrão; com TEST_MONGODB_URI (só localhost, com réplica),
// o mesmo roteiro roda num MongoDB descartável, criado e apagado aqui.

import { CURRENT_CONSENT_VERSION } from './modules/auth/consent';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { Server } from 'node:http';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Antes de qualquer import do app: nada do .env do projeto entra neste teste.
const env = vi.hoisted(() => {
  const uri = process.env.TEST_MONGODB_URI;
  if (uri && !/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(uri)) {
    throw new Error('TEST_MONGODB_URI só pode apontar para um MongoDB local e descartável.');
  }
  process.env.DOTENV_CONFIG_PATH = 'inexistente.env';
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'teste-forte-com-mais-de-32-bytes-aleatorios-xyz';
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.AI_PROVIDER = 'fake';
  process.env.MONGODB_DB_NAME = `teste_api_tokens_${process.pid}`;
  if (uri) process.env.MONGODB_URI = uri;
  else delete process.env.MONGODB_URI;
  return { realMongo: !!uri, collections: new Map<string, Record<string, unknown>[]>() };
});

type Doc = Record<string, unknown>;

vi.mock('./shared/persistence/mongo-client', async (importOriginal) => {
  if (env.realMongo) return importOriginal();

  const matchesValue = (value: unknown, expected: unknown) =>
    expected !== null && typeof expected === 'object' && '$lt' in expected
      ? typeof value === 'string' && value < (expected as { $lt: string }).$lt
      : value === expected;
  const matches = (doc: Doc, filter: Doc): boolean =>
    Object.entries(filter).every(([k, v]) =>
      k === '$or' ? (v as Doc[]).some((f) => matches(doc, f)) : matchesValue(doc[k], v),
    );
  const read = (doc: Doc | undefined) => {
    if (!doc) return null;
    const { _id: _ignored, ...rest } = doc;
    return rest;
  };
  const apply = (doc: Doc, update: { $set?: Doc; $inc?: Record<string, number> }) => {
    Object.assign(doc, update.$set);
    for (const [k, n] of Object.entries(update.$inc ?? {})) doc[k] = ((doc[k] as number) ?? 0) + n;
  };
  const collection = (name: string) => {
    const docs = () => {
      if (!env.collections.has(name)) env.collections.set(name, []);
      return env.collections.get(name) as Doc[];
    };
    const update = (filter: Doc, change: Doc, many: boolean) => {
      const found = docs().filter((d) => matches(d, filter));
      const changed = many ? found : found.slice(0, 1);
      changed.forEach((d) => apply(d, change));
      return { modifiedCount: changed.length };
    };
    const remove = (filter: Doc) => void env.collections.set(name, docs().filter((d) => !matches(d, filter)));
    return {
      createIndex: async () => 'ok',
      find: (filter: Doc) => ({ toArray: async () => docs().filter((d) => matches(d, filter)).map(read) }),
      findOne: async (filter: Doc) => read(docs().find((d) => matches(d, filter))),
      insertOne: async (doc: Doc) => void docs().push({ ...doc }),
      insertMany: async (many: Doc[]) => void docs().push(...many.map((d) => ({ ...d }))),
      findOneAndUpdate: async (filter: Doc, change: Doc) => {
        const doc = docs().find((d) => matches(d, filter));
        if (doc) apply(doc, change);
        return read(doc);
      },
      updateOne: async (filter: Doc, change: Doc) => update(filter, change, false),
      updateMany: async (filter: Doc, change: Doc) => update(filter, change, true),
      deleteOne: async (filter: Doc) => remove(filter),
      deleteMany: async (filter: Doc) => remove(filter),
    };
  };
  return { getDb: () => ({ collection }), getClient: () => null, connectMongo: async () => undefined, closeMongo: async () => undefined };
});

const DAY = 24 * 60 * 60 * 1000;
const logs: string[] = [];
const issuedTokens: string[] = [];
let server: Server;
let base: string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let app: any;

interface Person {
  id: string;
  tenantId: string;
  cookie: string;
}

async function db(name: string) {
  const { getDb } = await import('./shared/persistence/mongo-client');
  return getDb().collection(name);
}
const rows = async (name: string, filter: Doc = {}) =>
  (await (await db(name)).find(filter as never).toArray()) as unknown as Doc[];

async function person(consentVersion = CURRENT_CONSENT_VERSION): Promise<Person> {
  const user = {
    id: randomUUID(), tenantId: randomUUID(), email: `${randomUUID()}@example.com`, emailHash: randomUUID(), name: 'Pessoa',
    provider: 'google', providerId: 'x', sessionVersion: 0, consentVersion, createdAt: '', updatedAt: '',
  };
  await (await db('users')).insertOne({ ...user } as never);
  const jwt = await new SignJWT({ sub: user.id, tenantId: user.tenantId, sv: 0 })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('10y')
    .sign(new TextEncoder().encode(process.env.JWT_SECRET));
  return { id: user.id, tenantId: user.tenantId, cookie: `session=${jwt}` };
}

interface Auth {
  cookie?: string;
  token?: string;
}

// O relógio anda 4 s por pedido: os limites por minuto só aparecem nos testes deles.
async function request(method: string, path: string, auth: Auth = {}, body?: unknown, stepMs = 4000) {
  vi.setSystemTime(Date.now() + stepMs);
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(auth.cookie ? { Cookie: auth.cookie } : {}),
      ...(auth.token !== undefined ? { Authorization: `Bearer ${auth.token}` } : {}),
      'X-Requested-With': 'XMLHttpRequest',
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // 404 padrão do Express é HTML.
  }
  return { status: res.status, body: json, text, headers: res.headers };
}

async function createToken(owner: Person, input: Doc = {}) {
  const res = await request('POST', '/api-tokens', owner, { name: 'Claude no notebook', ...input });
  expect(res.status).toBe(201);
  issuedTokens.push(res.body.token);
  return res.body as { token: string; apiToken: { id: string } & Doc };
}

const storedToken = async (id: string) => (await rows('api_tokens', { id }))[0];
/** A auditoria e o último uso são gravados depois da resposta. */
const settled = <T,>(check: () => Promise<T>) => vi.waitFor(check, { timeout: 2000, interval: 10 });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logs.push(args.map(String).join(' ')));
  }
  await (await import('./shared/persistence/mongo-client')).connectMongo();
  app = (await import('./app')).default;
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server?.close();
  const mongo = await import('./shared/persistence/mongo-client');
  if (env.realMongo) await mongo.getDb().dropDatabase();
  await mongo.closeMongo();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('criar, listar e revogar (só com cookie)', () => {
  it('mostra o token uma única vez e guarda só o hash, com o nome criptografado', async () => {
    const ana = await person();
    const res = await request('POST', '/api-tokens', ana, { name: '  Claude no notebook ' });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { token, apiToken } = res.body;
    issuedTokens.push(token);
    expect(token).toMatch(/^gfp_[A-Za-z0-9_-]{43}$/);
    expect(apiToken).toMatchObject({ name: 'Claude no notebook', scopes: ['read'], status: 'active', lastUsedAt: null });
    expect(Date.parse(apiToken.expiresAt) - Date.parse(apiToken.createdAt)).toBe(90 * DAY);

    const stored = await storedToken(apiToken.id);
    expect(stored).toMatchObject({ tenantId: ana.tenantId, userId: ana.id, sessionVersion: 0 });
    expect(stored.name).toMatch(/^enc:v1:/);
    expect(JSON.stringify(stored)).not.toContain(token);

    const list = await request('GET', '/api-tokens', ana);
    expect(list.body).toEqual([apiToken]);
    expect(list.text).not.toContain(stored.tokenHash as string);
  });

  it.each([30, 90, 180])('aceita validade de %i dias', async (expiresInDays) => {
    const { apiToken } = await createToken(await person(), { expiresInDays });
    expect(Date.parse(apiToken.expiresAt as string) - Date.parse(apiToken.createdAt as string)).toBe(expiresInDays * DAY);
  });

  it.each([
    { name: '' }, { name: 'a'.repeat(61) }, { expiresInDays: 365 }, { expiresInDays: null }, { scopes: [] },
    { scopes: ['write'] },
  ])('recusa %j', async (input) => {
    expect((await request('POST', '/api-tokens', await person(), { name: 'x', ...input })).status).toBe(400);
  });

  it('um usuário não vê nem revoga o token de outro', async () => {
    const [ana, bia] = [await person(), await person()];
    const { token, apiToken } = await createToken(ana);
    expect((await request('GET', '/api-tokens', bia)).body).toEqual([]);
    const res = await request('DELETE', `/api-tokens/${apiToken.id}`, bia);
    expect([res.status, res.body.code]).toEqual([404, 'apiToken.notFound']);
    expect((await request('GET', '/accounts', { token })).status).toBe(200);
  });

  it('revogar vale na hora, repete sem erro e audita uma vez, sem nome nem token', async () => {
    const ana = await person();
    const { token, apiToken } = await createToken(ana);
    expect((await request('GET', '/accounts', { token })).status).toBe(200);
    expect((await request('DELETE', `/api-tokens/${apiToken.id}`, ana)).status).toBe(204);
    const { revokedAt } = await storedToken(apiToken.id);
    expect((await request('GET', '/accounts', { token })).status).toBe(401);
    expect((await request('DELETE', `/api-tokens/${apiToken.id}`, ana)).status).toBe(204);
    expect((await storedToken(apiToken.id)).revokedAt).toBe(revokedAt);
    expect((await request('GET', '/api-tokens', ana)).body[0].status).toBe('revoked');

    const events = await rows('audit_log', { tenantId: ana.tenantId });
    expect(events.map((e) => [e.action, e.details])).toEqual([
      ['api_token_created', { tokenId: apiToken.id, scopes: 'read', expiresInDays: 90 }],
      ['api_token_revoked', { tokenId: apiToken.id }],
    ]);
  });
});

describe('limite de 10 tokens ativos', () => {
  const tryCreate = (owner: Person) => request('POST', '/api-tokens', owner, { name: 'x' });
  const fill = async (owner: Person, count = 10, input: Doc = {}) => {
    const created = [];
    for (let i = 0; i < count; i++) created.push(await createToken(owner, input));
    return created;
  };
  const expectFull = async (owner: Person) => {
    const res = await tryCreate(owner);
    expect([res.status, res.body.code, res.body.params]).toEqual([409, 'apiToken.limitReached', { max: 10 }]);
  };

  it('recusa o 11º sem gravar nem auditar, e não afeta outro usuário', async () => {
    const [ana, bia] = [await person(), await person()];
    await fill(ana);
    await expectFull(ana);
    expect(await rows('api_tokens', { tenantId: ana.tenantId })).toHaveLength(10);
    expect(await rows('audit_log', { tenantId: ana.tenantId, action: 'api_token_created' })).toHaveLength(10);
    await createToken(bia);
  });

  it('revogar libera uma vaga', async () => {
    const ana = await person();
    const [first] = await fill(ana);
    expect((await request('DELETE', `/api-tokens/${first.apiToken.id}`, ana)).status).toBe(204);
    await createToken(ana);
    await expectFull(ana);
  });

  it('vencer libera a vaga', async () => {
    const ana = await person();
    const [first] = await fill(ana, 1, { expiresInDays: 30 });
    await fill(ana, 9);
    await expectFull(ana);
    vi.setSystemTime(Date.parse(first.apiToken.expiresAt as string));
    await createToken(ana);
    await expectFull(ana);
  });

  it('os derrubados por "sair de todos os dispositivos" não contam', async () => {
    const ana = await person();
    await fill(ana);
    // Como se fossem de uma sessão anterior à atual.
    await (await db('api_tokens')).updateMany({ userId: ana.id } as never, { $set: { sessionVersion: -1 } } as never);
    await fill(ana);
    await expectFull(ana);
  });

  it('criações simultâneas não passam do limite', async () => {
    const ana = await person();
    await fill(ana, 7);
    const results = await Promise.all(Array.from({ length: 8 }, () => tryCreate(ana)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 201, 409, 409, 409, 409, 409]);
    issuedTokens.push(...results.filter((r) => r.status === 201).map((r) => r.body.token));
    expect(await rows('api_tokens', { tenantId: ana.tenantId })).toHaveLength(10);
  });

  // Cada serviço tem a própria fila em memória, como dois processos: só o banco protege.
  it.runIf(env.realMongo)('nem vindas de processos diferentes', async () => {
    const { ApiTokensService } = await import('./modules/api-tokens/api-tokens.service');
    const { ApiTokensMongoRepository } = await import('./modules/api-tokens/api-tokens.mongo-repository');
    const { UsersMongoRepository } = await import('./modules/auth/users.mongo-repository');
    const ana = await person();
    await fill(ana, 7);
    const owner = { userId: ana.id, tenantId: ana.tenantId, sessionVersion: 0 };
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        new ApiTokensService(new ApiTokensMongoRepository(), {} as never, new UsersMongoRepository()).create(owner, {
          name: 'x', expiresInDays: 90, scopes: ['read'],
        }),
      ),
    );
    const refused = results.flatMap((r) => (r.status === 'rejected' ? [r.reason.code] : []));
    expect(refused).toEqual(Array(5).fill('apiToken.limitReached'));
    expect(await rows('api_tokens', { tenantId: ana.tenantId })).toHaveLength(10);
  });
});

describe('token recusado', () => {
  const expectInvalid = async (token: string, auth: Auth = {}) => {
    const res = await request('GET', '/accounts', { ...auth, token });
    expect([res.status, res.body.code]).toEqual([401, 'auth.invalidApiToken']);
  };

  it('inexistente, malformado ou vazio, mesmo com um cookie válido junto', async () => {
    const ana = await person();
    for (const token of [`gfp_${'a'.repeat(43)}`, 'gfp_curto', 'x'.repeat(5000), '']) {
      await expectInvalid(token);
      await expectInvalid(token, { cookie: ana.cookie });
    }
  });

  it('vencido', async () => {
    const ana = await person();
    const { token, apiToken } = await createToken(ana, { expiresInDays: 30 });
    vi.setSystemTime(Date.parse(apiToken.expiresAt as string) - 10_000);
    expect((await request('GET', '/accounts', { token })).status).toBe(200);
    vi.setSystemTime(Date.parse(apiToken.expiresAt as string) - 4000);
    await expectInvalid(token);
    expect((await request('GET', '/api-tokens', ana)).body[0].status).toBe('expired');
  });

  it('depois de "sair de todos os dispositivos"', async () => {
    const ana = await person();
    const { token, apiToken } = await createToken(ana);
    expect((await request('GET', '/accounts', { token })).status).toBe(200);
    expect((await request('POST', '/auth/logout-all', ana)).status).toBe(204);
    await expectInvalid(token);
    expect((await storedToken(apiToken.id)).revokedAt).toBeNull();
  });

  it('de conta excluída, e a exclusão apaga só os tokens dela', async () => {
    const [ana, bia] = [await person(), await person()];
    const { token } = await createToken(ana);
    const other = await createToken(bia);
    expect((await request('GET', '/accounts', { token })).status).toBe(200);
    expect((await request('DELETE', '/auth/account', ana, { confirm: true })).status).toBe(204);
    await expectInvalid(token);
    expect(await rows('api_tokens', { tenantId: ana.tenantId })).toEqual([]);
    expect((await request('GET', '/accounts', { token: other.token })).status).toBe(200);
  });

  it('de usuário que não existe mais, ainda que o token tenha sobrado no banco', async () => {
    const ana = await person();
    const { token } = await createToken(ana);
    await (await db('users')).deleteOne({ id: ana.id } as never);
    vi.setSystemTime(Date.now() + 61_000); // cache de usuário
    await expectInvalid(token);
  });

  it('sem o aceite da versão vigente das políticas', async () => {
    const ana = await person();
    const { token } = await createToken(ana);
    await (await db('users')).updateOne({ id: ana.id } as never, { $set: { consentVersion: 0 } } as never);
    vi.setSystemTime(Date.now() + 61_000);
    const res = await request('GET', '/accounts', { token });
    expect([res.status, res.body.code]).toEqual([403, 'auth.consentRequired']);
  });
});

describe('isolamento', () => {
  it('o token lê só o próprio tenant, mesmo com o cookie de outra pessoa', async () => {
    const [ana, bia] = [await person(), await person()];
    const created = await request('POST', '/accounts', ana, { name: 'Conta da Ana' });
    expect(created.status).toBe(201);
    const [anaToken, biaToken] = [(await createToken(ana)).token, (await createToken(bia)).token];

    expect((await request('GET', '/accounts', ana)).body).toHaveLength(1);
    expect((await request('GET', '/accounts', { token: anaToken })).body).toHaveLength(1);
    expect((await request('GET', '/accounts', { token: biaToken })).body).toEqual([]);
    expect((await request('GET', '/accounts', { token: biaToken, cookie: ana.cookie })).body).toEqual([]);
    expect((await request('GET', `/accounts/${created.body.id}`, { token: biaToken })).status).toBe(404);
  });
});

/** Toda rota montada no app, com o caminho completo. */
function appRoutes(): { method: string; path: string }[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const walk = (stack: any[], prefix: string): { method: string; path: string }[] =>
    stack.flatMap((layer) => {
      if (layer.route) {
        const path = (prefix + layer.route.path).replace(/(.)\/$/, '$1');
        return Object.keys(layer.route.methods).map((m) => ({ method: m.toUpperCase(), path }));
      }
      if (!layer.handle.stack) return [];
      const mount = /^\^\\\/([\w\\/-]+?)\\\/\?\(\?=\\\/\|\$\)$/.exec(layer.regexp.source);
      if (!mount) throw new Error(`Montagem não reconhecida: ${layer.regexp.source}`);
      return walk(layer.handle.stack, `${prefix}/${mount[1].replace(/\\/g, '')}`);
    });
  return walk(app._router.stack, '');
}

describe('lista fechada de rotas', () => {
  // Escrita à mão de propósito: uma rota nova que um token alcance quebra este teste.
  const READABLE = [
    'GET /account-types', 'GET /account-types/:id',
    'GET /accounts', 'GET /accounts/:id', 'GET /accounts/:id/balance-updates', 'GET /accounts/:id/balance-updates/preview',
    'GET /accounts/:id/closing', 'GET /accounts/inactive',
    'GET /cash-flow', 'GET /cash-flow/invoice-tax/:id',
    'GET /categories', 'GET /categories/:id',
    'GET /credit-cards', 'GET /credit-cards/:id/flow', 'GET /credit-cards/items',
    'GET /dashboard', 'GET /insights/categories', 'GET /insights/recurring', 'GET /reports/statement',
  ];

  it('com todos os escopos, o token alcança exatamente as rotas de leitura; o resto responde 403', async () => {
    const { token } = await createToken(await person(), { scopes: ['read', 'propose'] });
    const routes = appRoutes().filter((r) => r.path !== '/health');
    expect(routes.length).toBeGreaterThan(80);
    const reached: string[] = [];
    for (const { method, path } of routes) {
      const res = await request(method, path.replace(/:\w+/g, 'x'), { token }, method === 'GET' ? undefined : {});
      expect(res.status, `${method} ${path}`).not.toBe(401);
      if (res.status === 403) expect(res.body.code, `${method} ${path}`).toBe('auth.apiTokenRouteForbidden');
      else reached.push(`${method} ${path}`);
    }
    expect(reached.sort()).toEqual([...READABLE].sort());
  });

  it('rota inexistente, HEAD e variações de caminho também respondem 403', async () => {
    const { token } = await createToken(await person());
    for (const [method, path] of [
      ['GET', '/rota-futura'], ['GET', '/accounts/x/rota-futura'], ['HEAD', '/accounts'], ['GET', '/BACKUP/export'],
      ['GET', '/accounts/../backup/export'], ['GET', '/accounts/x%2Fy/closing/z'], ['GET', '//backup/export'],
    ]) {
      expect((await request(method, path, { token })).status, `${method} ${path}`).toBe(403);
    }
  });

  it('as rotas do navegador recusam o token mesmo com o cookie junto', async () => {
    const ana = await person();
    const { token } = await createToken(ana);
    expect((await request('GET', '/auth/me', ana)).status).toBe(200);
    expect((await request('GET', '/auth/me', { ...ana, token })).status).toBe(403);
    expect((await request('POST', '/auth/logout-all', { ...ana, token })).status).toBe(403);
    expect((await request('POST', '/api-tokens', { ...ana, token }, { name: 'x' })).status).toBe(403);
  });

  it('sem o escopo da rota → 403 com o escopo que falta', async () => {
    const ana = await person();
    const onlyRead = (await createToken(ana)).token;
    const onlyPropose = (await createToken(ana, { scopes: ['propose'] })).token;
    const read = await request('GET', '/accounts', { token: onlyPropose });
    expect([read.status, read.body.code, read.body.params]).toEqual([403, 'auth.apiTokenMissingScope', { scope: 'read' }]);
    const propose = await request('POST', '/proposals', { token: onlyRead }, {});
    expect([propose.status, propose.body.params]).toEqual([403, { scope: 'propose' }]);
    // Confirmar e recusar são só do navegador, com qualquer escopo.
    for (const action of ['confirm', 'reject']) {
      const res = await request('POST', `/proposals/x/${action}`, { token: onlyPropose }, {});
      expect(res.body.code).toBe('auth.apiTokenRouteForbidden');
    }
  });
});

describe('análises (/insights)', () => {
  it('categorias: cookie e token de leitura leem o próprio tenant; sem `read`, 403; `months` inválido, 400; nada é gravado', async () => {
    const [ana, bia] = [await person(), await person()];
    const last = new Date(Date.now());
    last.setUTCDate(0); // último dia do mês anterior
    await (await db('financial_transactions')).insertOne({
      id: randomUUID(), tenantId: ana.tenantId, type: 'PAYMENT', description: 'Aluguel', amount: 1000,
      sourceAccountId: 'x', targetAccountId: null, categoryId: null, expectedDate: last.toISOString(), actualDate: null,
      status: 'PAID', recurrence: 'FIXED', recurringGroupId: 'serie', recurringActive: true, createdAt: '', updatedAt: '',
    } as never);
    const path = '/insights/categories?months=3';
    const { token } = await createToken(ana);

    for (const auth of [{ token }, ana]) {
      const res = await request('GET', path, auth);
      expect([res.status, res.body.total.byMonth]).toEqual([200, [1000]]);
    }
    const other = await request('GET', path, { token: (await createToken(bia)).token });
    expect([other.status, other.body.total.byMonth]).toEqual([200, []]);
    const denied = await request('GET', path, { token: (await createToken(ana, { scopes: ['propose'] })).token });
    expect([denied.status, denied.body.code]).toEqual([403, 'auth.apiTokenMissingScope']);
    expect((await request('GET', '/insights/categories?months=13', { token })).status).toBe(400);
    expect(await rows('financial_transactions', { tenantId: ana.tenantId })).toHaveLength(1);
  });
});

describe('análises (/insights/recurring)', () => {
  it('cookie e token de leitura leem o próprio tenant; sem `read`, 403; `months` inválido, 400; nada é gravado', async () => {
    const [ana, bia] = [await person(), await person()];
    const account = (await request('POST', '/accounts', ana, { name: 'Conta' })).body;
    await (await db('financial_transactions')).insertOne({
      id: randomUUID(), tenantId: ana.tenantId, type: 'PAYMENT', description: 'Aluguel', amount: 1000,
      sourceAccountId: account.id, targetAccountId: null, categoryId: null, expectedDate: new Date(Date.now()).toISOString(),
      actualDate: null, status: 'PENDING', recurrence: 'FIXED', recurringGroupId: 'serie', recurringActive: true,
      createdAt: '', updatedAt: '',
    } as never);
    const path = '/insights/recurring?months=2';
    const totals = (res: { body: { upcomingMonths: { total: number }[] } }) => res.body.upcomingMonths.map((m) => m.total);
    const { token } = await createToken(ana);

    for (const auth of [{ token }, ana]) {
      const res = await request('GET', path, auth);
      expect([res.status, totals(res)]).toEqual([200, [1000, 1000]]);
    }
    const other = await request('GET', path, { token: (await createToken(bia)).token });
    expect([other.status, totals(other)]).toEqual([200, [0, 0]]);
    const denied = await request('GET', path, { token: (await createToken(ana, { scopes: ['propose'] })).token });
    expect([denied.status, denied.body.code]).toEqual([403, 'auth.apiTokenMissingScope']);
    expect((await request('GET', '/insights/recurring?months=13', { token })).status).toBe(400);
    expect(await rows('financial_transactions', { tenantId: ana.tenantId })).toHaveLength(1);
  });
});

describe('mês pedido por um token', () => {
  // Ler um mês gera os lançamentos fixos até ele: sem teto, um GET gravaria milhares.
  async function withFixedPayment() {
    const ana = await person();
    const account = (await request('POST', '/accounts', ana, { name: 'Conta' })).body;
    const now = new Date(Date.now()).toISOString();
    await (await db('financial_transactions')).insertOne({
      id: randomUUID(), tenantId: ana.tenantId, type: 'PAYMENT', description: 'Aluguel', amount: 1000,
      sourceAccountId: account.id, targetAccountId: null, categoryId: null, expectedDate: now, actualDate: null,
      status: 'PENDING', recurrence: 'FIXED', recurringGroupId: 'serie', recurringActive: true, createdAt: now, updatedAt: now,
    } as never);
    return { ana, token: (await createToken(ana)).token };
  }
  const count = async (owner: Person) => (await rows('financial_transactions', { tenantId: owner.tenantId })).length;
  const at = (monthsAhead: number) => {
    const d = new Date(Date.now());
    const target = new Date(d.getFullYear(), d.getMonth() + monthsAhead, 1);
    return `month=${target.getMonth() + 1}&year=${target.getFullYear()}`;
  };

  it('recusa além de 12 meses à frente, sem gravar nada, em qualquer rota e forma de escrever o ano', async () => {
    const { ana, token } = await withFixedPayment();
    for (const path of [
      `/cash-flow?${at(13)}`, `/dashboard?${at(13)}`, `/reports/statement?${at(13)}`, `/credit-cards?${at(13)}`,
      `/credit-cards/items?${at(13)}`, `/credit-cards/x/flow?${at(13)}`, '/dashboard?year=2030', '/credit-cards?year=2030',
      '/cash-flow?month=1&year[]=2030', '/cash-flow?month=1&year=2.03e3', '/cash-flow?month=1&year=0x7EE',
    ]) {
      const res = await request('GET', path, { token });
      expect([res.status, res.body?.code, res.body?.params], path).toEqual([400, 'auth.apiTokenMonthTooFar', { max: 12 }]);
    }
    expect(await count(ana)).toBe(1);
  });

  it('aceita até 12 meses à frente, e o cookie não muda', async () => {
    const { ana, token } = await withFixedPayment();
    expect((await request('GET', `/cash-flow?${at(12)}`, { token })).status).toBe(200);
    expect(await count(ana)).toBe(13);
    expect((await request('GET', '/cash-flow?month=1&year=2020', { token })).status).toBe(200);
    expect((await request('GET', `/cash-flow?${at(13)}`, ana)).status).toBe(200);
    expect(await count(ana)).toBe(14);
  });
});

describe('limites, último uso e auditoria', () => {
  it('60 requisições por minuto por token, sem afetar outro token', async () => {
    const ana = await person();
    const [first, second] = [(await createToken(ana)).token, (await createToken(ana)).token];
    for (let i = 0; i < 60; i++) expect((await request('GET', '/accounts', { token: first }, undefined, 10)).status).toBe(200);
    const blocked = await request('GET', '/accounts', { token: first }, undefined, 10);
    expect([blocked.status, blocked.body.code]).toEqual([429, 'common.rateLimited']);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await request('GET', '/accounts', { token: second }, undefined, 10)).status).toBe(200);
  });

  it('token inválido repetido → 429 por IP, sem barrar o token válido nem o cookie', async () => {
    const ana = await person();
    const { token } = await createToken(ana);
    vi.setSystemTime(Date.now() + 61_000);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await request('GET', '/accounts', { token: 'gfp_x' }, undefined, 10)).status);
    expect(statuses).toEqual([...Array(20).fill(401), 429]);
    expect((await request('GET', '/accounts', { token }, undefined, 10)).status).toBe(200);
    expect((await request('GET', '/accounts', ana, undefined, 10)).status).toBe(200);
  });

  it('grava o último uso no máximo uma vez a cada 5 minutos', async () => {
    const { token, apiToken } = await createToken(await person());
    await request('GET', '/accounts', { token });
    const first = await settled(async () => {
      const { lastUsedAt } = await storedToken(apiToken.id);
      expect(lastUsedAt).not.toBeNull();
      return lastUsedAt as string;
    });
    await request('GET', '/accounts', { token }, undefined, 4 * 60_000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await storedToken(apiToken.id)).lastUsedAt).toBe(first);
    await request('GET', '/accounts', { token }, undefined, 2 * 60_000);
    await settled(async () => expect((await storedToken(apiToken.id)).lastUsedAt).not.toBe(first));
  });

  it('evento de uma leitura auditada diz qual token foi; com cookie, não há tokenId', async () => {
    const ana = await person();
    const { token, apiToken } = await createToken(ana);
    const path = '/reports/statement?month=12&year=2026';
    expect((await request('GET', path, { token })).status).toBe(200);
    expect((await request('GET', path, ana)).status).toBe(200);
    await settled(async () => {
      const events = await rows('audit_log', { tenantId: ana.tenantId, action: 'statement_exported' });
      expect(events.map((e) => (e.details as Doc).tokenId)).toEqual([apiToken.id, undefined]);
    });
  });
});

// Por último: olha tudo o que os testes acima registraram.
it('nenhum token aparece em log nem no banco', async () => {
  expect(issuedTokens.length).toBeGreaterThan(15);
  expect(logs.some((line) => line.includes('/accounts'))).toBe(true);
  const written = [logs.join('\n'), JSON.stringify(await rows('audit_log')), JSON.stringify(await rows('api_tokens'))].join('\n');
  expect(issuedTokens.filter((token) => written.includes(token))).toEqual([]);
  expect(written).not.toContain('gfp_');
});
