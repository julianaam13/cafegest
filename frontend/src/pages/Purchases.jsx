import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { del, get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Field, InfoTip, Loading, Modal, PageHead, RowMenu, Toolbar, downloadBlob, useLoad, Notice, askConfirm } from '../ui.jsx';
import { buildShoppingPdf, shoppingText } from '../lib/shoppingPdf.js';
import { fmtQty } from '../lib/units.js';
import { ProductSearch, dayShort } from '../lib/recipeTools.jsx';
import { whyText } from '../lib/orderWhy.js';
import Orders from './Orders.jsx';

// Compras e Encomendas: dois separadores.
//  - Compras: lista do supermercado (vai para a checklist). O gerente pode pedir uma compra.
//  - Encomendas: só fornecedores de encomenda (o gestor de stock não vê este separador).
export default function Purchases({ tab }) {
  const { can } = useAuth();
  const nav = useNavigate();
  const manager = can('orders:read');
  const current = manager ? tab : 'compras';
  const [creating, setCreating] = useState(false);
  const [asking, setAsking] = useState(null); // null | {} | { product, qty } (pedido novo ou a mudar)
  const [tools, setTools] = useState(null); // { pdf, copy, range } da lista de compras
  const [search, setSearch] = useState('');
  useEffect(() => { setSearch(''); }, [current]);
  const searchBox = (
    <input type="search" className="search-wide" placeholder={current === 'compras' ? 'Pesquisar produto…' : 'Pesquisar produto ou fornecedor…'}
      value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Pesquisar" />
  );

  return (
    <>
      <PageHead title="Compras e Encomendas" />
      {manager && (
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={current === 'compras'} className={current === 'compras' ? 'active' : ''} onClick={() => nav('/lista-compras')}>Compras</button>
          <button role="tab" aria-selected={current === 'encomendas'} className={current === 'encomendas' ? 'active' : ''} onClick={() => nav('/encomendas')}>Encomendas</button>
        </div>
      )}
      {current === 'compras' && (
        <>
          <Toolbar className="mid" actions={(
            <>
              {searchBox}
              {tools?.pdf && <button className="btn" onClick={tools.pdf}>Descarregar PDF</button>}
              {tools?.copy && <button className="btn" onClick={tools.copy}>Copiar como texto</button>}
              {can('orders:create') && <button className="btn primary" onClick={() => setAsking({})}>+ Pedir compra</button>}
            </>
          )}>
            <span className="toolbar-title">{tools?.range || 'Lista de compras'}</span>
            {tools?.missing > 0 && <span className="warn-text">! {tools.missing} sem quantidade</span>}
          </Toolbar>
          <Shopping asking={asking} setAsking={setAsking} setTools={setTools} search={search} />
        </>
      )}
      {current === 'encomendas' && (
        <>
          <Toolbar className="mid" actions={<>{searchBox}{can('orders:create') && <button className="btn primary" onClick={() => setCreating(true)}>+ Nova encomenda</button>}</>}>
            <span className="toolbar-title">Encomendas aos fornecedores</span>
          </Toolbar>
          <Orders creating={creating} setCreating={setCreating} search={search} />
        </>
      )}
    </>
  );
}

const REASONS = { plano: 'Para o plano', pedido: 'Pedido do gerente' };
const LEVEL_LABEL = { pouco: 'Pouco', acabou: 'Acabou' };

// Lista de compras do supermercado: o que o plano ainda gasta de hoje até ao fim da semana - stock, os produtos por
// nível em "pouco"/"acabou" (o gerente diz quanto) e os pedidos do gerente (uma só linha por produto).
function Shopping({ asking, setAsking, setTools, search = '' }) {
  const { can } = useAuth();
  const manager = can('orders:create');
  const list = useLoad(() => get('/shopping-list'));
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('success');
  const [levelQty, setLevelQty] = useState({});
  const [levelOpen, setLevelOpen] = useState(null); // produto por nível com a quantidade aberta (botão +)
  const d = list.data;
  const q = search.trim().toLowerCase();
  const lines = d ? [...d.items, ...d.restock.map((i) => ({ ...i, restock: true }))]
    .sort((a, b) => a.name.localeCompare(b.name, 'pt')) : [];
  const range = d ? (d.start === d.end ? `Para ${dayShort(d.start)}` : `De ${dayShort(d.start)} a ${dayShort(d.end)}`) : '';

  const title = `Lista de compras — ${range.toLowerCase()}`;
  const groups = () => [{ supplier: 'Supermercado', lines: lines.map((l) => ({ name: l.name, qty: l.to_buy == null ? 'quantidade por definir' : fmtQty(l.to_buy, l.unit), unit: '' })) }];
  async function pdf() {
    try { downloadBlob(`lista-compras-${d.start}.pdf`, await buildShoppingPdf({ title, groups: groups() })); } catch (e) { setKind('error'); setMsg(e.message || 'Não foi possível gerar o PDF.'); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(shoppingText({ title, groups: groups() })); setKind('success'); setMsg('Lista copiada. Cole-a no WhatsApp.'); } catch { setKind('error'); setMsg('Não foi possível copiar. Use o PDF.'); }
  }
  // "Descarregar PDF" e "Copiar como texto" ficam na barra de cima, ao nível dos filtros
  // produtos por nível sem quantidade: o gerente vê um aviso a laranja (no título e na linha)
  const missing = manager ? lines.filter((l) => l.to_buy == null).length : 0;
  useEffect(() => { setTools(d ? { range, missing, ...(lines.length ? { pdf, copy } : {}) } : null); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cancelRequest(l) {
    if (!await askConfirm(`Tirar o pedido de ${l.name} da lista?`, { yes: 'Tirar pedido', no: 'Voltar', danger: true, title: 'Tirar pedido' })) return;
    try { await del(`/shopping-requests/${l.request.id}`); list.reload(); } catch (e) { setKind('error'); setMsg(e.message); }
  }
  // Produto por nível: o gerente diz quanto comprar (fica um pedido com essa quantidade)
  async function setLevel(l) {
    const n = Number(String(levelQty[l.product_id] || '').replace(',', '.'));
    if (!(n > 0)) { setKind('error'); setMsg('Escreva a quantidade a comprar.'); return; }
    try {
      await post('/shopping-requests', { product_id: l.product_id, qty: n, note: l.request?.note || null });
      setKind('success'); setMsg(`${l.name}: comprar ${fmtQty(n, l.unit)}.`); setLevelOpen(null); list.reload();
    } catch (e) { setKind('error'); setMsg(e.message); }
  }

  return (
    <>
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={list} />
      {d && (
        <>
          {!d.has_plan && <Alert kind="info">Ainda não há plano para estes dias. A lista mostra só os produtos que acabaram e os pedidos.</Alert>}
          {lines.length === 0 ? <p className="card">Nada para comprar.</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Produto</th><th className="num">Em stock</th><th className="num">Plano precisa</th><th className="num">A comprar</th><th>Motivo</th></tr></thead>
                <tbody>
                  {lines.filter((l) => !q || l.name.toLowerCase().includes(q)).map((l) => (
                    <tr key={l.product_id}>
                      <td data-label="Produto">
                        <span className="name-with-menu">
                          <strong>{l.name}</strong>
                          {l.request && manager && (
                            <RowMenu label={`Pedido de ${l.name}`} items={[
                              { label: 'Editar pedido', onClick: () => setAsking({ product: { id: l.product_id, name: l.name, unit: l.unit }, qty: l.request.qty, note: l.request.note }) },
                              { label: 'Tirar pedido', danger: true, onClick: () => cancelRequest(l) },
                            ]} />
                          )}
                        </span>
                        {l.request && <div className="request-note small-text">Pedido pelo gerente{l.request.note ? `: ${l.request.note}` : ''}</div>}
                      </td>
                      <td data-label="Em stock" className="num">{l.restock ? (LEVEL_LABEL[l.level] || '—') : fmtQty(l.stock, l.unit)}</td>
                      <td data-label="Plano precisa" className="num">{l.required ? <>{fmtQty(l.required, l.unit)} <InfoTip text={whyText({ ...l, source: 'plano' })} /></> : '—'}</td>
                      <td data-label="A comprar" className="num">
                        {l.to_buy != null ? <strong>{fmtQty(l.to_buy, l.unit)}</strong>
                          : manager ? (levelOpen === l.product_id ? (
                            <form className="buy-cell" onSubmit={(e) => { e.preventDefault(); setLevel(l); }}>
                              <input className="qty" inputMode="decimal" placeholder="quanto?" value={levelQty[l.product_id] ?? ''} aria-label={`Quanto comprar de ${l.name}`} autoFocus
                                onChange={(e) => setLevelQty({ ...levelQty, [l.product_id]: e.target.value })} />
                              <span className="buy-unit">{l.unit}</span>
                              <button className="icon-btn ok" aria-label="Confirmar">✓</button>
                              <button type="button" className="icon-btn" aria-label="Cancelar" onClick={() => setLevelOpen(null)}>✕</button>
                            </form>
                          ) : (
                            <span className="missing-qty">
                              <span className="warn-text">! falta a quantidade</span>
                              <button className="icon-btn add warn" aria-label={`Definir quanto comprar de ${l.name}`} title="Definir a quantidade" onClick={() => setLevelOpen(l.product_id)}>+</button>
                            </span>
                          )) : <span className="muted">Por definir pelo gerente</span>}
                      </td>
                      <td data-label="Motivo">
                        {l.request ? 'Pedido do gerente' : l.restock ? 'Repor' : (REASONS[l.reason] || REASONS.plano)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small-text">Estas compras aparecem na <Link to="/compras" className="go-inline">Checklist de compras ›</Link></p>
        </>
      )}
      {asking && <RequestForm initial={asking} onClose={() => setAsking(null)} onDone={(t) => { setAsking(null); setKind('success'); setMsg(t); list.reload(); }} />}
    </>
  );
}

// Pedido do gerente: qualquer produto do stock (um de encomenda que acabou a meio da semana vai-se buscar ao
// supermercado), com quantidade e nota opcionais
function RequestForm({ initial = {}, onClose, onDone }) {
  const products = useLoad(() => get('/products'));
  const [prod, setProd] = useState(initial.product || null);
  const [qty, setQty] = useState(initial.qty == null ? '' : String(initial.qty).replace('.', ','));
  const [note, setNote] = useState(initial.note || '');
  const [error, setError] = useState('');
  const choices = products.data || [];
  async function submit(e) {
    e.preventDefault();
    if (!prod) { setError('Escolha o produto.'); return; }
    const n = qty.trim() === '' ? null : Number(qty.trim().replace(',', '.'));
    if (n !== null && !(n > 0)) { setError('A quantidade tem de ser um número maior que 0.'); return; }
    try {
      const r = await post('/shopping-requests', { product_id: prod.id, qty: n, note: note.trim() || null });
      onDone(r.updated ? `${prod.name}: pedido atualizado.` : `${prod.name}: acrescentado à lista de compras.`);
    } catch (err) { setError(err.message); }
  }
  return (
    <Modal title={initial.product ? `Pedido: ${initial.product.name}` : 'Pedir compra'} onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <p className="muted small-text">Aparece na lista e na checklist com a nota "Pedido pelo gerente", mesmo que haja stock. Se o produto já estiver na lista, o pedido fica no lugar dela.</p>
        <Field label="Produto" hint={prod?.supplier_kind === 'encomenda' ? 'É de encomenda: com o pedido, vai-se buscar ao supermercado.' : null}>
          {initial.product ? <input value={prod.name} disabled /> : <ProductSearch products={choices} value={prod?.id} label="Produto" onPick={(p) => setProd(p)} onCreate={null} />}
        </Field>
        <div className="row2">
          <Field label={`Quantidade${prod ? ` (${prod.unit})` : ''} — opcional`}><input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="ex.: 2" /></Field>
          <Field label="Nota (opcional)" hint={`${note.length}/40`}><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={40} placeholder="ex.: acabou o de cima" /></Field>
        </div>
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Pedir</button></div>
      </form>
    </Modal>
  );
}

