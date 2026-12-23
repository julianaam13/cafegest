import { Fragment, useEffect, useState } from 'react';
import { get, post } from '../api.js';
import { Alert, Badge, Loading, PageHead, addDays, fmtNum, todayLocal, useLoad, Notice } from '../ui.jsx';

// Registo diário de vendidos e sobras dos produtos de venda direta (pastelaria, etc.)
function ProductSales() {
  const [date, setDate] = useState(todayLocal());
  const data = useLoad(() => get(`/sales?date=${date}`), [date]);
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');

  useEffect(() => {
    if (data.data) setRows([...data.data.rows].sort((a, b) => (a.category || 'Outros').localeCompare(b.category || 'Outros', 'pt') || a.name.localeCompare(b.name, 'pt')).map((r) => ({
      product_id: r.product_id, name: r.name, category: r.category || 'Outros', qty_sold: r.qty_sold ?? '', qty_leftover: r.qty_leftover ?? '',
      // "Recebido": o guardado; se não houver, o que chegou nesse dia segundo as encomendas
      qty_received: r.qty_received ?? r.arrived_qty ?? '', prev_leftover: r.prev_leftover ?? null, from_order: r.qty_received == null && r.arrived_qty != null,
    })));
  }, [data.data]);

  // Disponível = sobras de ontem + recebido hoje (só se houver pelo menos um dos dois)
  function available(r) {
    const known = r.prev_leftover !== null || r.qty_received !== '';
    if (!known) return <span className="muted">—</span>;
    const total = (r.prev_leftover ?? 0) + Number(r.qty_received || 0);
    const over = (Number(r.qty_sold) || 0) + (Number(r.qty_leftover) || 0) > total;
    return <>{fmtNum(total)} {over && <Badge kind="orange">Falta registar recebido?</Badge>}</>;
  }
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  async function save(e) {
    e.preventDefault();
    const filled = rows.filter((r) => r.qty_sold !== '' || r.qty_leftover !== '' || r.qty_received !== '');
    if (!filled.length) { setKind('error'); setMsg('Preencha pelo menos um produto.'); return; }
    try {
      const r = await post('/sales/bulk', {
        sale_date: date,
        rows: filled.map((x) => ({ product_id: x.product_id, qty_sold: x.qty_sold === '' ? 0 : Number(x.qty_sold), qty_leftover: x.qty_leftover === '' ? 0 : Number(x.qty_leftover), qty_received: x.qty_received === '' ? null : Number(x.qty_received) })),
      });
      setKind('success'); setMsg(`Guardado: ${r.saved} produto(s).`); data.reload();
    } catch (err) { setKind('error'); setMsg(err.message); }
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
        <form onSubmit={save}>
          {rows.length === 0 ? <p className="card">Ainda não há produtos de venda direta. Em "Stock", edite um produto e marque "Aparece em Vendas".</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Produto</th><th>Recebido</th><th>Disponível</th><th>Vendidos</th><th>Sobras</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <Fragment key={r.product_id}>
                    {(i === 0 || rows[i - 1].category !== r.category) && (
                      <tr className="group-row"><th colSpan="5" scope="colgroup">{r.category}</th></tr>
                    )}
                    <tr>
                      <td data-label="Produto"><strong>{r.name}</strong></td>
                      <td data-label="Recebido">
                        <input className="qty" type="number" min="0" inputMode="numeric" value={r.qty_received} onChange={(e) => set(i, 'qty_received', e.target.value)} placeholder="—" />
                        {r.from_order && r.qty_received !== '' && <small className="muted"> da encomenda</small>}
                      </td>
                      <td data-label="Disponível">{available(r)}</td>
                      <td data-label="Vendidos"><input className="qty" type="number" min="0" inputMode="numeric" value={r.qty_sold} onChange={(e) => set(i, 'qty_sold', e.target.value)} /></td>
                      <td data-label="Sobras"><input className="qty" type="number" min="0" inputMode="numeric" value={r.qty_leftover} onChange={(e) => set(i, 'qty_leftover', e.target.value)} /></td>
                    </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > 0 && <div className="actions sticky-actions"><button className="btn primary big">Guardar o dia</button></div>}
        </form>
      )}
    </>
  );
}

// Pratos vendidos no dia. Com isto sabe-se o lucro por prato e quantos pratos se fazem por semana.
function DishSales() {
  const [date, setDate] = useState(todayLocal());
  const data = useLoad(() => get(`/dish-sales?date=${date}`), [date]);
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');

  useEffect(() => {
    if (data.data) setRows([...data.data.rows].sort((a, b) => (a.category || 'Outros').localeCompare(b.category || 'Outros', 'pt') || a.name.localeCompare(b.name, 'pt')).map((r) => ({ recipe_id: r.recipe_id, name: r.name, qty_sold: r.qty_sold ?? '' })));
  }, [data.data]);
  const set = (i, v) => setRows(rows.map((r, j) => (j === i ? { ...r, qty_sold: v } : r)));

  async function save(e) {
    e.preventDefault();
    const filled = rows.filter((r) => r.qty_sold !== '');
    if (!filled.length) { setKind('error'); setMsg('Preencha pelo menos um prato.'); return; }
    try {
      const r = await post('/dish-sales/bulk', { sale_date: date, rows: filled.map((x) => ({ recipe_id: x.recipe_id, qty_sold: Number(x.qty_sold) })) });
      setKind('success'); setMsg(`Guardado: ${r.saved} prato(s).`); data.reload();
    } catch (err) { setKind('error'); setMsg(err.message); }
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
        <form onSubmit={save}>
          {rows.length === 0 ? <p className="card">Ainda não há receitas. Crie-as em "Planeamento e compras".</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Prato</th><th>Vendidos</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.recipe_id}>
                      <td data-label="Prato"><strong>{r.name}</strong></td>
                      <td data-label="Vendidos"><input className="qty" type="number" min="0" inputMode="numeric" value={r.qty_sold} onChange={(e) => set(i, e.target.value)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > 0 && <div className="actions sticky-actions"><button className="btn primary big">Guardar o dia</button></div>}
        </form>
      )}
    </>
  );
}

export default function Sales() {
  const [tab, setTab] = useState('produtos');
  return (
    <>
      <PageHead title="Vendas e sobras" />
      <div className="tabs" role="tablist">
        {[['produtos', 'Produtos'], ['pratos', 'Pratos']].map(([k, t]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>
      {tab === 'produtos' ? <ProductSales /> : <DishSales />}
    </>
  );
}
