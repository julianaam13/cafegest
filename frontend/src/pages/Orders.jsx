import { useState } from 'react';
import { get, patch, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Field, Loading, Modal, PageHead, UNITS, SelectOther, fmtDateTime, fmtEur, fmtNum, useLoad } from '../ui.jsx';

// Três secções, por ordem de prioridade: por encomendar (agrupadas por fornecedor, para contactar cada
// um uma só vez), encomendado (à espera) e histórico. Cada encomenda tem um botão de avanço
// ("Já encomendei" ou "Chegou") e o Cancelar.
export default function Orders() {
  const { can } = useAuth();
  const list = useLoad(() => get('/orders'));
  const suppliers = useLoad(() => get('/suppliers'));
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');
  const [creating, setCreating] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [receiving, setReceiving] = useState(null);

  async function setStatus(o, status, unitPrice) {
    if (status === 'recebido' && unitPrice === undefined) { setReceiving(o); return; } // pergunta o preço primeiro
    if (status === 'cancelado' && !window.confirm(`Cancelar a encomenda de "${o.item_name}"?`)) return;
    try {
      const r = await patch(`/orders/${o.id}/status`, { status, ...(unitPrice ? { unit_price: unitPrice } : {}) });
      setKind('success');
      setMsg(status === 'cancelado' ? `${o.item_name}: encomenda cancelada.` : r.stock_added ? `${o.item_name}: recebido e stock atualizado.` : `${o.item_name}: estado atualizado.`);
      list.reload();
    } catch (e) { setKind('error'); setMsg(e.message); }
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

  return (
    <>
      <PageHead title="Encomendas">
        {can('orders:create') && <button className="btn primary" onClick={() => setCreating(true)}>+ Nova encomenda</button>}
      </PageHead>
      <Alert kind={kind}>{msg}</Alert>
      <Loading state={list} />
      {list.data && (
        <>
          <section className="card">
            <h2>Por encomendar <span className="count">{toOrder.length}</span></h2>
            {toOrder.length === 0 && <p className="muted">Nada por encomendar.</p>}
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
          onClose={() => setReceiving(null)}
          onConfirm={(price) => { const o = receiving; setReceiving(null); setStatus(o, 'recebido', price); }}
        />
      )}
      {creating && (
        <NewOrder
          suppliers={suppliers.data || []}
          onClose={() => setCreating(false)}
          onDone={() => { setCreating(false); setKind('success'); setMsg('Encomenda criada.'); list.reload(); }}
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
        <strong>{o.item_name}</strong> <span className="muted">{fmtNum(o.qty)} {o.unit}</span>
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
    if (p) setF((x) => ({ ...x, unit: p.unit, supplier_id: p.supplier_id ? String(p.supplier_id) : x.supplier_id, qty: x.qty || (p.order_qty ? String(p.order_qty) : '') }));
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
            {(products.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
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
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Nota (opcional)"><input value={f.note} onChange={set('note')} maxLength={255} /></Field>
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Criar encomenda</button></div>
      </form>
    </Modal>
  );
}

// Ao receber: preço pago por unidade (opcional). Serve para calcular o custo médio dos ingredientes.
function ReceiveModal({ order, onClose, onConfirm }) {
  const [price, setPrice] = useState('');
  const bad = price.trim() !== '' && !/^\d+([.,]\d{1,3})?$/.test(price.trim());
  return (
    <Modal title={`Chegou: ${order.item_name}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!bad) onConfirm(price.trim().replace(',', '.')); }}>
        <p>{fmtNum(order.qty)} {order.unit}{order.product_id ? ' entram no stock.' : '.'}</p>
        <Field label={`Preço pago por ${order.unit || 'unidade'} (€, opcional)`}>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex.: 5,20" autoFocus />
        </Field>
        {bad && <Alert>Escreva um número, ex.: 5,20</Alert>}
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={bad}>Confirmar receção</button>
        </div>
      </form>
    </Modal>
  );
}
