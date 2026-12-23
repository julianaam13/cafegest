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

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Sem ligação à rede.', 'NETWORK');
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

export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b ?? {});
export const put = (p, b) => api('PUT', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);
