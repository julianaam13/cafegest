import { useState } from 'react';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Field, Loading, Modal, PageHead, useLoad, Notice } from '../ui.jsx';

export default function Suppliers() {
  const { can } = useAuth();
  const list = useLoad(() => get('/suppliers'));
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState('');

  async function remove(s) {
    if (!window.confirm(`Apagar o fornecedor "${s.name}"? Os produtos associados ficam sem fornecedor.`)) return;
    try { await del(`/suppliers/${s.id}`); setMsg('Fornecedor apagado.'); list.reload(); } catch (e) { setMsg(e.message); }
  }

  return (
    <>
      <PageHead title="Fornecedores">
        <button className="btn primary" onClick={() => setEditing({})}>+ Novo fornecedor</button>
      </PageHead>
      <Notice kind="info">{msg}</Notice>
      <Loading state={list} />
      {list.data && (
        <div className="grid suppliers-grid">
          {list.data.length === 0 && <p className="muted">Ainda não há fornecedores.</p>}
          {list.data.map((s) => (
            <section className="card supplier-card" key={s.id}>
              <h2>{s.name} <Badge kind={s.kind === 'compra' ? 'orange' : 'blue'}>{s.kind === 'compra' ? 'Compra' : 'Encomenda'}</Badge></h2>
              {s.kind === 'compra' && !s.phone && !s.email && !s.delivery_days ? (
                <p className="muted supplier-shop">Compras feitas na loja: sem encomendas, contactos nem dias de entrega.<br />Os produtos vão para a lista de compras e para a checklist.</p>
              ) : (
                <>
                  <p>Tel.: {s.phone || '—'}<br />Email: {s.email || '—'}</p>
                  <p><strong>Entregas:</strong> {s.delivery_days || '—'}{s.delivery_hours ? ` (${s.delivery_hours})` : ''}</p>
                </>
              )}
              <p className="muted">{s.n_products} produto(s) associado(s){s.notes ? ` · ${s.notes}` : ''}</p>
              <div className="actions supplier-actions">
                <button className="btn small" onClick={() => setEditing(s)}>Editar</button>
                {can('suppliers:delete') && <button className="btn small danger" onClick={() => remove(s)}>Apagar</button>}
              </div>
            </section>
          ))}
        </div>
      )}
      {editing && <SupplierForm supplier={editing} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); setMsg(t); list.reload(); }} />}
    </>
  );
}

function SupplierForm({ supplier, onClose, onSaved }) {
  const isNew = !supplier.id;
  const [f, setF] = useState({
    name: supplier.name || '', phone: supplier.phone || '', email: supplier.email || '',
    delivery_days: supplier.delivery_days || '', delivery_hours: supplier.delivery_hours || '', notes: supplier.notes || '', kind: supplier.kind || 'encomenda',
  });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      if (isNew) await post('/suppliers', f); else await put(`/suppliers/${supplier.id}`, f);
      onSaved(isNew ? 'Fornecedor criado.' : 'Fornecedor atualizado.');
    } catch (err) { setError(err.message); }
  }

  return (
    <Modal title={isNew ? 'Novo fornecedor' : `Editar ${supplier.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <Field label="Nome"><input value={f.name} onChange={set('name')} required autoFocus /></Field>
        <div className="row2">
          <Field label="Telefone"><input value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Email"><input type="email" value={f.email} onChange={set('email')} /></Field>
        </div>
        <div className="row2">
          <Field label="Dias de entrega" hint="Ex.: Seg, Qua, Sex"><input value={f.delivery_days} onChange={set('delivery_days')} /></Field>
          <Field label="Horário" hint="Ex.: 07:00-09:00"><input value={f.delivery_hours} onChange={set('delivery_hours')} /></Field>
        </div>
        <Field label="Tipo">
          <select value={f.kind} onChange={set('kind')}>
            <option value="encomenda">Encomenda (o gerente encomenda ao fornecedor)</option>
            <option value="compra">Compra (vai-se à loja: aparece na checklist)</option>
          </select>
        </Field>
        <Field label="Notas"><input value={f.notes} onChange={set('notes')} maxLength={255} /></Field>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}
