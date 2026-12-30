import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  Alert, Badge, Field, Loading, Modal, PageHead, Toolbar, WEEKDAYS, addDays, fmtDate, fmtEur, fmtNum, mondayOf, todayLocal, useLoad, Notice, askConfirm } from '../ui.jsx';
import { fmtQty } from '../lib/units.js';
import {
  ChangeWhen, ConflictChoices, IngredientRows, addToPlan, buildItems, dayLong, dayShort, norm, okQty, rowFromPerDose, sameItems, copyConflictsOf, mergePrevWeek, toNum,
} from '../lib/recipeTools.jsx';

export default function Plan() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const tabs = [['semana', 'Plano da semana'], ...(can('recipes:write') ? [['receitas', 'Receitas']] : [])];
  const [tab, setTab] = useState(tabs.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'semana');
  const [week, setWeek] = useState(mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(params.get('semana') || '') ? params.get('semana') : todayLocal()));

  return (
    <>
      {params.get('tab') === 'compras' && <Navigate to="/lista-compras" replace />}
      <PageHead title={can('recipes:write') ? 'Planeamento e Receitas' : 'Plano da semana'} />
      {/* O stock só tem o plano: sem separadores */}
      {tabs.length > 1 && (
        <div className="tabs" role="tablist">
          {tabs.map(([k, t]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{t}</button>
          ))}
        </div>
      )}
      {tab !== 'receitas' && (
        <div className="week-nav">
          <button className="btn small" onClick={() => setWeek(addDays(week, -7))}>← Semana anterior</button>
          <strong>Semana de {fmtDate(week)} a {fmtDate(addDays(week, 6))}</strong>
          <button className="btn small" onClick={() => setWeek(addDays(week, 7))}>Semana seguinte →</button>
        </div>
      )}
      {tab === 'semana' && <WeekPlan week={week} canEdit={can('plan:write')} showItems />}
      {tab === 'receitas' && <Recipes canEdit={can('recipes:write')} openId={Number(params.get('receita')) || null} />}
    </>
  );
}

// ---------- Plano da semana ----------
// Os dias que já passaram ficam só para ver. Antes de gravar, o servidor confirma que o plano
// não foi alterado entretanto noutro sítio (outro separador, o assistente).
function WeekPlan({ week, canEdit, showItems }) {
  const plan = useLoad(() => get(`/plans/${week}${showItems ? '?with=items' : ''}`), [week]);
  const recipes = useLoad(() => get('/recipes'));
  const [editMode, setEditMode] = useState(false); // por omissão: só ver (agenda); "Editar plano" abre os campos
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
  const kindOf = (id) => recipes.data?.find((r) => r.id === id)?.kind || 'prato';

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
    setDirty(false); setDup(null); setEditMode(false);
    setKind('info'); setMsg('Alterações descartadas.');
  }

  async function save() {
    if (dup) { setKind('error'); setMsg('Há um prato repetido no mesmo dia: escolha o que fazer antes de guardar.'); return; }
    if (entries.some((e) => !e.recipe_id)) { setKind('error'); setMsg('Escolha o prato em todas as refeições (ou remova as que ficaram vazias).'); return; }
    if (entries.some((e) => kindOf(e.recipe_id) !== 'diario' && !(Number(e.portions) >= 1))) { setKind('error'); setMsg('Escreva o número de doses em todas as refeições.'); return; }
    try {
      await put(`/plans/${week}`, { entries, rev: plan.data?.rev });
      setKind('success'); setMsg('Plano guardado.'); setDirty(false); setEditMode(false); plan.reload();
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
    setEditMode(true);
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
  function keepMine() {
    const conflicts = copyConflictsOf({ entries, prevE: copy.prev, isPastDay: isPast });
    if (!conflicts.length) { applyCopy('keep', copy.prev); return; }
    setCopy({ ...copy, step: 'conflicts', conflicts, choices: Object.fromEntries(conflicts.map((c) => [c.key, 'prev'])) });
  }
  function applyCopy(mode, prevE, choices = {}) {
    const past = entries.filter((e) => isPast(e.day_of_week));
    edit(mergePrevWeek({ entries, prevE, isPastDay: isPast, mode, choices })); setCopy(null); setDup(null);
    setKind('info');
    setMsg(`Plano da semana anterior copiado${mode === 'keep' ? ' (os pratos que já estavam ficaram)' : ''}.${past.length || prevE.length < 7 ? ' Os dias que já passaram não mudam.' : ''} Guarde para confirmar ou descarte.`);
  }

  return (
    <>
      <Notice kind={kind}>{msg}</Notice>
      {stale && (
        <div className="actions">
          <button className="btn" onClick={() => plan.reload()}>Recarregar o plano (perde as alterações por guardar)</button>
        </div>
      )}
      <Loading state={plan} />
      {plan.data && recipes.data && !editMode && (
        <Agenda week={week} today={today} entries={plan.data.entries} kindOf={kindOf} showItems={showItems} />
      )}
      {plan.data && recipes.data && editMode && (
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
                          {kindOf(e.recipe_id) === 'diario' ? <span className="muted small-text">por dia</span> : (
                            <span className="entry-doses">
                              <input type="number" min="1" value={e.portions} aria-label="Doses"
                                onChange={(ev) => edit(entries.map((x, j) => j === idx ? { ...x, portions: ev.target.value === '' ? '' : Number(ev.target.value) } : x))} />
                              <span className="muted small-text">doses</span>
                            </span>
                          )}
                          <button className="icon" aria-label="Remover" onClick={() => { edit(entries.filter((_, j) => j !== idx)); setDup(null); }}>✕</button>
                        </>
                      ) : (
                        <span>{nameOf(e.recipe_id)} {kindOf(e.recipe_id) !== 'diario' && <Badge>{e.portions} doses</Badge>}</span>
                      )}
                    </div>
                    {dup?.idx === idx && (
                      <div className="dup-warn" role="alert">
                        <div>{name} já tem <strong>{nameOf(entries[dup.other].recipe_id)} — {entries[dup.other].portions} doses</strong>.</div>
                        <div className="actions">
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
      {canEdit && !editMode && (
        <div className="actions sticky-actions">
          <button className="btn primary" onClick={() => setEditMode(true)}>Editar plano</button>
        </div>
      )}
      {canEdit && editMode && (
        <div className="actions sticky-actions">
          <button className="btn" onClick={copyPrevious}>Copiar da semana anterior</button>
          <button className="btn" onClick={discard}>{dirty ? 'Descartar alterações' : 'Fechar edição'}</button>
          <button className="btn primary" disabled={!dirty} onClick={save}>Guardar plano</button>
        </div>
      )}
      {copy?.step === 'ask' && (
        <Modal title="Copiar da semana anterior" onClose={() => setCopy(null)} size="medium">
          <p>Esta semana já tem pratos planeados:</p>
          <ul className="list">
            {entries.filter((e) => !isPast(e.day_of_week) && e.recipe_id).map((e, k) => (
              <li key={k}><span>{dayShort(dateOf(e.day_of_week))} — {nameOf(e.recipe_id)}</span><span className="muted">{kindOf(e.recipe_id) === 'diario' ? 'por dia' : `${e.portions} doses`}</span></li>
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
                {[['mine', `Ficar com as ${c.mine} que já estão`], ['prev', `Ficar com as ${c.prev} da semana anterior`]].map(([k, l]) => (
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

// ---------- Agenda (só ver) ----------
// Computador: 7 colunas de texto. Telemóvel: um dia de cada vez, com separadores Seg…Dom (abre em hoje).
// Cada dia: Pratos / Sopas / Todos os dias. showItems: quantidades de cada prato (para quem cozinha).
const KIND_TITLE = [['prato', 'Pratos'], ['sopa', 'Sopas'], ['diario', 'Todos os dias']];
const SHORT_DAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
function Agenda({ week, today, entries, kindOf, showItems }) {
  const todayIdx = today >= week && today <= addDays(week, 6) ? Math.round((Date.parse(today) - Date.parse(week)) / 86400000) + 1 : 1;
  const [day, setDay] = useState(todayIdx);
  useEffect(() => { setDay(todayIdx); }, [week, todayIdx]);
  return (
    <>
      <div className="day-tabs" role="tablist" aria-label="Dia">
        {SHORT_DAYS.map((d, i) => (
          <button key={d} role="tab" aria-selected={day === i + 1} className={`${day === i + 1 ? 'active' : ''} ${addDays(week, i) === today ? 'is-today' : ''}`} onClick={() => setDay(i + 1)}>{d}</button>
        ))}
      </div>
      <div className="agenda">
        {WEEKDAYS.map((name, i) => {
          const d = i + 1;
          const date = addDays(week, i);
          const list = entries.filter((e) => e.day_of_week === d);
          return (
            <section key={d} className={`agenda-day ${date === today ? 'today' : ''} ${date < today ? 'past' : ''} ${day === d ? 'shown' : ''}`}>
              <h3>{name} <span className="muted">{fmtDate(date).slice(0, 5)}</span>{date === today && <Badge kind="blue">Hoje</Badge>}</h3>
              {!list.length && <p className="muted">—</p>}
              {KIND_TITLE.map(([k, title]) => {
                const ls = list.filter((e) => (e.recipe_kind || kindOf(e.recipe_id)) === k);
                if (!ls.length) return null;
                return (
                  <div key={k} className="agenda-block">
                    <h4>{title}</h4>
                    {ls.map((e) => (
                      <div key={e.id} className="agenda-item">
                        {showItems && e.items?.length ? (
                          <details>
                            <summary>{e.recipe_name}{k !== 'diario' && <span className="muted"> · {e.portions}</span>}</summary>
                            <ul className="items-list">{e.items.map((it) => <li key={it.product_id}><span className="ellipsis" title={it.name}>{it.name}</span> <span className="muted nowrap">{fmtQty(it.qty, it.unit)}</span></li>)}</ul>
                          </details>
                        ) : (
                          <>{e.recipe_name}{k !== 'diario' && <span className="muted"> · {e.portions}</span>}</>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </>
  );
}

// ---------- Receitas ----------
// Lista simples: nome · custo por dose · preço · margem. Abrir mostra os ingredientes com quantidade e custo.
// (O consumo por semana passou para Estatísticas → Custos.)
export const KIND_LABEL = { prato: 'Prato', sopa: 'Sopa', diario: 'Todos os dias' };
function Recipes({ canEdit, openId }) {
  const { can } = useAuth();
  const showMoney = can('stats:read');
  const list = useLoad(() => get('/recipes'));
  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('success');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');

  async function open(r, edit = false) {
    // pratos do dia: 6 € por omissão (pode mudar-se)
    if (!r.id) return setEditing({ name: '', instructions: '', items: [], sale_price: 6, weekly_portions: '', kind: 'prato' });
    try {
      const full = await get(`/recipes/${r.id}`);
      if (edit) { setViewing(null); setEditing(full); } else setViewing({ ...full, summary: list.data?.find((x) => x.id === r.id) });
    } catch (e) { setKind('error'); setMsg(e.message); }
  }
  // Vindo do assistente ("Ver na página de receitas"): abre logo essa receita
  useEffect(() => { if (openId) open({ id: openId }); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(r) {
    if (!await askConfirm(`Apagar a receita "${r.name}"? Também sai dos planos semanais.`, { yes: 'Apagar', danger: true, title: 'Apagar receita' })) return;
    try { await del(`/recipes/${r.id}`); setViewing(null); setKind('success'); setMsg('Receita apagada.'); list.reload(); } catch (e) { setKind('error'); setMsg(e.message); }
  }

  const q = norm(search);
  const rows = (list.data || []).filter((r) => (!filter || r.kind === filter) && (!q || norm(r.name).includes(q)));
  return (
    <>
      <Toolbar actions={canEdit && (
        <>
          <Link to="/assistente?fluxo=receita" className="btn">Criar com o assistente</Link>
          <button className="btn primary" onClick={() => open({})}>+ Nova receita</button>
        </>
      )}>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Tipo de receita">
          <option value="">Todas</option>
          <option value="prato">Pratos</option><option value="sopa">Sopas</option><option value="diario">Todos os dias</option>
        </select>
        <input type="search" className="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Procurar receita…" aria-label="Procurar receita" />
      </Toolbar>
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={list} />
      {list.data && (
        <div className="table-wrap">
          <table className="recipes-table">
            <thead><tr><th>Receita</th>{showMoney && <><th className="num">Custo/dose</th><th className="num">Preço</th><th className="num">Margem</th></>}</tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={showMoney ? 4 : 1} className="muted">Ainda não há receitas.</td></tr>}
              {rows.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => open(r)}>
                  <td data-label="Receita">
                    <button type="button" className="link row-title" onClick={(e) => { e.stopPropagation(); open(r); }}>{r.name}</button>
                    {r.kind !== 'prato' && <small className="muted"> · {KIND_LABEL[r.kind]}</small>}
                  </td>
                  {showMoney && <>
                    <td data-label="Custo/dose" className="num">{fmtEur(r.cost_per_dish)}{r.missing_costs > 0 && <span className="muted" title="Faltam custos de alguns ingredientes"> *</span>}</td>
                    <td data-label="Preço" className="num">{fmtEur(r.sale_price)}</td>
                    <td data-label="Margem" className="num">{r.margin == null ? '—' : `${fmtNum(r.margin)}%`}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {showMoney && list.data?.some((r) => r.missing_costs > 0) && <p className="muted small-text">* faltam custos de alguns ingredientes.</p>}
      {viewing && <RecipeView recipe={viewing} canEdit={canEdit} showMoney={showMoney} onClose={() => setViewing(null)} onEdit={() => open(viewing, true)} onDelete={() => remove(viewing)}
        onPlanned={(t) => { setViewing(null); setKind('success'); setMsg(t); }} />}
      {editing && <RecipeForm recipe={editing} canEdit={canEdit} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); setKind('success'); setMsg(t); list.reload(); }} />}
    </>
  );
}

// Ver uma receita: ingredientes já para as doses do plano (o próximo dia em que o prato é servido), com custo.
// Mudar as doses mostra a diferença; o gerente pode passar essas doses para o plano (no próximo dia ou noutro).
function RecipeView({ recipe, canEdit, showMoney, onClose, onEdit, onDelete, onPlanned }) {
  const { can } = useAuth();
  const s = recipe.summary || {};
  const pd = recipe.plan_doses;
  const base = pd?.portions || 1;
  const [doses, setDoses] = useState(String(base));
  const [step, setStep] = useState('view'); // view | when | conflicts
  const [when, setWhen] = useState(pd?.upcoming ? 'next' : 'other');
  const [date, setDate] = useState(pd?.upcoming ? pd.date : addDays(todayLocal(), 1));
  const [conflicts, setConflicts] = useState(null);
  const [error, setError] = useState('');
  const n = Math.max(1, Math.round(Number(String(doses).replace(',', '.')) || 0));
  const valid = Number(String(doses).replace(',', '.')) >= 1;
  const changed = valid && n !== base;
  const perDose = recipe.items.reduce((t, i) => t + (i.cost || 0), 0);
  const day = when === 'next' && pd?.upcoming ? pd.date : date;

  async function apply(choices = {}) {
    setError('');
    try {
      const r = await addToPlan(recipe.id, [{ date: day, portions: n }], choices);
      if (r.conflicts) { setConflicts(r.conflicts); setStep('conflicts'); return; }
      onPlanned(choices[day] === 'skip' ? 'O plano ficou como estava.' : `${recipe.name}: ${n} doses em ${dayLong(day)}.`);
    } catch (e) { setError(e.message); }
  }

  if (step === 'conflicts') {
    return (
      <Modal title={recipe.name} onClose={onClose}>
        <ConflictChoices conflicts={conflicts} onCancel={() => setStep('view')} onDone={(c) => apply(c)} />
      </Modal>
    );
  }
  return (
    <Modal title={recipe.name} onClose={onClose} wide>
      <p className="muted">{KIND_LABEL[recipe.kind || 'prato']}</p>
      {showMoney && (
        <div className="recipe-stats">
          <div><small className="muted">Custo por dose</small><strong>{fmtEur(s.cost_per_dish ?? perDose)}</strong></div>
          <div><small className="muted">Preço</small><strong>{fmtEur(recipe.sale_price)}</strong></div>
          <div><small className="muted">Margem</small><strong>{s.margin == null ? '—' : `${fmtNum(s.margin)}%`}</strong></div>
          <div><small className="muted">Custo para {n} doses</small><strong>{fmtEur(perDose * n)}</strong></div>
        </div>
      )}
      {recipe.kind === 'diario' ? <p className="muted">Acompanhamento de todos os dias: quantidades gastas por dia.</p> : <div className="doses-box">
        <label className="entry">
          <span>Quantidades para</span>
          <input className="qty" type="number" min="1" max="1000" value={doses} onChange={(e) => setDoses(e.target.value)} aria-label="Doses" />
          <span>doses</span>
        </label>
        <span className="muted small-text">
          {pd ? `${pd.upcoming ? 'No plano de' : 'Da última vez, em'} ${dayLong(pd.date)}: ${pd.portions} doses.` : 'Este prato ainda não está no plano.'}
          {changed && ' Só para ver: a receita não muda.'}
        </span>
      </div>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Ingrediente</th><th className="num">{recipe.kind === 'diario' ? 'Por dia' : `Para ${n} doses`}</th>{changed && <th className="num">Diferença</th>}{showMoney && <th className="num">Custo</th>}</tr></thead>
          <tbody>
            {recipe.items.length === 0 && <tr><td colSpan="4" className="muted">Sem ingredientes.</td></tr>}
            {recipe.items.map((i) => (
              <tr key={i.product_id}>
                <td data-label="Ingrediente">{i.name}</td>
                <td data-label={`Para ${n} doses`} className="num">{fmtQty(i.qty * n, i.unit)}</td>
                {changed && <td data-label="Diferença" className="num">{n > base ? '+' : '−'}{fmtQty(Math.abs(i.qty * (n - base)), i.unit)}</td>}
                {showMoney && <td data-label="Custo" className="num">{i.cost == null ? <span className="muted">sem custo</span> : fmtEur(i.cost * n)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {recipe.scheduled?.length > 0 && <p className="muted small-text">Alteração marcada a partir de {recipe.scheduled.map((x) => fmtDate(x.valid_from)).join(', ')}.</p>}
      {step === 'when' && (
        <div className="when-box">
          <Alert>{error}</Alert>
          <strong>Pôr {n} doses de {recipe.name} no plano:</strong>
          {pd?.upcoming && <label><input type="radio" checked={when === 'next'} onChange={() => setWhen('next')} /> no próximo dia em que é servido ({dayLong(pd.date)})</label>}
          <label><input type="radio" checked={when === 'other'} onChange={() => setWhen('other')} /> noutro dia</label>
          {when === 'other' && <input type="date" value={date} min={todayLocal()} onChange={(e) => setDate(e.target.value)} aria-label="Dia" />}
        </div>
      )}
      <div className="modal-foot">
        {canEdit && step === 'view' && <button className="btn danger" onClick={onDelete}>Apagar</button>}
        <button className="btn" onClick={step === 'when' ? () => setStep('view') : onClose}>{step === 'when' ? 'Voltar' : 'Fechar'}</button>
        {can('plan:write') && changed && step === 'view' && <button className="btn" onClick={() => setStep('when')}>Mudar o plano para {n} doses</button>}
        {step === 'when' && <button className="btn primary" disabled={!day} onClick={() => apply()}>Pôr no plano</button>}
        {canEdit && step === 'view' && <button className="btn primary" onClick={onEdit}>Editar</button>}
      </div>
    </Modal>
  );
}

// Formulário de receita: quantidades escritas para N doses (a app guarda por dose) e sugestão de quantidade por
// ingrediente. Ao editar, as quantidades aparecem para as doses do plano (só para ver) e pergunta-se a partir
// de quando mudam. Pôr a receita num dia faz-se no Planeamento.
function RecipeForm({ recipe, canEdit, onClose, onSaved }) {
  const { can } = useAuth();
  const prods = useLoad(() => get('/products'));
  const avgs = useLoad(() => (canEdit ? get('/recipes/ingredient-averages') : Promise.resolve([])));
  const [products, setProducts] = useState(null);
  useEffect(() => { if (prods.data) setProducts(prods.data); }, [prods.data]);
  const [price, setPrice] = useState(recipe.sale_price ?? '');
  const weeklyEst = recipe.weekly_portions ?? ''; // já não se escreve no formulário (as doses vêm do plano e das vendas)
  const [rkind, setRkind] = useState(recipe.kind || 'prato');
  const [name, setName] = useState(recipe.name);
  const daily = (recipe.kind || 'prato') === 'diario';
  const planDoses = daily ? 1 : (recipe.plan_doses?.portions || 1);
  const [doses, setDoses] = useState(String(recipe.id ? planDoses : 1));
  const [rows, setRows] = useState(() => (recipe.items.length
    ? recipe.items.map((i) => rowFromPerDose(i.product_id, i.qty, i.unit, recipe.id ? planDoses : 1))
    : [{ product_id: '', qty: '', unit: '' }]));
  const [error, setError] = useState('');
  const [step, setStep] = useState('form'); // form | when | conflicts
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);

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

  async function afterSave(id, text) { onSaved(text); }

  async function submit(e) {
    e.preventDefault();
    setError('');
    const b = buildItems(rows, products || [], doses);
    if (b.error) { setError(b.error); return; }
    const body = { name, instructions: recipe.instructions || null, items: b.items, sale_price: price === '' ? null : price, weekly_portions: weeklyEst === '' ? null : weeklyEst, kind: rkind };
    setBusy(true);
    try {
      if (recipe.id) {
        // Só pergunta a partir de quando muda se o prato está no plano (senão não interfere com nada)
        if (!sameItems(b.items, recipe.items) && recipe.plan_doses?.upcoming) { setPending({ body }); setStep('when'); setBusy(false); return; }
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

  return (
    <Modal title={title} onClose={onClose} wide>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <div className="row2">
          <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} required disabled={!canEdit} /></Field>
          <Field label="Aparece no plano em">
            <select value={rkind} onChange={(e) => setRkind(e.target.value)} disabled={!canEdit}>
              <option value="prato">Pratos</option><option value="sopa">Sopas</option><option value="diario">Todos os dias (acompanhamento)</option>
            </select>
          </Field>
        </div>
        {can('stats:read') && (
          <div className="row2">
            <Field label="Preço de venda (€)"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} disabled={!canEdit} placeholder="Ex.: 8,50" /></Field>
            <span />
          </div>
        )}
        <h3>Ingredientes {(rkind === 'diario' || daily)
          ? <small className="muted">(quantidade gasta por dia)</small>
          : recipe.id && <small className="muted">(para {planDoses} dose{planDoses === 1 ? '' : 's'})</small>}</h3>
        {!recipe.id && rkind !== 'diario' && (
          <div className="entry">
            <span>Quantidades para</span>
            <input className="qty" type="number" min="1" max="1000" value={doses} onChange={(e) => changeDoses(e.target.value)} aria-label="Quantidades para quantas doses" />
            <span>dose(s)</span>
            <span className="muted small-text">A app guarda-as por dose.</span>
          </div>
        )}
        {products && (
          <IngredientRows rows={rows} setRows={setRows} products={products} setProducts={setProducts}
            averages={avgs.data || []} doses={doses} canEdit={canEdit} />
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
