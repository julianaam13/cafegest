import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, DEFAULT_CATEGORIES, Field, Loading, Modal, PageHead, RowMenu, SelectOther, UNITS, fmtDateTime, fmtEur, fmtNum, useLoad, Notice } from '../ui.jsx';
import { fmtQty } from '../lib/units.js';

const LEVELS = [['ok', 'Há'], ['pouco', 'Pouco'], ['acabou', 'Acabou']];

const TYPES = {
  entrada: 'Entrada (chegou stock)',
  saida: 'Saída (consumo)',
  perda: 'Perda / desperdício',
  ajuste: 'Acertar inventário (contagem real)',
};

// O stock edita só produtos de compra (supermercado / sem fornecedor). Os de encomenda (talho, padaria...)
// edita o gerente; o stock regista entradas, saídas e perdas em todos.
export const canEditProduct = (can, p) => can('orders:create') || (p.supplier_kind || 'compra') === 'compra';

export default function Stock() {
  const { can } = useAuth();
  // ?produto=nome pesquisa; ?editar=id abre a ficha; ?baixo=1 só stock baixo; ?fornecedor=id produtos de um fornecedor
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('produto') || '');
  const [category, setCategory] = useState('');
  const [onlyLow, setOnlyLow] = useState(params.get('baixo') === '1');
  const [supplier, setSupplier] = useState(params.get('fornecedor') || '');
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState(null); // produto ou {} (novo)
  const [moving, setMoving] = useState(null); // produto
  const [history, setHistory] = useState(null); // produto
  const [pricing, setPricing] = useState(null); // produto (corrigir último preço)

  const qs = new URLSearchParams({ ...(search && { search }), ...(category && { category }), ...(onlyLow && { low: '1' }), ...(supplier && { supplier }) }).toString();
  const products = useLoad(() => get(`/products?${qs}`), [qs]);
  const categories = useLoad(() => get('/products/categories'));
  const suppliers = useLoad(() => get('/suppliers'));

  const refresh = () => { products.reload(); categories.reload(); };
  const editId = params.get('editar');
  useEffect(() => {
    if (!editId || !products.data) return;
    const p = products.data.find((x) => String(x.id) === editId);
    if (p) setEditing(p);
    setParams((q) => { q.delete('editar'); return q; }, { replace: true });
  }, [editId, products.data]); // eslint-disable-line react-hooks/exhaustive-deps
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

  return (
    <>
      <PageHead title="Stock" />
      <Notice kind="info">{msg}</Notice>

      <div className="filters">
        <input placeholder="Pesquisar produto…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Todas as categorias</option>
          {allCategories.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select value={supplier} onChange={(e) => setSupplier(e.target.value)} aria-label="Fornecedor">
          <option value="">Todos os fornecedores</option>
          {(suppliers.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} /> Só stock baixo</label>
        <span className="spacer" />
        <button className="btn primary" onClick={() => setEditing({})}>+ Novo produto</button>
      </div>

      <Loading state={products} />
      {products.data && (
        <div className="table-wrap">
          <table className="stock-table">
            <thead>
              <tr><th>Produto</th><th>Categoria</th><th className="num">Quantidade</th>{can('costs:read') && <th className="num">Custo médio</th>}<th>Fornecedor</th><th /></tr>
            </thead>
            <tbody>
              {products.data.length === 0 && <tr><td colSpan="6" className="muted">Nenhum produto encontrado.</td></tr>}
              {products.data.map((p) => (
                <tr key={p.id}>
                  <td data-label="Produto"><strong>{p.name}</strong></td>
                  <td data-label="Categoria">{p.category}</td>
                  <td data-label="Quantidade" className="num">
                    {p.track_mode === 'nivel' ? (
                      <span className="qty-cell">
                        {/* por nível: "pouco" / "acabou" já têm cor; o aviso "Baixo" é só para quantidades */}
                        <select className={`level-select ${p.stock_level}`} value={p.stock_level} onChange={(e) => setLevel(p, e.target.value)} aria-label={`Nível de ${p.name}`}>
                          {LEVELS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                        </select>
                      </span>
                    ) : (
                      <span className="qty-cell">
                        <span className="qty-flag">{p.low && <Badge kind="red">Baixo</Badge>}</span>
                        <span className="qty-val">{fmtQty(p.qty, p.unit)}</span>
                      </span>
                    )}
                  </td>
                  {can('costs:read') && <td data-label="Custo médio" className="num">{p.unit_cost == null ? '—' : `${fmtEur(p.unit_cost)}/${p.unit}`}</td>}
                  <td data-label="Fornecedor">{p.supplier_name || '—'}</td>
                  <td className="row-actions">
                    <span className="row-actions-slot">
                      {p.track_mode === 'quantidade' && <button className="btn small primary" onClick={() => setMoving(p)}>Registar</button>}
                    </span>
                    <RowMenu items={[
                      p.track_mode === 'quantidade' && { label: 'Histórico', onClick: () => setHistory(p) },
                      canEditProduct(can, p) && { label: 'Editar', onClick: () => setEditing(p) },
                      canEditProduct(can, p) && p.track_mode === 'quantidade' && { label: 'Corrigir último preço', onClick: () => setPricing(p) },
                      canEditProduct(can, p) && { label: 'Apagar', danger: true, onClick: () => remove(p) },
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
      {pricing && <LastPrice product={pricing} onClose={() => setPricing(null)} onSaved={(t) => { setPricing(null); done(t); }} />}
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
    unit_cost: product.unit_cost ?? '',
    qty: '',
    supplier_id: product.supplier_id || '',
    for_sale: !!product.for_sale,
    sale_price: product.sale_price ?? '',
    pack_size: product.pack_size ?? '',
    pack_name: product.pack_name || 'caixa',
    daily_qty: product.daily_qty ?? '',
  });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const sup = suppliers.find((x) => String(x.id) === String(f.supplier_id));
  const enc = sup?.kind === 'encomenda';
  const daily = enc && sup?.delivery_mode === 'diario';
  const opt = (v) => (v === '' || v == null ? null : v);

  async function submit(e) {
    e.preventDefault();
    setError('');
    const body = {
      name: f.name, category: f.category, unit: f.unit, supplier_id: f.supplier_id || null, for_sale: f.for_sale,
      track_mode: f.track_mode, sale_price: f.for_sale ? opt(f.sale_price) : null,
      pack_size: enc && !daily ? opt(f.pack_size) : null, pack_name: f.pack_name,
      daily_qty: daily && f.track_mode === 'quantidade' ? opt(f.daily_qty) : null,
      ...(can('orders:create') || isNew ? { unit_cost: opt(f.unit_cost) } : {}),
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
        <div className="form-grid">
          <Field label="Categoria"><SelectOther value={f.category} onChange={(v) => setF((x) => ({ ...x, category: v }))} options={categories} placeholder="Nova categoria" required /></Field>
          <Field label="Unidade" hint="O que se pesa: kg, g ou l. Bebidas, bolos e chocolates: un."><SelectOther value={f.unit} onChange={(v) => setF((x) => ({ ...x, unit: v }))} options={UNITS} placeholder="Nova unidade" required /></Field>
        </div>
        <Field label="Como controlar o stock?">
          <select value={f.track_mode} onChange={set('track_mode')}>
            <option value="quantidade">Por quantidade (kg, l, unidades…)</option>
            <option value="nivel">Por nível: há / pouco / acabou (sal, açúcar…)</option>
          </select>
        </Field>
        <div className="form-grid">
          {(can('orders:create') || isNew) && f.track_mode === 'quantidade' && <Field label={`Custo médio por ${f.unit || 'unidade'} (€)`}><input inputMode="decimal" value={f.unit_cost} onChange={set('unit_cost')} placeholder="Ex.: 5,20" /></Field>}
          {isNew && f.track_mode === 'quantidade' && <Field label="Quantidade inicial"><input inputMode="decimal" value={f.qty} onChange={set('qty')} placeholder="0" /></Field>}
          <Field label="Fornecedor">
            <select value={f.supplier_id} onChange={set('supplier_id')}>
              <option value="">— nenhum —</option>
              {suppliers.filter((s) => can('orders:create') || s.kind === 'compra').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          {enc && !daily && (
            <Field label="Embalagem do fornecedor (opcional)" hint="Ex.: grade de 24. O stock conta unidades; as encomendas mostram as embalagens.">
              <span className="entry">
                <select value={f.pack_name} onChange={set('pack_name')} aria-label="Tipo de embalagem">
                  {['caixa', 'grade', 'pack'].map((x) => <option key={x}>{x}</option>)}
                </select>
                <span>de</span>
                <input className="qty" inputMode="numeric" value={f.pack_size} onChange={set('pack_size')} placeholder="24" aria-label="Unidades por embalagem" />
              </span>
            </Field>
          )}
          {daily && f.track_mode === 'quantidade' && (
            <Field label={`Entrega diária (${f.unit})`} hint="O que costuma chegar todos os dias. Aparece em A chegar para confirmar.">
              <input inputMode="decimal" value={f.daily_qty} onChange={set('daily_qty')} placeholder="Ex.: 60" />
            </Field>
          )}
        </div>
        <label className="check" style={{ marginTop: '.75rem' }}>
          <input type="checkbox" checked={f.for_sale} onChange={set('for_sale')} /> Aparece em Vendas <span className="muted small-text">(vendido ao balcão: aparece na página Vendas para registar o que se vende)</span>
        </label>
        {f.for_sale && <Field label="Preço de venda (€)"><input inputMode="decimal" value={f.sale_price} onChange={set('sale_price')} placeholder="Ex.: 1,20" /></Field>}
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
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const r = await post(`/products/${product.id}/movements`, {
        type, qty, note: note || undefined,
      });
      onSaved(`${product.name}: agora há ${fmtQty(r.qty_after, product.unit)}.`);
    } catch (err) { setError(err.message); }
  }

  return (
    <Modal title={`Registar — ${product.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p>Em stock: <strong>{fmtQty(product.qty, product.unit)}</strong></p>
        <Alert>{error}</Alert>
        <Field label="O que aconteceu?">
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(TYPES).filter(([k]) => k !== 'ajuste' || canAdjust).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </Field>
        <Field label={type === 'ajuste' ? `Quantidade real contada (${product.unit})` : `Quantidade (${product.unit})`}>
          <input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Ex.: 2,5" required autoFocus />
        </Field>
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

// Corrige o preço da última receção/compra (só o gerente). O custo médio é recalculado.
function LastPrice({ product, onClose, onSaved }) {
  const last = useLoad(() => get(`/products/${product.id}/last-price`));
  const [price, setPrice] = useState('');
  const [error, setError] = useState('');
  const l = last.data;

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const r = await put(`/products/${product.id}/last-price`, { unit_price: price.trim().replace(',', '.') });
      onSaved(`${product.name}: preço corrigido. Custo médio agora ${fmtEur(r.unit_cost)}/${product.unit}.`);
    } catch (err) { setError(err.message); }
  }

  return (
    <Modal title={`Corrigir último preço — ${product.name}`} onClose={onClose}>
      <Loading state={last} />
      {last.data === null && !last.loading && !last.error && <p className="muted">Este produto ainda não tem preços registados.</p>}
      {l && (
        <form onSubmit={submit}>
          <p>Última {l.source === 'encomenda' ? 'receção' : 'compra'}: <strong>{fmtQty(l.qty, product.unit)}</strong> a <strong>{fmtEur(l.unit_price)}/{product.unit}</strong> ({fmtDateTime(l.created_at)}).</p>
          <Alert>{error}</Alert>
          <Field label={`Preço correto por ${product.unit} (€)`}>
            <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} required autoFocus placeholder="Ex.: 2,40" />
          </Field>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button className="btn primary">Corrigir</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
