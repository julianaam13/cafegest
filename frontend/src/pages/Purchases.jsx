import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { del, get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Field, Loading, Modal, PageHead, addDays, downloadBlob, fmtDate, mondayOf, todayLocal, useLoad, Notice } from '../ui.jsx';
import { buildShoppingPdf, shoppingText } from '../lib/shoppingPdf.js';
import { fmtQty } from '../lib/units.js';
import { ProductSearch } from '../lib/recipeTools.jsx';
import Orders from './Orders.jsx';

// Compras e Encomendas: dois separadores.
//  - Compras: lista do supermercado (vai para a checklist). O gerente pode pedir uma compra.
//  - Encomendas: só fornecedores de encomenda (o gestor de stock não vê este separador).
export default function Purchases({ tab }) {
  const { can } = useAuth();
  const nav = useNavigate();
  const manager = can('orders:read');
  const current = manager ? tab : 'compras';
  const [week, setWeek] = useState(mondayOf(todayLocal()));
  const [creating, setCreating] = useState(false);
  const [asking, setAsking] = useState(false);
  const [tools, setTools] = useState(null); // { pdf, copy } da lista de compras

  return (
    <>
      <PageHead title="Compras e Encomendas">
        {current === 'compras' && tools && (
          <>
            <button className="btn" onClick={tools.pdf}>Descarregar PDF</button>
            <button className="btn" onClick={tools.copy}>Copiar como texto</button>
          </>
        )}
        {current === 'compras' && can('orders:create') && <button className="btn primary" onClick={() => setAsking(true)}>+ Pedir compra</button>}
        {current === 'encomendas' && can('orders:create') && <button className="btn primary" onClick={() => setCreating(true)}>+ Nova encomenda</button>}
      </PageHead>
      {manager && (
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={current === 'compras'} className={current === 'compras' ? 'active' : ''} onClick={() => nav('/lista-compras')}>Compras</button>
          <button role="tab" aria-selected={current === 'encomendas'} className={current === 'encomendas' ? 'active' : ''} onClick={() => nav('/encomendas')}>Encomendas</button>
        </div>
      )}
      {current === 'compras' && (
        <>
          <div className="week-nav">
            <button className="btn small" onClick={() => setWeek(addDays(week, -7))}>← Semana anterior</button>
            <strong>Semana de {fmtDate(week)} a {fmtDate(addDays(week, 6))}</strong>
            <button className="btn small" onClick={() => setWeek(addDays(week, 7))}>Semana seguinte →</button>
          </div>
          <Shopping week={week} asking={asking} setAsking={setAsking} setTools={setTools} />
        </>
      )}
      {current === 'encomendas' && <Orders creating={creating} setCreating={setCreating} />}
    </>
  );
}

const REASONS = {
  falta_plano: ['red', 'Não chega para o plano'],
  abaixo_minimo_apos_plano: ['orange', 'Fica abaixo do mínimo'],
  stock_baixo: ['orange', 'Abaixo do mínimo'],
  pedido: ['blue', 'Pedido do gerente'],
};
const LEVEL_LABEL = { pouco: 'Pouco', acabou: 'Acabou' };

// Lista de compras do supermercado: o que o plano da semana precisa + mínimo - stock, os produtos por nível em
// "pouco"/"acabou" (sem quantidade: quem compra escreve) e os pedidos do gerente (uma só linha por produto).
function Shopping({ week, asking, setAsking, setTools }) {
  const { can } = useAuth();
  const list = useLoad(() => get(`/shopping-list?week=${week}`), [week]);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('success');
  const d = list.data;
  const lines = d ? [...d.items, ...d.restock.map((i) => ({ ...i, restock: true }))].filter((l) => l.supplier_kind !== 'encomenda')
    .sort((a, b) => a.name.localeCompare(b.name, 'pt')) : [];

  const title = `Lista de compras — semana de ${fmtDate(week)}`;
  const groups = () => [{ supplier: 'Supermercado', lines: lines.map((l) => ({ name: l.name, qty: l.to_buy == null ? '' : fmtQty(l.to_buy, l.unit), unit: '' })) }];
  async function pdf() {
    try { downloadBlob(`lista-compras-${week}.pdf`, await buildShoppingPdf({ title, groups: groups() })); } catch (e) { setKind('error'); setMsg(e.message || 'Não foi possível gerar o PDF.'); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(shoppingText({ title, groups: groups() })); setKind('success'); setMsg('Lista copiada. Cole-a no WhatsApp.'); } catch { setKind('error'); setMsg('Não foi possível copiar. Use o PDF.'); }
  }
  // "Descarregar PDF" e "Copiar como texto" ficam no topo da página, ao lado do título
  useEffect(() => { setTools(d && lines.length ? { pdf, copy } : null); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cancelRequest(l) {
    if (!window.confirm(`Tirar o pedido de ${l.name} da lista?`)) return;
    try { await del(`/shopping-requests/${l.request.id}`); list.reload(); } catch (e) { setKind('error'); setMsg(e.message); }
  }

  return (
    <>
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={list} />
      {d && (
        <>
          {!d.has_plan && <Alert kind="info">Esta semana ainda não tem plano. A lista mostra só os produtos abaixo do mínimo e os pedidos.</Alert>}
          {lines.length === 0 ? <p className="card">Nada para comprar.</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Produto</th><th className="num">Em stock</th><th className="num">Plano precisa</th><th className="num">A comprar</th><th>Motivo</th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.product_id}>
                      <td data-label="Produto">
                        <strong>{l.name}</strong>
                        {l.request && (
                          <div className="request-note small-text">
                            Pedido pelo gerente{l.request.note ? `: ${l.request.note}` : ''}
                            {can('orders:create') && <button className="link small-text" onClick={() => cancelRequest(l)}>tirar</button>}
                          </div>
                        )}
                      </td>
                      <td data-label="Em stock" className="num">{l.restock ? <Badge kind="red">{LEVEL_LABEL[l.level] || '—'}</Badge> : fmtQty(l.stock, l.unit)}</td>
                      <td data-label="Plano precisa" className="num">{l.required ? fmtQty(l.required, l.unit) : '—'}</td>
                      <td data-label="A comprar" className="num">{l.to_buy == null ? <span className="muted">quem compra decide</span> : <strong>{fmtQty(l.to_buy, l.unit)}</strong>}</td>
                      <td data-label="Motivo">
                        {l.request ? <Badge kind="blue">Pedido do gerente</Badge> : l.restock ? <Badge kind="orange">Repor</Badge> : <Badge kind={(REASONS[l.reason] || REASONS.stock_baixo)[0]}>{(REASONS[l.reason] || REASONS.stock_baixo)[1]}</Badge>}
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
      {asking && <RequestForm onClose={() => setAsking(false)} onDone={(t) => { setAsking(false); setKind('success'); setMsg(t); list.reload(); }} />}
    </>
  );
}

// Pedido do gerente: um produto do supermercado, com quantidade e nota opcionais
function RequestForm({ onClose, onDone }) {
  const products = useLoad(() => get('/products'));
  const [prod, setProd] = useState(null);
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const choices = (products.data || []).filter((p) => (p.supplier_kind || 'compra') === 'compra' && p.track_mode !== 'sem_stock');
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
    <Modal title="Pedir compra" onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <p className="muted small-text">Aparece na lista e na checklist com a nota "Pedido pelo gerente", mesmo que haja stock. Se o produto já estiver na lista, o pedido fica no lugar dela.</p>
        <Field label="Produto (do supermercado)">
          <ProductSearch products={choices} value={prod?.id} label="Produto" onPick={(p) => setProd(p)} onCreate={null} />
        </Field>
        <div className="row2">
          <Field label={`Quantidade${prod ? ` (${prod.unit})` : ''} — opcional`}><input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="ex.: 2" /></Field>
          <Field label="Nota (opcional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="ex.: acabou o de cima" /></Field>
        </div>
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Pedir</button></div>
      </form>
    </Modal>
  );
}

