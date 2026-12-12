import { useEffect, useState } from 'react';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, DEFAULT_SEASONS, Field, Loading, Modal, PageHead, SelectOther, downloadCsv, useLoad } from '../ui.jsx';

// Épocas festivas: registo (comprado / vendido / sobras) e comparação entre anos.
// O gerente vê também a quantidade sugerida para o próximo ano.
export default function Seasonal() {
  const { can } = useAuth();
  const seasons = useLoad(() => get('/seasonal/seasons'));
  const [season, setSeason] = useState('');
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState(null);

  useEffect(() => { if (!season && seasons.data?.length) setSeason(seasons.data[0]); }, [seasons.data, season]);

  const records = useLoad(() => (season ? get(`/seasonal?season=${encodeURIComponent(season)}`) : Promise.resolve([])), [season]);
  const overview = useLoad(() => (season && can('seasonal:suggest') ? get(`/seasonal/overview?season=${encodeURIComponent(season)}`) : Promise.resolve(null)), [season]);

  const refresh = () => { seasons.reload(); records.reload(); overview.reload(); };

  async function remove(r) {
    if (!window.confirm(`Apagar ${r.product_name} (${r.year})?`)) return;
    try { await del(`/seasonal/${r.id}`); setMsg('Registo apagado.'); refresh(); } catch (e) { setMsg(e.message); }
  }

  function exportCsv() {
    downloadCsv(`epoca-${season}.csv`, [
      ['Época', 'Ano', 'Produto', 'Comprado', 'Vendido', 'Sobras'],
      ...(records.data || []).map((r) => [r.season, r.year, r.product_name, r.bought, r.sold, r.leftover]),
    ]);
  }

  const o = overview.data;
  return (
    <>
      <PageHead title="Épocas festivas">
        {seasons.data?.length > 0 && (
          <select value={season} onChange={(e) => setSeason(e.target.value)} aria-label="Época">
            {[...new Set([...seasons.data, 'Natal', 'Ano Novo', 'Páscoa'])].map((s) => <option key={s}>{s}</option>)}
          </select>
        )}
        <button className="btn" onClick={exportCsv} disabled={!records.data?.length}>Exportar (Excel)</button>
        <button className="btn primary" onClick={() => setEditing({ season, year: new Date().getFullYear() })}>+ Novo registo</button>
      </PageHead>
      <Alert kind="info">{msg}</Alert>
      <Loading state={seasons} />

      {o && o.products.length > 0 && (
        <section className="card">
          <h2>Sugestão para {o.season} de {o.target_year}</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Produto</th>{o.years.map((y) => <th key={y} className="num">{y}<br /><small>comp./vend./sobras</small></th>)}<th className="num">Encomendar</th><th>Porquê</th></tr>
              </thead>
              <tbody>
                {o.products.map((p) => (
                  <tr key={p.product_name}>
                    <td data-label="Produto"><strong>{p.product_name}</strong></td>
                    {o.years.map((y) => {
                      const h = p.history.find((x) => x.year === y);
                      return <td key={y} data-label={String(y)} className="num">{h ? <>{h.bought} / {h.sold} / {h.leftover}{h.waste_rate >= 20 && <> <Badge kind="orange">{h.waste_rate}%</Badge></>}{h.leftover === 0 && <> <Badge kind="red">esgotou</Badge></>}</> : '—'}</td>;
                    })}
                    <td data-label="Encomendar" className="num">
                      {p.suggestion.suggested === null ? '—' : <><strong>{p.suggestion.suggested}</strong>{p.suggestion.change_vs_last !== 0 && <small className="muted"> ({p.suggestion.change_vs_last > 0 ? '+' : ''}{p.suggestion.change_vs_last} vs {p.suggestion.last_year})</small>}</>}
                    </td>
                    <td data-label="Porquê" className="small-text muted">{p.suggestion.explanation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <h2>Registos</h2>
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
      </section>

      {editing && <SeasonalForm record={editing} seasons={seasons.data || []} onClose={() => setEditing(null)} onSaved={(t, s) => { setEditing(null); setMsg(t); if (s) setSeason(s); refresh(); }} />}
    </>
  );
}

function SeasonalForm({ record, seasons, onClose, onSaved }) {
  const known = useLoad(() => get('/seasonal/products'));
  const isNew = !record.id;
  const [f, setF] = useState({
    season: record.season || '', year: record.year ?? new Date().getFullYear(), product_name: record.product_name || '',
    bought: record.bought ?? '', sold: record.sold ?? '', leftover: record.leftover ?? '',
  });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // Se preencher comprado e vendido, calcula as sobras automaticamente
  function autoLeftover() {
    if (f.bought !== '' && f.sold !== '' && f.leftover === '') setF((x) => ({ ...x, leftover: Math.max(0, Number(x.bought) - Number(x.sold)) }));
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    const body = { ...f, year: Number(f.year), bought: Number(f.bought), sold: Number(f.sold), leftover: Number(f.leftover) };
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
          <Field label="Ano"><input type="number" value={f.year} onChange={set('year')} required /></Field>
        </div>
        <Field label="Produto"><SelectOther value={f.product_name} onChange={(v) => setF((x) => ({ ...x, product_name: v }))} options={known.data || []} placeholder="Novo produto (ex.: Bolo-rei)" required /></Field>
        <div className="row3">
          <Field label="Comprado"><input type="number" min="0" value={f.bought} onChange={set('bought')} required /></Field>
          <Field label="Vendido"><input type="number" min="0" value={f.sold} onChange={set('sold')} onBlur={autoLeftover} required /></Field>
          <Field label="Sobras"><input type="number" min="0" value={f.leftover} onChange={set('leftover')} required /></Field>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}
