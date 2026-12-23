import { UserFacingError } from './errors.js';

export interface Config {
  /** Sem barra no final; pode ter caminho (o domínio do app usa `/api`). */
  apiUrl: string;
  token: string;
  /** Fuso IANA desta máquina: decide "hoje" e o mês atual, como o navegador na tela. */
  timeZone: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const TOKEN = /^gfp_[A-Za-z0-9_-]{43}$/;

export function parseApiUrl(value: string | undefined): string {
  if (!value?.trim()) throw new UserFacingError('Falta a variável GF_API_URL, com o endereço da API do app.');
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new UserFacingError('GF_API_URL não é um endereço válido. Exemplo: https://meu-app.exemplo/api');
  }
  const localHttp = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) {
    throw new UserFacingError('GF_API_URL precisa usar https://. Só localhost e 127.0.0.1 aceitam http://.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new UserFacingError('GF_API_URL deve ter só o endereço, sem usuário, senha, "?" ou "#".');
  }
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiUrl = parseApiUrl(env.GF_API_URL);
  const token = env.GF_TOKEN?.trim() ?? '';
  // O valor recebido nunca aparece na mensagem.
  if (!token) throw new UserFacingError('Falta a variável GF_TOKEN. Crie o token em Configurações → Acesso do Claude.');
  if (!TOKEN.test(token)) {
    throw new UserFacingError('GF_TOKEN não parece um token do app. Copie o token inteiro, começando por "gfp_".');
  }
  return { apiUrl, token, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
