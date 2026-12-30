import { useState } from 'react';
import { Link } from 'react-router-dom';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Field, InfoTip, Loading, Modal, PageHead, Toolbar, useLoad, Notice, askConfirm } from '../ui.jsx';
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
    if (!await askConfirm(`Apagar o fornecedor "${s.name}"? Os produtos associados ficam sem fornecedor.`, { yes: 'Apagar', danger: true, title: 'Apagar fornecedor' })) return;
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
              <div className="supplier-body">
                {s.kind === 'compra' && !s.phone && !s.email && !s.delivery_days ? (
                  <p className="muted">Compras feitas na loja: sem encomendas, contactos nem dias de entrega.<br />Os produtos vão para a lista de compras e para a checklist.</p>
                ) : (
                  <>
                    <p>Tel.: {s.phone || '—'}<br />Email: {s.email || '—'}</p>
                    {(() => {
                      // no máximo 2 linhas (os cartões ficam iguais); se for maior, o resto está no ⓘ
                      const t = deliveryText(s.delivery_days, s.delivery_hours);
                      return <p className="supplier-when"><strong>Entregas</strong>{t.length > 70 && <InfoTip text={t} />}<strong>:</strong> {t}</p>;
                    })()}
                  </>
                )}
              </div>
              {/* "produtos associados" fica sempre à mesma distância do Editar / Apagar, no fundo do cartão */}
              <div className="supplier-foot">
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

// Dias de entrega: escolhem-se com um clique (guardam-se em texto, ex.: "Segunda, Quinta" ou "Todos os dias").
// O que estiver entre parênteses no texto antigo (ex.: "(encomenda à sexta)") mantém-se.
const DAYS = [['Seg', 'Segunda'], ['Ter', 'Terça'], ['Qua', 'Quarta'], ['Qui', 'Quinta'], ['Sex', 'Sexta'], ['Sáb', 'Sábado'], ['Dom', 'Domingo']];
const daysFromText = (t = '') => {
  if (/^todos/i.test(t.trim())) return DAYS.map(([k]) => k);
  const plain = norm(t.replace(/\(.*\)/g, ''));
  return DAYS.filter(([k, full]) => new RegExp(`(^|[^a-z])(${norm(full)}|${norm(k)})([^a-z]|$)`).test(plain)).map(([k]) => k);
};
const daysToText = (sel, old = '') => {
  const extra = (old.match(/\(.*\)/) || [''])[0];
  const txt = sel.length === 7 ? 'Todos os dias' : DAYS.filter(([k]) => sel.includes(k)).map(([, full]) => full).join(', ');
  return txt ? `${txt}${extra ? ` ${extra}` : ''}` : '';
};
const hoursFromText = (t = '') => { const m = t.match(/(\d{1,2}:\d{2})\s*[-–a]+\s*(\d{1,2}:\d{2})/); return m ? [m[1].padStart(5, '0'), m[2].padStart(5, '0')] : ['', '']; };
// Horário diferente por dia: "Seg 07:00-09:00; Sáb 08:00-10:00"
const PER_DAY = /(Seg|Ter|Qua|Qui|Sex|Sáb|Dom)\s+\d{1,2}:\d{2}/;
const perDayFromText = (t = '') => Object.fromEntries(t.split(';').map((x) => x.trim()).filter((x) => PER_DAY.test(x))
  .map((x) => [x.slice(0, 3), hoursFromText(x.slice(3))]));
// Texto das entregas no cartão: dias seguidos com o mesmo horário juntam-se ("Seg a Sex 07:00-09:00 · Sáb 08:00-10:00")
export function deliveryText(days = '', hours = '') {
  if (!PER_DAY.test(hours || '')) return `${days || '—'}${hours ? ` (${hours})` : ''}`;
  const map = perDayFromText(hours);
  const keys = DAYS.map(([k]) => k);
  const runs = [];
  for (const k of keys) {
    if (!map[k]) continue;
    const h = map[k].join('-');
    const last = runs[runs.length - 1];
    if (last && last.h === h && keys.indexOf(k) === keys.indexOf(last.to) + 1) last.to = k; else runs.push({ from: k, to: k, h });
  }
  const extra = ((days || '').match(/\(.*\)/) || [''])[0];
  const txt = runs.map((r) => `${r.from === r.to ? r.from : `${r.from} a ${r.to}`} ${r.h}`).join(' · ');
  return `${txt}${extra ? ` ${extra}` : ''}`;
}

function SupplierForm({ supplier, onClose, onSaved }) {
  const isNew = !supplier.id;
  const [days, setDays] = useState(() => daysFromText(supplier.delivery_days || ''));
  const [hours, setHours] = useState(() => hoursFromText(supplier.delivery_hours || ''));
  const [byDay, setByDay] = useState(() => PER_DAY.test(supplier.delivery_hours || ''));
  const [perDay, setPerDay] = useState(() => perDayFromText(supplier.delivery_hours || ''));
  const dayHours = (k) => perDay[k] || hours;
  const setDayHours = (k, i, v) => { const cur = [...dayHours(k)]; cur[i] = v; setPerDay({ ...perDay, [k]: cur }); };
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
    const sameHours = hours[0] && hours[1] ? `${hours[0]}-${hours[1]}` : '';
    const perDayHours = DAYS.filter(([k]) => days.includes(k)).map(([k]) => [k, dayHours(k)])
      .filter(([, h]) => h[0] && h[1]).map(([k, h]) => `${k} ${h[0]}-${h[1]}`).join('; ');
    const body = { ...f, delivery_days: daysToText(days, supplier.delivery_days || ''), delivery_hours: byDay ? perDayHours : sameHours };
    try {
      if (isNew) await post('/suppliers', body); else await put(`/suppliers/${supplier.id}`, body);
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
        <div className="field">
          <span>Dias de entrega</span>
          <div className="day-picks" role="group" aria-label="Dias de entrega">
            {DAYS.map(([k, full]) => (
              <button key={k} type="button" className={`day-pick ${days.includes(k) ? 'on' : ''}`} aria-pressed={days.includes(k)} title={full}
                onClick={() => setDays(days.includes(k) ? days.filter((x) => x !== k) : [...days, k])}>{k}</button>
            ))}
            <button type="button" className="link small-text" onClick={() => setDays(days.length === 7 ? [] : DAYS.map(([k]) => k))}>{days.length === 7 ? 'Nenhum' : 'Todos'}</button>
          </div>
        </div>
        <div className="field">
          <span>Horário</span>
          <div className="seg-choice small" role="radiogroup" aria-label="Horário">
            <label className={!byDay ? 'on' : ''}><input type="radio" name="byday" checked={!byDay} onChange={() => setByDay(false)} /> Igual todos os dias</label>
            <label className={byDay ? 'on' : ''}><input type="radio" name="byday" checked={byDay} onChange={() => setByDay(true)} /> Diferente por dia</label>
          </div>
          {!byDay ? (
            <div className="hours-pick">
              das <input type="time" value={hours[0]} onChange={(e) => setHours([e.target.value, hours[1]])} aria-label="Hora de início" />
              às <input type="time" value={hours[1]} onChange={(e) => setHours([hours[0], e.target.value])} aria-label="Hora de fim" />
            </div>
          ) : days.length === 0 ? <p className="muted small-text">Escolha primeiro os dias de entrega.</p> : (
            DAYS.filter(([k]) => days.includes(k)).map(([k, full]) => (
              <div key={k} className="hours-pick day-hours">
                <span className="day-label">{k}</span>
                das <input type="time" value={dayHours(k)[0]} onChange={(e) => setDayHours(k, 0, e.target.value)} aria-label={`${full}: hora de início`} />
                às <input type="time" value={dayHours(k)[1]} onChange={(e) => setDayHours(k, 1, e.target.value)} aria-label={`${full}: hora de fim`} />
              </div>
            ))
          )}
        </div>
        <Field label="Como se compra" hint="Decide para onde vão os produtos: lista de compras / checklist, ou Encomendas.">
          <select value={f.kind} onChange={set('kind')}>
            <option value="encomenda">Por encomenda (o gerente encomenda ao fornecedor)</option>
            <option value="compra">No supermercado (vai-se à loja: aparece na checklist)</option>
          </select>
        </Field>
        {f.kind === 'encomenda' && (
          <Field label="Entrega" hint={f.delivery_mode === 'semanal'
            ? 'As sugestões de encomenda contam sempre com a entrega à segunda. Os dias e horas acima ficam como informação (para saber quando o fornecedor passa).'
            : 'Todos os dias: a entrega combinada aparece em A chegar todos os dias.'}>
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
