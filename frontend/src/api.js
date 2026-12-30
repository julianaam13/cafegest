import { askConfirm } from './ui.jsx';
// Cliente da API. O token fica em sessionStorage (desaparece ao fechar o separador).

const KEY = 'cafegest_token';

export const getToken = () => {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
};
export const setToken = (t) => {
  try { t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY); } catch { /* ignora */ }
};

// Chamado quando o servidor diz que a sessão expirou (ver auth.jsx)
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export class ApiError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Que tipo de falha foi: sem rede, servidor (backend/nginx) em baixo ou base de dados em baixo.
// null = outro erro (por exemplo, pedido recusado). Serve para escolher a mensagem certa.
export function failureKind(err) {
  if (!err) return null;
  if (err.code === 'NETWORK') return 'network';
  if (err.code === 'SERVER_DOWN' || err.status === 502 || err.status === 504) return 'server';
  if (err.code === 'DB_UNAVAILABLE' || err.status === 503) return 'db';
  return null;
}

const REQUEST_TIMEOUT_MS = 10000;

export async function api(method, path, body) {
  let res;
  // Sem resposta em 10 s conta como "sem rede" (com o Tailscale e sem Internet o pedido pode ficar pendurado)
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    res = await fetch('/api' + path, {
      signal: ctrl?.signal,
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Sem ligação à rede.', 'NETWORK');
  } finally {
    if (timer) clearTimeout(timer);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // 401 fora do login: a sessão acabou (ou, na checklist do telemóvel, o acesso de 2 h acabou / foi terminado)
    if (res.status === 401 && !['/auth/login', '/auth/refresh', '/auth/device-logout'].includes(path)) onUnauthorized();
    const down = res.status === 502 || res.status === 504;
    throw new ApiError(
      res.status,
      data?.error || (down ? 'O servidor não está a responder.' : 'Ocorreu um erro. Tente novamente.'),
      data?.code || (down ? 'SERVER_DOWN' : undefined),
      data?.details,
    );
  }
  return data;
}

// Preço/custo fora do normal num formulário (produto, artigo, prato, entrega diária): o servidor pede
// confirmação (409 PRICE_CONFIRM) e nada é gravado. Pergunta numa janela da app e, se estiver certo,
// volta a enviar com confirm_price. A receção de encomendas trata isto na própria janela (/status).
async function withPriceConfirm(method, path, body) {
  try {
    return await api(method, path, body);
  } catch (e) {
    if (e.details?.code !== 'PRICE_CONFIRM' || path.endsWith('/status') || !body || typeof body !== 'object') throw e;
    const ok = await askConfirm((e.details.reasons || [e.message]).join(' '), { yes: 'Está certo', no: 'Corrigir', title: 'Confirmar preço' });
    if (!ok) throw new ApiError(400, 'Corrija o valor e volte a guardar.', 'PRICE_FIX');
    return api(method, path, { ...body, confirm_price: true });
  }
}

export const get = (p) => api('GET', p);
export const post = (p, b) => withPriceConfirm('POST', p, b ?? {});
export const put = (p, b) => withPriceConfirm('PUT', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);
