import { useEffect, useState } from 'react';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Link } from 'react-router-dom';
import { Alert, DEFAULT_SEASONS, Field, InfoTip, Loading, Modal, PageHead, RowMenu, SelectOther, Toolbar, fmtDate, useLoad, Notice, askConfirm } from '../ui.jsx';

// Épocas festivas: registo (comprado / vendido / sobras) e comparação entre anos.
// O gerente vê também a quantidade sugerida para o próximo ano.
export default function Seasonal() {
  const { can } = useAuth();
  const seasons = useLoad(() => get('/seasonal/seasons'));
  const [season, setSeason] = useState('');
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('success');
  const [editing, setEditing] = useState(null);
  const [product, setProduct] = useState(null); // produto festivo novo ({}) ou a editar
  const [showRecords, setShowRecords] = useState(false);

  useEffect(() => { if (!season && seasons.data?.length) setSeason(seasons.data[0]); }, [seasons.data, season]);

  const records = useLoad(() => (season ? get(`/seasonal?season=${encodeURIComponent(season)}`) : Promise.resolve([])), [season]);
  const overview = useLoad(() => (season && can('seasonal:suggest') ? get(`/seasonal/overview?season=${encodeURIComponent(season)}`) : Promise.resolve(null)), [season]);

  const refresh = () => { seasons.reload(); records.reload(); overview.reload(); };
  const say = (k, t) => { setKind(k); setMsg(t); };

  async function remove(r) {
    if (!await askConfirm(`Apagar o registo de ${r.product_name} (${r.year})?`, { yes: 'Apagar', danger: true, title: 'Apagar registo' })) return;
    try { await del(`/seasonal/${r.id}`); say('success', 'Registo apagado.'); refresh(); } catch (e) { say('error', e.message); }
  }

  const o = overview.data;
  return (
    <>
      <PageHead title="Épocas festivas" />
      <Toolbar actions={(
        <>
          {can('seasonal:write') && <button className="btn" onClick={() => setProduct({})}>+ Novo produto</button>}
          <button className="btn primary" onClick={() => setEditing({ season, year: new Date().getFullYear() })}>+ Novo registo</button>
        </>
      )}>
        {seasons.data?.length > 0 && (
          <select value={season} onChange={(e) => setSeason(e.target.value)} aria-label="Época">
            {[...new Set([...seasons.data, 'Natal', 'Ano Novo', 'Páscoa'])].map((x) => <option key={x}>{x}</option>)}
          </select>
        )}
      </Toolbar>
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={seasons} />

      {o && o.products.length > 0 && <Suggestions o={o} onEdit={(p) => setProduct(p)} onDone={(t) => { say('success', t); overview.reload(); }} onError={(t) => say('error', t)} />}
      {o && o.products.length === 0 && season && <p className="card muted">Ainda não há registos de {season}. Crie o primeiro com "+ Novo registo".</p>}

      <details className="card collapsible" open={showRecords} onToggle={(e) => setShowRecords(e.currentTarget.open)}>
        <summary><h2>Registos</h2> <span className="muted">{records.data?.length ?? 0} de {season}</span></summary>
        <Loading state={records} />
        {records.data && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Ano</th><th>Produto</th><th className="num">Comprado</th><th className="num">Vendido</th><th className="num">Sobras</th><th /></tr></thead>
              <tbody>
                {records.data.length === 0 && <tr><td colSpan="6" className="muted">Ainda não há registos. Crie o primeiro com "+ Novo registo".</td></tr>}
                {records.data.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Ano">{r.year}</td><td data-label="Produto">{r.product_name}</td>
                    <td data-label="Comprado" className="num">{r.bought}</td><td data-label="Vendido" className="num">{r.sold}</td><td data-label="Sobras" className="num">{r.leftover}</td>
                    <td className="row-actions">
                      <button className="btn small" onClick={() => setEditing(r)}>Editar</button>
                      {can('seasonal:delete') && <button className="btn small danger" onClick={() => remove(r)}>Apagar</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>

      {product && <ProductForm season={season} product={product} onClose={() => setProduct(null)} onSaved={(t) => { setProduct(null); say('success', t); refresh(); }} />}
      {editing && <SeasonalForm record={editing} seasons={seasons.data || []} onClose={() => setEditing(null)} onSaved={(t, x) => { setEditing(null); say('success', t); if (x) setSeason(x); refresh(); }} />}
    </>
  );
}

// Um cartão por produto: quanto encomendar (editável), comparação com o ano passado e o histórico numa linha.
// Marcar os cartões e "Criar encomendas" cria encomendas pendentes ao fornecedor de cada produto.
// Os produtos já encomendados para esta época ficam a cinzento (para não se encomendar duas vezes).
function Suggestions({ o, onEdit, onDone, onError }) {
  const [qty, setQty] = useState({});
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setQty(Object.fromEntries(o.products.map((p) => [p.product_name, p.suggestion.suggested ?? ''])));
    setPick(Object.fromEntries(o.products.filter((p) => p.suggestion.suggested > 0 && !p.ordered_at).map((p) => [p.product_name, true])));
  }, [o]);
  const chosen = o.products.filter((p) => !p.ordered_at && pick[p.product_name] && Number(qty[p.product_name]) > 0);

  async function create() {
    if (!chosen.length) return;
    setBusy(true);
    try {
      const note = `${o.season} ${o.target_year}`;
      const items = chosen.map((p) => (p.product_id
        ? { product_id: p.product_id, qty: Number(qty[p.product_name]), supplier_id: p.supplier_id || undefined, note }
        : { item_name: p.product_name, unit: 'un', qty: Number(qty[p.product_name]), note }));
      const r = await post('/orders', { items });
      setPick({});
      onDone(<>{r.ids.length} encomenda(s) criada(s): estão em "Por encomendar". <Link to="/encomendas" className="go-inline">Ir para encomendas ›</Link></>);
    } catch (e) { onError(e.message); } finally { setBusy(false); }
  }

  return (
    <section className="seasonal">
      <div className="card-head">
        <h2>{o.season}</h2>
        <button className="btn primary" disabled={!chosen.length || busy} onClick={create}>Criar encomendas ({chosen.length})</button>
      </div>
      <div className="season-cards">
        {o.products.map((p) => {
          const sg = p.suggestion;
          const hist = [...p.history].sort((a, b) => b.year - a.year);
          const done = !!p.ordered_at;
          return (
            <article key={p.product_name} className={`card season-card ${pick[p.product_name] && !done ? 'on' : ''} ${done ? 'done' : ''}`}>
              <div className="season-top">
                <label className="check"><input type="checkbox" disabled={done} checked={!done && !!pick[p.product_name]} onChange={(e) => setPick({ ...pick, [p.product_name]: e.target.checked })} aria-label={`Encomendar ${p.product_name}`} /></label>
                <strong className="season-name">{p.product_name}</strong>
                {sg.explanation && <InfoTip text={sg.explanation} label={`Porquê ${sg.suggested ?? ''}`} />}
                {p.product_id && <RowMenu label={`Mais ações de ${p.product_name}`} items={[{ label: 'Editar', onClick: () => onEdit({ id: p.product_id, name: p.product_name, supplier_id: p.supplier_id }) }]} />}
              </div>
              <div className="muted small-text">{p.supplier_name || 'Sem fornecedor'}</div>
              {done ? <p className="small-text"><strong>Encomendado a {fmtDate(p.ordered_at)}</strong></p> : (
                <div className="season-qty">
                  encomendar <input className="qty" type="number" min="0" value={qty[p.product_name] ?? ''} onChange={(e) => setQty({ ...qty, [p.product_name]: e.target.value })} aria-label={`Quantidade de ${p.product_name}`} />
                  {sg.suggested !== null && sg.change_vs_last !== 0 && <span className="muted"> ({sg.change_vs_last > 0 ? '+' : ''}{sg.change_vs_last} que em {sg.last_year})</span>}
                  {sg.suggested !== null && sg.change_vs_last === 0 && sg.last_year && <span className="muted"> (igual a {sg.last_year})</span>}
                </div>
              )}
              <div className="season-hist small-text">
                {hist.length === 0 && <span className="muted">Ainda sem histórico.</span>}
                {hist.map((h, k) => (
                  <span key={h.year}>{k > 0 && ' · '}<strong>{h.year}</strong>: vendeu {h.sold} de {h.bought} · {h.leftover === 0 ? <span className="text-red">esgotou</span> : `sobrou ${h.leftover}`}</span>
                ))}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

// Produto festivo novo (ou editar): nome e fornecedor. Fica também no stock (a 0), para se poder encomendar.
function ProductForm({ season, product, onClose, onSaved }) {
  const suppliers = useLoad(() => get('/suppliers'));
  const isNew = !product.id;
  const [name, setName] = useState(product.name || '');
  const [supplierId, setSupplierId] = useState(product.supplier_id ? String(product.supplier_id) : '');
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      if (isNew) await post('/seasonal/products', { season, name, supplier_id: Number(supplierId) });
      else await put(`/seasonal/products/${product.id}`, { name, supplier_id: Number(supplierId) });
      onSaved(isNew ? `${name}: acrescentado a ${season} e ao stock.` : `${name}: guardado.`);
    } catch (err) { setError(err.message); }
  }
  return (
    <Modal title={isNew ? `Novo produto — ${season}` : `Editar ${product.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoFocus placeholder="Ex.: Bolo-rei escangalhado" /></Field>
        <Field label="Fornecedor">
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
            <option value="" disabled>Escolher…</option>
            {(suppliers.data || []).filter((x) => x.kind !== 'compra').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        {isNew && <p className="muted small-text">Fica também no Stock (categoria "Épocas festivas"), com 0, para entrar quando a encomenda chegar.</p>}
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function SeasonalForm({ record, seasons, onClose, onSaved }) {
  const known = useLoad(() => get('/seasonal/products'));
  const isNew = !record.id;
  const [f, setF] = useState({
    season: record.season || '', year: record.year ?? new Date().getFullYear(), product_name: record.product_name || '',
    bought: record.bought ?? '', sold: record.sold ?? '',
  });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // As sobras são sempre comprado - vendido
  const leftover = f.bought !== '' && f.sold !== '' ? Number(f.bought) - Number(f.sold) : null;

  async function submit(e) {
    e.preventDefault();
    setError('');
    const body = { ...f, year: Number(f.year), bought: Number(f.bought), sold: Number(f.sold) };
    try {
      if (isNew) await post('/seasonal', body); else await put(`/seasonal/${record.id}`, body);
      onSaved('Registo guardado.', f.season);
    } catch (err) { setError(err.message); }
  }

  return (
    <Modal title={isNew ? 'Novo registo sazonal' : 'Editar registo'} onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <div className="row2">
          <Field label="Época"><SelectOther value={f.season} onChange={(v) => setF((x) => ({ ...x, season: v }))} options={[...DEFAULT_SEASONS, ...seasons]} otherLabel="Outra…" placeholder="Nova época" required /></Field>
          <Field label="Ano"><input type="number" min="2000" max={new Date().getFullYear()} value={f.year} onChange={set('year')} required /></Field>
        </div>
        <Field label="Produto"><SelectOther value={f.product_name} onChange={(v) => setF((x) => ({ ...x, product_name: v }))} options={known.data || []} placeholder="Novo produto (ex.: Bolo-rei)" required /></Field>
        <div className="row3">
          <Field label="Comprado"><input type="number" min="0" value={f.bought} onChange={set('bought')} required /></Field>
          <Field label="Vendido"><input type="number" min="0" value={f.sold} onChange={set('sold')} required /></Field>
          <Field label="Sobras (calculado)"><input value={leftover == null ? '' : leftover} readOnly tabIndex={-1} className={leftover < 0 ? 'invalid' : ''} /></Field>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}
