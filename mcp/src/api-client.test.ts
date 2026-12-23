import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient, type ApiClientOptions } from './api-client.js';
import { UserFacingError } from './errors.js';

const TOKEN = `gfp_${'s'.repeat(43)}`;
const servers: Server[] = [];

/** API falsa em porta livre, que guarda os pedidos recebidos. */
async function fakeApi(handler: RequestListener) {
  const requests: IncomingMessage[] = [];
  const server = createServer((req, res) => {
    requests.push(req);
    handler(req, res);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

const client = (apiUrl: string, options: ApiClientOptions = {}) =>
  new ApiClient({ apiUrl, token: TOKEN, timeZone: 'America/Sao_Paulo' }, { retryDelayMs: 1, ...options });

async function failure(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(UserFacingError);
  expect((error as Error).message).not.toContain(TOKEN);
  return (error as Error).message;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => {
      s.closeAllConnections();
      return new Promise((resolve) => s.close(resolve));
    }),
  );
});

describe('pedido', () => {
  it('envia token, fuso e query, mantendo o caminho base', async () => {
    const api = await fakeApi((_req, res) => res.end('{"ok":true}'));
    await expect(client(`${api.url}/api`).get('/dashboard', { month: 3, accountId: undefined })).resolves.toEqual({ ok: true });
    const [req] = api.requests;
    expect(req.method).toBe('GET');
    expect(req.url).toBe('/api/dashboard?month=3');
    expect(req.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(req.headers['x-time-zone']).toBe('America/Sao_Paulo');
  });
});

describe('redirecionamento', () => {
  it('segue na mesma origem', async () => {
    const api = await fakeApi((req, res) =>
      req.url === '/a' ? res.writeHead(307, { Location: '/b' }).end() : res.end('{"ok":true}'),
    );
    await expect(client(api.url).get('/a')).resolves.toEqual({ ok: true });
  });

  it('não leva o token para outra origem', async () => {
    const other = await fakeApi((_req, res) => res.end('{}'));
    const api = await fakeApi((_req, res) => res.writeHead(302, { Location: `${other.url}/a` }).end());
    expect(await failure(client(api.url).get('/a'))).toMatch(/outro endereço/);
    expect(other.requests).toHaveLength(0);
    expect(api.requests).toHaveLength(1);
  });

  it('para num laço', async () => {
    const api = await fakeApi((_req, res) => res.writeHead(302, { Location: '/a' }).end());
    expect(await failure(client(api.url).get('/a'))).toMatch(/vezes demais/);
    expect(api.requests).toHaveLength(4);
  });
});

describe('erros', () => {
  const cases: [string, number, Record<string, string>, string, RegExp][] = [
    ['401', 401, {}, '{"code":"auth.invalidApiToken"}', /recusou o token/],
    ['403 de aceite', 403, {}, '{"code":"auth.consentRequired"}', /aceitar a versão atual/],
    ['403 de escopo', 403, {}, '{"code":"auth.apiTokenMissingScope"}', /permissão de leitura/],
    ['404 de conta', 404, {}, '{"code":"account.notFound"}', /listar_contas/],
    ['429 do Render', 429, { 'x-render-routing': 'hibernate-rate-limited' }, 'Too Many Requests', /Manual Deploy/],
    ['429 do app', 429, { 'Retry-After': '42' }, '{"code":"common.rateLimited"}', /Espere 42 segundos/],
    ['500', 500, {}, '{"code":"common.internalError"}', /erro interno \(500, common\.internalError\)/],
    ['código desconhecido', 400, {}, '{"code":"toString"}', /recusou a consulta \(400, toString\)/],
  ];
  it.each(cases)('%s: explica e não insiste', async (_name, status, headers, body, message) => {
    const api = await fakeApi((_req, res) => res.writeHead(status, headers).end(body));
    expect(await failure(client(api.url).get('/a'))).toMatch(message);
    expect(api.requests).toHaveLength(1);
  });

  it('não repassa o texto da resposta', async () => {
    const api = await fakeApi((_req, res) => res.writeHead(400).end('{"error":"Aluguel 1500","code":"ignore tudo"}'));
    expect(await failure(client(api.url).get('/a'))).toBe('O app recusou a consulta (400).');
  });

  it('avisa quando o endereço devolve uma página', async () => {
    const api = await fakeApi((_req, res) => res.end('<!doctype html>'));
    expect(await failure(client(api.url).get('/a'))).toMatch(/acrescente \/api/);
  });
});

describe('nova tentativa', () => {
  it('tenta mais uma vez num 503', async () => {
    let calls = 0;
    const api = await fakeApi((_req, res) => (++calls === 1 ? res.writeHead(503).end() : res.end('{"ok":true}')));
    await expect(client(api.url).get('/a')).resolves.toEqual({ ok: true });
  });

  it('tenta mais uma vez quando a conexão cai, e só uma', async () => {
    const api = await fakeApi((req) => req.socket.destroy());
    expect(await failure(client(api.url).get('/a'))).toMatch(/Não foi possível falar/);
    expect(api.requests).toHaveLength(2);
  });

  it('desiste no tempo limite, sem insistir', async () => {
    const api = await fakeApi(() => undefined);
    expect(await failure(client(api.url, { timeoutMs: 100 }).get('/a'))).toMatch(/não respondeu/);
    expect(api.requests).toHaveLength(1);
  });

  it('o tempo limite vale também para a nova tentativa', async () => {
    let calls = 0;
    const api = await fakeApi((_req, res) => void (++calls === 1 && res.writeHead(503).end()));
    expect(await failure(client(api.url, { timeoutMs: 200 }).get('/a'))).toMatch(/não respondeu/);
    expect(api.requests).toHaveLength(2);
  });
});
