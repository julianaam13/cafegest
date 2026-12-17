import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { failureKind, get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, PageHead, fmtNum, mondayOf, todayLocal, useStored } from '../ui.jsx';
import { createQueue, loadSnapshot, saveSnapshot } from '../lib/offlineQueue.js';
import { displayUnit, fmtQty, toBase } from '../lib/units.js';

const toNum = (v) => Number(String(v).trim().replace(',', '.'));
const okQty = (v) => String(v ?? '').trim() !== '' && Number.isFinite(toNum(v)) && toNum(v) > 0;
const hhmm = (ms) => new Date(ms).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

// Limites iguais aos do servidor (lib/pricing.js): o servidor volta a verificar
const PRICE_MAX_UNIT = 500;
const PRICE_CONFIRM_TOTAL = 500;

// Mensagem para cada tipo de falha (sem rede / servidor em baixo / base de dados em baixo)
const FAIL_TEXT = {
  network: 'Sem ligação à rede. Quando voltar, sincroniza e atualiza.',
  server: 'O servidor não está a responder. As compras ficam guardadas.',
  db: 'A base de dados está indisponível. As compras ficam guardadas e sincronizam quando voltar.',
};

// Checklist das compras (supermercado, etc.) para quem vai à loja. Mostra só o que é "compra":
// o que é encomenda a fornecedor trata o gerente na página Encomendas. Funciona sem ligação:
//  - a última lista fica guardada no telemóvel;
//  - as compras confirmadas ficam numa fila e sincronizam quando houver ligação;
//  - cada compra tem um identificador próprio, por isso reenviar não soma duas vezes ao stock.
export default function Checklist() {
  const { can } = useAuth();
  const week = mondayOf(todayLocal());
  const queue = useMemo(() => createQueue(window.localStorage), []);
  const [data, setData] = useState(() => loadSnapshot(window.localStorage, week)?.data ?? null);
  const [savedAt, setSavedAt] = useState(() => loadSnapshot(window.localStorage, week)?.savedAt ?? null);
  const [fail, setFail] = useState(null); // 'network' | 'server' | 'db' | null
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!data);
  const [marks, setMarks] = useStored(`cafegest_marcas_${week}`, {}); // product_id -> { qty, price, f }
  const [pending, setPending] = useState(() => queue.pending());
  const [failed, setFailed] = useState(() => queue.failed());
  const [msg, setMsg] = useState('');
  const [warns, setWarns] = useState([]); // avisos de preço antes de confirmar
  const [serverWarns, setServerWarns] = useState([]);

  const refreshQueue = useCallback(() => { setPending(queue.pending()); setFailed(queue.failed()); }, [queue]);

  const load = useCallback(async () => {
    try {
      const d = await get(`/shopping-list?week=${week}`);
      saveSnapshot(window.localStorage, week, d);
      setData(d); setSavedAt(Date.now()); setFail(null); setError('');
    } catch (e) {
      const k = failureKind(e);
      if (k) setFail(k); else setError(e.message);
    } finally { setLoading(false); }
  }, [week]);

  const sync = useCallback(async () => {
    if (!queue.pending().length) return;
    const r = await queue.flush((purchases) => post('/shopping-list/purchases', { purchases }));
    refreshQueue();
    if (r.sent && (r.applied || r.duplicate)) {
      setMsg(`${r.applied + r.duplicate} compra(s) registada(s) no stock.`);
      await load();
    }
    if (r.sent && r.warnings?.length) setServerWarns(r.warnings);
    if (!r.sent) setFail(failureKind(r.error) || 'network');
  }, [queue, refreshQueue, load]);

  useEffect(() => { (async () => { await load(); await sync(); })(); }, [load, sync]);
  useEffect(() => {
    const online = () => { sync(); load(); };
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [sync, load]);
  useEffect(() => {
    if (!pending.length) return undefined;
    const t = setInterval(sync, 20000);
    return () => clearInterval(t);
  }, [pending.length, sync]);

  // Só compras: o que é encomenda a fornecedor não aparece aqui
  const lines = useMemo(() => (data ? [
    ...data.items.map((i) => ({ ...i, key: i.product_id })),
    ...(data.restock || []).map((i) => ({ ...i, key: i.product_id, restock: true })),
  ].filter((l) => l.supplier_kind !== 'encomenda') : []), [data]);
  const queued = new Set(pending.map((o) => o.product_id));
  const marked = lines.filter((l) => marks[l.key] && !queued.has(l.key));

  const toggle = (l) => setMarks((m) => {
    const n = { ...m };
    if (n[l.key]) delete n[l.key];
    else {
      const d = displayUnit(l.to_buy, l.unit); // 0,2 kg -> 200 g
      n[l.key] = { qty: fmtNum(l.to_buy * d.factor), price: '', f: d.factor };
    }
    return n;
  });
  const edit = (l, field, value) => { setWarns([]); setMarks((m) => ({ ...m, [l.key]: { ...m[l.key], [field]: value } })); };

  async function confirm(force = false) {
    const bad = marked.find((l) => !okQty(marks[l.key].qty));
    if (bad) { setError(`Indique a quantidade comprada de ${bad.name}.`); return; }
    setError('');

    // Preços fora do normal: absurdo recusa; total alto pede confirmação (o servidor também verifica)
    const problems = [];
    for (const l of marked) {
      const m = marks[l.key];
      if (String(m.price).trim() === '') continue;
      const price = toNum(m.price);
      if (!Number.isFinite(price) || price < 0) { setError(`Preço inválido em ${l.name}.`); return; }
      if (price >= PRICE_MAX_UNIT) { setError(`${l.name}: ${fmtNum(price)} € por ${l.unit} é demasiado alto. Confirme a vírgula.`); return; }
      const total = price * toBase(toNum(m.qty), m.f);
      if (total >= PRICE_CONFIRM_TOTAL) problems.push(`${l.name}: total de ${fmtNum(Math.round(total * 100) / 100)} €.`);
    }
    if (problems.length && !force) { setWarns(problems); return; }

    for (const l of marked) {
      const m = marks[l.key];
      queue.add({
        product_id: l.product_id, name: l.name, unit: l.unit,
        qty: toBase(toNum(m.qty), m.f), // grava sempre em kg / l / un
        unit_price: String(m.price).trim() === '' ? null : toNum(m.price),
        confirm_price: force,
      });
    }
    setMarks((m) => { const n = { ...m }; for (const l of marked) delete n[l.key]; return n; });
    refreshQueue();
    setMsg(''); setWarns([]); setServerWarns([]);
    await sync();
  }

  const groups = new Map();
  for (const l of lines) {
    const k = l.supplier_name || 'Sem fornecedor';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }

  const failText = fail ? FAIL_TEXT[fail] : '';
  const covered = (data?.covered || []);

  return (
    <>
      <PageHead title="Checklist de compras">
        {pending.length > 0 && <button className="btn" onClick={sync}>Sincronizar agora</button>}
      </PageHead>
      {failText && <Alert kind="info">{failText}</Alert>}
      {pending.length > 0 && <Alert kind="info">{pending.length} compra(s) por sincronizar</Alert>}
      {savedAt && <p className="muted small-text">Lista atualizada às {hhmm(savedAt)}</p>}
      <Alert kind="success">{msg}</Alert>
      <Alert>{error}</Alert>
      {serverWarns.map((w) => <Alert key={w.name} kind="info">{w.name}: {w.warning}</Alert>)}

      {failed.map((f) => (
        <div key={f.op_id} className="alert error sync-note" role="alert">
          <span>1 compra não foi registada: {f.name} {fmtQty(f.qty, f.unit)} — {f.error}</span>
          <button className="btn small" onClick={() => { queue.dismissFailed(f.op_id); refreshQueue(); }}>Dispensar</button>
        </div>
      ))}

      {covered.length > 0 && (
        <Alert kind="info">
          {covered.length} produto(s) já encomendado(s) e fora da lista: {covered.map((c) => c.name).join(', ')}.
          {can('orders:read') && <> <Link to="/encomendas">Ir para encomendas →</Link></>}
        </Alert>
      )}

      {loading && <p className="muted">A carregar…</p>}
      {data && lines.length === 0 && pending.length === 0 && <p className="card">Nada para comprar.</p>}

      {[...groups.entries()].map(([supplier, ls]) => (
        <section key={supplier} className="card checklist">
          <h2>{supplier}</h2>
          {ls.map((l) => {
            const m = marks[l.key];
            const inQueue = queued.has(l.key);
            const dispUnit = m ? (m.f === 1 ? l.unit : { 1000: l.unit === 'kg' ? 'g' : 'ml' }[m.f] || l.unit) : null;
            return (
              <div key={l.key} className={`check-row ${m ? 'on' : ''} ${inQueue ? 'queued' : ''}`}>
                <label className="check-main">
                  <input type="checkbox" checked={!!m || inQueue} disabled={inQueue || !can('stock:write')} onChange={() => toggle(l)} aria-label={`Comprado: ${l.name}`} />
                  <span className="check-name">{l.name}</span>
                  <span className="muted">{inQueue ? '' : fmtQty(l.to_buy, l.unit)}</span>
                  {l.restock && <Badge kind="orange">Repor</Badge>}
                  {l.no_order_qty && !inQueue && <Badge kind="gray">sem quantidade definida</Badge>}
                  {inQueue && <Badge kind="blue">Na fila</Badge>}
                </label>
                {l.no_order_qty && !inQueue && can('stats:read') && (
                  <small className="muted"><Link to={`/stock?editar=${l.product_id}`} className="row-link">Definir quantidade</Link></small>
                )}
                {m && !inQueue && (
                  <div className="check-fields">
                    <label>Comprei <input className="qty" inputMode="decimal" value={m.qty} onChange={(e) => edit(l, 'qty', e.target.value)} aria-label={`Quantidade comprada de ${l.name}`} /> {dispUnit}</label>
                    <label>Preço/{l.unit} <input className="qty" inputMode="decimal" value={m.price} placeholder="opcional" onChange={(e) => edit(l, 'price', e.target.value)} aria-label={`Preço por ${l.unit} de ${l.name}`} /></label>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}

      {can('stock:write') && lines.length > 0 && (
        <div className="sticky-actions confirm-bar">
          {warns.length > 0 && (
            <div className="alert info" role="status">
              {warns.map((w) => <div key={w}>{w}</div>)}
              <div>Confirma que os preços estão certos?</div>
            </div>
          )}
          {failText && <div className="alert info" role="status">{failText}{pending.length > 0 && ` (${pending.length} por sincronizar)`}</div>}
          <div className="actions">
            {warns.length > 0 && <button className="btn" onClick={() => setWarns([])}>Corrigir</button>}
            <button className="btn primary" onClick={() => confirm(warns.length > 0)} disabled={!marked.length}>
              {warns.length > 0 ? 'Confirmar mesmo assim' : `Confirmar compras (${marked.length})`}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
