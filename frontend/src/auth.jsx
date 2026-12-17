import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, failureKind, getToken, setToken, setUnauthorizedHandler } from './api.js';

// Cópia da sessão (utilizador e permissões, sem custos nem palavras-passe) para sobreviver a um F5 sem rede.
// Vive em sessionStorage, tal como o token: desaparece ao fechar o separador.
const SESSION_KEY = 'cafegest_sessao';
const readSession = () => { try { return JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch { return null; } };
const writeSession = (s) => { try { s ? sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)) : sessionStorage.removeItem(SESSION_KEY); } catch { /* ignora */ } };

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null); // { user, permissions }
  const [loading, setLoading] = useState(!!getToken());
  const [notice, setNotice] = useState('');

  const logout = useCallback((msg = '') => {
    setToken(null);
    writeSession(null);
    setSession(null);
    setNotice(msg);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => logout('A sessão expirou. Inicie sessão novamente.'));
  }, [logout]);

  useEffect(() => {
    if (!getToken()) return;
    api('GET', '/auth/me')
      .then((s) => { writeSession(s); setSession(s); })
      .catch((e) => {
        // Sem rede ou servidor em baixo: mantém a sessão (a sessão não é inválida, só não se consegue confirmar).
        // Só uma resposta "não autorizado" do servidor termina a sessão.
        const saved = readSession();
        if (failureKind(e) && saved) setSession(saved);
        else { setToken(null); writeSession(null); }
      })
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username, password) => {
    const data = await api('POST', '/auth/login', { username, password });
    setToken(data.token);
    setNotice('');
    const s = { user: data.user, permissions: data.permissions };
    writeSession(s);
    setSession(s);
  }, []);

  const value = useMemo(() => ({
    user: session?.user || null,
    can: (perm) => !!session?.permissions?.includes(perm),
    loading,
    notice,
    login,
    logout: async () => {
      try { await api('POST', '/auth/logout', {}); } catch { /* sessão já inválida */ }
      logout();
    },
  }), [session, loading, notice, login, logout]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
