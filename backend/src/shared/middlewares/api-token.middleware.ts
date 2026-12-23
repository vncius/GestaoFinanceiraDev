import { NextFunction, Request, RequestHandler, Response } from 'express';
import { apiTokensService } from '../../container';
import { requiredTokenScope } from '../../modules/api-tokens/api-token-routes';
import { hasCurrentConsent } from '../../modules/auth/consent';
import { AppError } from '../errors/app-error';
import { apiTokenLimiter, invalidApiTokenLimiter } from './rate-limits';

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
  next();
}

/** Rotas montadas antes do authMiddleware (/auth) são só do navegador. */
export function rejectApiToken(req: Request, _res: Response, next: NextFunction): void {
  next(bearerToken(req) === null ? undefined : routeForbidden());
}
