import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { failureKind, get, post } from '../api.js';
import { droppedText, useAuth } from '../auth.jsx';
import { deviceTag } from '../lib/deviceSession.js';
import { Alert, Badge, PageHead, Toolbar, fmtEur, fmtNum, mondayOf, todayLocal, useStored, Notice } from '../ui.jsx';
import { createQueue, loadSnapshot, saveSnapshot } from '../lib/offlineQueue.js';
import { displayUnit, fmtQty, toBase } from '../lib/units.js';
import { checkPrice } from '../lib/priceCheck.js';

const toNum = (v) => Number(String(v).trim().replace(',', '.'));
const okQty = (v) => String(v ?? '').trim() !== '' && Number.isFinite(toNum(v)) && toNum(v) > 0;
const hhmm = (ms) => new Date(ms).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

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
  const { can, checklistOnly, access, user, checkAccess } = useAuth();
  const week = mondayOf(todayLocal());
  const queue = useMemo(() => createQueue(window.localStorage), []);
  const [data, setData] = useState(() => loadSnapshot(window.localStorage, week)?.data ?? null);
  const [savedAt, setSavedAt] = useState(() => loadSnapshot(window.localStorage, week)?.savedAt ?? null);
  const [fail, setFail] = useState(null); // 'network' | 'server' | 'db' | null
  const [error, setError] = useState('');
  const [barError, setBarError] = useState(''); // erros ao confirmar: aparecem em baixo, junto do botão
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(!data);
  const [marks, setMarks] = useStored(`cafegest_marcas_${week}`, {}); // product_id -> { qty, price, f }
  const [pending, setPending] = useState(() => queue.pending());
  const [failed, setFailed] = useState(() => queue.failed());
  const [msg, setMsg] = useState('');
  const [warns, setWarns] = useState([]); // avisos de preço antes de confirmar ("Está certo" / "Corrigir")
  const [rowErr, setRowErr] = useState({}); // product_id -> preço recusado (corrigir)
  const [review, setReview] = useState(() => queue.review()); // devolvidas pelo servidor: preço por rever
  const [fixPrice, setFixPrice] = useState({}); // product_id -> preço corrigido

  const refreshQueue = useCallback(() => { setPending(queue.pending()); setFailed(queue.failed()); setReview(queue.review()); }, [queue]);

  const load = useCallback(async () => {
    try {
      const d = await get('/shopping-list');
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
    if (r.revoked?.length) { setMsg(''); setError(droppedText(r.revoked).trim()); }
    if (r.sent && (r.applied || r.duplicate)) {
      setMsg(`${r.applied + r.duplicate} compra(s) registada(s) no stock.`);
      await load();
    }
    if (!r.sent) setFail(failureKind(r.error) || 'network');
  }, [queue, refreshQueue, load]);

  // access muda quando o telemóvel recebe um acesso novo (checklist sem login): volta a carregar e sincronizar
  useEffect(() => { (async () => { await load(); await sync(); })(); }, [load, sync, access]);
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

  // Só compras: o que é encomenda a fornecedor não aparece aqui (a não ser que o gerente o tenha pedido)
  const lines = useMemo(() => (data ? [
    ...data.items.map((i) => ({ ...i, key: i.product_id })),
    ...(data.restock || []).map((i) => ({ ...i, key: i.product_id, restock: true })),
  ].filter((l) => l.supplier_kind !== 'encomenda' || l.request) : []), [data]);
  const queued = new Set(pending.map((o) => o.product_id));
  const marked = lines.filter((l) => marks[l.key] && !queued.has(l.key));

  // Ao marcar: confirma logo que o acesso deste telemóvel continua válido (se foi terminado, a checklist fecha)
  const toggle = (l) => { if (checklistOnly) checkAccess({ force: true }); setMarksFor(l); };
  const setMarksFor = (l) => setMarks((m) => {
    const n = { ...m };
    if (n[l.key]) delete n[l.key];
    else {
      // sem quantidade (produtos por nível): quem compra escreve quanto comprou
      const d = l.to_buy == null ? { factor: 1 } : displayUnit(l.to_buy, l.unit); // 0,2 kg -> 200 g
      n[l.key] = { qty: l.to_buy == null ? '' : fmtNum(l.to_buy * d.factor), price: '', f: d.factor };
    }
    return n;
  });
  const edit = (l, field, value) => {
    setWarns([]); setBarError('');
    if (field === 'price') setRowErr((e) => { const n = { ...e }; delete n[l.key]; return n; });
    setMarks((m) => ({ ...m, [l.key]: { ...m[l.key], [field]: value } }));
  };

  // force = "Está certo": os preços que pediam confirmação seguem confirmados (e entram no custo médio)
  async function confirm(force = false) {
    const bad = marked.find((l) => !okQty(marks[l.key].qty));
    if (bad) { setBarError(`Indique a quantidade comprada de ${bad.name}.`); return; }
    setBarError('');

    // Preços fora do normal (as mesmas regras do servidor, que volta a verificar):
    // recusado -> corrigir na linha; fora do normal -> "Está certo" ou "Corrigir"
    const problems = [];
    const refused = {};
    for (const l of marked) {
      const m = marks[l.key];
      if (String(m.price).trim() === '') continue;
      const price = toNum(m.price);
      if (!Number.isFinite(price) || price < 0) { refused[l.key] = 'Preço inválido.'; continue; }
      const c = checkPrice({ unitPrice: price, qty: toBase(toNum(m.qty), m.f), lastPrice: l.last_price, unit: l.unit, name: l.name });
      if (c.level === 'refuse') refused[l.key] = c.reasons[0];
      else if (c.level === 'confirm') problems.push(...c.reasons);
    }
    setRowErr(refused);
    if (Object.keys(refused).length) { setWarns([]); setBarError(Object.values(refused).join(' ')); return; }
    if (problems.length && !force) { setWarns(problems); return; }

    for (const l of marked) {
      const m = marks[l.key];
      queue.add({
        product_id: l.product_id, name: l.name, unit: l.unit,
        qty: toBase(toNum(m.qty), m.f), // grava sempre em kg / l / un
        unit_price: String(m.price).trim() === '' ? null : toNum(m.price),
        confirm_price: force,
        // na checklist sem login, cada compra leva o identificador deste telemóvel (se o acesso for terminado, não entra)
        device: checklistOnly ? deviceTag() : null,
      });
    }
    setMarks((m) => { const n = { ...m }; for (const l of marked) delete n[l.key]; return n; });
    refreshQueue();
    setMsg(''); setWarns([]);
    await sync();
  }

  // Compras devolvidas pelo servidor (preço fora do normal): "Está certo" ou corrigir o preço e reenviar
  async function resend(r, { confirmPrice = false } = {}) {
    const raw = fixPrice[r.product_id];
    const price = raw === undefined ? r.unit_price : (String(raw).trim() === '' ? null : toNum(raw));
    if (price !== null && (!Number.isFinite(price) || price < 0)) { setError(`Preço inválido em ${r.name}.`); return; }
    if (!confirmPrice && price !== null) {
      const c = checkPrice({ unitPrice: price, qty: r.qty, unit: r.unit, name: r.name, lastPrice: lines.find((l) => l.product_id === r.product_id)?.last_price });
      if (c.level === 'refuse') { setError(c.reasons[0]); return; }
    }
    setError('');
    queue.add({ product_id: r.product_id, name: r.name, unit: r.unit, qty: r.qty, unit_price: price, confirm_price: confirmPrice });
    setFixPrice((f) => { const n = { ...f }; delete n[r.product_id]; return n; });
    refreshQueue();
    await sync();
  }

  const groups = new Map();
  const q = search.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const shown = q ? lines.filter((l) => l.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q)) : lines;
  for (const l of shown) {
    const k = l.supplier_name || 'Sem fornecedor';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }

  const failText = fail ? FAIL_TEXT[fail] : '';

  return (
    <>
      <PageHead title="Checklist de compras" />
      {failText && <Alert kind="info">{failText}</Alert>}
      <Toolbar actions={pending.length > 0 && <button className="btn" onClick={sync}>Sincronizar agora</button>}>
        {pending.length > 0 && <strong>{pending.length} compra(s) por sincronizar</strong>}
        {savedAt && <span className="muted small-text">Lista atualizada às {hhmm(savedAt)}</span>}
      </Toolbar>
      <Notice kind="success">{msg}</Notice>
      <Alert>{error}</Alert>

      {review.length > 0 && (
        <section className="card review-card">
          <h2>Preços para rever</h2>
          <p className="muted small-text">Estas compras ainda não entraram no stock. Confirme ou corrija o preço.</p>
          {review.map((r) => (
            <div key={r.product_id} className="review-row">
              <strong>{r.name}</strong> <span className="muted">{fmtQty(r.qty, r.unit)}</span>
              {r.reasons.map((t) => <div key={t} className={r.level === 'refuse' ? 'text-red' : ''}>{t}</div>)}
              <div className="check-fields">
                <label>Preço/{r.unit} <input className="qty" inputMode="decimal" value={fixPrice[r.product_id] ?? fmtNum(r.unit_price)} onChange={(e) => setFixPrice((f) => ({ ...f, [r.product_id]: e.target.value }))} aria-label={`Preço por ${r.unit} de ${r.name}`} /></label>
                {r.level === 'confirm' && fixPrice[r.product_id] === undefined && <button className="btn" onClick={() => resend(r, { confirmPrice: true })}>Está certo</button>}
                <button className="btn primary" onClick={() => resend(r)} disabled={fixPrice[r.product_id] === undefined}>Corrigir e enviar</button>
                <button className="link" onClick={() => { queue.dismissReview(r.product_id); refreshQueue(); }}>Não registar</button>
              </div>
            </div>
          ))}
        </section>
      )}

      {failed.map((f) => (
        <div key={f.op_id} className="alert error sync-note" role="alert">
          <span>1 compra não foi registada: {f.name} {fmtQty(f.qty, f.unit)} — {f.error}</span>
          <button className="btn small" onClick={() => { queue.dismissFailed(f.op_id); refreshQueue(); }}>Dispensar</button>
        </div>
      ))}

      {data && lines.length > 6 && (
        <div className="filters">
          <input type="search" placeholder="Pesquisar na lista…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Pesquisar na lista" />
        </div>
      )}
      {loading && <p className="muted">A carregar…</p>}
      {data && lines.length === 0 && pending.length === 0 && <p className="card">Nada para comprar.</p>}

      {q && shown.length === 0 && <p className="muted">Nenhum produto da lista com esse nome.</p>}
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
                  <span className="muted">
                    {l.restock && !inQueue && <>{l.level === 'acabou' ? 'Acabou' : 'Pouco'} · </>}
                    {inQueue ? '' : l.to_buy == null ? 'Por definir pelo gerente' : fmtQty(l.to_buy, l.unit)}
                  </span>
                  {inQueue && <Badge kind="blue">Na fila</Badge>}
                </label>
                {l.request && <div className="request-note small-text check-note">Pedido pelo gerente{l.request.note ? `: ${l.request.note}` : ''}</div>}
                {m && !inQueue && (
                  <div className="check-fields">
                    <label>Comprei <input className="qty" inputMode="decimal" value={m.qty} onChange={(e) => edit(l, 'qty', e.target.value)} aria-label={`Quantidade comprada de ${l.name}`} /> {dispUnit}</label>
                    <label>Preço/{l.unit} <input className={`qty ${rowErr[l.key] ? 'invalid' : ''}`} inputMode="decimal" value={m.price} placeholder="opcional" onChange={(e) => edit(l, 'price', e.target.value)} aria-label={`Preço por ${l.unit} de ${l.name}`} /></label>
                    {l.last_price > 0 && <small className="muted">último: {fmtEur(l.last_price)}</small>}
                  </div>
                )}
                {m && rowErr[l.key] && <div className="text-red check-err">{rowErr[l.key]}</div>}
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
            </div>
          )}
          {barError && <div className="alert error" role="alert">{barError}</div>}
          {failText && <div className="alert info" role="status">{failText}{pending.length > 0 && ` (${pending.length} por sincronizar)`}</div>}
          <div className="actions">
            {warns.length > 0 && <button className="btn" onClick={() => setWarns([])}>Corrigir</button>}
            <button className="btn primary" onClick={() => confirm(warns.length > 0)} disabled={!marked.length}>
              {warns.length > 0 ? 'Está certo' : `Confirmar compras (${marked.length})`}
            </button>
          </div>
        </div>
      )}

      {!checklistOnly && user?.role === 'funcionario' && <DeviceCard />}
    </>
  );
}

// "Usar a checklist neste telemóvel sem login": só para a conta de stock, com a sessão normal iniciada.
function DeviceCard() {
  const { hasDevice, activateDevice, deactivateDevice } = useAuth();
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');

  async function on() {
    setBusy(true); setErr('');
    try {
      const r = await activateDevice(name.trim() ? `Checklist no telemóvel de ${name.trim()}` : 'Checklist no telemóvel');
      setDone(`Ativado por ${r.days} dias. Ao abrir a app sem sessão, abre logo nesta checklist.`); setOpen(false);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <section className="card device-card">
      <h2>Checklist neste telemóvel</h2>
      <Notice kind="success">{done}</Notice>
      <Alert>{err}</Alert>
      {hasDevice ? (
        <>
          <p>Este telemóvel abre a checklist sem palavra-passe (também sem rede). O resto da app continua a pedir login.</p>
          <button className="btn" onClick={() => deactivateDevice()}>Desativar neste telemóvel</button>
        </>
      ) : open ? (
        <div className="row-inline">
          <label className="field">
            <span>De quem é este telemóvel?</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="ex.: Ana" />
          </label>
          <button className="btn primary" disabled={busy} onClick={on}>Ativar</button>
          <button className="btn" onClick={() => setOpen(false)}>Cancelar</button>
        </div>
      ) : (
        <>
          <p className="muted">Para ver a lista e registar compras sem iniciar sessão (por exemplo, na loja sem rede).
            Só a checklist; vale 30 dias e o gerente pode terminar em Administração.</p>
          <button className="btn" onClick={() => setOpen(true)}>Usar a checklist neste telemóvel sem login</button>
        </>
      )}
    </section>
  );
}
