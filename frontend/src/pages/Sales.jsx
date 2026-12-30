import { Fragment, useEffect, useState } from 'react';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Field, Loading, Modal, PageHead, Toolbar, addDays, fmtEur, fmtNum, todayLocal, useLoad, Notice, askConfirm } from '../ui.jsx';
import { fmtQty } from '../lib/units.js';
import { norm } from '../lib/recipeTools.jsx';

// Registo diário dos produtos vendidos ao balcão, ligado ao stock:
//  - Recebido: o que entrou no stock nesse dia (entregas, compras) — automático;
//  - Disponível: o que há agora em stock — automático (só no dia de hoje);
//  - Vendidos e Dispensados (bolos, pão... que se deitam fora): ao guardar, saem do stock.
//    Só a diferença para o que já estava guardado sai (corrigir um número não desconta duas vezes).
// Cada linha tem o seu "Guardar" (fica laranja quando há alterações).
function ProductSales() {
  const { can } = useAuth();
  const [date, setDate] = useState(todayLocal());
  const data = useLoad(() => get(`/sales?date=${date}`), [date]);
  const [edits, setEdits] = useState({}); // product_id -> { qty_sold, qty_leftover }
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');
  const [made, setMade] = useState(false); // gerir os artigos feitos no café
  useEffect(() => { setEdits({}); setMsg(''); }, [date]);

  const isToday = date === todayLocal();
  const rows = data.data ? [...data.data.rows].sort((a, b) => (a.category || 'Outros').localeCompare(b.category || 'Outros', 'pt') || a.name.localeCompare(b.name, 'pt')) : [];
  const valueOf = (r, k) => (edits[r.product_id]?.[k] ?? (r[k] == null ? '' : String(r[k])));
  const dirty = (r) => ['qty_sold', 'qty_leftover'].some((k) => edits[r.product_id]?.[k] !== undefined && edits[r.product_id][k] !== (r[k] == null ? '' : String(r[k])));
  const set = (r, k, v) => setEdits({ ...edits, [r.product_id]: { ...edits[r.product_id], [k]: v } });
  const cats = [...new Set(rows.map((r) => r.category || 'Outros'))];
  const q = norm(search);
  const visible = rows.filter((r) => (!cat || (r.category || 'Outros') === cat) && (!q || norm(r.name).includes(q)));

  async function save(r) {
    const sold = valueOf(r, 'qty_sold');
    const left = valueOf(r, 'qty_leftover');
    setBusy(r.product_id);
    try {
      await post('/sales/bulk', { sale_date: date, rows: [{ product_id: r.product_id, qty_sold: sold === '' ? 0 : Number(sold), qty_leftover: left === '' ? 0 : Number(left) }] });
      setEdits((e) => { const n = { ...e }; delete n[r.product_id]; return n; });
      setKind('success'); setMsg(`${r.name}: guardado${r.made ? ' (os ingredientes saíram do stock)' : ' e stock atualizado'}.`);
      data.reload();
    } catch (err) { setKind('error'); setMsg(err.message); } finally { setBusy(null); }
  }

  return (
    <>
      <div className="week-nav">
        <button className="btn small" onClick={() => setDate(addDays(date, -1))}>← Dia anterior</button>
        <input type="date" value={date} max={todayLocal()} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Data" />
        <button className="btn small" disabled={date >= todayLocal()} onClick={() => setDate(addDays(date, 1))}>Dia seguinte →</button>
      </div>
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={data} />
      {data.data && (
        <>
          <Toolbar actions={can('orders:create') && <button className="btn" onClick={() => setMade(true)}>Artigos feitos no café</button>}>
            <input type="search" className="search" placeholder="Pesquisar produto…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Pesquisar produto" />
            <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria">
              <option value="">Todas as categorias</option>
              {cats.map((c) => <option key={c}>{c}</option>)}
            </select>
          </Toolbar>
          {rows.length === 0 ? <p className="card">Ainda não há produtos de venda ao balcão. Em "Stock", edite um produto e marque "Aparece em Vendas".</p> : (
            <div className="table-wrap">
              <table className="sales-table">
                <thead><tr><th>Produto</th><th className="num">Recebido</th><th className="num">Disponível</th><th>Vendidos</th><th>Dispensados</th><th /></tr></thead>
                <tbody>
                  {visible.map((r, k) => (
                    <Fragment key={r.product_id}>
                      {(k === 0 || (visible[k - 1].category || 'Outros') !== (r.category || 'Outros')) && (
                        <tr className="group-row"><th colSpan="6" scope="colgroup">{r.category || 'Outros'}</th></tr>
                      )}
                      <tr>
                        <td data-label="Produto"><strong>{r.name}</strong>{r.sale_price != null && <small className="muted"> · {fmtEur(r.sale_price)}</small>}</td>
                        <td data-label="Recebido" className="num">{r.made ? <span className="muted">—</span> : <span className="readonly-num">{fmtNum(r.received)}</span>}</td>
                        <td data-label="Disponível" className="num">
                          {r.made ? <span className="muted">feito no café</span> : isToday ? <span className="readonly-num">{fmtQty(r.available, r.unit)}</span> : <span className="muted">—</span>}
                        </td>
                        <td data-label="Vendidos">
                          <input className="qty" type="number" min="0" inputMode="numeric" value={valueOf(r, 'qty_sold')} onChange={(e) => set(r, 'qty_sold', e.target.value)} aria-label={`Vendidos de ${r.name}`} />
                        </td>
                        <td data-label="Dispensados">
                          {r.can_dispense
                            ? <input className="qty" type="number" min="0" inputMode="numeric" value={valueOf(r, 'qty_leftover')} onChange={(e) => set(r, 'qty_leftover', e.target.value)} aria-label={`Dispensados de ${r.name}`} />
                            : <span className="muted">—</span>}
                        </td>
                        <td className="row-actions">
                          <button type="button" className={`btn small row-save ${dirty(r) ? 'dirty' : ''}`} disabled={!dirty(r) || busy === r.product_id} onClick={() => save(r)}>Guardar</button>
                        </td>
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small-text">Dispensados: o que se deitou fora (só nos produtos que chegam todos os dias, como bolos e pão). Vendidos e dispensados saem do stock ao guardar.</p>
        </>
      )}
      {made && <MadeItems onClose={() => { setMade(false); data.reload(); }} />}
    </>
  );
}

// Artigos feitos no café (tosta mista, torrada, sandes...): nome, preço e ingredientes de cada unidade
function MadeItems({ onClose }) {
  const list = useLoad(() => get('/products?made=1'));
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  async function remove(p) {
    if (!await askConfirm(`Apagar "${p.name}"? Deixa de aparecer nas Vendas (as vendas já registadas também são apagadas).`, { yes: 'Apagar', danger: true, title: 'Apagar artigo' })) return;
    setErr('');
    try { await del(`/products/${p.id}`); setMsg(`${p.name}: apagado.`); list.reload(); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title="Artigos feitos no café" onClose={onClose} wide>
      <p className="muted small-text">Não têm stock próprio: cada venda tira do stock os ingredientes de uma unidade.</p>
      <Notice kind="success">{msg}</Notice>
      <Alert>{err}</Alert>
      <Loading state={list} />
      {list.data && !editing && (
        <>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Artigo</th><th className="num">Preço</th><th>Ingredientes (por unidade)</th><th /></tr></thead>
              <tbody>
                {list.data.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong></td>
                    <td className="num">{fmtEur(p.sale_price)}</td>
                    <td className="small-text">{(p.components || []).map((c) => `${c.name} ${fmtQty(c.qty, c.unit)}`).join(', ') || <span className="muted">—</span>}</td>
                    <td className="row-actions">
                      <button className="btn small" onClick={() => setEditing(p)}>Editar</button>
                      <button className="btn small danger" onClick={() => remove(p)}>Apagar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="modal-foot">
            <button className="btn" onClick={onClose}>Fechar</button>
            <button className="btn primary" onClick={() => setEditing({ name: '', sale_price: '', components: [] })}>+ Novo artigo</button>
          </div>
        </>
      )}
      {editing && <MadeForm item={editing} onCancel={() => setEditing(null)} onSaved={(t) => { setEditing(null); setMsg(t); list.reload(); }} />}
    </Modal>
  );
}

function MadeForm({ item, onCancel, onSaved }) {
  const products = useLoad(() => get('/products'));
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(item.sale_price == null ? '' : String(item.sale_price).replace('.', ','));
  const [rows, setRows] = useState(item.components?.length ? item.components.map((c) => ({ product_id: String(c.product_id), qty: String(c.qty).replace('.', ',') })) : [{ product_id: '', qty: '' }]);
  const [error, setError] = useState('');
  const num = (v) => Number(String(v).trim().replace(',', '.'));
  const unitOf = (id) => (products.data || []).find((p) => String(p.id) === String(id))?.unit || '';

  async function submit(e) {
    e.preventDefault();
    setError('');
    const comps = rows.filter((r) => r.product_id);
    if (comps.some((r) => !(num(r.qty) > 0))) { setError('Escreva a quantidade de cada ingrediente.'); return; }
    const body = {
      name, category: 'Feitos no café', unit: 'un', track_mode: 'sem_stock', for_sale: true,
      sale_price: price === '' ? null : num(price), components: comps.map((r) => ({ product_id: Number(r.product_id), qty: num(r.qty) })),
    };
    try {
      if (item.id) await put(`/products/${item.id}`, body); else await post('/products', body);
      onSaved(item.id ? `${name}: guardado.` : `${name}: criado.`);
    } catch (err) { setError(err.message); }
  }

  return (
    <form onSubmit={submit}>
      <Alert>{error}</Alert>
      <div className="row2">
        <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} /></Field>
        <Field label="Preço de venda (€)"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex.: 3,00" /></Field>
      </div>
      <h3>Ingredientes de uma unidade</h3>
      {rows.map((r, i) => (
        <div key={i} className="entry">
          <select value={r.product_id} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, product_id: e.target.value } : x)))} aria-label="Ingrediente">
            <option value="">— escolher —</option>
            {(products.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input className="qty" inputMode="decimal" value={r.qty} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} placeholder="0,07" aria-label="Quantidade" />
          <span className="muted">{unitOf(r.product_id)}</span>
          <button type="button" className="icon" aria-label="Remover" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <button type="button" className="btn small" onClick={() => setRows([...rows, { product_id: '', qty: '' }])}>+ Ingrediente</button>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onCancel}>Voltar</button>
        <button className="btn primary">Guardar</button>
      </div>
    </form>
  );
}

// Pratos vendidos no dia. Com isto sabe-se o lucro por prato e quantos pratos se fazem por semana.
// Cada linha tem o seu "Guardar" (cinzento sem alterações, laranja quando se escreve ou muda um valor), como nos Produtos.
function DishSales() {
  const [date, setDate] = useState(todayLocal());
  const data = useLoad(() => get(`/dish-sales?date=${date}`), [date]);
  const [edits, setEdits] = useState({}); // recipe_id -> valor escrito
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');
  const [search, setSearch] = useState('');
  useEffect(() => { setEdits({}); setMsg(''); }, [date]);

  const [all, setAll] = useState(false); // por omissão só os pratos do plano desse dia
  useEffect(() => { setAll(false); }, [date]);
  const rows = data.data ? [...data.data.rows].sort((a, b) => a.name.localeCompare(b.name, 'pt')) : [];
  const saved = (r) => (r.qty_sold == null ? '' : String(r.qty_sold));
  const valueOf = (r) => edits[r.recipe_id] ?? saved(r);
  const dirty = (r) => edits[r.recipe_id] !== undefined && edits[r.recipe_id] !== saved(r) && edits[r.recipe_id] !== '';
  const q = norm(search);
  // Mostra os do plano do dia e os que já têm vendas registadas; "Mostrar todos" (ou a pesquisa) mostra o resto
  const inDay = (r) => r.planned || r.qty_sold != null;
  const visible = rows.filter((r) => (all || q || inDay(r)) && (!q || norm(r.name).includes(q)));
  const hidden = rows.filter((r) => !inDay(r)).length;
  const GROUPS = [['prato', 'Pratos'], ['sopa', 'Sopas'], ['diario', 'Extras']];

  async function save(r) {
    setBusy(r.recipe_id);
    try {
      await post('/dish-sales/bulk', { sale_date: date, rows: [{ recipe_id: r.recipe_id, qty_sold: Number(valueOf(r)) }] });
      setEdits((e) => { const n = { ...e }; delete n[r.recipe_id]; return n; });
      setKind('success'); setMsg(`${r.name}: guardado.`); data.reload();
    } catch (err) { setKind('error'); setMsg(err.message); } finally { setBusy(null); }
  }

  return (
    <>
      <div className="week-nav">
        <button className="btn small" onClick={() => setDate(addDays(date, -1))}>← Dia anterior</button>
        <input type="date" value={date} max={todayLocal()} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Data" />
        <button className="btn small" disabled={date >= todayLocal()} onClick={() => setDate(addDays(date, 1))}>Dia seguinte →</button>
      </div>
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={data} />
      {data.data && (
        <>
          {rows.length > 0 && (
            <Toolbar actions={hidden > 0 && !q && (
              <button className="btn" onClick={() => setAll(!all)}>{all ? 'Só os do plano do dia' : `Mostrar todos (+${hidden})`}</button>
            )}>
              <input type="search" className="search" placeholder="Pesquisar prato…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Pesquisar prato" />
            </Toolbar>
          )}
          {rows.length > 0 && visible.length === 0 && <p className="card muted">Nenhum prato no plano deste dia. Use "Mostrar todos" para registar outro.</p>}
          {rows.length === 0 ? <p className="card">Ainda não há receitas. Crie-as em "Planeamento e Receitas".</p> : (
            <div className="table-wrap">
              <table className="sales-table">
                <thead><tr><th>Prato</th><th>Vendidos</th><th /></tr></thead>
                <tbody>
                  {GROUPS.map(([k, title]) => {
                    // os do plano primeiro; com "Mostrar todos", os outros a seguir
                    const list = visible.filter((r) => (r.kind || 'prato') === k).sort((a, b) => Number(inDay(b)) - Number(inDay(a)));
                    if (!list.length) return null;
                    return (
                      <Fragment key={k}>
                        <tr className="group-row"><th colSpan="3" scope="colgroup">{title}</th></tr>
                        {list.map((r) => (
                          <tr key={r.recipe_id}>
                            <td data-label="Prato"><strong>{r.name}</strong></td>
                            <td data-label="Vendidos">
                              <input className="qty" type="number" min="0" inputMode="numeric" value={valueOf(r)} onChange={(e) => setEdits({ ...edits, [r.recipe_id]: e.target.value })}
                                onKeyDown={(e) => { if (e.key === 'Enter' && dirty(r)) save(r); }} aria-label={`Vendidos de ${r.name}`} />
                            </td>
                            <td className="row-actions">
                              <button type="button" className={`btn small row-save ${dirty(r) ? 'dirty' : ''}`} disabled={!dirty(r) || busy === r.recipe_id} onClick={() => save(r)}>Guardar</button>
                            </td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

export default function Sales() {
  const [tab, setTab] = useState('produtos');
  return (
    <>
      <PageHead title="Vendas" />
      <div className="tabs" role="tablist">
        {[['produtos', 'Produtos'], ['pratos', 'Pratos']].map(([k, t]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>
      {tab === 'produtos' ? <ProductSales /> : <DishSales />}
    </>
  );
}
