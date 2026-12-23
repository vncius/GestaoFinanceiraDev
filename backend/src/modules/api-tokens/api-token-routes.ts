import { ApiTokenScope } from './api-tokens.types';

// Lista fechada do que um token pessoal acessa (docs/plano-mcp.md, 4.1). O que
// não estiver aqui responde 403, inclusive rotas criadas no futuro: por isso
// cada caminho é escrito por inteiro, sem prefixo nem curinga.
//
// Nunca entram: /auth, /api-tokens, /backup (o export é GET), /onboarding,
// /settings, confirmar ou recusar proposta e qualquer escrita financeira.
//
// `/insights/*` (C4) e `/proposals` (C5) já estão previstas.
const ROUTES: Record<ApiTokenScope, readonly string[]> = {
  read: [
    'GET /accounts',
    'GET /accounts/inactive',
    'GET /accounts/:id',
    'GET /accounts/:id/closing',
    'GET /accounts/:id/balance-updates',
    'GET /accounts/:id/balance-updates/preview',
    'GET /account-types',
    'GET /account-types/:id',
    'GET /categories',
    'GET /categories/:id',
    'GET /cash-flow',
    'GET /cash-flow/invoice-tax/:id',
    'GET /credit-cards',
    'GET /credit-cards/items',
    'GET /credit-cards/:id/flow',
    'GET /dashboard',
    'GET /reports/statement',
    'GET /insights/categories',
    'GET /insights/recurring',
    'GET /insights/projection',
  ],
  propose: ['POST /proposals', 'GET /proposals', 'GET /proposals/:id'],
};

const COMPILED = Object.entries(ROUTES).flatMap(([scope, routes]) =>
  routes.map((route) => {
    const [method, path] = route.split(' ');
    return { scope: scope as ApiTokenScope, method, pattern: new RegExp(`^${path.replace(/:\w+/g, '[^/]+')}$`) };
  }),
);

/** Escopo que a rota exige de um token, ou null se nenhum token pode acessá-la. */
export function requiredTokenScope(method: string, path: string): ApiTokenScope | null {
  return COMPILED.find((r) => r.method === method && r.pattern.test(path))?.scope ?? null;
}
