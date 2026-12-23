import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  Alert, Badge, Field, Loading, Modal, PageHead, WEEKDAYS, addDays, downloadBlob, fmtDate, fmtEur, fmtNum, mondayOf, todayLocal, useLoad, useStored, Notice,
} from '../ui.jsx';
import { buildShoppingPdf, shoppingText } from '../lib/shoppingPdf.js';
import { displayUnit, fmtQty, toBase } from '../lib/units.js';
import {
  ChangeWhen, ConflictChoices, DayPicker, IngredientRows, addToPlan, buildItems, dayLong, dayShort, daysError, okQty, rowFromPerDose, sameItems, copyConflictsOf, mergePrevWeek,
} from '../lib/recipeTools.jsx';

const REASONS = {
  falta_plano: ['red', 'Não chega para o plano'],
  abaixo_minimo_apos_plano: ['orange', 'Fica abaixo do mínimo'],
  stock_baixo: ['orange', 'Stock baixo'],
};

export default function Plan() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const tabs = [['semana', 'Plano da semana'], ['compras', 'Lista de compras'], ...(can('recipes:write') ? [['receitas', 'Receitas']] : [])];
  const [tab, setTab] = useState(tabs.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'semana');
  const [week, setWeek] = useState(mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(params.get('semana') || '') ? params.get('semana') : todayLocal()));

  return (
    <>
      <PageHead title={can('plan:write') ? 'Planeamento e compras' : 'Plano e lista de compras'} />
      <div className="tabs" role="tablist">
        {tabs.map(([k, t]) => (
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
      {tab === 'semana' && <WeekPlan week={week} canEdit={can('plan:write')} showItems={!can('plan:write')} />}
      {tab === 'compras' && <Shopping week={week} canOrder={can('orders:create')} />}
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
    setCopy({ ...copy, step: 'conflicts', conflicts, choices: Object.fromEntries(conflicts.map((c) => [c.key, 'mine'])) });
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
                            <ul className="items-list">{e.items.map((it) => <li key={it.product_id}>{it.name} <span className="muted">{fmtQty(it.qty, it.unit)}</span></li>)}</ul>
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
    const src = (canOrder ? lines : buyLines).map((l) => (isQty(qtys[l.key]) && l.supplier_kind === 'encomenda' ? { ...l, qty: fmtQty(baseQty(l, qtys[l.key]), l.unit), typed: true } : { ...l, qty: fmtQty(l.to_buy, l.unit) }));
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
      <Notice kind={kind}>{msg}</Notice>
      <Loading state={list} />
      {d && (
        <>
          {!d.has_plan && <Alert kind="info">Esta semana ainda não tem plano. A lista mostra só os produtos abaixo do mínimo.</Alert>}
          {canOrder && d.covered.length > 0 && (
            <Alert kind="info">{d.covered.length} produto(s) já encomendado(s) e fora da lista: {d.covered.map((c) => c.name).join(', ')}. <Link to="/encomendas">Ir para encomendas →</Link></Alert>
          )}
          {(canOrder ? lines : buyLines).length === 0 && <p className="card">Nada para comprar.</p>}

          {canOrder && orderLines.length > 0 && (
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
            {canOrder && <button className="btn primary" onClick={createOrders} disabled={!typed.length}>Encomendar ({typed.length})</button>}
          </div>
        </>
      )}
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

  async function open(r, edit = false) {
    if (!r.id) return setEditing({ name: '', instructions: '', items: [], sale_price: '', weekly_portions: '', kind: 'prato' });
    try {
      const full = await get(`/recipes/${r.id}`);
      if (edit) { setViewing(null); setEditing(full); } else setViewing({ ...full, summary: list.data?.find((x) => x.id === r.id) });
    } catch (e) { setKind('error'); setMsg(e.message); }
  }
  // Vindo do assistente ("Ver na página de receitas"): abre logo essa receita
  useEffect(() => { if (openId) open({ id: openId }); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(r) {
    if (!window.confirm(`Apagar a receita "${r.name}"? Também sai dos planos semanais.`)) return;
    try { await del(`/recipes/${r.id}`); setViewing(null); setKind('success'); setMsg('Receita apagada.'); list.reload(); } catch (e) { setKind('error'); setMsg(e.message); }
  }

  const rows = (list.data || []).filter((r) => !filter || r.kind === filter);
  return (
    <>
      <div className="actions tab-actions">
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Tipo de receita">
          <option value="">Todas</option>
          <option value="prato">Pratos</option><option value="sopa">Sopas</option><option value="diario">Todos os dias</option>
        </select>
        {canEdit && <button className="btn primary" onClick={() => open({})}>+ Nova receita</button>}
        {canEdit && <Link to="/assistente?fluxo=receita" className="btn">Criar com o assistente</Link>}
      </div>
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
      {viewing && <RecipeView recipe={viewing} canEdit={canEdit} showMoney={showMoney} onClose={() => setViewing(null)} onEdit={() => open(viewing, true)} onDelete={() => remove(viewing)} />}
      {editing && <RecipeForm recipe={editing} canEdit={canEdit} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); setKind('success'); setMsg(t); list.reload(); }} />}
    </>
  );
}

// Ver uma receita: ingredientes de uma dose com quantidade e custo (quantidade x custo médio)
function RecipeView({ recipe, canEdit, showMoney, onClose, onEdit, onDelete }) {
  const s = recipe.summary || {};
  const total = recipe.items.reduce((t, i) => t + (i.cost || 0), 0);
  return (
    <Modal title={recipe.name} onClose={onClose} wide>
      <p className="muted">{KIND_LABEL[recipe.kind || 'prato']}{recipe.instructions ? ` · ${recipe.instructions}` : ''}</p>
      {showMoney && (
        <div className="recipe-stats">
          <div><small className="muted">Custo por dose</small><strong>{fmtEur(s.cost_per_dish ?? total)}</strong></div>
          <div><small className="muted">Preço</small><strong>{fmtEur(recipe.sale_price)}</strong></div>
          <div><small className="muted">Margem</small><strong>{s.margin == null ? '—' : `${fmtNum(s.margin)}%`}</strong></div>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Ingrediente (1 dose)</th><th className="num">Quantidade</th>{showMoney && <th className="num">Custo</th>}</tr></thead>
          <tbody>
            {recipe.items.length === 0 && <tr><td colSpan="3" className="muted">Sem ingredientes.</td></tr>}
            {recipe.items.map((i) => (
              <tr key={i.product_id}>
                <td data-label="Ingrediente">{i.name}</td>
                <td data-label="Quantidade" className="num">{fmtQty(i.qty, i.unit)}</td>
                {showMoney && <td data-label="Custo" className="num">{i.cost == null ? <span className="muted">sem custo</span> : fmtEur(i.cost)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {recipe.scheduled?.length > 0 && <p className="muted small-text">Alteração marcada a partir de {recipe.scheduled.map((x) => fmtDate(x.valid_from)).join(', ')}.</p>}
      <div className="modal-foot">
        {canEdit && <button className="btn danger" onClick={onDelete}>Apagar</button>}
        <button className="btn" onClick={onClose}>Fechar</button>
        {canEdit && <button className="btn primary" onClick={onEdit}>Editar</button>}
      </div>
    </Modal>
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
  const [rkind, setRkind] = useState(recipe.kind || 'prato');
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
    const body = { name, instructions: instructions || null, items: b.items, sale_price: price === '' ? null : price, weekly_portions: weeklyEst === '' ? null : weeklyEst, kind: rkind };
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
