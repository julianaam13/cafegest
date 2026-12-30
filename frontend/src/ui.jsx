import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Componentes e funções de apoio partilhados pelas páginas.

export const fmtNum = (n) => (n === null || n === undefined ? '' : String(Math.round(Number(n) * 1000) / 1000).replace('.', ','));
export const fmtDate = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
export const fmtDateTime = (s) => (s ? `${fmtDate(s)} ${String(s).slice(11, 16)}` : '');

export const todayLocal = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD
export const mondayOf = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
  return dt.toISOString().slice(0, 10);
};
export const addDays = (ymd, n) => {
  const dt = new Date(`${ymd}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
};
export const WEEKDAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];

// Carrega dados de uma função async, com estados de loading/erro e recarregar()
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const seq = useRef(0);
  // Cada pedido tem um número: se um pedido antigo responder depois de um mais recente
  // (ex.: mudar de dia ou de época depressa), a resposta antiga é ignorada.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(() => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: '' }));
    return fn()
      .then((data) => { if (n === seq.current) setState({ data, error: '', loading: false }); })
      .catch((e) => { if (n === seq.current) setState({ data: null, error: e.message, loading: false }); });
  }, deps);
  useEffect(() => { run(); }, [run]);
  // "Tentar de novo" num cartão volta a pedir tudo o que falhou na página (ex.: base de dados de volta)
  const failed = useRef(false);
  failed.current = !!state.error;
  useEffect(() => {
    const h = () => { if (failed.current) run(); };
    window.addEventListener('cafegest:retry', h);
    return () => window.removeEventListener('cafegest:retry', h);
  }, [run]);
  return { ...state, reload: run };
}
const retryAll = () => window.dispatchEvent(new Event('cafegest:retry'));

export function Loading({ state }) {
  if (state.loading && !state.data) return <p className="muted">A carregar…</p>;
  if (state.error) {
    return (
      <div className="alert error" role="alert">
        {state.error} <button className="link" onClick={retryAll}>Tentar de novo</button>
      </div>
    );
  }
  return null;
}

export function Alert({ kind = 'error', children }) {
  if (!children) return null;
  return <div className={`alert ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div>;
}

// Mensagem de resultado de uma ação: pequena notificação no canto, sempre à vista (mesmo com a página
// descida). Sucesso/informação desaparece sozinha ao fim de ~5 s (ou no ✕); erro fica até ser fechado
// ou até à ação seguinte.
export function Notice({ kind = 'info', children, ms = 5000 }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => { setHidden(false); }, [children]);
  useEffect(() => {
    if (!children || kind === 'error') return undefined;
    const t = setTimeout(() => setHidden(true), ms);
    return () => clearTimeout(t);
  }, [children, kind, ms]);
  if (!children || hidden) return null;
  const close = <button type="button" className="icon toast-close" aria-label="Fechar" onClick={() => setHidden(true)}>✕</button>;
  return <div className={`toast ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}{close}</div>;
}

// Confirmação com uma janela da app (em vez da janela do browser): `if (!(await askConfirm('…'))) return;`
let confirmOpen = null;
export function askConfirm(text, { yes = 'Confirmar', no = 'Cancelar', danger = false, title = 'Confirmar' } = {}) {
  return new Promise((resolve) => {
    if (!confirmOpen) { resolve(window.confirm(text)); return; }
    confirmOpen({ text, yes, no, danger, title, resolve });
  });
}
export function ConfirmHost() {
  const [req, setReq] = useState(null);
  useEffect(() => { confirmOpen = setReq; return () => { confirmOpen = null; }; }, []);
  if (!req) return null;
  const done = (v) => { req.resolve(v); setReq(null); };
  return (
    <Modal title={req.title} onClose={() => done(false)} size="confirm">
      <p className="confirm-text">{req.text}</p>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={() => done(false)}>{req.no}</button>
        <button type="button" className={`btn ${req.danger ? 'danger solid' : 'primary'}`} autoFocus onClick={() => done(true)}>{req.yes}</button>
      </div>
    </Modal>
  );
}

export function Modal({ title, onClose, children, wide, size }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''} ${size || ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

export function Badge({ kind = 'gray', children }) {
  return <span className={`badge ${kind}`}>{children}</span>;
}

// ⓘ com uma explicação curta. Abre ao passar o rato ou ao tocar (funciona dentro de uma linha clicável).
// ⓘ: a explicação abre por cima de tudo (fora de tabelas e cartões, que a cortavam); se não couber por cima, abre por baixo
export function InfoTip({ text, label = 'Mais informação' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const bubble = useRef(null);
  useLayoutEffect(() => {
    if (!open || !btn.current || !bubble.current) return;
    const r = btn.current.getBoundingClientRect();
    const b = bubble.current.getBoundingClientRect();
    const margin = 8;
    const left = Math.min(Math.max(margin, r.left + r.width / 2 - b.width / 2), window.innerWidth - b.width - margin);
    const above = r.top - b.height - 6;
    setPos({ left, top: above >= margin ? above : r.bottom + 6 });
  }, [open, text]);
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    const outside = (e) => { if (btn.current && !btn.current.contains(e.target)) setOpen(false); };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);
  if (!text) return null;
  // no telemóvel o toque também conta como "passar o rato": tocar abre; fecha ao tocar fora ou ao deslizar
  const toggle = (e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); };
  return (
    <span className="info-tip" onMouseEnter={() => { setPos(null); setOpen(true); }} onMouseLeave={() => setOpen(false)}>
      <button ref={btn} type="button" className="info-btn" aria-label={label} aria-expanded={open} onClick={toggle}>i</button>
      {open && createPortal(
        <span ref={bubble} className="info-bubble" role="tooltip" style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}>{text}</span>,
        document.body,
      )}
    </span>
  );
}

// Barra de ferramentas de uma página: filtros/separadores à esquerda, botões à direita, na mesma linha
export function Toolbar({ children, actions, className = '' }) {
  return (
    <div className={`toolbar ${className}`}>
      <div className="toolbar-main">{children}</div>
      {actions && <div className="toolbar-actions">{actions}</div>}
    </div>
  );
}

export function PageHead({ title, children }) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      <div className="actions">{children}</div>
    </div>
  );
}

// Descarrega os dados como CSV (abre no Excel)
export function downloadCsv(filename, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Barra horizontal simples (sem bibliotecas)
export function Bar({ value, max, kind = 'blue' }) {
  const pct = max ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return <div className="bar"><div className={`bar-fill ${kind}`} style={{ width: `${pct}%` }} /></div>;
}

export const fmtEur = (n) => (n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' }));

export const roleLabel = (role) => (role === 'gerente' ? 'Gerente' : 'Gestor de stock');

export const UNITS = ['un', 'kg', 'g', 'l', 'ml', 'caixa', 'pacote', 'saco', 'garrafa', 'lata', 'ramo'];
// Só comida e bebida: o stock não trata de limpeza nem de embalagens
export const DEFAULT_CATEGORIES = ['Mercearia', 'Laticínios', 'Frescos', 'Carnes', 'Charcutaria', 'Congelados', 'Padaria', 'Pastelaria', 'Salgados', 'Lanches', 'Feitos no café', 'Cafés', 'Bebidas', 'Águas', 'Cervejas', 'Gelados', 'Chocolates', 'Batata frita de pacote'];
export const DEFAULT_SEASONS = ['Natal', 'Ano Novo', 'Páscoa', 'Dia dos Namorados', 'Carnaval', 'Santos Populares', 'Dia de Todos os Santos'];

// Menu com uma lista de opções + "Outro…", que abre um campo para escrever uma nova.
// Se o valor atual não está na lista, mostra-o como "Outro" já preenchido.
export function SelectOther({ value, onChange, options, otherLabel = 'Outro…', placeholder = 'Escreva…', required, id }) {
  const list = [...new Set(options.filter(Boolean))];
  const [other, setOther] = useState(false);
  const showOther = other || (!!value && !list.includes(value));
  return (
    <div className="select-other">
      <select
        id={id}
        value={showOther ? '__other' : value}
        required={required && !showOther}
        onChange={(e) => {
          if (e.target.value === '__other') { setOther(true); onChange(''); } else { setOther(false); onChange(e.target.value); }
        }}
      >
        {!value && !showOther && <option value="" disabled>Escolher…</option>}
        {list.map((o) => <option key={o} value={o}>{o}</option>)}
        <option value="__other">{otherLabel}</option>
      </select>
      {showOther && (
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={100} required={required} autoFocus={!value} />
      )}
    </div>
  );
}

// Estado guardado no navegador (sobrevive a mudar de página e a recarregar). Sempre com try/catch.
export function useStored(key, initial) {
  const [val, setVal] = useState(() => {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : initial; } catch { return initial; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* sem armazenamento */ }
  }, [key, val]);
  return [val, setVal];
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Menu de "três pontos" para as ações secundárias de uma linha. Abre em posição fixa para não ser cortado
// pela tabela (que tem scroll horizontal). items: [{ label, onClick, danger }] (valores falsos são ignorados).
export function RowMenu({ items, label = 'Mais ações', icon = '⋯', className = 'icon more-btn' }) {
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const list = items.filter(Boolean);

  useEffect(() => {
    if (!pos) return undefined;
    const close = () => setPos(null);
    const key = (e) => e.key === 'Escape' && close();
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', key);
    };
  }, [pos]);

  function toggle() {
    if (pos) return setPos(null);
    const r = btn.current.getBoundingClientRect();
    const h = list.length * 38 + 12;
    const up = r.bottom + h > window.innerHeight && r.top > h;
    return setPos({ right: Math.max(8, window.innerWidth - r.right), top: up ? r.top - h - 4 : r.bottom + 4 });
  }

  return (
    <>
      <button ref={btn} type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={!!pos} onClick={toggle}>{icon}</button>
      {pos && (
        <>
          <div className="menu-backdrop" onMouseDown={() => setPos(null)} />
          <div className="menu" role="menu" style={{ top: pos.top, right: pos.right }}>
            {list.map((it) => (
              <button key={it.label} type="button" role="menuitem" className={`menu-item ${it.danger ? 'danger' : ''}`}
                onClick={() => { setPos(null); it.onClick(); }}>{it.label}</button>
            ))}
          </div>
        </>
      )}
    </>
  );
}
