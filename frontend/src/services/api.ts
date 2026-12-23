import axios from 'axios';
import i18n from '../i18n';

export const CONSENT_REQUIRED_EVENT = 'auth:consent-required';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:3100',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    // Exigido pelo backend em toda requisição que altera dados (proteção
    // CSRF — ver backend/src/shared/middlewares/csrf.middleware.ts).
    'X-Requested-With': 'XMLHttpRequest',
    // Fuso do usuário: o servidor usa para validar o dia do pagamento e para
    // datar o relatório.
    'X-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
  },
});

function translateErrorCode(code: string, params?: Record<string, string | number>): string {
  const key = `errors:${code}`;
  if (i18n.exists(key)) return i18n.t(key, params);
  return i18n.t('errors:common.unknown');
}

// Páginas que abrem sem sessão: o 401 do /auth/me não pode tirar o leitor delas.
const PUBLIC_PATHS = ['/login', '/privacy', '/terms'];

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && !PUBLIC_PATHS.includes(window.location.pathname)) {
      window.location.href = '/login';
    }
    const code = error.response?.data?.code;
    // Políticas mudaram (ou o aceite ainda não foi feito) com o app aberto:
    // o AuthContext rebusca /auth/me e a rota protegida mostra a tela de
    // aceite. Evento em vez de recarregar a página: chamadas feitas fora da
    // rota protegida (providers) recebem 403 de novo e entrariam em loop.
    if (error.response?.status === 403 && code === 'auth.consentRequired') {
      window.dispatchEvent(new Event(CONSENT_REQUIRED_EVENT));
    }
    const params = error.response?.data?.params;
    const message = code
      ? translateErrorCode(code, params)
      : i18n.t('errors:common.networkError');
    return Promise.reject(new Error(message));
  },
);
