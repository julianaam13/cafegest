import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { get, patch, post, put } from '../api.js';
import { Alert, Badge, Field, InfoTip, Loading, Modal, RowMenu, UNITS, SelectOther, fmtDateTime, fmtEur, fmtNum, useLoad, Notice, askConfirm } from '../ui.jsx';
import { displayUnit, fmtPack, fmtQty, toBase, unitLabel } from '../lib/units.js';
import { whyShort, whyText } from '../lib/orderWhy.js';
import { fmtDate } from '../ui.jsx';

// Separador "Encomendas" de Compras e Encomendas (só fornecedores de encomenda; o supermercado vai para Compras):
//  1. Por encomendar, por fornecedor (abre e fecha): as encomendas criadas à mão e as sugestões da app (da entrega
//     de segunda ao domingo seguinte; bebidas e afins pelas vendas). Encomenda-se à embalagem (packs, grades...);
//     "Já encomendei" passa tudo o que tem quantidade para "A chegar".
//  2. A chegar, por fornecedor: encomendas feitas e as entregas diárias de hoje. "Chegou" mete no stock.
//  3. Entregas diárias combinadas (pão, bolos...): quantidade por dia e preço; mudar ou parar.
//  4. Histórico.
const matches = (q, ...texts) => !q || texts.some((t) => (t || '').toLowerCase().includes(q));
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const wdDate = (ymd) => `${WD[new Date(`${ymd}T00:00:00Z`).getUTCDay()]} ${fmtDate(ymd).slice(0, 5)}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Grupo de um fornecedor que abre e fecha (fechado por omissão, para a página não encher). Fica como o
// utilizador o deixou quando a lista se atualiza (ex.: depois de "Chegou"); a pesquisa abre-o.
function SupGroup({ title, count, info, actions, children, open = false, group }) {
  const [isOpen, setOpen] = useState(open);
  useEffect(() => { if (open) setOpen(true); }, [open]);
  return (
    <details className="sup-group" data-group={group} open={isOpen} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="sup-title"><strong>{title}</strong> <span className="muted">{count}</span></span>
        {info && <span className="muted small-text sup-info">{info}</span>}
        {actions && <span className="sup-actions" onClick={(e) => e.preventDefault()}>{actions}</span>}
      </summary>
      <div className="sup-body">{children}</div>
    </details>
  );
}

export default function Orders({ creating, setCreating, search = '' }) {
  const list = useLoad(() => get('/orders'));
  const suppliers = useLoad(() => get('/suppliers'));
  const alerts = useLoad(() => get('/alerts'));
  const daily = useLoad(() => get('/deliveries/today'));
  const dailyHist = useLoad(() => get('/deliveries/history?days=30'));
  // Vindo do Início (?abrir=chegar:Padaria ou encomendar:Talho): abre esse fornecedor e mostra-o
  const [params] = useSearchParams();
  const target = params.get('abrir') || '';
  const ready = !!(list.data && alerts.data && daily.data);
  useEffect(() => {
    if (!target || !ready) return;
    const el = [...document.querySelectorAll('[data-group]')].find((x) => x.dataset.group === target);
    if (el) setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
  }, [target, ready]);
  const [noting, setNoting] = useState(null); // encomenda com a nota a editar
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');
  const [showHistory, setShowHistory] = useState(false);
  const [receiving, setReceiving] = useState(null); // { order, warn, error }
  const [changing, setChanging] = useState(null); // entrega diária a mudar
  const q = search.trim().toLowerCase();

  const reloadAll = () => { list.reload(); alerts.reload(); daily.reload(); dailyHist.reload(); };
  const say = (k, t) => { setKind(k); setMsg(t); };

  async function setStatus(o, status, unitPrice, confirmPrice = false) {
    if (status === 'recebido' && unitPrice === undefined) { setReceiving({ order: o }); return; } // pergunta o preço primeiro
    if (status === 'cancelado' && !(await askConfirm(`Cancelar a encomenda de "${o.item_name}"?`, { yes: 'Cancelar encomenda', no: 'Voltar', danger: true, title: 'Cancelar encomenda' }))) return;
    try {
      const r = await patch(`/orders/${o.id}/status`, { status, ...(unitPrice ? { unit_price: unitPrice } : {}), ...(confirmPrice ? { confirm_price: true } : {}) });
      setReceiving(null);
      say('success', status === 'cancelado' ? `${o.item_name}: encomenda cancelada.` : r.stock_added ? `${o.item_name}: recebido e stock atualizado.` : `${o.item_name}: estado atualizado.`);
      reloadAll();
    } catch (e) {
      // Na receção, o aviso / erro do preço aparece dentro da janela, junto ao botão
      if (e.details?.code === 'PRICE_CONFIRM') { setReceiving({ order: o, warn: { price: unitPrice, reasons: e.details.reasons } }); return; }
      if (status === 'recebido') { setReceiving({ order: o, error: e.message }); return; }
      say('error', e.message);
    }
  }

  async function stopDaily(r) {
    if (!await askConfirm(`Deixar de receber ${r.name} todos os dias?`, { yes: 'Deixar de receber', no: 'Voltar', danger: true, title: 'Entrega diária' })) return;
    try { await put(`/deliveries/daily/${r.product_id}`, { qty: 0 }); say('success', `${r.name}: entrega diária parada.`); reloadAll(); } catch (e) { say('error', e.message); }
  }

  const all = list.data || [];
  const pending = all.filter((o) => o.status === 'pendente');
  const waiting = all.filter((o) => o.status === 'encomendado');
  const history = all.filter((o) => o.status === 'recebido' || o.status === 'cancelado');
  const supplierInfo = (id) => (suppliers.data || []).find((s) => s.id === id);
  const dailyRows = daily.data?.rows || [];

  // Por encomendar: um grupo por fornecedor com as encomendas criadas à mão e as sugestões
  const groups = new Map();
  const groupOf = (id, name) => {
    const k = id || 0;
    if (!groups.has(k)) groups.set(k, { supplier_id: id || null, supplier_name: name || 'Sem fornecedor', orders: [], suggestions: [] });
    return groups.get(k);
  };
  for (const o of pending) if (matches(q, o.item_name, o.supplier_name)) groupOf(o.supplier_id, o.supplier_name).orders.push(o);
  for (const g of alerts.data?.to_order || []) for (const i of g.items) if (matches(q, i.name, g.supplier_name)) groupOf(g.supplier_id, g.supplier_name).suggestions.push(i);
  const toOrder = [...groups.values()].sort((a, b) => a.supplier_name.localeCompare(b.supplier_name, 'pt'));
  const nToOrder = toOrder.reduce((n, g) => n + g.orders.length + g.suggestions.length, 0);

  // A chegar: por fornecedor (encomendas feitas + entregas diárias de hoje ainda por confirmar)
  const arr = new Map();
  const arrOf = (name) => {
    const k = name || 'Sem fornecedor';
    if (!arr.has(k)) arr.set(k, { name: k, orders: [], daily: [] });
    return arr.get(k);
  };
  for (const o of waiting) if (matches(q, o.item_name, o.supplier_name)) arrOf(o.supplier_name).orders.push(o);
  for (const r of dailyRows) if (r.received == null && matches(q, r.name, r.supplier_name)) arrOf(r.supplier_name).daily.push(r);
  const arriving = [...arr.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  const nArriving = arriving.reduce((n, g) => n + g.orders.length + g.daily.length, 0);
  const doneToday = dailyRows.filter((r) => r.received != null && matches(q, r.name, r.supplier_name));

  // Entregas diárias combinadas, por fornecedor
  const comb = new Map();
  for (const r of dailyRows) if (matches(q, r.name, r.supplier_name)) comb.set(r.supplier_name || 'Sem fornecedor', [...(comb.get(r.supplier_name || 'Sem fornecedor') || []), r]);

  const from = alerts.data?.order_from;
  const until = alerts.data?.order_until;
  return (
    <>
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={list} />
      {list.data && (
        <>
          <section className="card">
            <h2>Por encomendar <span className="count">{nToOrder}</span></h2>
            {from && until && (
              <p className="muted small-text">As sugestões cobrem de {wdDate(from)} a {wdDate(until)}: os fornecedores passam à sexta e entregam à segunda.</p>
            )}
            {nToOrder === 0 && <p className="muted">{q ? 'Nada encontrado.' : 'Nada por encomendar.'}</p>}
            {toOrder.map((g) => (
              <SupplierToOrder key={g.supplier_id || 0} g={g} sup={supplierInfo(g.supplier_id)} onStatus={setStatus} onNote={setNoting} open={!!q || target === `encomendar:${g.supplier_name}`}
                onDone={(t) => { say('success', t); reloadAll(); }} onError={(t) => say('error', t)} />
            ))}
          </section>

          <section className="card">
            <h2>A chegar <span className="count">{nArriving}</span></h2>
            {nArriving === 0 && <p className="muted">{q ? 'Nada encontrado.' : 'Nada à espera de chegar.'}</p>}
            {arriving.map((g) => (
              <Arriving key={g.name} g={g} onStatus={setStatus} onNote={setNoting} open={!!q || target === `chegar:${g.name}`}
                onDone={(t) => { say('success', t); reloadAll(); }} onError={(t) => say('error', t)} />
            ))}
            {doneToday.length > 0 && (
              <p className="muted small-text">Entregas diárias de hoje já tratadas: {doneToday.map((r) => (r.received > 0 ? `${r.name} ${fmtQty(r.received, r.unit)}` : `${r.name} (não chegou)`)).join(', ')}.</p>
            )}
          </section>

          <section className="card">
            <h2>Entregas diárias combinadas <span className="count">{[...comb.values()].reduce((n, rows) => n + rows.length, 0)}</span></h2>
            <p className="muted small-text">O que cada fornecedor traz todos os dias. Aparece em "A chegar" todos os dias; para combinar uma nova, use "+ Nova encomenda" → "Todos os dias".</p>
            {comb.size === 0 && <p className="muted">{q ? 'Nada encontrado.' : 'Nenhuma entrega diária combinada.'}</p>}
            {[...comb.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt')).map(([sup, rows]) => (
              <SupGroup key={sup} title={sup} count={plural(rows.length, 'produto', 'produtos')} open={!!q}>
                {rows.map((r) => (
                  <div key={r.product_id} className="order-row">
                    <div className="order-main"><strong>{r.name}</strong> <span className="muted">{fmtQty(r.daily_qty, r.unit)} por dia{r.daily_price != null ? ` · ${fmtEur(r.daily_price)}/${r.unit}` : ''}</span></div>
                    <RowMenu label={`Entrega diária de ${r.name}`} items={[
                      { label: 'Mudar o combinado', onClick: () => setChanging(r) },
                      { label: 'Parar', danger: true, onClick: () => stopDaily(r) },
                    ]} />
                  </div>
                ))}
              </SupGroup>
            ))}
          </section>

          {/* Histórico: fechado por omissão, abre como os grupos dos fornecedores */}
          <details className="card collapsible history-card" open={showHistory} onToggle={(e) => setShowHistory(e.currentTarget.open)}>
            <summary><h2>Histórico <span className="count">{history.filter((o) => matches(q, o.item_name, o.supplier_name)).length + (dailyHist.data || []).filter((d) => matches(q, d.name, d.supplier_name)).length}</span></h2></summary>
            {showHistory && (() => {
              // encomendas recebidas / canceladas e as entregas diárias (chegou / não chegou), da mais recente para a mais antiga
              const items = [
                ...history.filter((o) => matches(q, o.item_name, o.supplier_name)).map((o) => ({ key: `o${o.id}`, at: String(o.updated_at || ''), o })),
                ...(dailyHist.data || []).filter((d) => matches(q, d.name, d.supplier_name)).map((d) => ({ key: `d${d.product_id}-${d.receipt_date}`, at: String(d.created_at || d.receipt_date), d })),
              ].sort((a, b) => (a.at < b.at ? 1 : -1));
              if (!items.length) return <p className="muted">Ainda sem histórico.</p>;
              return items.map(({ key, o, d }) => (o ? (
                <div key={key} className="order-row dim">
                  <div>
                    <strong>{o.item_name}</strong> <span className="muted">{fmtPack(o.qty, o.unit, o.pack_size, o.pack_name)}</span>
                    <div className="muted small-text">{o.supplier_name || '—'} · {fmtDateTime(o.updated_at)}{o.unit_price != null ? ` · ${fmtEur(o.unit_price)}/${o.unit || 'un'}` : ''}</div>
                  </div>
                  <Badge kind={o.status === 'recebido' ? 'green' : 'gray'}>{o.status === 'recebido' ? 'Recebido' : 'Cancelado'}</Badge>
                </div>
              ) : (
                <div key={key} className="order-row dim">
                  <div>
                    <strong>{d.name}</strong> <span className="muted">{d.qty > 0 ? fmtQty(d.qty, d.unit) : ''}</span>
                    <div className="muted small-text">{d.supplier_name || '—'} · entrega diária · {fmtDate(String(d.receipt_date).slice(0, 10))}{d.unit_price != null && d.qty > 0 ? ` · ${fmtEur(d.unit_price)}/${d.unit}` : ''}</div>
                  </div>
                  <Badge kind={d.qty > 0 ? 'green' : 'gray'}>{d.qty > 0 ? 'Chegou' : 'Não chegou'}</Badge>
                </div>
              )));
            })()}
          </details>
        </>
      )}
      {receiving && (
        <ReceiveModal
          order={receiving.order}
          warn={receiving.warn}
          error={receiving.error}
          onClose={() => setReceiving(null)}
          onConfirm={(price, sure) => { setStatus(receiving.order, 'recebido', price, sure); }}
        />
      )}
      {noting && (
        <NoteForm order={noting} onClose={() => setNoting(null)} onDone={(t) => { setNoting(null); say('success', t); reloadAll(); }} />
      )}
      {changing && (
        <DailyForm row={changing} onClose={() => setChanging(null)}
          onDone={(t) => { setChanging(null); say('success', t); reloadAll(); }} />
      )}
      {creating && (
        <NewOrder
          suppliers={suppliers.data || []}
          onClose={() => setCreating(false)}
          onDone={(t) => { setCreating(false); say('success', t); reloadAll(); }}
        />
      )}
    </>
  );
}

// Quantidade a encomendar: com embalagem escreve-se em embalagens (packs, grades) e mostra-se "= 168 un"
const packsOf = (qty, size) => (size ? Math.round((Number(qty) / size) * 1000) / 1000 : qty);

// Um fornecedor em "Por encomendar": encomendas criadas à mão + sugestões com a quantidade editável
function SupplierToOrder({ g, sup, onStatus, onNote, onDone, onError, open }) {
  const [qty, setQty] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setQty(Object.fromEntries(g.suggestions.map((i) => [i.product_id, i.qty == null ? ''
      : i.pack_size ? fmtNum(packsOf(i.qty, i.pack_size)) : fmtNum(i.qty * displayUnit(i.qty, i.unit).factor)])));
  }, [g.suggestions.map((i) => `${i.product_id}:${i.qty}`).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const num = (v) => Number(String(v).trim().replace(',', '.'));
  const baseQty = (i) => (i.pack_size ? num(qty[i.product_id]) * i.pack_size : toBase(num(qty[i.product_id]), displayUnit(i.qty || 1, i.unit).factor));

  // "Já encomendei": as sugestões com quantidade viram encomendas feitas e as criadas à mão passam a "encomendado"
  async function ordered() {
    const items = g.suggestions.filter((i) => num(qty[i.product_id]) > 0)
      .map((i) => ({ product_id: i.product_id, supplier_id: g.supplier_id || undefined, qty: baseQty(i) }));
    if (!items.length && !g.orders.length) { onError('Escreva a quantidade em pelo menos um produto.'); return; }
    setBusy(true);
    try {
      if (items.length) await post('/orders', { items, status: 'encomendado' });
      for (const o of g.orders) await patch(`/orders/${o.id}/status`, { status: 'encomendado' });
      onDone(`${g.supplier_name}: ${items.length + g.orders.length} produto(s) encomendado(s). Estão em "A chegar".`);
    } catch (e) { onError(e.message); } finally { setBusy(false); }
  }

  const n = g.orders.length + g.suggestions.length;
  return (
    <SupGroup title={g.supplier_name} group={`encomendar:${g.supplier_name}`} count={plural(n, 'produto', 'produtos')} open={open}
      info={sup ? [sup.phone, sup.delivery_days && `entrega: ${sup.delivery_days}`].filter(Boolean).join(' · ') : null}>
      {g.orders.map((o) => (
        <div key={`o${o.id}`} className="order-row">
          <div className="order-main">
            <strong>{o.item_name}</strong> <span className="muted">{fmtPack(o.qty, o.unit, o.pack_size, o.pack_name)}</span>
            {o.note && <div className="muted small-text">{o.note}</div>}
          </div>
          <RowMenu items={[
            { label: o.note ? 'Editar nota' : 'Acrescentar nota', onClick: () => onNote(o) },
            { label: 'Cancelar encomenda', danger: true, onClick: () => onStatus(o, 'cancelado') },
          ]} />
        </div>
      ))}
      {g.suggestions.map((i) => {
        const du = displayUnit(i.qty || 1, i.unit);
        const v = num(qty[i.product_id]);
        return (
          <div key={`s${i.product_id}`} className="order-row">
            <div className="order-main">
              <strong>{i.name}</strong>
              <div className="muted small-text nowrap">Sugestão · {whyShort(i)} <InfoTip text={whyText(i)} /></div>
            </div>
            <span className="order-qty">
              <input className="qty" inputMode="decimal" value={qty[i.product_id] ?? ''} placeholder={i.qty == null ? 'quanto?' : 'quantidade'}
                aria-label={`Quantidade a encomendar de ${i.name}`} onChange={(e) => setQty({ ...qty, [i.product_id]: e.target.value })} />
              <span className="order-unit">
                {i.pack_size ? <>{unitLabel(i.pack_name || 'caixa', v || 2)}{v > 0 && <span className="muted"> = {fmtQty(v * i.pack_size, i.unit)}</span>}</> : du.unit}
              </span>
            </span>
          </div>
        );
      })}
      <div className="actions right"><button className="btn primary small" disabled={busy} onClick={ordered}>Já encomendei</button></div>
    </SupGroup>
  );
}

// Um fornecedor em "A chegar": encomendas feitas (Chegou pede o preço) e a entrega diária de hoje (Chegou / Chegou tudo)
function Arriving({ g, onStatus, onNote, onDone, onError, open }) {
  const [busy, setBusy] = useState(false);
  async function arrived(list, missed = false) {
    setBusy(true);
    try {
      for (const r of list) await post('/deliveries/today', { product_id: r.product_id, ...(missed ? { missed: true } : {}) });
      if (missed) onDone(`${list[0].name}: fica registado que hoje não chegou.`);
      else onDone(list.length === 1 ? `${list[0].name}: entrega de hoje no stock.` : `${g.name}: entrega de hoje no stock (${list.length} produtos).`);
    } catch (e) { onError(e.message); } finally { setBusy(false); }
  }
  const n = g.orders.length + g.daily.length;
  return (
    <SupGroup title={g.name} group={`chegar:${g.name}`} count={`${plural(n, 'produto', 'produtos')}${g.daily.length ? ' · entrega diária' : ''}`} open={open}
      actions={g.daily.length > 1 && <button className="btn small primary" disabled={busy} onClick={() => arrived(g.daily)}>Chegou tudo</button>}>
      {g.orders.map((o) => (
        <div key={o.id} className="order-row">
          <div className="order-main">
            <strong>{o.item_name}</strong> <span className="muted">{fmtPack(o.qty, o.unit, o.pack_size, o.pack_name)}</span>
            {o.note && <div className="muted small-text">{o.note}</div>}
          </div>
          <div className="row-actions">
            <button className="btn small primary" onClick={() => onStatus(o, 'recebido')}>Chegou</button>
            <RowMenu items={[
              { label: o.note ? 'Editar nota' : 'Acrescentar nota', onClick: () => onNote(o) },
              { label: 'Cancelar encomenda', danger: true, onClick: () => onStatus(o, 'cancelado') },
            ]} />
          </div>
        </div>
      ))}
      {g.daily.map((r) => (
        <div key={`d${r.product_id}`} className="order-row">
          <div className="order-main"><strong>{r.name}</strong> <span className="muted">{fmtQty(r.daily_qty, r.unit)}</span></div>
          <div className="row-actions">
            <button className="btn small primary" disabled={busy} onClick={() => arrived([r])}>Chegou</button>
            <RowMenu items={[{ label: 'Não chegou', onClick: () => arrived([r], true) }]} />
          </div>
        </div>
      ))}
    </SupGroup>
  );
}

// Nota de uma encomenda (aparece por baixo do produto e no Início)
function NoteForm({ order, onClose, onDone }) {
  const [note, setNote] = useState(order.note || '');
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    try { await patch(`/orders/${order.id}/note`, { note: note.trim() || null }); onDone(`${order.item_name}: nota guardada.`); } catch (err) { setError(err.message); }
  }
  return (
    <Modal title={`Nota: ${order.item_name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <Field label="Nota"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={255} autoFocus placeholder="ex.: para as tostas" /></Field>
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}

// Mudar o combinado de uma entrega diária (quantidade por dia e preço)
function DailyForm({ row, onClose, onDone }) {
  const [qty, setQty] = useState(fmtNum(row.daily_qty));
  const [price, setPrice] = useState(row.daily_price == null ? '' : fmtNum(row.daily_price));
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    try {
      await put(`/deliveries/daily/${row.product_id}`, { qty: qty.replace(',', '.'), unit_price: price.replace(',', '.') || null });
      onDone(`${row.name}: passa a ${qty} ${row.unit} por dia.`);
    } catch (err) { setError(err.message); }
  }
  return (
    <Modal title={`Entrega diária: ${row.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <div className="row2">
          <Field label={`Quantidade por dia (${row.unit})`}><input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} required autoFocus /></Field>
          <Field label={`Preço por ${row.unit} (€)`}><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex.: 0,45" /></Field>
        </div>
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}

// Encomenda nova: "Uma vez" (um produto do stock, ou "Outro") ou "Todos os dias" (entrega diária combinada,
// com quantidade por dia e preço). Com embalagem, a quantidade escreve-se em embalagens.
function NewOrder({ suppliers, onClose, onDone }) {
  const products = useLoad(() => get('/products'));
  const open = useLoad(() => get('/orders'));
  const [when, setWhen] = useState('uma');
  const [productId, setProductId] = useState('');
  const [f, setF] = useState({ item_name: '', qty: '', unit: 'un', supplier_id: '', note: '', price: '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const prod = (products.data || []).find((p) => String(p.id) === productId);
  const daily = when === 'diaria';
  const pack = !daily && prod?.pack_size ? prod : null;
  const n = Number(String(f.qty).trim().replace(',', '.'));

  function pick(e) {
    const id = e.target.value;
    setProductId(id);
    const p = (products.data || []).find((x) => String(x.id) === id);
    if (p) setF((x) => ({ ...x, unit: p.unit, supplier_id: p.supplier_id ? String(p.supplier_id) : x.supplier_id }));
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      if (daily) {
        await put(`/deliveries/daily/${productId}`, { qty: String(f.qty).replace(',', '.'), unit_price: String(f.price).replace(',', '.') || null });
        onDone(`${prod.name}: entrega diária combinada. Aparece todos os dias em "A chegar".`);
        return;
      }
      await post('/orders', { items: [{
        product_id: productId && productId !== 'outro' ? Number(productId) : null,
        item_name: productId === 'outro' ? f.item_name : undefined,
        qty: pack ? n * pack.pack_size : f.qty,
        unit: f.unit,
        supplier_id: f.supplier_id || null,
        note: f.note || null,
      }] });
      onDone('Encomenda criada: está em "Por encomendar".');
    } catch (err) { setError(err.message); }
  }

  const choices = (products.data || []).filter((p) => p.supplier_kind === 'encomenda' && (!daily || p.track_mode === 'quantidade'));
  // Já há encomenda aberta deste produto? Avisa e pede só a quantidade a mais
  const already = !daily && prod ? (open.data || []).filter((o) => o.product_id === prod.id && (o.status === 'pendente' || o.status === 'encomendado')) : [];
  const alreadyQty = already.reduce((n, o) => n + Number(o.qty), 0);
  return (
    <Modal title="Nova encomenda" onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <div className="seg-choice" role="radiogroup" aria-label="Quando">
          <label className={when === 'uma' ? 'on' : ''}><input type="radio" name="when" checked={when === 'uma'} onChange={() => setWhen('uma')} /> Uma vez</label>
          <label className={daily ? 'on' : ''}><input type="radio" name="when" checked={daily} onChange={() => { setWhen('diaria'); if (productId === 'outro') setProductId(''); }} /> Todos os dias</label>
        </div>
        <Field label="Produto">
          <select value={productId} onChange={pick} required>
            <option value="" disabled>Escolher…</option>
            {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {!daily && <option value="outro">Outro (item avulso)…</option>}
          </select>
        </Field>
        {already.length > 0 && (
          <Alert kind="info">
            Já há {fmtPack(alreadyQty, prod.unit, prod.pack_size, prod.pack_name)} de {prod.name} {already.some((o) => o.status === 'encomendado') ? 'encomendado (em "A chegar")' : 'por encomendar'}.
            Escreva só a quantidade <strong>a mais</strong> que quer encomendar.
          </Alert>
        )}
        {productId === 'outro' && <Field label="Nome do item"><input value={f.item_name} onChange={set('item_name')} required maxLength={120} autoFocus /></Field>}
        {daily && prod?.daily_qty > 0 && (
          <Alert kind="info">{prod.name} já tem entrega diária combinada ({fmtQty(prod.daily_qty, prod.unit)} por dia). Ao combinar, passa a valer o novo.</Alert>
        )}
        {daily ? (
          <div className="row2">
            <Field label={`Quantidade por dia${prod ? ` (${prod.unit})` : ''}`}><input inputMode="decimal" value={f.qty} onChange={set('qty')} required /></Field>
            <Field label={`Preço por ${prod?.unit || 'unidade'} (€)`}><input inputMode="decimal" value={f.price} onChange={set('price')} placeholder="Ex.: 0,45" /></Field>
          </div>
        ) : pack ? (
          <Field label={`Quantidade (${unitLabel(pack.pack_name || 'caixa', 2)} de ${fmtNum(pack.pack_size)} ${pack.unit})`}>
            <span className="order-qty">
              <input inputMode="decimal" value={f.qty} onChange={set('qty')} required />
              {n > 0 && <span className="muted nowrap">= {fmtQty(n * pack.pack_size, pack.unit)}</span>}
            </span>
          </Field>
        ) : (
          <div className="row2">
            <Field label="Quantidade"><input inputMode="decimal" value={f.qty} onChange={set('qty')} required /></Field>
            <Field label="Unidade">
              <SelectOther value={f.unit} onChange={(u) => setF((x) => ({ ...x, unit: u }))} options={[...UNITS, ...(prod ? [prod.unit] : [])]} />
            </Field>
          </div>
        )}
        {!daily && (
          <>
            <Field label="Fornecedor">
              <select value={f.supplier_id} onChange={set('supplier_id')}>
                <option value="">— sem fornecedor —</option>
                {suppliers.filter((s) => s.kind !== 'compra').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <p className="muted small-text">Compras no supermercado não são encomendas: acrescente-as em Compras (pedir compra).</p>
            <Field label="Nota (opcional)"><input value={f.note} onChange={set('note')} maxLength={255} /></Field>
          </>
        )}
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">{daily ? 'Combinar' : 'Criar encomenda'}</button></div>
      </form>
    </Modal>
  );
}

// Ao receber: preço pago por unidade (opcional). Serve para calcular o custo médio dos ingredientes.
// Os avisos de preço (confirmar ou recusado) aparecem aqui, junto ao botão.
function ReceiveModal({ order, warn, error, onClose, onConfirm }) {
  const [price, setPrice] = useState(warn?.price ?? '');
  const clean = String(price).trim().replace(',', '.');
  const bad = clean !== '' && !/^\d+(\.\d{1,3})?$/.test(clean);
  const sure = !!warn && clean === String(warn.price); // o mesmo preço que o servidor estranhou
  return (
    <Modal title={`Chegou: ${order.item_name}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!bad) onConfirm(clean, sure); }}>
        <p>{fmtPack(order.qty, order.unit, order.pack_size, order.pack_name)}{order.product_id ? ' entram no stock.' : '.'}</p>
        <Field label={`Preço pago por ${order.unit || 'unidade'} (€, opcional)`}>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex.: 5,20" autoFocus />
        </Field>
        {bad && <Alert>Escreva um número, ex.: 5,20</Alert>}
        {sure && <Alert kind="info">{warn.reasons.map((r) => <div key={r}>{r}</div>)}</Alert>}
        {error && <Alert>{error} Corrija o preço (ou deixe em branco).</Alert>}
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          {sure && <button type="button" className="btn" onClick={() => { setPrice(''); }}>Corrigir</button>}
          <button className="btn primary" disabled={bad}>{sure ? 'Está certo' : 'Confirmar receção'}</button>
        </div>
      </form>
    </Modal>
  );
}
