import { NextFunction, Request, RequestHandler, Response } from 'express';
import { apiTokensService } from '../../container';
import { requiredTokenScope } from '../../modules/api-tokens/api-token-routes';
import { hasCurrentConsent } from '../../modules/auth/consent';
import { AppError } from '../errors/app-error';
import { monthKey } from '../utils/date.utils';
import { apiTokenLimiter, invalidApiTokenLimiter } from './rate-limits';

/** Até quantos meses à frente um token pode consultar. */
const MAX_MONTHS_AHEAD = 12;

const BEARER = /^Bearer(?:\s+(.*))?$/i;

/** Token do cabeçalho Authorization; '' se veio vazio, null se não é Bearer. */
export function bearerToken(req: Request): string | null {
  const match = BEARER.exec(req.get('authorization') ?? '');
  return match ? (match[1] ?? '').trim() : null;
}

function routeForbidden(): AppError {
  return new AppError('Este token não tem acesso a esta operação', 403, 'auth.apiTokenRouteForbidden');
}

/** Conta a requisição no limitador; rejeita com o 429 dele quando estourar. */
function consume(limiter: RequestHandler, req: Request, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    limiter(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
  });
}

/**
 * Autentica pelo token pessoal, sem olhar o cookie. Nenhuma mensagem de erro
 * nem log cita o token, e o motivo da recusa não é detalhado.
 */
export async function authenticateApiToken(token: string, req: Request, res: Response): Promise<void> {
  const auth = await apiTokensService.authenticate(token);
  if (!auth) {
    await consume(invalidApiTokenLimiter, req, res);
    throw new AppError('Token inválido, vencido ou revogado', 401, 'auth.invalidApiToken');
  }
  const { apiToken, user } = auth;
  req.apiToken = { id: apiToken.id, scopes: apiToken.scopes };
  await consume(apiTokenLimiter, req, res);
  if (!hasCurrentConsent(user)) {
    throw new AppError('Aceite das políticas pendente', 403, 'auth.consentRequired');
  }
  req.userId = user.id;
  req.tenantId = user.tenantId;
  req.sessionVersion = apiToken.sessionVersion;
  void apiTokensService.recordUse(apiToken);
}

/**
 * Ler um mês gera os lançamentos fixos que faltam até ele, e o ano da query não
 * tem teto: sem este limite, um GET com year=9999 gravaria milhares de registros
 * com um token só de leitura. Converte como os schemas (z.coerce.number); valor
 * inválido segue para o 400 deles, e o que falta vale o mês atual, como lá.
 */
function isMonthTooFar(query: Request['query']): boolean {
  const now = new Date();
  const [month, year] = [now.getUTCMonth() + 1, now.getUTCFullYear()];
  const asked = monthKey(
    query.month === undefined ? month : Number(query.month),
    query.year === undefined ? year : Number(query.year),
  );
  return asked > monthKey(month, year) + MAX_MONTHS_AHEAD;
}

/** Logo após o authMiddleware: token só passa nas rotas da lista, com o escopo delas. */
export function restrictApiToken(req: Request, _res: Response, next: NextFunction): void {
  if (!req.apiToken) {
    next();
    return;
  }
  const scope = requiredTokenScope(req.method, req.path);
  if (!scope) {
    next(routeForbidden());
    return;
  }
  if (!req.apiToken.scopes.includes(scope)) {
    next(new AppError('Este token não tem a permissão necessária', 403, 'auth.apiTokenMissingScope', { scope }));
    return;
  }
  if (isMonthTooFar(req.query)) {
    next(
      new AppError(`Um token só consulta até ${MAX_MONTHS_AHEAD} meses à frente`, 400, 'auth.apiTokenMonthTooFar', {
        max: MAX_MONTHS_AHEAD,
      }),
    );
    return;
  }
  next();
}

/** Rotas montadas antes do authMiddleware (/auth) são só do navegador. */
export function rejectApiToken(req: Request, _res: Response, next: NextFunction): void {
  next(bearerToken(req) === null ? undefined : routeForbidden());
}
