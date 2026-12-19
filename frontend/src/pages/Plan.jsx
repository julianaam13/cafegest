import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  Alert, Badge, Field, Loading, Modal, PageHead, WEEKDAYS, addDays, downloadBlob, downloadCsv, fmtDate, fmtEur, fmtNum, mondayOf, todayLocal, useLoad, useStored,
} from '../ui.jsx';
import { buildShoppingPdf, shoppingText } from '../lib/shoppingPdf.js';
import { displayUnit, fmtQty, toBase } from '../lib/units.js';
import {
  ChangeWhen, ConflictChoices, DayPicker, IngredientRows, addToPlan, buildItems, dayLong, dayShort, daysError, okQty, rowFromPerDose, sameItems,
} from '../lib/recipeTools.jsx';

const REASONS = {
  falta_plano: ['red', 'Não chega para o plano'],
  abaixo_minimo_apos_plano: ['orange', 'Fica abaixo do mínimo'],
  stock_baixo: ['orange', 'Stock baixo'],
};

export default function Plan() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(['semana', 'compras', 'receitas'].includes(params.get('tab')) ? params.get('tab') : 'semana');
  const [week, setWeek] = useState(mondayOf(todayLocal()));

  return (
    <>
      <PageHead title="Planeamento e compras" />
      <div className="tabs" role="tablist">
        {[['semana', 'Plano da semana'], ['compras', 'Lista de compras'], ['receitas', 'Receitas']].map(([k, t]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>
      {tab !== 'receitas' && (
        <div className="week-nav">
          <button className="btn small" onClick={() => setWeek(addDays(week, -7))}>← Semana anterior</button>
          <strong>Semana de {fmtDate(week)} a {fmtDate(addDays(week, 6))}</strong>
          <button className="btn small" onClick={() => setWeek(addDays(week, 7))}>Semana seguinte →</button>
        </div>
      )}
      {tab === 'semana' && <WeekPlan week={week} canEdit={can('plan:write')} />}
      {tab === 'compras' && <Shopping week={week} canOrder={can('orders:create')} />}
      {tab === 'receitas' && <Recipes canEdit={can('recipes:write')} openId={Number(params.get('receita')) || null} />}
    </>
  );
}

// ---------- Plano da semana ----------
// Os dias que já passaram ficam só para ver. Antes de gravar, o servidor confirma que o plano
// não foi alterado entretanto noutro sítio (outro separador, o assistente).
function WeekPlan({ week, canEdit }) {
  const plan = useLoad(() => get(`/plans/${week}`), [week]);
  const recipes = useLoad(() => get('/recipes'));
  const [entries, setEntries] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');
  const [dup, setDup] = useState(null); // { idx, other }: prato repetido no mesmo dia
  const [copy, setCopy] = useState(null); // { prev, step, conflicts, choices }
  const [stale, setStale] = useState(false);
  const today = plan.data?.today || todayLocal();
  const dateOf = (day) => addDays(week, day - 1);
  const isPast = (day) => dateOf(day) < today;
  const pick = (e) => ({ day_of_week: e.day_of_week, recipe_id: e.recipe_id, portions: e.portions });
  const nameOf = (id) => recipes.data?.find((r) => r.id === id)?.name || '';

  useEffect(() => {
    if (plan.data) { setEntries(plan.data.entries.map(pick)); setDirty(false); setDup(null); setStale(false); }
  }, [plan.data]);

  const edit = (next) => { setEntries(next); setDirty(true); setMsg(''); };

  // Avisa se o navegador for fechado/recarregado com alterações por guardar
  useEffect(() => {
    if (!dirty) return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  // Ao voltar a esta janela sem alterações por guardar, mostra o plano atual
  useEffect(() => {
    if (dirty) return undefined;
    const h = () => plan.reload();
    window.addEventListener('focus', h);
    return () => window.removeEventListener('focus', h);
  }, [dirty, plan]);

  function discard() {
    setEntries((plan.data?.entries || []).map(pick));
    setDirty(false); setDup(null);
    setKind('info'); setMsg('Alterações descartadas.');
  }

  async function save() {
    if (dup) { setKind('error'); setMsg('Há um prato repetido no mesmo dia: escolha o que fazer antes de guardar.'); return; }
    if (entries.some((e) => !e.recipe_id)) { setKind('error'); setMsg('Escolha o prato em todas as refeições (ou remova as que ficaram vazias).'); return; }
    try {
      await put(`/plans/${week}`, { entries, rev: plan.data?.rev });
      setKind('success'); setMsg('Plano guardado.'); setDirty(false); plan.reload();
    } catch (e) {
      if (e.details?.code === 'PLAN_CHANGED') setStale(true);
      setKind('error'); setMsg(e.message);
    }
  }

  // Escolher o prato de uma refeição: se o dia já o tem, pergunta o que fazer
  function chooseRecipe(idx, rid) {
    const e = entries[idx];
    const other = rid ? entries.findIndex((x, j) => j !== idx && x.day_of_week === e.day_of_week && x.recipe_id === rid) : -1;
    edit(entries.map((x, j) => (j === idx ? { ...x, recipe_id: rid } : x)));
    setDup(other >= 0 ? { idx, other } : null);
  }
  function resolveDup(action) {
    const { idx, other } = dup;
    const add = Number(entries[idx].portions) || 0;
    if (action === 'sum') edit(entries.map((x, j) => (j === other ? { ...x, portions: Math.min(1000, Number(x.portions) + add) } : x)).filter((_, j) => j !== idx));
    if (action === 'replace') edit(entries.filter((_, j) => j !== other));
    if (action === 'other') edit(entries.map((x, j) => (j === idx ? { ...x, recipe_id: '' } : x)));
    if (action === 'cancel') edit(entries.filter((_, j) => j !== idx));
    setDup(null);
  }

  // Copiar da semana anterior: se já houver pratos, pergunta se os mantém ou se substitui tudo
  async function copyPrevious() {
    try {
      const prev = await get(`/plans/${addDays(week, -7)}`);
      if (!prev.entries.length) { setKind('error'); setMsg('A semana anterior não tem plano.'); return; }
      const prevE = prev.entries.filter((e) => !isPast(e.day_of_week)).map(pick);
      if (!prevE.length) { setKind('info'); setMsg('Os dias a copiar já passaram nesta semana.'); return; }
      const mine = entries.filter((e) => !isPast(e.day_of_week) && e.recipe_id);
      if (!mine.length) { applyCopy('replace', prevE); return; }
      setCopy({ prev: prevE, step: 'ask' });
    } catch (e) { setKind('error'); setMsg(e.message); }
  }
  const copyConflicts = (prevE) => prevE.map((p) => {
    const m = entries.find((x) => !isPast(x.day_of_week) && x.day_of_week === p.day_of_week && x.recipe_id === p.recipe_id);
    return m ? { key: `${p.day_of_week}:${p.recipe_id}`, day: p.day_of_week, recipe_id: p.recipe_id, mine: Number(m.portions), prev: Number(p.portions) } : null;
  }).filter(Boolean);
  function keepMine() {
    const conflicts = copyConflicts(copy.prev);
    if (!conflicts.length) { applyCopy('keep', copy.prev); return; }
    setCopy({ ...copy, step: 'conflicts', conflicts, choices: Object.fromEntries(conflicts.map((c) => [c.key, 'mine'])) });
  }
  function applyCopy(mode, prevE, choices = {}) {
    const past = entries.filter((e) => isPast(e.day_of_week));
    let next;
    if (mode === 'replace') next = [...past, ...prevE];
    else {
      next = entries.filter((e) => !isPast(e.day_of_week) && e.recipe_id).map((e) => ({ ...e }));
      for (const p of prevE) {
        const i = next.findIndex((x) => x.day_of_week === p.day_of_week && x.recipe_id === p.recipe_id);
        if (i < 0) { next.push(p); continue; }
        const c = choices[`${p.day_of_week}:${p.recipe_id}`];
        if (c === 'prev') next[i].portions = p.portions;
        if (c === 'sum') next[i].portions = Math.min(1000, Number(next[i].portions) + Number(p.portions));
      }
      next = [...past, ...next];
    }
    edit(next); setCopy(null); setDup(null);
    setKind('info');
    setMsg(`Plano da semana anterior copiado${mode === 'keep' ? ' (os pratos que já estavam ficaram)' : ''}.${past.length || prevE.length < 7 ? ' Os dias que já passaram não mudam.' : ''} Guarde para confirmar ou descarte.`);
  }

  return (
    <>
      <Alert kind={kind}>{msg}</Alert>
      {stale && (
        <div className="actions">
          <button className="btn" onClick={() => plan.reload()}>Recarregar o plano (perde as alterações por guardar)</button>
        </div>
      )}
      <Loading state={plan} />
      {plan.data && recipes.data && (
        <div className="week-grid">
          {WEEKDAYS.map((name, i) => {
            const day = i + 1;
            const past = isPast(day);
            const editable = canEdit && !past;
            return (
              <section className={`card day${past ? ' past' : ''}`} key={day}>
                <h3>{name} <span className="muted small-text">{fmtDate(dateOf(day)).slice(0, 5)}</span>{past && <Badge>Já passou</Badge>}</h3>
                {entries.map((e, idx) => e.day_of_week !== day ? null : (
                  <div key={idx}>
                    <div className="entry">
                      {editable ? (
                        <>
                          <select value={e.recipe_id || ''} aria-label={`Prato de ${name}`} onChange={(ev) => chooseRecipe(idx, ev.target.value ? Number(ev.target.value) : '')}>
                            <option value="">— escolher prato —</option>
                            {recipes.data.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                          </select>
                          <input type="number" min="1" value={e.portions} aria-label="Doses"
                            onChange={(ev) => edit(entries.map((x, j) => j === idx ? { ...x, portions: Number(ev.target.value) } : x))} />
                          <button className="icon" aria-label="Remover" onClick={() => { edit(entries.filter((_, j) => j !== idx)); setDup(null); }}>✕</button>
                        </>
                      ) : (
                        <span>{nameOf(e.recipe_id)} <Badge>{e.portions} doses</Badge></span>
                      )}
                    </div>
                    {dup?.idx === idx && (
                      <div className="dup-warn" role="alert">
                        <div>{name} já tem <strong>{nameOf(entries[dup.other].recipe_id)} — {entries[dup.other].portions} doses</strong>.</div>
                        <div className="actions">
                          <button className="btn small" onClick={() => resolveDup('sum')}>Somar (fica {Number(entries[dup.other].portions) + Number(e.portions || 0)})</button>
                          <button className="btn small" onClick={() => resolveDup('replace')}>Substituir (fica {e.portions})</button>
                          <button className="btn small" onClick={() => resolveDup('other')}>Escolher outro prato</button>
                          <button className="btn small" onClick={() => resolveDup('cancel')}>Cancelar</button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                {editable && recipes.data.length > 0 && (
                  <button className="btn small" onClick={() => edit([...entries, { day_of_week: day, recipe_id: '', portions: 10 }])}>+ Refeição</button>
                )}
                {!editable && !entries.some((e) => e.day_of_week === day) && <p className="muted">—</p>}
              </section>
            );
          })}
        </div>
      )}
      {canEdit && (
        <div className="actions sticky-actions">
          <button className="btn" onClick={copyPrevious}>Copiar da semana anterior</button>
          <button className="btn" disabled={!dirty} onClick={discard}>Descartar alterações</button>
          <button className="btn primary" disabled={!dirty} onClick={save}>Guardar plano</button>
        </div>
      )}
      {copy?.step === 'ask' && (
        <Modal title="Copiar da semana anterior" onClose={() => setCopy(null)}>
          <p>Esta semana já tem pratos planeados:</p>
          <ul className="list">
            {entries.filter((e) => !isPast(e.day_of_week) && e.recipe_id).map((e, k) => (
              <li key={k}><span>{dayShort(dateOf(e.day_of_week))} — {nameOf(e.recipe_id)}</span><span className="muted">{e.portions} doses</span></li>
            ))}
          </ul>
          <p>A semana anterior tem {copy.prev.length} prato(s) para os dias que faltam.</p>
          <div className="modal-foot">
            <button className="btn" onClick={() => setCopy(null)}>Cancelar</button>
            <button className="btn" onClick={() => applyCopy('replace', copy.prev)}>Substituir tudo</button>
            <button className="btn primary" onClick={keepMine}>Copiar e manter os que já estão</button>
          </div>
        </Modal>
      )}
      {copy?.step === 'conflicts' && (
        <Modal title="Pratos repetidos" onClose={() => setCopy(null)}>
          <p>Estes pratos já estão no mesmo dia. Com quantas doses ficam?</p>
          {copy.conflicts.map((c) => (
            <fieldset key={c.key} className="conflict">
              <legend>{dayLong(dateOf(c.day))} — {nameOf(c.recipe_id)}</legend>
              <div className="seg">
                {[['mine', `Ficar com as ${c.mine} que já estão`], ['prev', `Ficar com as ${c.prev} da semana anterior`], ['sum', `Somar (fica ${c.mine + c.prev})`]].map(([k, l]) => (
                  <label key={k}><input type="radio" name={`cc-${c.key}`} checked={copy.choices[c.key] === k} onChange={() => setCopy({ ...copy, choices: { ...copy.choices, [c.key]: k } })} /> {l}</label>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="modal-foot">
            <button className="btn" onClick={() => setCopy(null)}>Cancelar</button>
            <button className="btn primary" onClick={() => applyCopy('keep', copy.prev, copy.choices)}>Copiar</button>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------- Lista de compras ----------
const LEVEL_LABEL = { pouco: 'Pouco', acabou: 'Acabou' };
const toNum = (v) => Number(String(v).trim().replace(',', '.'));
const isQty = (v) => String(v ?? '').trim() !== '' && Number.isFinite(toNum(v)) && toNum(v) > 0;

const factorOf = (l) => displayUnit(l.to_buy, l.unit).factor; // 0,2 kg -> escreve-se em g
const baseQty = (l, raw) => toBase(toNum(raw), factorOf(l)); // o que se escreve -> kg / l / un

function Shopping({ week, canOrder }) {
  const list = useLoad(() => get(`/shopping-list?week=${week}`), [week]);
  // As quantidades escritas ficam guardadas por semana: sobrevivem a mudar de página ou recarregar
  const [qtys, setQtys] = useStored(`cafegest_a_comprar_${week}`, {});
  const [msg, setMsg] = useState(null);
  const [kind, setKind] = useState('info');

  const d = list.data;
  const lines = d ? [
    ...d.items.map((i) => ({ ...i, key: i.product_id })),
    ...d.restock.map((i) => ({ ...i, key: i.product_id, restock: true })),
  ] : [];
  // Encomenda = o gerente encomenda ao fornecedor; Compra = vai-se à loja (checklist do gestor de stock)
  const orderLines = lines.filter((l) => l.supplier_kind === 'encomenda');
  const buyLines = lines.filter((l) => l.supplier_kind !== 'encomenda');
  const setQty = (key, v) => setQtys((q) => ({ ...q, [key]: v }));
  const typed = orderLines.filter((l) => isQty(qtys[l.key]));

  function useSuggestions() {
    setQtys(Object.fromEntries(orderLines.map((l) => [l.key, fmtNum(l.to_buy * factorOf(l))])));
  }

  async function createOrders() {
    if (!typed.length) { setKind('error'); setMsg('Escreva a quantidade a encomendar em pelo menos um produto.'); return; }
    try {
      const r = await post('/orders', { items: typed.map((l) => ({ product_id: l.product_id, qty: baseQty(l, qtys[l.key]), supplier_id: l.supplier_id || undefined })) });
      setQtys((q) => { const n = { ...q }; for (const l of typed) delete n[l.key]; return n; });
      setKind('success');
      setMsg(<>{r.ids.length} encomenda(s) criada(s). <Link to="/encomendas">Ir para encomendas →</Link></>);
      list.reload();
    } catch (e) { setKind('error'); setMsg(e.message); }
  }

  // Linhas para o PDF/texto: o que escreveu; se não escreveu nada, as sugestões
  function groups() {
    const src = lines.map((l) => (isQty(qtys[l.key]) && l.supplier_kind === 'encomenda' ? { ...l, qty: fmtQty(baseQty(l, qtys[l.key]), l.unit), typed: true } : { ...l, qty: fmtQty(l.to_buy, l.unit) }));
    const m = new Map();
    for (const l of src) {
      const k = l.supplier_name || 'Sem fornecedor';
      if (!m.has(k)) m.set(k, []);
      m.get(k).push({ name: l.name, qty: l.qty, unit: '' });
    }
    return [...m.entries()].map(([supplier, ls]) => ({ supplier, lines: ls }));
  }
  const title = `Lista de compras — semana de ${fmtDate(week)}`;

  async function downloadPdf() {
    try { downloadBlob(`lista-compras-${week}.pdf`, await buildShoppingPdf({ title, groups: groups() })); } catch (e) { setKind('error'); setMsg(e.message || 'Não foi possível gerar o PDF.'); }
  }
  async function copyText() {
    try {
      await navigator.clipboard.writeText(shoppingText({ title, groups: groups() }));
      setKind('success'); setMsg('Lista copiada. Cole-a no WhatsApp.');
    } catch { setKind('error'); setMsg('Não foi possível copiar. Use o PDF.'); }
  }
  function exportCsv() {
    downloadCsv(`lista-compras-${week}.csv`, [
      ['Tipo', 'Produto', 'Fornecedor', 'Em stock', 'Necessário para o plano', 'A comprar', 'Unidade'],
      ...lines.map((i) => [i.supplier_kind === 'encomenda' ? 'Encomenda' : 'Compra', i.name, i.supplier_name || '', i.restock ? LEVEL_LABEL[i.level] : fmtNum(i.stock), i.restock ? '' : fmtNum(i.required), isQty(qtys[i.key]) && i.supplier_kind === 'encomenda' ? fmtNum(baseQty(i, qtys[i.key])) : fmtNum(i.to_buy), i.unit]),
    ]);
  }

  const noQty = (i) => i.no_order_qty && canOrder && (
    <small className="muted"> <Link to={`/stock?editar=${i.product_id}`} className="row-link">sem quantidade definida: definir</Link></small>
  );

  function table(rows, editable) {
    return (
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Produto</th><th>Fornecedor</th><th className="num">Em stock</th><th className="num">Plano precisa</th><th>{editable ? 'A encomendar' : 'A comprar'}</th><th>Motivo</th></tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const du = displayUnit(i.to_buy, i.unit);
              return (
                <tr key={`${i.restock ? 'r' : 'q'}${i.key}`}>
                  <td data-label="Produto"><strong>{i.name}</strong>{noQty(i)}</td>
                  <td data-label="Fornecedor">{i.supplier_name || '—'}</td>
                  <td data-label="Em stock" className="num">{i.restock ? <Badge kind="red">{LEVEL_LABEL[i.level]}</Badge> : fmtQty(i.stock, i.unit)}</td>
                  <td data-label="Plano precisa" className="num">{i.restock ? '—' : fmtQty(i.required, i.unit)}</td>
                  <td data-label={editable ? 'A encomendar' : 'A comprar'}>
                    {editable && canOrder ? (
                      <span className="buy-cell">
                        <input className="qty" inputMode="decimal" value={qtys[i.key] ?? ''} placeholder={fmtNum(i.to_buy * du.factor)}
                          aria-label={`Quantidade a encomendar de ${i.name} (sugerido ${fmtQty(i.to_buy, i.unit)})`}
                          onChange={(e) => setQty(i.key, e.target.value)} />
                        <span className="buy-unit">{du.unit}</span>
                      </span>
                    ) : <strong>{fmtQty(i.to_buy, i.unit)}</strong>}
                  </td>
                  <td data-label="Motivo">{i.restock ? <Badge kind="orange">Repor</Badge> : <Badge kind={REASONS[i.reason][0]}>{REASONS[i.reason][1]}</Badge>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <>
      <Alert kind={kind}>{msg}</Alert>
      <Loading state={list} />
      {d && (
        <>
          {!d.has_plan && <Alert kind="info">Esta semana ainda não tem plano. A lista mostra só os produtos abaixo do mínimo.</Alert>}
          {d.covered.length > 0 && (
            <Alert kind="info">{d.covered.length} produto(s) já encomendado(s) e fora da lista: {d.covered.map((c) => c.name).join(', ')}. <Link to="/encomendas">Ir para encomendas →</Link></Alert>
          )}
          {lines.length === 0 && <p className="card">Nada para comprar.</p>}

          {orderLines.length > 0 && (
            <>
              <div className="split-title"><h2>Encomendas</h2><Badge kind="blue">{orderLines.length}</Badge><Link to="/encomendas" className="row-link">Ir para encomendas →</Link></div>
              {table(orderLines, true)}
            </>
          )}
          {buyLines.length > 0 && (
            <>
              <div className="split-title"><h2>Compras</h2><Badge kind="blue">{buyLines.length}</Badge><Link to="/compras" className="row-link">Abrir a checklist →</Link></div>
              {table(buyLines, false)}
            </>
          )}
          <div className="actions sticky-actions">
            {canOrder && <button className="btn" onClick={useSuggestions} disabled={!orderLines.length}>Usar sugestões</button>}
            <button className="btn" onClick={downloadPdf} disabled={!lines.length}>Descarregar PDF</button>
            <button className="btn" onClick={copyText} disabled={!lines.length}>Copiar como texto</button>
            <button className="btn" onClick={exportCsv} disabled={!lines.length}>Exportar (Excel)</button>
            {canOrder && <button className="btn primary" onClick={createOrders} disabled={!typed.length}>Encomendar ({typed.length})</button>}
          </div>
        </>
      )}
    </>
  );
}

// ---------- Receitas ----------
function Recipes({ canEdit, openId }) {
  const { can } = useAuth();
  const showMoney = can('stats:read');
  const list = useLoad(() => get('/recipes'));
  const weekly = useLoad(() => get('/recipes/weekly-needs'));
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState('');

  async function open(r) {
    if (!r.id) return setEditing({ name: '', instructions: '', items: [], sale_price: '', weekly_portions: '' });
    try { setEditing(await get(`/recipes/${r.id}`)); } catch (e) { setMsg(e.message); }
  }
  // Vindo do assistente ("Ver na página de receitas"): abre logo essa receita
  useEffect(() => { if (openId) open({ id: openId }); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(r) {
    if (!window.confirm(`Apagar a receita "${r.name}"? Também sai dos planos semanais.`)) return;
    try { await del(`/recipes/${r.id}`); setMsg('Receita apagada.'); list.reload(); } catch (e) { setMsg(e.message); }
  }

  return (
    <>
      <div className="actions tab-actions">
        {canEdit && <button className="btn primary" onClick={() => open({})}>+ Nova receita</button>}
        {canEdit && <Link to="/assistente?fluxo=receita" className="btn">Criar com o assistente</Link>}
      </div>
      <Alert kind="info">{msg}</Alert>
      <Loading state={list} />
      {list.data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Receita</th><th className="num">Ingredientes</th>{showMoney && <><th className="num">Preço</th><th className="num">Custo/dose</th><th className="num">Margem</th><th className="num">Pratos/semana</th></>}<th /></tr></thead>
            <tbody>
              {list.data.length === 0 && <tr><td colSpan={showMoney ? 7 : 3} className="muted">Ainda não há receitas.</td></tr>}
              {list.data.map((r) => (
                <tr key={r.id}>
                  <td data-label="Receita"><strong>{r.name}</strong></td>
                  <td data-label="Ingredientes" className="num">{r.n_items}</td>
                  {showMoney && <>
                    <td data-label="Preço" className="num">{fmtEur(r.sale_price)}</td>
                    <td data-label="Custo/dose" className="num">{fmtEur(r.cost_per_dish)}{r.missing_costs > 0 && <span className="muted" title="Faltam custos de alguns ingredientes"> *</span>}</td>
                    <td data-label="Margem" className="num">{r.margin == null ? '—' : `${fmtNum(r.margin)}%`}</td>
                    <td data-label="Pratos/semana" className="num">{weeklyOf(weekly.data, r.id)}</td>
                  </>}
                  <td className="row-actions">
                    <button className="btn small" onClick={() => open(r)}>{canEdit ? 'Editar' : 'Ver'}</button>
                    {canEdit && <button className="btn small danger" onClick={() => remove(r)}>Apagar</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <WeeklyNeeds state={weekly} showMoney={showMoney} />
      {editing && <RecipeForm recipe={editing} canEdit={canEdit} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); setMsg(t); list.reload(); }} />}
    </>
  );
}

const weeklyOf = (d, id) => { const x = d?.recipes?.find((q) => q.recipe_id === id); return x ? `${fmtNum(x.portions)}${x.source === 'estimativa' ? ' (est.)' : ''}` : '—'; };

// Ingredientes que costumam ser precisos por semana. Usa a média das vendas reais de pratos (últimas 4 semanas);
// enquanto não houver vendas registadas, usa a estimativa de pratos por semana de cada receita.
function WeeklyNeeds({ state, showMoney }) {
  const d = state.data;
  if (!d || d.totals.length === 0) return null;
  return (
    <section className="card" style={{ marginTop: '1.5rem' }}>
      <h2>Ingredientes por semana</h2>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Ingrediente</th><th className="num">Por semana</th><th className="num">Em stock</th><th className="num">Falta</th>{showMoney && <th className="num">Custo/semana</th>}</tr></thead>
          <tbody>
            {d.totals.map((t) => (
              <tr key={t.product_id}>
                <td data-label="Ingrediente">{t.name}</td>
                <td data-label="Por semana" className="num">{fmtNum(t.per_week)} {t.unit}</td>
                <td data-label="Em stock" className="num">{fmtNum(t.stock)} {t.unit}</td>
                <td data-label="Falta" className="num">{t.missing > 0 ? <Badge kind="red">{fmtNum(t.missing)} {t.unit}</Badge> : <span className="muted">—</span>}</td>
                {showMoney && <td data-label="Custo/semana" className="num">{fmtEur(t.week_cost)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Por prato</h3>
      {d.recipes.map((r) => (
        <details key={r.recipe_id} className="weekly-recipe">
          <summary><strong>{r.name}</strong> <span className="muted">{fmtNum(r.portions)} pratos/semana ({r.source === 'vendas' ? `média das vendas, ${d.weeks} semanas` : 'estimativa'})</span></summary>
          <ul className="list">
            {r.items.map((i) => <li key={i.product_id}><span>{i.name}</span><span className="muted">{fmtNum(i.per_dose)} {i.unit} por dose, {fmtNum(i.per_week)} {i.unit} por semana</span></li>)}
          </ul>
        </details>
      ))}
    </section>
  );
}

// Formulário de receita: quantidades escritas para N doses (a app guarda por dose), sugestão
// de quantidade por ingrediente, dias para servir (opcional) e, ao editar, a partir de quando mudam.
function RecipeForm({ recipe, canEdit, onClose, onSaved }) {
  const { can } = useAuth();
  const prods = useLoad(() => get('/products'));
  const avgs = useLoad(() => (canEdit ? get('/recipes/ingredient-averages') : Promise.resolve([])));
  const [products, setProducts] = useState(null);
  useEffect(() => { if (prods.data) setProducts(prods.data); }, [prods.data]);
  const [price, setPrice] = useState(recipe.sale_price ?? '');
  const [weeklyEst, setWeeklyEst] = useState(recipe.weekly_portions ?? '');
  const [name, setName] = useState(recipe.name);
  const [instructions, setInstructions] = useState(recipe.instructions || '');
  const [doses, setDoses] = useState('1');
  const [rows, setRows] = useState(() => (recipe.items.length
    ? recipe.items.map((i) => rowFromPerDose(i.product_id, i.qty, i.unit, 1))
    : [{ product_id: '', qty: '', unit: '' }]));
  const [days, setDays] = useState([]);
  const [error, setError] = useState('');
  const [step, setStep] = useState('form'); // form | when | conflicts
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(null); // { id, text } depois de gravar a receita

  // Ao editar, mudar o nº de doses mostra as quantidades para esse nº (a receita não muda)
  function changeDoses(v) {
    if (recipe.id && products && okQty(v) && okQty(doses)) {
      const b = buildItems(rows, products, doses);
      if (b.items) {
        const unitOf = (id) => products.find((p) => p.id === id)?.unit;
        setRows(b.items.map((it) => rowFromPerDose(it.product_id, it.qty, unitOf(it.product_id), Math.round(toNum(v)))));
      }
    }
    setDoses(v);
  }

  async function afterSave(id, text) {
    if (!days.length) { onSaved(text); return; }
    setSaved({ id, text });
    await addDays2(id, text, {});
  }
  async function addDays2(id, text, choices) {
    try {
      const r = await addToPlan(id, days, choices);
      if (r.conflicts) { setPending({ conflicts: r.conflicts }); setStep('conflicts'); setBusy(false); return; }
      const n = days.filter((d) => choices[d.date] !== 'skip').length;
      onSaved(n ? `${text} Acrescentada ao plano em ${n} dia(s).` : `${text} Não foi acrescentada ao plano.`);
    } catch (e) { onSaved(`${text} Não foi possível acrescentar ao plano: ${e.message}`); }
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    const b = buildItems(rows, products || [], doses);
    if (b.error) { setError(b.error); return; }
    const de = daysError(days);
    if (de) { setError(de); return; }
    const body = { name, instructions: instructions || null, items: b.items, sale_price: price === '' ? null : price, weekly_portions: weeklyEst === '' ? null : weeklyEst };
    setBusy(true);
    try {
      if (recipe.id) {
        if (!sameItems(b.items, recipe.items)) { setPending({ body }); setStep('when'); setBusy(false); return; }
        await put(`/recipes/${recipe.id}`, body);
        await afterSave(recipe.id, 'Receita guardada.');
      } else {
        const r = await post('/recipes', body);
        await afterSave(r.id, 'Receita criada.');
      }
    } catch (err) { setError(err.message); setBusy(false); }
  }

  async function confirmChange(opts) {
    setBusy(true); setError('');
    try {
      await put(`/recipes/${recipe.id}`, { ...pending.body, ...opts });
      await afterSave(recipe.id, `Receita guardada. Os ingredientes novos valem a partir de ${fmtDate(opts.valid_from)}.`);
    } catch (err) { setError(err.message); setBusy(false); }
  }

  const title = recipe.id ? (canEdit ? `Editar receita: ${recipe.name}` : recipe.name) : 'Nova receita';
  if (step === 'when') {
    return (
      <Modal title={title} onClose={onClose} wide>
        <Alert>{error}</Alert>
        <ChangeWhen recipe={recipe} items={pending.body.items} busy={busy} onConfirm={confirmChange} onBack={() => setStep('form')} />
      </Modal>
    );
  }
  if (step === 'conflicts') {
    return (
      <Modal title={title} onClose={() => onSaved(`${saved.text} Não foi acrescentada ao plano.`)} wide>
        <p className="muted">{saved.text}</p>
        <ConflictChoices conflicts={pending.conflicts}
          onCancel={() => onSaved(`${saved.text} Não foi acrescentada ao plano.`)}
          onDone={(choices) => { setBusy(true); addDays2(saved.id, saved.text, choices); }} />
      </Modal>
    );
  }

  return (
    <Modal title={title} onClose={onClose} wide>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} required disabled={!canEdit} /></Field>
        {can('stats:read') && (
          <div className="row2">
            <Field label="Preço de venda (€)"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} disabled={!canEdit} placeholder="Ex.: 8,50" /></Field>
            <Field label="Pratos por semana (estimativa)"><input inputMode="numeric" value={weeklyEst} onChange={(e) => setWeeklyEst(e.target.value)} disabled={!canEdit} placeholder="Ex.: 40" /></Field>
          </div>
        )}
        <h3>Ingredientes</h3>
        <div className="entry">
          <span>Quantidades para</span>
          <input className="qty" type="number" min="1" max="1000" value={doses} onChange={(e) => changeDoses(e.target.value)} aria-label="Quantidades para quantas doses" />
          <span>dose(s)</span>
        </div>
        <p className="muted small-text">{recipe.id ? 'Mudar o número de doses recalcula as quantidades mostradas.' : 'Escreva as quantidades para o número de doses indicado; a app guarda-as por dose.'}</p>
        {products && (
          <IngredientRows rows={rows} setRows={setRows} products={products} setProducts={setProducts}
            averages={avgs.data || []} doses={doses} canEdit={canEdit} />
        )}
        <Field label="Modo de preparação (opcional)"><textarea rows="3" value={instructions} onChange={(e) => setInstructions(e.target.value)} disabled={!canEdit} /></Field>
        {canEdit && can('plan:write') && (
          <details className="serve-days" open={days.length > 0}>
            <summary>Servir em (opcional)</summary>
            <DayPicker days={days} onChange={setDays} defaultPortions={doses} />
          </details>
        )}
        {recipe.scheduled?.length > 0 && (
          <p className="muted small-text">Alteração marcada: a partir de {recipe.scheduled.map((s) => fmtDate(s.valid_from)).join(', ')} esta receita muda de ingredientes.</p>
        )}
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>{canEdit ? 'Cancelar' : 'Fechar'}</button>
          {canEdit && <button className="btn primary" disabled={busy || !products}>{busy ? 'A guardar…' : 'Guardar'}</button>}
        </div>
      </form>
    </Modal>
  );
}
