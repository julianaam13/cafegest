import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, failureKind, getToken, setToken, setUnauthorizedHandler } from './api.js';
import { clearDevice, getDevice, saveDevice } from './lib/deviceSession.js';
import { clearSnapshots, createQueue } from './lib/offlineQueue.js';
import { fmtQty } from './lib/units.js';

// Cópia da sessão (utilizador e permissões, sem custos nem palavras-passe) para sobreviver a um F5 sem rede.
// Vive em sessionStorage, tal como o token: desaparece ao fechar o separador.
const SESSION_KEY = 'cafegest_sessao';
const readSession = () => { try { return JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch { return null; } };
const writeSession = (s) => { try { s ? sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)) : sessionStorage.removeItem(SESSION_KEY); } catch { /* ignora */ } };

// Sessão "só checklist" deste telemóvel (sem palavra-passe). Funciona sem rede com a última lista guardada.
const CHECKLIST_PERMS = ['shopping:read', 'stock:write'];
const deviceSession = (d) => ({ user: d.user || { name: 'Gestor de stock', role: 'funcionario' }, permissions: CHECKLIST_PERMS, scope: 'checklist' });
const REVOKED = 'O acesso à checklist neste telemóvel foi terminado. Inicie sessão com a palavra-passe.';
// Compras feitas na checklist sem login que ainda não tinham chegado ao servidor: não são registadas
export const droppedText = (list) => (list.length
  ? ` ${list.length === 1 ? '1 compra feita' : `${list.length} compras feitas`} sem ligação depois de o acesso ser terminado não ${list.length === 1 ? 'foi registada' : 'foram registadas'} (o stock e os preços não mudaram): ${list.map((o) => `${o.name} ${fmtQty(o.qty, o.unit)}`).join(', ')}.`
  : '');
const DEACTIVATED = 'A checklist foi desativada neste telemóvel.';
// Sem falar com o servidor há mais de 12 h (sem rede / sem Tailscale): a checklist deixa de abrir até voltar a ligação.
// Assim um telemóvel perdido não fica com a lista aberta durante dias, mesmo que o gerente o termine sem ele ter rede.
export const OFFLINE_LIMIT_MS = 12 * 3600 * 1000;
const OFFLINE_TOO_LONG = 'Este telemóvel não fala com o servidor há mais de 12 horas. Ligue a rede (e o Tailscale) para voltar a abrir a checklist.';
const confirmedAt = (d) => Number(d?.confirmedAt || d?.since || 0);
export const offlineTooLong = (d, now = Date.now()) => now - confirmedAt(d) > OFFLINE_LIMIT_MS;

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null); // { user, permissions, scope? }
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [hasDevice, setHasDevice] = useState(() => !!getDevice());
  const [access, setAccess] = useState(0); // muda quando o telemóvel recebe um acesso novo (a checklist recarrega)
  const sessionRef = useRef(null);
  sessionRef.current = session;

  const forgetDevice = useCallback(() => {
    clearDevice();
    clearSnapshots(window.localStorage);
    setHasDevice(false);
  }, []);

  // Abre a checklist do telemóvel (sem palavra-passe). Se houver rede, pede um acesso de 2 h só à checklist.
  // Um pedido de cada vez, e no máximo um a cada 10 s (vários 401 ao mesmo tempo não fazem vários pedidos).
  const refreshing = useRef(null);
  const lastRefresh = useRef(0);
  const openChecklist = useCallback(async ({ force = false } = {}) => {
    const d = getDevice();
    if (!d) return false;
    // Sem confirmação do servidor há mais de 12 h: só abre depois de o servidor dizer que o acesso continua válido
    const stale = offlineTooLong(d);
    if (!stale && sessionRef.current?.scope !== 'checklist') {
      setToken(null); writeSession(null);
      sessionRef.current = deviceSession(d); // já, para os pedidos que falhem antes do próximo render
      setSession(sessionRef.current);
    }
    if (refreshing.current) return refreshing.current;
    if (!force && Date.now() - lastRefresh.current < 10000) return false;
    lastRefresh.current = Date.now();
    refreshing.current = (async () => {
      try {
        const data = await api('POST', '/auth/refresh', { token: d.token });
        if (!getDevice()) return false; // desativado entretanto neste telemóvel
        setToken(data.token);
        sessionRef.current = { user: data.user, permissions: data.permissions, scope: 'checklist' };
        setSession(sessionRef.current);
        saveDevice({ ...d, user: data.user, confirmedAt: Date.now() });
        setNotice('');
        setAccess((n) => n + 1);
        return true;
      } catch (e) {
        if (!failureKind(e)) { // o servidor respondeu "não": foi terminado pelo gerente ou expirou
          const dropped = createQueue(window.localStorage).discardDevice();
          forgetDevice();
          setToken(null);
          sessionRef.current = null;
          setSession(null);
          setNotice(REVOKED + droppedText(dropped));
        } else if (stale) { // sem rede há demasiado tempo: não abre
          setToken(null);
          sessionRef.current = null;
          setSession(null);
          setNotice(OFFLINE_TOO_LONG);
        }
        return false;
      } finally { refreshing.current = null; }
    })();
    return refreshing.current;
  }, [forgetDevice]);

  const logout = useCallback((msg = '') => {
    setToken(null);
    writeSession(null);
    if (getDevice()) { setSession(null); sessionRef.current = null; openChecklist({ force: true }); return; } // neste telemóvel a checklist continua disponível
    setSession(null);
    setNotice(msg);
  }, [openChecklist]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      // Na checklist do telemóvel, um 401 quer dizer: acesso de 2 h acabou (pede outro) ou foi terminado
      if (!sessionRef.current) return; // já sem sessão (ex.: acesso do telemóvel terminado): fica o aviso que já está
      if (sessionRef.current.scope === 'checklist') { if (getDevice()) openChecklist(); return; } // terminado: openChecklist já avisou
      logout('A sessão expirou. Inicie sessão novamente.');
    });
  }, [logout, openChecklist]);

  // Checklist do telemóvel: confirma com o servidor que o acesso continua válido (a cada 30 s, ao voltar à app e
  // ao marcar um produto). Se o gerente o terminou, a checklist fecha logo e volta ao início de sessão.
  const lastCheck = useRef(0);
  const checkAccess = useCallback(async ({ force = false } = {}) => {
    if (sessionRef.current?.scope !== 'checklist') return;
    if (!force && Date.now() - lastCheck.current < 5000) return;
    lastCheck.current = Date.now();
    if (!getToken()) { openChecklist({ force: true }); return; }
    try {
      await api('GET', '/auth/me');
      const d = getDevice();
      if (d) saveDevice({ ...d, confirmedAt: Date.now() });
    } catch (e) {
      // O servidor respondeu "não": pede já um acesso novo; se foi terminado pelo gerente, fecha a checklist e avisa.
      // Sem rede: se já passou o limite sem confirmar, fecha também (volta a abrir quando houver ligação).
      if (!failureKind(e) || offlineTooLong(getDevice())) openChecklist({ force: true });
    }
  }, [openChecklist]);
  useEffect(() => {
    if (session?.scope !== 'checklist') return undefined;
    const tick = () => { if (document.visibilityState !== 'hidden') checkAccess(); };
    const t = setInterval(tick, 30000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(t); window.removeEventListener('focus', tick); document.removeEventListener('visibilitychange', tick); };
  }, [session?.scope, checkAccess]);

  // Voltou a rede: confirma logo o acesso (se foi terminado enquanto estava sem rede, fecha já)
  useEffect(() => {
    const online = () => {
      if (sessionRef.current?.scope === 'checklist') checkAccess({ force: true });
      else if (!sessionRef.current && getDevice()) openChecklist({ force: true }); // parado pelo limite sem rede
    };
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [openChecklist, checkAccess]);

  useEffect(() => {
    if (!getToken()) {
      // Checklist do telemóvel: aparece logo (mesmo sem rede, com a lista guardada); o acesso renova-se por trás
      if (getDevice()) { openChecklist({ force: true }); setLoading(false); }
      else setLoading(false);
      return;
    }
    api('GET', '/auth/me')
      .then((s) => { writeSession(s); setSession(s); })
      .catch((e) => {
        // Sem rede ou servidor em baixo: mantém a sessão (a sessão não é inválida, só não se consegue confirmar).
        // Só uma resposta "não autorizado" do servidor termina a sessão.
        const saved = readSession();
        if (failureKind(e) && saved) setSession(saved);
        else if (getDevice()) return openChecklist({ force: true });
        else { setToken(null); writeSession(null); setNotice('A sessão expirou. Inicie sessão novamente.'); }
        return null;
      })
      .finally(() => setLoading(false));
  }, [openChecklist]);

  const login = useCallback(async (username, password) => {
    const data = await api('POST', '/auth/login', { username, password });
    setToken(data.token);
    setNotice('');
    const s = { user: data.user, permissions: data.permissions };
    writeSession(s);
    setSession(s);
  }, []);

  // Ativar neste telemóvel (precisa da sessão normal da conta de stock)
  const activateDevice = useCallback(async (device) => {
    const data = await api('POST', '/auth/device-session', { device });
    saveDevice({ token: data.token, days: data.days, user: sessionRef.current?.user, since: Date.now(), confirmedAt: Date.now() });
    setHasDevice(true);
    return data;
  }, []);

  // Desativar neste telemóvel: apaga logo daqui (mesmo sem rede) e volta ao início de sessão;
  // depois avisa o servidor em segundo plano (sem rede, o gerente pode terminar em Administração).
  const deactivateDevice = useCallback(async () => {
    const d = getDevice();
    forgetDevice();
    if (sessionRef.current?.scope === 'checklist') {
      setToken(null); writeSession(null);
      sessionRef.current = null;
      setSession(null);
      setNotice(DEACTIVATED);
    }
    if (d) api('POST', '/auth/device-logout', { token: d.token }).catch(() => { /* sem rede */ });
  }, [forgetDevice]);

  const value = useMemo(() => ({
    user: session?.user || null,
    checklistOnly: session?.scope === 'checklist',
    can: (perm) => !!session?.permissions?.includes(perm),
    loading,
    notice,
    hasDevice,
    access,
    login,
    openChecklist,
    checkAccess,
    activateDevice,
    deactivateDevice,
    logout: async () => {
      if (session?.scope !== 'checklist') { try { await api('POST', '/auth/logout', {}); } catch { /* sessão já inválida */ } }
      logout();
    },
  }), [session, loading, notice, hasDevice, access, login, logout, openChecklist, checkAccess, activateDevice, deactivateDevice]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
