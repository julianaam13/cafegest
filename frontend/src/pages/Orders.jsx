import { useEffect, useState } from 'react';
import { get, patch, post } from '../api.js';
import { Alert, Badge, Field, InfoTip, Loading, Modal, RowMenu, UNITS, SelectOther, fmtDateTime, fmtEur, fmtNum, useLoad, Notice } from '../ui.jsx';
import { displayUnit, fmtPack, fmtQty, toBase } from '../lib/units.js';
import { whyShort, whyText } from '../lib/orderWhy.js';
import { fmtDate } from '../ui.jsx';

// Separador "Encomendas" de Compras e Encomendas (só fornecedores de encomenda; o supermercado vai para Compras):
//  1. Por encomendar, por fornecedor: as encomendas criadas à mão e as sugestões da app (plano até ao fim da
//     semana seguinte; bebidas e afins pelas vendas). A quantidade pode mudar-se; "Já encomendei" passa tudo
//     o que tem quantidade para "A chegar".
//  2. A chegar: encomendas feitas ao fornecedor e as entregas diárias de hoje (pão, bolos...). "Chegou" mete no stock.
//  3. Histórico.
export default function Orders({ creating, setCreating }) {
  const list = useLoad(() => get('/orders'));
  const suppliers = useLoad(() => get('/suppliers'));
  const alerts = useLoad(() => get('/alerts'));
  const daily = useLoad(() => get('/deliveries/today'));
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');
  const [showHistory, setShowHistory] = useState(false);
  const [receiving, setReceiving] = useState(null); // { order, warn, error }

  const reloadAll = () => { list.reload(); alerts.reload(); daily.reload(); };
  const say = (k, t) => { setKind(k); setMsg(t); };

  async function setStatus(o, status, unitPrice, confirmPrice = false) {
    if (status === 'recebido' && unitPrice === undefined) { setReceiving({ order: o }); return; } // pergunta o preço primeiro
    if (status === 'cancelado' && !window.confirm(`Cancelar a encomenda de "${o.item_name}"?`)) return;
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

  const all = list.data || [];
  const pending = all.filter((o) => o.status === 'pendente');
  const waiting = all.filter((o) => o.status === 'encomendado');
  const history = all.filter((o) => o.status === 'recebido' || o.status === 'cancelado');
  const supplierInfo = (id) => (suppliers.data || []).find((s) => s.id === id);

  // Por encomendar: um grupo por fornecedor com as encomendas criadas à mão e as sugestões
  const groups = new Map();
  const groupOf = (id, name) => {
    const k = id || 0;
    if (!groups.has(k)) groups.set(k, { supplier_id: id || null, supplier_name: name || 'Sem fornecedor', orders: [], suggestions: [] });
    return groups.get(k);
  };
  for (const o of pending) groupOf(o.supplier_id, o.supplier_name).orders.push(o);
  for (const g of alerts.data?.to_order || []) for (const i of g.items) groupOf(g.supplier_id, g.supplier_name).suggestions.push(i);
  const toOrder = [...groups.values()].sort((a, b) => a.supplier_name.localeCompare(b.supplier_name, 'pt'));
  const nToOrder = toOrder.reduce((n, g) => n + g.orders.length + g.suggestions.length, 0);

  return (
    <>
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={list} />
      {list.data && (
        <>
          <section className="card">
            <h2>Por encomendar <span className="count">{nToOrder}</span></h2>
            <p className="muted small-text">
              Os fornecedores passam à sexta e entregam à segunda: as sugestões contam o plano até {alerts.data?.order_until ? fmtDate(alerts.data.order_until) : 'ao fim da semana seguinte'} e, nas bebidas e afins, as vendas.
              Mude as quantidades se for preciso e carregue em "Já encomendei".
            </p>
            {nToOrder === 0 && <p className="muted">Nada por encomendar.</p>}
            {toOrder.map((g) => (
              <SupplierToOrder key={g.supplier_id || 0} g={g} sup={supplierInfo(g.supplier_id)} onStatus={setStatus}
                onDone={(t) => { say('success', t); reloadAll(); }} onError={(t) => say('error', t)} />
            ))}
          </section>

          <section className="card">
            <h2>A chegar <span className="count">{waiting.length + (daily.data?.rows.filter((r) => r.received == null).length || 0)}</span></h2>
            {waiting.length === 0 && !daily.data?.rows.length && <p className="muted">Nada à espera de chegar.</p>}
            {waiting.map((o) => <OrderRow key={o.id} o={o} onStatus={setStatus} showSupplier />)}
            {daily.data && <DailyDeliveries rows={daily.data.rows} onDone={(t) => { say('success', t); reloadAll(); }} onError={(t) => say('error', t)} />}
          </section>

          <section className="card">
            <h2>
              Histórico <span className="count">{history.length}</span>{' '}
              <button className="link small-text" onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'esconder' : 'mostrar'}</button>
            </h2>
            {showHistory && (history.length === 0 ? <p className="muted">Ainda sem histórico.</p> : history.map((o) => (
              <div key={o.id} className="order-row dim">
                <div>
                  <strong>{o.item_name}</strong> <span className="muted">{fmtPack(o.qty, o.unit, o.pack_size, o.pack_name)}</span>
                  <div className="muted small-text">{o.supplier_name || '—'} · {fmtDateTime(o.updated_at)}{o.unit_price != null ? ` · ${fmtEur(o.unit_price)}/${o.unit || 'un'}` : ''}</div>
                </div>
                <Badge kind={o.status === 'recebido' ? 'green' : 'gray'}>{o.status === 'recebido' ? 'Recebido' : 'Cancelado'}</Badge>
              </div>
            )))}
          </section>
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
      {creating && (
        <NewOrder
          suppliers={suppliers.data || []}
          onClose={() => setCreating(false)}
          onDone={() => { setCreating(false); say('success', 'Encomenda criada: está em "Por encomendar".'); reloadAll(); }}
        />
      )}
    </>
  );
}

// Um fornecedor em "Por encomendar": encomendas criadas à mão + sugestões com a quantidade editável
function SupplierToOrder({ g, sup, onStatus, onDone, onError }) {
  const [qty, setQty] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setQty(Object.fromEntries(g.suggestions.map((i) => [i.product_id, i.qty == null ? '' : fmtNum(i.qty * displayUnit(i.qty, i.unit).factor)])));
  }, [g.suggestions.map((i) => `${i.product_id}:${i.qty}`).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const num = (v) => Number(String(v).trim().replace(',', '.'));

  // "Já encomendei": as sugestões com quantidade viram encomendas feitas e as criadas à mão passam a "encomendado"
  async function ordered() {
    const items = g.suggestions.filter((i) => num(qty[i.product_id]) > 0)
      .map((i) => ({ product_id: i.product_id, supplier_id: g.supplier_id || undefined, qty: toBase(num(qty[i.product_id]), displayUnit(i.qty || 1, i.unit).factor) }));
    if (!items.length && !g.orders.length) { onError('Escreva a quantidade em pelo menos um produto.'); return; }
    setBusy(true);
    try {
      if (items.length) await post('/orders', { items, status: 'encomendado' });
      for (const o of g.orders) await patch(`/orders/${o.id}/status`, { status: 'encomendado' });
      onDone(`${g.supplier_name}: ${items.length + g.orders.length} produto(s) encomendado(s). Estão em "A chegar".`);
    } catch (e) { onError(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="order-group">
      <div className="order-group-head">
        <strong>{g.supplier_name}</strong>
        {sup && <span className="muted small-text">{[sup.phone, sup.delivery_days && `entrega: ${sup.delivery_days}`].filter(Boolean).join(' · ')}</span>}
      </div>
      {g.orders.map((o) => (
        <div key={`o${o.id}`} className="order-row">
          <div>
            <strong>{o.item_name}</strong> <span className="muted">{fmtPack(o.qty, o.unit, o.pack_size, o.pack_name)}</span>
            <div className="muted small-text">criada à mão{o.note ? ` · ${o.note}` : ''}</div>
          </div>
          <RowMenu items={[{ label: 'Cancelar encomenda', danger: true, onClick: () => onStatus(o, 'cancelado') }]} />
        </div>
      ))}
      {g.suggestions.map((i) => {
        const du = displayUnit(i.qty || 1, i.unit);
        const packs = i.pack_size && num(qty[i.product_id]) > 0 ? Math.round((num(qty[i.product_id]) / i.pack_size) * 10) / 10 : null;
        return (
          <div key={`s${i.product_id}`} className="order-row">
            <div>
              <strong>{i.name}</strong>
              <div className="muted small-text">(Sugestão) {whyShort(i)} <InfoTip text={whyText(i)} /></div>
            </div>
            <span className="buy-cell">
              <input className="qty" inputMode="decimal" value={qty[i.product_id] ?? ''} placeholder={i.qty == null ? 'quanto?' : 'quantidade'}
                aria-label={`Quantidade a encomendar de ${i.name}`} onChange={(e) => setQty({ ...qty, [i.product_id]: e.target.value })} />
              <span className="buy-unit">{du.unit}{packs != null && <span className="muted"> = {fmtNum(packs)} {packs === 1 ? i.pack_name : `${i.pack_name}s`}</span>}</span>
            </span>
          </div>
        );
      })}
      <div className="actions right"><button className="btn primary small" disabled={busy} onClick={ordered}>Já encomendei a {g.supplier_name}</button></div>
    </div>
  );
}

// Entregas diárias de hoje (quantidade combinada, pode corrigir-se): "Chegou" mete no stock
function DailyDeliveries({ rows, onDone, onError }) {
  const [qty, setQty] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { setQty(Object.fromEntries(rows.map((r) => [r.product_id, fmtNum(r.daily_qty)]))); }, [rows]);
  const open = rows.filter((r) => r.received == null);
  const done = rows.filter((r) => r.received != null);
  const bySup = new Map();
  for (const r of open) bySup.set(r.supplier_name, [...(bySup.get(r.supplier_name) || []), r]);
  const num = (v) => Number(String(v).trim().replace(',', '.'));

  async function arrived(list) {
    setBusy(true);
    try {
      for (const r of list) await post('/deliveries/today', { product_id: r.product_id, qty: num(qty[r.product_id]) || 0 });
      onDone(list.length === 1 ? `${list[0].name}: entrega de hoje no stock.` : `${list[0].supplier_name}: entrega de hoje no stock (${list.length} produtos).`);
    } catch (e) { onError(e.message); } finally { setBusy(false); }
  }

  if (!rows.length) return null;
  return (
    <>
      {[...bySup.entries()].map(([sup, list]) => (
        <div key={sup} className="order-group">
          <div className="order-group-head">
            <strong>{sup}</strong> <span className="muted small-text">entrega diária de hoje</span>
            <button className="btn small primary" disabled={busy} onClick={() => arrived(list)}>Chegou tudo</button>
          </div>
          {list.map((r) => (
            <div key={r.product_id} className="order-row">
              <div><strong>{r.name}</strong> <span className="muted small-text">combinado: {fmtQty(r.daily_qty, r.unit)}</span></div>
              <span className="buy-cell">
                <input className="qty" inputMode="decimal" value={qty[r.product_id] ?? ''} aria-label={`Quantidade que chegou de ${r.name}`}
                  onChange={(e) => setQty({ ...qty, [r.product_id]: e.target.value })} />
                <span className="buy-unit">{r.unit}</span>
                <button className="btn small" disabled={busy} onClick={() => arrived([r])}>Chegou</button>
              </span>
            </div>
          ))}
        </div>
      ))}
      {done.length > 0 && <p className="muted small-text">Já chegou hoje: {done.map((r) => `${r.name} ${fmtQty(r.received, r.unit)}`).join(', ')}.</p>}
    </>
  );
}

function OrderRow({ o, onStatus, showSupplier }) {
  return (
    <div className="order-row">
      <div>
        <strong>{o.item_name}</strong> <span className="muted">{fmtPack(o.qty, o.unit, o.pack_size, o.pack_name)}</span>
        {showSupplier && <span className="muted small-text"> · {o.supplier_name || 'sem fornecedor'}</span>}
        {o.note && <div className="muted small-text">{o.note}</div>}
      </div>
      <div className="row-actions">
        <button className="btn small primary" onClick={() => onStatus(o, 'recebido')}>Chegou</button>
        <RowMenu items={[{ label: 'Cancelar encomenda', danger: true, onClick: () => onStatus(o, 'cancelado') }]} />
      </div>
    </div>
  );
}

// Encomenda avulsa: um produto do stock, ou "Outro" (item que não está no stock)
function NewOrder({ suppliers, onClose, onDone }) {
  const products = useLoad(() => get('/products'));
  const [productId, setProductId] = useState('');
  const [f, setF] = useState({ item_name: '', qty: '', unit: 'un', supplier_id: '', note: '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const prod = (products.data || []).find((p) => String(p.id) === productId);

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
      await post('/orders', { items: [{
        product_id: productId && productId !== 'outro' ? Number(productId) : null,
        item_name: productId === 'outro' ? f.item_name : undefined,
        qty: f.qty,
        unit: f.unit,
        supplier_id: f.supplier_id || null,
        note: f.note || null,
      }] });
      onDone();
    } catch (err) { setError(err.message); }
  }

  return (
    <Modal title="Nova encomenda" onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <Field label="Produto">
          <select value={productId} onChange={pick} required>
            <option value="" disabled>Escolher…</option>
            {(products.data || []).filter((p) => p.supplier_kind === 'encomenda').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="outro">Outro (item avulso)…</option>
          </select>
        </Field>
        {productId === 'outro' && <Field label="Nome do item"><input value={f.item_name} onChange={set('item_name')} required maxLength={120} autoFocus /></Field>}
        <div className="row2">
          <Field label="Quantidade" hint={prod?.pack_size ? `${prod.pack_name || 'caixa'} de ${fmtNum(prod.pack_size)} ${prod.unit}` : null}><input inputMode="decimal" value={f.qty} onChange={set('qty')} required /></Field>
          <Field label="Unidade">
            <SelectOther value={f.unit} onChange={(u) => setF((x) => ({ ...x, unit: u }))} options={[...UNITS, ...(prod ? [prod.unit] : [])]} />
          </Field>
        </div>
        <Field label="Fornecedor">
          <select value={f.supplier_id} onChange={set('supplier_id')}>
            <option value="">— sem fornecedor —</option>
            {suppliers.filter((s) => s.kind !== 'compra').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <p className="muted small-text">Compras no supermercado não são encomendas: acrescente-as em Compras (pedir compra).</p>
        <Field label="Nota (opcional)"><input value={f.note} onChange={set('note')} maxLength={255} /></Field>
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Criar encomenda</button></div>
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
