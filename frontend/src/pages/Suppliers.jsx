import { useState } from 'react';
import { Link } from 'react-router-dom';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Field, Loading, Modal, PageHead, Toolbar, useLoad, Notice } from '../ui.jsx';
import { fmtQty } from '../lib/units.js';
import { norm } from '../lib/recipeTools.jsx';

// Fornecedores: contactos, dias e horário de entrega e os produtos de cada um.
// O tipo decide para onde vão os produtos: "no supermercado" -> lista de compras e checklist;
// "por encomenda" -> Encomendas (o gerente encomenda). A entrega diz se vem todos os dias (pão, bolos)
// ou uma vez por semana (encomenda à sexta, chega à segunda).

export default function Suppliers() {
  const { can } = useAuth();
  const list = useLoad(() => get('/suppliers'));
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null); // fornecedor com a lista de produtos aberta

  async function remove(s) {
    if (!window.confirm(`Apagar o fornecedor "${s.name}"? Os produtos associados ficam sem fornecedor.`)) return;
    try { await del(`/suppliers/${s.id}`); setMsg('Fornecedor apagado.'); list.reload(); } catch (e) { setMsg(e.message); }
  }

  return (
    <>
      <PageHead title="Fornecedores" />
      <Toolbar actions={can('suppliers:write') && <button className="btn primary" onClick={() => setEditing({})}>+ Novo fornecedor</button>}>
        <input type="search" className="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Procurar fornecedor…" aria-label="Procurar fornecedor" />
      </Toolbar>
      <Notice kind="info">{msg}</Notice>
      <Loading state={list} />
      {list.data && (
        <div className="grid suppliers-grid">
          {list.data.length === 0 && <p className="muted">Ainda não há fornecedores.</p>}
          {list.data.filter((s) => !search || norm(s.name).includes(norm(search))).map((s) => (
            <section className="card supplier-card" key={s.id}>
              <h2>{s.name} <Badge kind={s.kind === 'compra' ? 'orange' : 'blue'}>{s.kind === 'compra' ? 'No supermercado' : s.delivery_mode === 'diario' ? 'Todos os dias' : 'Por encomenda'}</Badge></h2>
              {s.kind === 'compra' && !s.phone && !s.email && !s.delivery_days ? (
                <p className="muted supplier-shop">Compras feitas na loja: sem encomendas, contactos nem dias de entrega.<br />Os produtos vão para a lista de compras e para a checklist.</p>
              ) : (
                <>
                  <p>Tel.: {s.phone || '—'}<br />Email: {s.email || '—'}</p>
                  <p><strong>Entregas:</strong> {s.delivery_days || '—'}{s.delivery_hours ? ` (${s.delivery_hours})` : ''}</p>
                </>
              )}
              <p className="muted">
                <button className="link" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
                  {s.n_products} produto{Number(s.n_products) === 1 ? '' : 's'} associado{Number(s.n_products) === 1 ? '' : 's'} {open === s.id ? '▴' : '▾'}
                </button>{s.notes ? ` · ${s.notes}` : ''}
              </p>
              {open === s.id && <SupplierProducts supplier={s} />}
              <div className="actions supplier-actions">
                {can('suppliers:write') && <button className="btn small" onClick={() => setEditing(s)}>Editar</button>}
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

// Lista dos produtos do fornecedor (abre dentro do cartão), com o stock de cada um
function SupplierProducts({ supplier }) {
  const list = useLoad(() => get(`/products?supplier=${supplier.id}`), [supplier.id]);
  return (
    <div className="supplier-products">
      <Loading state={list} />
      {list.data && (list.data.length === 0 ? <p className="muted small-text">Sem produtos.</p> : (
        <ul className="list plain small-text">
          {list.data.map((p) => (
            <li key={p.id}><span>{p.name}</span><span className="muted">{p.track_mode === 'nivel' ? (p.stock_level === 'ok' ? 'há' : p.stock_level) : fmtQty(p.qty, p.unit)}</span></li>
          ))}
        </ul>
      ))}
      <Link to={`/stock?fornecedor=${supplier.id}`} className="go-inline small-text">Ver no Stock ›</Link>
    </div>
  );
}

function SupplierForm({ supplier, onClose, onSaved }) {
  const isNew = !supplier.id;
  const [f, setF] = useState({
    name: supplier.name || '', phone: supplier.phone || '', email: supplier.email || '',
    delivery_days: supplier.delivery_days || '', delivery_hours: supplier.delivery_hours || '', notes: supplier.notes || '', kind: supplier.kind || 'encomenda',
    delivery_mode: supplier.delivery_mode || 'semanal',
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
        <Field label="Como se compra" hint="Decide para onde vão os produtos: lista de compras / checklist, ou Encomendas.">
          <select value={f.kind} onChange={set('kind')}>
            <option value="encomenda">Por encomenda (o gerente encomenda ao fornecedor)</option>
            <option value="compra">No supermercado (vai-se à loja: aparece na checklist)</option>
          </select>
        </Field>
        {f.kind === 'encomenda' && (
          <Field label="Entrega" hint="Todos os dias: a entrega combinada aparece em A chegar todos os dias.">
            <select value={f.delivery_mode} onChange={set('delivery_mode')}>
              <option value="semanal">Uma vez por semana (encomenda à sexta, chega à segunda)</option>
              <option value="diario">Todos os dias (pão, bolos…)</option>
            </select>
          </Field>
        )}
        <Field label="Notas"><input value={f.notes} onChange={set('notes')} maxLength={255} /></Field>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}
