import { api } from './api';

export type ApiTokenScope = 'read' | 'propose';
export type ApiTokenDays = 30 | 90 | 180;

export interface ApiToken {
  id: string;
  name: string;
  scopes: ApiTokenScope[];
  status: 'active' | 'expired' | 'revoked';
  expiresAt: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export const ApiTokensService = {
  findAll: (): Promise<ApiToken[]> => api.get<ApiToken[]>('/api-tokens').then((r) => r.data),

  // `token` só vem nesta resposta: quem chama não pode guardá-lo fora da
  // memória (nem em cache do React Query).
  create: (payload: { name: string; expiresInDays: ApiTokenDays; scopes: ApiTokenScope[] }) =>
    api.post<{ token: string; apiToken: ApiToken }>('/api-tokens', payload).then((r) => r.data),

  revoke: (id: string): Promise<void> => api.delete(`/api-tokens/${id}`).then(() => undefined),
};
