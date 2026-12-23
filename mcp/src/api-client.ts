import type { Config } from './config.js';
import { UserFacingError } from './errors.js';

export type Query = Record<string, string | number | undefined>;

export interface ApiClientOptions {
  /** Prazo de toda a chamada, com a nova tentativa e os redirecionamentos. O Render free demora a acordar. */
  timeoutMs?: number;
  retryDelayMs?: number;
}

const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const RETRYABLE = new Set([502, 503, 504]);

const MESSAGES: Record<string, string> = {
  'auth.invalidApiToken':
    'O app recusou o token: ele pode ter vencido, sido revogado ou caído com "sair de todos os dispositivos". ' +
    'Crie outro em Configurações → Acesso do Claude e atualize GF_TOKEN.',
  'auth.consentRequired': 'Falta aceitar a versão atual das políticas. Abra o app no navegador, aceite e tente de novo.',
  'auth.apiTokenRouteForbidden': 'O token não tem acesso a esta consulta.',
  'auth.apiTokenMissingScope': 'O token não tem permissão de leitura. Crie outro em Configurações → Acesso do Claude.',
  'auth.apiTokenMonthTooFar': 'O app não abre esse mês para um token: está longe demais no futuro.',
  'account.notFound': 'Conta não encontrada. Use um ID devolvido por listar_contas.',
  'creditCard.notFound': 'Cartão não encontrado. Use um ID devolvido por fatura_do_cartao sem cartaoId.',
};

const HIBERNATED =
  'O Render recusou acordar o servidor do app (429 hibernate-rate-limited). Tentar de novo não resolve: ' +
  'é preciso um Manual Deploy no painel do Render, ou usar o app em Docker local.';

/** Só GET: este pacote não tem caminho para alterar dados. */
export class ApiClient {
  private readonly timeoutMs: number;
  private readonly retryDelayMs: number;

  constructor(
    private readonly config: Config,
    options: ApiClientOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? 90_000;
    this.retryDelayMs = options.retryDelayMs ?? 1_000;
  }

  async get<T>(path: string, query: Query = {}): Promise<T> {
    const url = new URL(this.config.apiUrl + path);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      return await this.attempt<T>(url, signal, true);
    } catch (error) {
      if (error instanceof UserFacingError) throw error;
      if (signal.aborted) {
        throw new UserFacingError(
          `O app não respondeu em ${Math.round(this.timeoutMs / 1000)} segundos. Se o servidor estava parado, ` +
            'pode estar acordando: tente de novo em um minuto.',
        );
      }
      // A causa pode citar endereço ou cabeçalho: não vai para a mensagem.
      throw new UserFacingError('Não foi possível falar com o app. Confira a internet e o endereço em GF_API_URL.');
    }
  }

  private async attempt<T>(url: URL, signal: AbortSignal, canRetry: boolean): Promise<T> {
    let response: Response;
    let body: string;
    try {
      response = await this.fetchSameOrigin(url, signal);
      body = await response.text();
    } catch (error) {
      if (!canRetry || signal.aborted || error instanceof UserFacingError) throw error;
      return this.retry<T>(url, signal);
    }
    if (canRetry && RETRYABLE.has(response.status)) return this.retry<T>(url, signal);
    if (!response.ok) throw apiError(response, body);
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new UserFacingError(
        'O endereço em GF_API_URL respondeu, mas não é a API do app. Se for o domínio do app, acrescente /api no final.',
      );
    }
  }

  private async retry<T>(url: URL, signal: AbortSignal): Promise<T> {
    await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
    return this.attempt<T>(url, signal, false);
  }

  /** Segue redirecionamento só na mesma origem: o token não sai dela. */
  private async fetchSameOrigin(start: URL, signal: AbortSignal): Promise<Response> {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetch(url, {
        redirect: 'manual',
        signal,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${this.config.token}`,
          'X-Time-Zone': this.config.timeZone,
        },
      });
      const location = response.headers.get('location');
      if (!REDIRECTS.has(response.status) || !location) return response;
      await response.body?.cancel();
      const next = URL.canParse(location, url) ? new URL(location, url) : null;
      if (next?.origin !== start.origin) {
        throw new UserFacingError(
          'O app tentou redirecionar para outro endereço, e o token não foi enviado para lá. Confira GF_API_URL.',
        );
      }
      url = next;
    }
    throw new UserFacingError('O app redirecionou vezes demais. Confira GF_API_URL.');
  }
}

function apiError(response: Response, body: string): UserFacingError {
  const { status, headers } = response;
  if (status === 429) {
    if (headers.get('x-render-routing')?.includes('hibernate') || body.includes('hibernate-rate-limited')) {
      return new UserFacingError(HIBERNATED);
    }
    const seconds = Number(headers.get('retry-after'));
    const wait = Number.isFinite(seconds) && seconds > 0 ? `${Math.ceil(seconds)} segundos` : 'um minuto';
    return new UserFacingError(`Consultas demais em pouco tempo. Espere ${wait} e tente de novo.`);
  }
  const code = errorCode(body);
  const known = code && Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : undefined;
  if (known) return new UserFacingError(known);
  // O texto da API não é repassado; o código basta para investigar.
  const detail = code ? `${status}, ${code}` : String(status);
  if (status === 401 || status === 403) return new UserFacingError(`O app recusou o acesso (${detail}).`);
  if (status >= 500) return new UserFacingError(`O app teve um erro interno (${detail}). Tente de novo mais tarde.`);
  return new UserFacingError(`O app recusou a consulta (${detail}).`);
}

function errorCode(body: string): string | null {
  try {
    const code = (JSON.parse(body) as { code?: unknown } | null)?.code;
    return typeof code === 'string' && /^[\w.]{1,80}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}
