import type { ApiTokenScope } from '../../modules/api-tokens/api-tokens.types';

declare global {
  namespace Express {
    interface Request {
      tenantId: string;
      userId: string;
      /** Versão de sessão do usuário com que a requisição foi autenticada. */
      sessionVersion: number;
      /** Presente só quando a origem é um token pessoal, nunca com o cookie. */
      apiToken?: { id: string; scopes: ApiTokenScope[] };
      /** IP real de quem fez a requisição (ver client-ip.middleware.ts). */
      clientIp: string;
    }
  }
}
