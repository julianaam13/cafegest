import { useState } from 'react';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, DEFAULT_CATEGORIES, ExpiryBadge, Field, Loading, Modal, PageHead, RowMenu, SelectOther, UNITS, downloadCsv, fmtDateTime, fmtNum, useLoad } from '../ui.jsx';

const LEVELS = [['ok', 'Há'], ['pouco', 'Pouco'], ['acabou', 'Acabou']];

const TYPES = {
  entrada: 'Entrada (chegou stock)',
  saida: 'Saída (consumo)',
  perda: 'Perda / desperdício',
  ajuste: 'Acertar inventário (contagem real)',
};

export default function Stock() {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState(null); // produto ou {} (novo)
  const [moving, setMoving] = useState(null); // produto
  const [history, setHistory] = useState(null); // produto

  const qs = new URLSearchParams({ ...(search && { search }), ...(category && { category }), ...(onlyLow && { low: '1' }) }).toString();
  const products = useLoad(() => get(`/products?${qs}`), [qs]);
  const categories = useLoad(() => get('/products/categories'));
  const suppliers = useLoad(() => get('/suppliers'));

  const refresh = () => { products.reload(); categories.reload(); };
  const done = (text) => { setMsg(text); refresh(); };
  const allCategories = [...new Set([...DEFAULT_CATEGORIES, ...(categories.data || [])])].sort((a, b) => a.localeCompare(b, 'pt'));

  async function setLevel(p, level) {
    if (p.stock_level === level) return;
    try { await put(`/products/${p.id}/level`, { level }); done(`${p.name}: ${LEVELS.find(([k]) => k === level)[1].toLowerCase()}.`); } catch (e) { setMsg(e.message); }
  }

  async function remove(p) {
    if (!window.confirm(`Apagar "${p.name}"? Esta ação não pode ser desfeita.`)) return;
    try { await del(`/products/${p.id}`); done('Produto apagado.'); } catch (e) { setMsg(e.message); }
  }

  function exportCsv() {
    downloadCsv('stock.csv', [
      ['Produto', 'Categoria', 'Quantidade', 'Unidade', 'Mínimo', 'Validade', 'Fornecedor'],
      ...(products.data || []).map((p) => [p.name, p.category, p.track_mode === 'nivel' ? LEVELS.find(([k]) => k === p.stock_level)[1] : fmtNum(p.qty), p.unit, p.track_mode === 'nivel' ? '' : fmtNum(p.min_qty), p.expiry_date || '', p.supplier_name || '']),
    ]);
  }

  return (
    <>
      <PageHead title="Stock">
        <button className="btn" onClick={exportCsv}>Exportar (Excel)</button>
        <button className="btn primary" onClick={() => setEditing({})}>+ Novo produto</button>
      </PageHead>
      <Alert kind="info">{msg}</Alert>

      <div className="filters">
        <input placeholder="Pesquisar produto…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Todas as categorias</option>
          {allCategories.map((c) => <option key={c}>{c}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} /> Só stock baixo</label>
      </div>

      <Loading state={products} />
      {products.data && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Produto</th><th>Categoria</th><th className="num">Quantidade</th><th className="num">Mínimo</th><th>Validade</th><th>Fornecedor</th><th /></tr>
            </thead>
            <tbody>
              {products.data.length === 0 && <tr><td colSpan="7" className="muted">Nenhum produto encontrado.</td></tr>}
              {products.data.map((p) => (
                <tr key={p.id}>
                  <td data-label="Produto"><strong>{p.name}</strong></td>
                  <td data-label="Categoria">{p.category}</td>
                  <td data-label="Quantidade" className="num">
                    {p.track_mode === 'nivel' ? (
                      <select className={`level-select ${p.stock_level}`} value={p.stock_level} onChange={(e) => setLevel(p, e.target.value)} aria-label={`Nível de ${p.name}`}>
                        {LEVELS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                      </select>
                    ) : (
                      <span className="qty-cell">
                        <span className="qty-flag">{p.low && <Badge kind="red">Baixo</Badge>}</span>
                        <span className="qty-val">{fmtNum(p.qty)} {p.unit}</span>
                      </span>
                    )}
                  </td>
                  <td data-label="Mínimo" className="num">{p.track_mode === 'nivel' ? '—' : fmtNum(p.min_qty)}</td>
                  <td data-label="Validade">{p.expiry_date ? p.expiry_date.split('-').reverse().join('/') : '—'} <ExpiryBadge expiry={p.expiry} /></td>
                  <td data-label="Fornecedor">{p.supplier_name || '—'}</td>
                  <td className="row-actions">
                    <span className="row-actions-slot">
                      {p.track_mode !== 'nivel' && <button className="btn small primary" onClick={() => setMoving(p)}>Registar</button>}
                    </span>
                    <RowMenu items={[
                      p.track_mode !== 'nivel' && { label: 'Histórico', onClick: () => setHistory(p) },
                      { label: 'Editar', onClick: () => setEditing(p) },
                      can('stock:delete') && { label: 'Apagar', danger: true, onClick: () => remove(p) },
                    ]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <ProductForm
          product={editing}
          categories={allCategories}
          suppliers={suppliers.data || []}
          onClose={() => setEditing(null)}
          onSaved={(t) => { setEditing(null); done(t); }}
        />
      )}
      {moving && <MovementForm product={moving} canAdjust={can('stock:adjust')} onClose={() => setMoving(null)} onSaved={(t) => { setMoving(null); done(t); }} />}
      {history && <History product={history} onClose={() => setHistory(null)} />}
    </>
  );
}

function ProductForm({ product, categories, suppliers, onClose, onSaved }) {
  const { can } = useAuth();
  const isNew = !product.id;
  const [f, setF] = useState({
    name: product.name || '',
    category: product.category || '',
    unit: product.unit || 'un',
    track_mode: product.track_mode || 'quantidade',
    order_qty: product.order_qty ?? '',
    unit_cost: product.unit_cost ?? '',
    qty: '',
    min_qty: product.min_qty ?? 0,
    expiry_date: product.expiry_date || '',
    supplier_id: product.supplier_id || '',
    for_sale: !!product.for_sale,
  });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError('');
    const body = {
      name: f.name, category: f.category, unit: f.unit, min_qty: f.min_qty,
      expiry_date: f.expiry_date || null, supplier_id: f.supplier_id || null, for_sale: f.for_sale,
      track_mode: f.track_mode, order_qty: f.order_qty === '' ? null : f.order_qty,
      ...(can('stats:read') ? { unit_cost: f.unit_cost === '' ? null : f.unit_cost } : {}),
      ...(isNew && f.qty !== '' && f.track_mode === 'quantidade' ? { qty: f.qty } : {}),
    };
    try {
      if (isNew) await post('/products', body); else await put(`/products/${product.id}`, body);
      onSaved(isNew ? 'Produto criado.' : 'Produto atualizado.');
    } catch (err) { setError(err.message); }
  }

  return (
    <Modal title={isNew ? 'Novo produto' : `Editar ${product.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <Field label="Nome"><input value={f.name} onChange={set('name')} required autoFocus /></Field>
        <div className="row2">
          <Field label="Categoria"><SelectOther value={f.category} onChange={(v) => setF((x) => ({ ...x, category: v }))} options={categories} placeholder="Nova categoria" required /></Field>
          <Field label="Unidade"><SelectOther value={f.unit} onChange={(v) => setF((x) => ({ ...x, unit: v }))} options={UNITS} placeholder="Nova unidade" required /></Field>
        </div>
        <Field label="Como controlar o stock?">
          <select value={f.track_mode} onChange={set('track_mode')}>
            <option value="quantidade">Por quantidade (kg, l, unidades…)</option>
            <option value="nivel">Por nível: há / pouco / acabou (sal, açúcar…)</option>
          </select>
        </Field>
        {f.track_mode === 'quantidade' && (
          <div className="row2">
            {isNew && <Field label="Quantidade inicial"><input inputMode="decimal" value={f.qty} onChange={set('qty')} placeholder="0" /></Field>}
            <Field label="Quantidade mínima"><input inputMode="decimal" value={f.min_qty} onChange={set('min_qty')} /></Field>
          </div>
        )}
        <div className="row2">
          <Field label="Quantidade habitual de encomenda (opcional)"><input inputMode="decimal" value={f.order_qty} onChange={set('order_qty')} /></Field>
          {can('stats:read') && <Field label={`Custo médio por ${f.unit || 'unidade'} (€)`}><input inputMode="decimal" value={f.unit_cost} onChange={set('unit_cost')} placeholder="Ex.: 5,20" /></Field>}
        </div>
        <div className="row2">
          <Field label="Data de validade"><input type="date" value={f.expiry_date} onChange={set('expiry_date')} /></Field>
          <Field label="Fornecedor">
            <select value={f.supplier_id} onChange={set('supplier_id')}>
              <option value="">— nenhum —</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.for_sale} onChange={set('for_sale')} /> Produto vendido diretamente (aparece no registo de vendas)</label>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function MovementForm({ product, canAdjust, onClose, onSaved }) {
  const [type, setType] = useState('saida');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [expiry, setExpiry] = useState('');
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const r = await post(`/products/${product.id}/movements`, {
        type, qty, note: note || undefined, ...(type === 'entrada' && expiry ? { expiry_date: expiry } : {}),
      });
      onSaved(`${product.name}: agora há ${fmtNum(r.qty_after)} ${product.unit}.`);
    } catch (err) { setError(err.message); }
  }

  return (
    <Modal title={`Registar — ${product.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p>Em stock: <strong>{fmtNum(product.qty)} {product.unit}</strong></p>
        <Alert>{error}</Alert>
        <Field label="O que aconteceu?">
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(TYPES).filter(([k]) => k !== 'ajuste' || canAdjust).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </Field>
        <Field label={type === 'ajuste' ? `Quantidade real contada (${product.unit})` : `Quantidade (${product.unit})`}>
          <input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Ex.: 2,5" required autoFocus />
        </Field>
        {type === 'entrada' && <Field label="Nova data de validade (opcional)"><input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>}
        <Field label="Nota (opcional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={255} /></Field>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Registar</button>
        </div>
      </form>
    </Modal>
  );
}

function History({ product, onClose }) {
  const h = useLoad(() => get(`/products/${product.id}/movements?limit=50`));
  return (
    <Modal title={`Histórico — ${product.name}`} onClose={onClose} wide>
      <Loading state={h} />
      {h.data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Quando</th><th>Tipo</th><th className="num">Qtd.</th><th className="num">Ficou</th><th>Quem</th><th>Nota</th></tr></thead>
            <tbody>
              {h.data.length === 0 && <tr><td colSpan="6" className="muted">Sem movimentos.</td></tr>}
              {h.data.map((m) => (
                <tr key={m.id}>
                  <td>{fmtDateTime(m.created_at)}</td><td>{m.type}</td>
                  <td className="num">{fmtNum(m.qty)}</td><td className="num">{fmtNum(m.qty_after)}</td>
                  <td>{m.username || '—'}</td><td>{m.note || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
