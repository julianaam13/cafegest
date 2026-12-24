import { useEffect, useState } from 'react';
import { get, patch, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Field, Loading, Modal, PageHead, UNITS, SelectOther, fmtDateTime, fmtEur, fmtNum, useLoad, Notice } from '../ui.jsx';
import { displayUnit, fmtQty, toBase } from '../lib/units.js';
import { mondayOf, todayLocal } from '../ui.jsx';

// Separador "Encomendas" de Compras e Encomendas. Por ordem: por fazer ao fornecedor (agrupadas por fornecedor,
// para contactar cada um uma só vez), encomendado (à espera), FALTA ENCOMENDAR (calculado: plano da semana +
// mínimo - stock - já encomendado) e histórico. Só fornecedores de encomenda (o supermercado vai para Compras).
export default function Orders({ creating, setCreating }) {
  const { can } = useAuth();
  const list = useLoad(() => get('/orders'));
  const suppliers = useLoad(() => get('/suppliers'));
  const shop = useLoad(() => get(`/shopping-list?week=${mondayOf(todayLocal())}`));
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');
  const [showHistory, setShowHistory] = useState(false);
  const [receiving, setReceiving] = useState(null);
  const [priceWarn, setPriceWarn] = useState(null); // { price, reasons } quando o servidor estranha o preço

  async function setStatus(o, status, unitPrice, confirmPrice = false) {
    if (status === 'recebido' && unitPrice === undefined) { setPriceWarn(null); setReceiving(o); return; } // pergunta o preço primeiro
    if (status === 'cancelado' && !window.confirm(`Cancelar a encomenda de "${o.item_name}"?`)) return;
    try {
      const r = await patch(`/orders/${o.id}/status`, { status, ...(unitPrice ? { unit_price: unitPrice } : {}), ...(confirmPrice ? { confirm_price: true } : {}) });
      setReceiving(null); setPriceWarn(null);
      setKind('success');
      setMsg(status === 'cancelado' ? `${o.item_name}: encomenda cancelada.` : r.stock_added ? `${o.item_name}: recebido e stock atualizado.` : `${o.item_name}: estado atualizado.`);
      list.reload(); shop.reload();
    } catch (e) {
      if (e.details?.code === 'PRICE_CONFIRM') { setPriceWarn({ price: unitPrice, reasons: e.details.reasons }); setReceiving(o); return; }
      if (status === 'recebido') { setPriceWarn(null); setReceiving(o); setKind('error'); setMsg(e.message); return; }
      setKind('error'); setMsg(e.message);
    }
  }

  const all = list.data || [];
  const toOrder = all.filter((o) => o.status === 'pendente');
  const waiting = all.filter((o) => o.status === 'encomendado');
  const history = all.filter((o) => o.status === 'recebido' || o.status === 'cancelado');
  const supplierInfo = (id) => (suppliers.data || []).find((s) => s.id === id);

  const groups = new Map();
  for (const o of toOrder) {
    const k = o.supplier_name || 'Sem fornecedor';
    if (!groups.has(k)) groups.set(k, { id: o.supplier_id, items: [] });
    groups.get(k).items.push(o);
  }

  const missing = shop.data?.to_order || [];
  const nMissing = missing.reduce((n, g) => n + g.items.length, 0);

  return (
    <>
      <Notice kind={kind}>{msg}</Notice>
      {nMissing > 0 && (
        <a href="#falta-encomendar" className="missing-line" onClick={(e) => { e.preventDefault(); document.getElementById('falta-encomendar')?.scrollIntoView({ behavior: 'smooth' }); }}>
          Faltam encomendar {nMissing} produto{nMissing === 1 ? '' : 's'} ({missing.map((g) => `${g.supplier_name} ${g.items.length}`).join(', ')}) <span aria-hidden="true">↓</span>
        </a>
      )}
      <Loading state={list} />
      {list.data && (
        <>
          <section className="card">
            <h2>Por fazer ao fornecedor <span className="count">{toOrder.length}</span></h2>
            {toOrder.length === 0 && <p className="muted">Nenhuma encomenda por fazer.</p>}
            {[...groups.entries()].map(([name, g]) => {
              const sup = supplierInfo(g.id);
              return (
                <div key={name} className="order-group">
                  <div className="order-group-head">
                    <strong>{name}</strong>
                    {sup && <span className="muted small-text">
                      {[sup.phone, sup.delivery_days && `entrega: ${sup.delivery_days}`].filter(Boolean).join(' · ')}
                    </span>}
                  </div>
                  {g.items.map((o) => <OrderRow key={o.id} o={o} onStatus={setStatus} />)}
                </div>
              );
            })}
          </section>

          <section className="card">
            <h2>Encomendado, a aguardar <span className="count">{waiting.length}</span></h2>
            {waiting.length === 0 && <p className="muted">Nenhuma encomenda à espera de chegar.</p>}
            {waiting.map((o) => <OrderRow key={o.id} o={o} onStatus={setStatus} showSupplier />)}
          </section>

          <MissingOrders groups={missing} suppliers={suppliers.data || []} onDone={(n) => { setKind('success'); setMsg(`${n} encomenda(s) criada(s): estão em "Por fazer ao fornecedor".`); list.reload(); shop.reload(); }} onError={(t) => { setKind('error'); setMsg(t); }} />

          <section className="card">
            <h2>
              Histórico <span className="count">{history.length}</span>{' '}
              <button className="link small-text" onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'esconder' : 'mostrar'}</button>
            </h2>
            {showHistory && (history.length === 0 ? <p className="muted">Ainda sem histórico.</p> : history.map((o) => (
              <div key={o.id} className="order-row dim">
                <div>
                  <strong>{o.item_name}</strong> <span className="muted">{fmtNum(o.qty)} {o.unit}</span>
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
          order={receiving}
          warn={priceWarn}
          onClose={() => { setReceiving(null); setPriceWarn(null); }}
          onConfirm={(price, sure) => { setStatus(receiving, 'recebido', price, sure); }}
        />
      )}
      {creating && (
        <NewOrder
          suppliers={suppliers.data || []}
          onClose={() => setCreating(false)}
          onDone={() => { setCreating(false); setKind('success'); setMsg('Encomenda criada.'); list.reload(); shop.reload(); }}
        />
      )}
    </>
  );
}

function OrderRow({ o, onStatus, showSupplier }) {
  const pending = o.status === 'pendente';
  return (
    <div className="order-row">
      <div>
        <strong>{o.item_name}</strong> <span className="muted">{fmtQty(o.qty, o.unit)}</span>
        {showSupplier && <span className="muted small-text"> · {o.supplier_name || 'sem fornecedor'}</span>}
        {o.note && <div className="muted small-text">{o.note}</div>}
      </div>
      <div className="row-actions">
        <button className="btn small primary" onClick={() => onStatus(o, pending ? 'encomendado' : 'recebido')}>
          {pending ? 'Já encomendei' : 'Chegou'}
        </button>
        <button className="btn small danger" onClick={() => onStatus(o, 'cancelado')}>Cancelar</button>
      </div>
    </div>
  );
}

// Encomenda avulsa: um produto do stock, ou "Outro" (pão, fruta, café, cerveja... que o plano não cobre)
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
          <Field label="Quantidade"><input inputMode="decimal" value={f.qty} onChange={set('qty')} required /></Field>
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
        <p className="muted small-text">Compras no supermercado não são encomendas: acrescente-as em Compras (lista de compras).</p>
        <Field label="Nota (opcional)"><input value={f.note} onChange={set('note')} maxLength={255} /></Field>
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Criar encomenda</button></div>
      </form>
    </Modal>
  );
}

// Ao receber: preço pago por unidade (opcional). Serve para calcular o custo médio dos ingredientes.
function ReceiveModal({ order, warn, onClose, onConfirm }) {
  const [price, setPrice] = useState(warn?.price ?? '');
  const clean = price.trim().replace(',', '.');
  const bad = clean !== '' && !/^\d+(\.\d{1,3})?$/.test(clean);
  const sure = !!warn && clean === String(warn.price); // o mesmo preço que o servidor estranhou
  return (
    <Modal title={`Chegou: ${order.item_name}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!bad) onConfirm(clean, sure); }}>
        <p>{fmtQty(order.qty, order.unit)}{order.product_id ? ' entram no stock.' : '.'}</p>
        {sure && (
          <Alert kind="info">
            {warn.reasons.map((r) => <div key={r}>{r}</div>)}
          </Alert>
        )}
        <Field label={`Preço pago por ${order.unit || 'unidade'} (€, opcional)`}>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex.: 5,20" autoFocus />
        </Field>
        {bad && <Alert>Escreva um número, ex.: 5,20</Alert>}
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          {sure && <button type="button" className="btn" onClick={() => { setPrice(''); }}>Corrigir</button>}
          <button className="btn primary" disabled={bad}>{sure ? 'Está certo' : 'Confirmar receção'}</button>
        </div>
      </form>
    </Modal>
  );
}

// Falta encomendar: calculado pela app (o que o plano da semana precisa + mínimo - stock - o que já está encomendado),
// agrupado por fornecedor. A quantidade vem sugerida e pode mudar-se; "Encomendar" cria as encomendas do fornecedor.
function MissingOrders({ groups, suppliers, onDone, onError }) {
  const [qty, setQty] = useState({});
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    setQty(Object.fromEntries(groups.flatMap((g) => g.items.map((i) => [i.product_id, i.qty == null ? '' : fmtNum(i.qty * displayUnit(i.qty, i.unit).factor)]))));
  }, [groups]);
  const num = (v) => Number(String(v).trim().replace(',', '.'));
  async function order(g) {
    const items = g.items.filter((i) => num(qty[i.product_id]) > 0)
      .map((i) => ({ product_id: i.product_id, supplier_id: g.supplier_id || undefined, qty: toBase(num(qty[i.product_id]), displayUnit(i.qty || 1, i.unit).factor) }));
    if (!items.length) { onError('Escreva a quantidade em pelo menos um produto.'); return; }
    setBusy(g.supplier_id);
    try { const r = await post('/orders', { items }); onDone(r.ids.length); } catch (e) { onError(e.message); } finally { setBusy(null); }
  }
  return (
    <section className="card" id="falta-encomendar">
      <h2>Falta encomendar <span className="count">{groups.reduce((n, g) => n + g.items.length, 0)}</span></h2>
      <p className="muted small-text">Para o plano desta semana e o mínimo de cada produto, já a contar com o stock e o que está encomendado.</p>
      {groups.length === 0 && <p className="muted">Nada em falta.</p>}
      {groups.map((g) => {
        const sup = suppliers.find((s) => s.id === g.supplier_id);
        return (
          <div key={g.supplier_id || 0} className="order-group">
            <div className="order-group-head">
              <strong>{g.supplier_name || 'Sem fornecedor'}</strong>
              {sup && <span className="muted small-text">{[sup.phone, sup.delivery_days && `entrega: ${sup.delivery_days}`].filter(Boolean).join(' · ')}</span>}
            </div>
            {g.items.map((i) => {
              const du = displayUnit(i.qty || 1, i.unit);
              return (
                <div key={i.product_id} className="order-row">
                  <div><strong>{i.name}</strong>{i.level && <span className="muted small-text"> · {i.level === 'acabou' ? 'acabou' : 'pouco'}</span>}</div>
                  <span className="buy-cell">
                    <input className="qty" inputMode="decimal" value={qty[i.product_id] ?? ''} placeholder="quantidade"
                      aria-label={`Quantidade a encomendar de ${i.name}`} onChange={(e) => setQty({ ...qty, [i.product_id]: e.target.value })} />
                    <span className="buy-unit">{du.unit}</span>
                  </span>
                </div>
              );
            })}
            <div className="actions right"><button className="btn primary small" disabled={busy !== null} onClick={() => order(g)}>Encomendar a {g.supplier_name}</button></div>
          </div>
        );
      })}
    </section>
  );
}
