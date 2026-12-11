import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api.js';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null); // { user, permissions }
  const [loading, setLoading] = useState(!!getToken());
  const [notice, setNotice] = useState('');

  const logout = useCallback((msg = '') => {
    setToken(null);
    setSession(null);
    setNotice(msg);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => logout('A sessão expirou. Inicie sessão novamente.'));
  }, [logout]);

  useEffect(() => {
    if (!getToken()) return;
    api('GET', '/auth/me')
      .then(setSession)
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username, password) => {
    const data = await api('POST', '/auth/login', { username, password });
    setToken(data.token);
    setNotice('');
    setSession({ user: data.user, permissions: data.permissions });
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
