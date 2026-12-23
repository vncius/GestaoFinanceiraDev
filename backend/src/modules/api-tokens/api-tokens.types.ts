// Token pessoal para usar o app fora do navegador (docs/plano-mcp.md, 4.1).
// Não existe escopo de escrita financeira: ver ADR 0003.
export const API_TOKEN_SCOPES = ['read', 'propose'] as const;
export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export interface ApiToken {
  id: string;
  tenantId: string;
  userId: string;
  /** Rótulo dado pelo usuário ("Claude no notebook"). Criptografado no banco. */
  name: string;
  /** SHA-256 do token. O token em si nunca é gravado. */
  tokenHash: string;
  scopes: ApiTokenScope[];
  /** Versão de sessão do usuário na criação: "sair de todos os dispositivos" derruba o token. */
  sessionVersion: number;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export type ApiTokenStatus = 'active' | 'expired' | 'revoked';

/** O que a API devolve: sem hash nem campos internos. */
export interface PublicApiToken {
  id: string;
  name: string;
  scopes: ApiTokenScope[];
  status: ApiTokenStatus;
  expiresAt: string;
  lastUsedAt: string | null;
  createdAt: string;
}
