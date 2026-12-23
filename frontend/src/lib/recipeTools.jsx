// Peças partilhadas entre a página de receitas/plano e o assistente:
// ingredientes com sugestão de quantidade, escolha de dias com doses, conflitos no plano,
// "a partir de quando" muda a receita e o impacto da alteração.
import { useEffect, useState } from 'react';
import { post } from '../api.js';
import { Alert, DEFAULT_CATEGORIES, UNITS, WEEKDAYS, addDays, fmtDate, fmtEur, fmtNum, mondayOf, todayLocal } from '../ui.jsx';
import { fmtQty } from './units.js';

export const toNum = (v) => Number(String(v ?? '').trim().replace(',', '.'));
export const okQty = (v) => String(v ?? '').trim() !== '' && Number.isFinite(toNum(v)) && toNum(v) > 0;
export const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// ---------- Datas ----------
const SHORT = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
export const weekdayIdx = (ymd) => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7;
export const dayShort = (ymd) => `${SHORT[weekdayIdx(ymd)]} ${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
export const dayLong = (ymd) => `${WEEKDAYS[weekdayIdx(ymd)]}, ${fmtDate(ymd)}`;

// ---------- Unidades: kg/g e l/ml ----------
const SUB = { kg: ['g', 1000], l: ['ml', 1000] };
export const unitOptions = (unit) => (SUB[unit] ? [unit, SUB[unit][0]] : [unit]);
export const factorOf = (base, unit) => (SUB[base] && SUB[base][0] === unit ? SUB[base][1] : 1);
// Quantidade por dose (na unidade do produto) -> linha a mostrar para N doses (g/ml se for < 1 kg/l)
export function rowFromPerDose(productId, perDose, unit, doses) {
  const total = Number(perDose) * doses;
  const sub = SUB[unit] && total < 1 ? SUB[unit][0] : unit;
  return { product_id: productId, qty: fmtNum(total * factorOf(unit, sub)), unit: sub };
}

// Linhas escritas (quantidade para N doses) -> ingredientes por dose para a API
export function buildItems(rows, products, doses) {
  const n = Math.round(toNum(doses));
  if (!(n >= 1 && n <= 1000)) return { error: 'Indique para quantas doses são as quantidades (1 a 1000).' };
  const used = rows.filter((r) => r.product_id || String(r.qty || '').trim());
  if (!used.length) return { error: 'Acrescente pelo menos um ingrediente.' };
  const merged = new Map();
  for (const r of used) {
    if (!r.product_id) return { error: 'Escolha o produto de cada ingrediente.' };
    if (!okQty(r.qty)) return { error: 'Cada ingrediente precisa de uma quantidade maior que zero.' };
    const p = products.find((x) => x.id === Number(r.product_id));
    const perDose = toNum(r.qty) / factorOf(p?.unit, r.unit || p?.unit) / n;
    const q = Math.round(perDose * 1000) / 1000;
    if (q <= 0) return { error: `A quantidade de ${p?.name || 'um ingrediente'} é demasiado pequena para ${n} doses.` };
    merged.set(Number(r.product_id), Math.round(((merged.get(Number(r.product_id)) || 0) + q) * 1000) / 1000);
  }
  return { items: [...merged.entries()].map(([product_id, qty]) => ({ product_id, qty })) };
}

export const sameItems = (a, b) => a.length === b.length
  && a.every((x) => b.some((y) => Number(y.product_id) === Number(x.product_id) && Math.abs(Number(y.qty) - Number(x.qty)) < 0.0005));

// ---------- Ingredientes (quantidades para N doses, com sugestão) ----------
// averages: [{ product_id, avg_qty }] (média por dose nas receitas atuais)
export function IngredientRows({ rows, setRows, products, setProducts, averages = [], doses, canEdit = true }) {
  const n = Math.round(toNum(doses)) || 1;
  const set = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const prod = (id) => products.find((p) => p.id === Number(id));
  const avg = (id) => averages.find((a) => a.product_id === Number(id));
  const choices = products.filter((p) => p.track_mode !== 'nivel');

  return (
    <div className="ingredients">
      {rows.map((r, i) => {
        const p = prod(r.product_id);
        const a = p && avg(p.id);
        return (
          <div className="ingredient" key={i}>
            <div className="entry">
              <ProductSearch products={choices} value={r.product_id} disabled={!canEdit} label={`Ingrediente ${i + 1}`}
                onPick={(np) => set(i, { product_id: np.id, unit: np.unit || '', creating: false, newName: '' })}
                onCreate={canEdit ? (text) => set(i, { product_id: '', creating: true, newName: text }) : null} />
              <input className="qty" inputMode="decimal" value={r.qty} disabled={!canEdit} aria-label={`Quantidade de ${p?.name || `ingrediente ${i + 1}`} para ${n} doses`}
                onChange={(e) => set(i, { qty: e.target.value })} />
              {p && (
                <select className="unit" value={r.unit || p.unit} disabled={!canEdit || unitOptions(p.unit).length < 2} aria-label="Unidade"
                  onChange={(e) => set(i, { unit: e.target.value })}>
                  {unitOptions(p.unit).map((u) => <option key={u}>{u}</option>)}
                </select>
              )}
              {canEdit && <button type="button" className="icon" aria-label="Remover ingrediente" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>}
            </div>
            {canEdit && a && (
              <div className="hint">
                Nos seus pratos usa em média {fmtQty(a.avg_qty, p.unit)} por dose ({fmtQty(a.avg_qty * n, p.unit)} para {n}).{' '}
                <button type="button" className="linkish" onClick={() => set(i, rowFromPerDose(p.id, a.avg_qty, p.unit, n))}>Usar</button>
              </div>
            )}
            {r.creating && (
              <NewProduct
                initialName={r.newName || ''}
                onCancel={() => set(i, { creating: false })}
                onCreated={(np) => { setProducts?.([...products, np].sort((x, y) => x.name.localeCompare(y.name, 'pt'))); set(i, { product_id: np.id, unit: np.unit, creating: false }); }}
              />
            )}
          </div>
        );
      })}
      {canEdit && <button type="button" className="btn small" onClick={() => setRows([...rows, { product_id: '', qty: '', unit: '' }])}>+ Ingrediente</button>}
    </div>
  );
}

// Campo para escrever o nome do ingrediente: sugere produtos do stock e, se não existir, "Criar «X»"
export function ProductSearch({ products, value, onPick, onCreate, disabled, label }) {
  const current = products.find((p) => p.id === Number(value));
  const [text, setText] = useState(current?.name || '');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  useEffect(() => { setText(current?.name || ''); }, [current?.name]);
  const q = norm(text);
  const matches = (q ? products.filter((p) => norm(p.name).includes(q)) : products)
    .sort((a, b) => (norm(a.name).startsWith(q) ? 0 : 1) - (norm(b.name).startsWith(q) ? 0 : 1) || a.name.localeCompare(b.name, 'pt'))
    .slice(0, 8);
  const exact = products.some((p) => norm(p.name) === q);
  const options = [...matches.map((p) => ({ p })), ...(onCreate && q && !exact ? [{ create: text.trim() }] : [])];
  const choose = (o) => {
    setOpen(false);
    if (o.p) { setText(o.p.name); onPick(o.p); } else onCreate(o.create);
  };
  return (
    <div className="combo">
      <input value={text} disabled={disabled} aria-label={label} placeholder="Escreva o produto…" autoComplete="off"
        role="combobox" aria-expanded={open} aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onBlur={() => { setOpen(false); if (current && text !== current.name) setText(current.name); }}
        onChange={(e) => { setText(e.target.value); setOpen(true); setHi(0); }}
        onKeyDown={(e) => {
          if (!open || !options.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(options.length - 1, h + 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
          if (e.key === 'Enter') { e.preventDefault(); choose(options[hi]); }
          if (e.key === 'Escape') setOpen(false);
        }} />
      {open && !disabled && options.length > 0 && (
        <ul className="combo-list" role="listbox">
          {options.map((o, k) => (
            <li key={o.p ? o.p.id : '__new'} role="option" aria-selected={k === hi} className={`${k === hi ? 'hi' : ''} ${o.create ? 'create' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); choose(o); }}>
              {o.p ? <>{o.p.name} <small className="muted">{o.p.unit}</small></> : <>Criar «{o.create}»</>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Criar um produto sem sair da receita (fica no stock com quantidade 0)
export function NewProduct({ initialName = '', onCreated, onCancel }) {
  const [name, setName] = useState(initialName);
  const [unit, setUnit] = useState('kg');
  const [category, setCategory] = useState('Por classificar');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function create() {
    if (!name.trim()) { setError('Escreva o nome do produto.'); return; }
    setBusy(true); setError('');
    try {
      const r = await post('/products', { name: name.trim(), category, unit, min_qty: 0 });
      onCreated({ id: r.id, name: name.trim(), unit, category, track_mode: 'quantidade' });
    } catch (e) { setError(e.message); setBusy(false); }
  }
  return (
    <div className="new-product card">
      <strong>Produto novo</strong>
      <div className="entry">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do produto" maxLength={100} aria-label="Nome do produto novo" />
        <select value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="Unidade do produto novo">{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria do produto novo">
          {['Por classificar', ...DEFAULT_CATEGORIES].map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      <Alert>{error}</Alert>
      <div className="actions">
        <button type="button" className="btn small primary" onClick={create} disabled={busy}>Criar produto</button>
        <button type="button" className="btn small" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </div>
  );
}

// ---------- Dias do plano (esta semana, a próxima ou outra data), com doses ----------
// days: [{ date, portions }]. Os dias que já passaram não se escolhem.
export function DayPicker({ days, onChange, defaultPortions, today = todayLocal() }) {
  const [same, setSame] = useState(true);
  const [other, setOther] = useState('');
  const base = Math.max(1, Math.round(toNum(defaultPortions)) || 1);
  const mon = mondayOf(today);
  const has = (d) => days.some((x) => x.date === d);
  const sorted = (list) => [...list].sort((a, b) => (a.date < b.date ? -1 : 1));
  const toggle = (d) => onChange(has(d) ? days.filter((x) => x.date !== d) : sorted([...days, { date: d, portions: base }]));

  // Com "mesmas doses", todos os dias ficam com as doses da receita
  useEffect(() => {
    if (same && days.some((d) => Number(d.portions) !== base)) onChange(days.map((d) => ({ ...d, portions: base })));
  }, [same, base, days, onChange]);

  return (
    <div className="day-picker">
      {[['Esta semana', mon], ['Próxima semana', addDays(mon, 7)]].map(([label, start]) => (
        <div key={start}>
          <div className="muted small-text">{label}</div>
          <div className="day-row">
            {Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => (
              <button type="button" key={d} className={`day-btn${has(d) ? ' on' : ''}`} disabled={d < today}
                aria-pressed={has(d)} title={d < today ? 'Este dia já passou' : dayLong(d)} onClick={() => toggle(d)}>{dayShort(d)}</button>
            ))}
          </div>
        </div>
      ))}
      <div className="entry">
        <span className="muted">Outra data</span>
        <input type="date" min={today} value={other} onChange={(e) => setOther(e.target.value)} aria-label="Outra data" />
        <button type="button" className="btn small" disabled={!other || other < today || has(other)} onClick={() => { toggle(other); setOther(''); }}>Acrescentar</button>
      </div>
      {days.length > 0 && (
        <>
          <label className="check">
            <input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} />
            {' '}Mesmas doses ({base}) em todos os dias
          </label>
          <ul className="list day-list">
            {days.map((d) => (
              <li key={d.date}>
                <span>{dayLong(d.date)}</span>
                <span>
                  {same ? <span className="muted">{d.portions} doses</span> : (
                    <><input className="qty" type="number" min="1" max="1000" value={d.portions} aria-label={`Doses em ${dayShort(d.date)}`}
                      onChange={(e) => onChange(days.map((x) => (x.date === d.date ? { ...x, portions: e.target.value } : x)))} /> doses</>
                  )}
                  <button type="button" className="icon" aria-label={`Tirar ${dayShort(d.date)}`} onClick={() => toggle(d.date)}>✕</button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function daysError(days) {
  for (const d of days) {
    const n = Number(d.portions);
    if (!Number.isInteger(n) || n < 1 || n > 1000) return `Doses inválidas em ${dayShort(d.date)} (1 a 1000).`;
  }
  return '';
}

// Acrescenta o prato aos dias. Se já lá estiver, devolve { conflicts } para o utilizador escolher.
// choices: { 'AAAA-MM-DD': 'sum' | 'replace' | 'skip' }
export async function addToPlan(recipeId, days, choices = {}) {
  const entries = days.filter((d) => choices[d.date] !== 'skip').map((d) => ({
    date: d.date, recipe_id: recipeId, portions: Number(d.portions), ...(choices[d.date] ? { on_conflict: choices[d.date] } : {}),
  }));
  if (!entries.length) return { added: 0, updated: 0 };
  try {
    return await post('/plans/entries', { entries });
  } catch (e) {
    if (e.details?.code === 'PLAN_CONFLICT') return { conflicts: e.details.conflicts };
    throw e;
  }
}

// O mesmo prato já está no dia: somar, substituir ou tirar esse dia
export function ConflictChoices({ conflicts, onDone, onCancel }) {
  const [choice, setChoice] = useState(() => Object.fromEntries(conflicts.map((c) => [c.date, 'sum'])));
  return (
    <div className="conflicts">
      <p><strong>Este prato já está planeado {conflicts.length > 1 ? 'nalguns dos dias escolhidos' : 'nesse dia'}.</strong></p>
      {conflicts.map((c) => (
        <fieldset key={c.date} className="conflict">
          <legend>{dayLong(c.date)}</legend>
          <div>Já tem <strong>{c.recipe_name} — {c.existing_portions} doses</strong>. Pediu {c.new_portions} doses.</div>
          <div className="seg">
            {[['sum', `Somar (fica ${c.existing_portions + c.new_portions})`], ['replace', `Substituir (fica ${c.new_portions})`], ['skip', 'Tirar este dia (fica como está)']].map(([k, l]) => (
              <label key={k}><input type="radio" name={`c-${c.date}`} checked={choice[c.date] === k} onChange={() => setChoice({ ...choice, [c.date]: k })} /> {l}</label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="actions">
        <button type="button" className="btn primary" onClick={() => onDone(choice)}>Continuar</button>
        <button type="button" className="btn" onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  );
}

// ---------- Editar uma receita: a partir de quando, e o que muda ----------
// recipe: { id, scheduled: [{ valid_from }] }; items: ingredientes novos por dose.
export function ChangeWhen({ recipe, items, onConfirm, onBack, busy }) {
  const today = todayLocal();
  const [when, setWhen] = useState('hoje');
  const [date, setDate] = useState(addDays(today, 1));
  const from = when === 'hoje' ? today : date;
  const later = (recipe.scheduled || []).filter((s) => s.valid_from > from);
  const [future, setFuture] = useState('replace');
  const [impact, setImpact] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setImpact(null); setError('');
    if (!from || from < today) return undefined;
    post('/recipes/impact', { recipe_id: recipe.id, items, valid_from: from, replace_future: future === 'replace' })
      .then((r) => { if (live) setImpact(r); })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [recipe.id, items, from, future, today]);

  return (
    <div className="change-when">
      <p><strong>A partir de quando mudam os ingredientes?</strong></p>
      <div className="seg">
        <label><input type="radio" name="when" checked={when === 'hoje'} onChange={() => setWhen('hoje')} /> A partir de hoje</label>
        <label><input type="radio" name="when" checked={when === 'data'} onChange={() => setWhen('data')} /> A partir de outra data</label>
        {when === 'data' && <input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Data de início" />}
      </div>
      <p className="muted small-text">Os dias antes desta data continuam com a receita antiga. O nome, o preço e o modo de preparação mudam já.</p>
      {later.length > 0 && (
        <div className="seg">
          <div>Já existe uma alteração marcada para {later.map((s) => fmtDate(s.valid_from)).join(', ')}.</div>
          <label><input type="radio" name="future" checked={future === 'replace'} onChange={() => setFuture('replace')} /> Substituir essa alteração por esta</label>
          <label><input type="radio" name="future" checked={future === 'keep'} onChange={() => setFuture('keep')} /> Manter essa (esta vale só até lá)</label>
        </div>
      )}
      <Alert>{error}</Alert>
      {impact ? <ImpactSummary impact={impact} /> : !error && <p className="muted">A calcular o que muda…</p>}
      <div className="actions">
        <button type="button" className="btn primary" disabled={busy || !from || from < today}
          onClick={() => onConfirm({ valid_from: from, ...(later.length ? (future === 'replace' ? { replace_future: true } : { keep_future: true }) : {}) })}>
          {busy ? 'A guardar…' : 'Guardar alteração'}
        </button>
        <button type="button" className="btn" onClick={onBack} disabled={busy}>Voltar</button>
      </div>
    </div>
  );
}

export function ImpactSummary({ impact }) {
  const days = impact.days || [];
  return (
    <div className="impact">
      {days.length
        ? <p>Esta receita está no plano em {days.length} dia(s) a partir de {fmtDate(impact.valid_from)}: {days.map((d) => `${dayShort(d.date)} (${d.portions} doses)`).join(', ')}.</p>
        : <p>Não está no plano a partir de {fmtDate(impact.valid_from)}: a lista de compras não muda.</p>}
      {impact.changes?.length > 0 && (
        <ul>
          {impact.changes.map((c) => (
            <li key={c.product_id}>{c.delta > 0 ? 'Mais' : 'Menos'} {fmtQty(Math.abs(c.delta), c.unit)} de {c.name} na lista de compras</li>
          ))}
        </ul>
      )}
      {impact.cost_after != null && (
        <p>Custo por dose: {impact.cost_before != null ? `${fmtEur(impact.cost_before)} → ` : ''}{fmtEur(impact.cost_after)}{impact.missing_costs > 0 ? ' (faltam custos de alguns ingredientes)' : ''}</p>
      )}
      <p className="muted small-text">O stock não muda: só a lista de compras, as necessidades do plano e os custos.</p>
    </div>
  );
}

// ---------- Copiar a semana anterior (página do plano e assistente) ----------
// entries/prevE: [{ day_of_week, recipe_id, portions }]; isPastDay(day) -> o dia já passou nesta semana
export function copyConflictsOf({ entries, prevE, isPastDay }) {
  return prevE.map((p) => {
    const m = entries.find((x) => !isPastDay(x.day_of_week) && x.day_of_week === p.day_of_week && x.recipe_id === p.recipe_id);
    // com as mesmas doses não há nada a decidir: fica como está
    return m && Number(m.portions) !== Number(p.portions) ? { key: `${p.day_of_week}:${p.recipe_id}`, day: p.day_of_week, recipe_id: p.recipe_id, mine: Number(m.portions), prev: Number(p.portions) } : null;
  }).filter(Boolean);
}
// mode 'replace': os dias que faltam ficam iguais à semana anterior; 'keep': junta, e nos pratos repetidos
// choices[key] = 'mine' (fica o que está), 'prev' (fica o da semana anterior) ou 'sum'. Os dias passados não mudam.
export function mergePrevWeek({ entries, prevE, isPastDay, mode, choices = {} }) {
  const past = entries.filter((e) => isPastDay(e.day_of_week));
  if (mode === 'replace') return [...past, ...prevE.map((e) => ({ ...e }))];
  const next = entries.filter((e) => !isPastDay(e.day_of_week) && e.recipe_id).map((e) => ({ ...e }));
  for (const p of prevE) {
    const i = next.findIndex((x) => x.day_of_week === p.day_of_week && x.recipe_id === p.recipe_id);
    if (i < 0) { next.push({ ...p }); continue; }
    const c = choices[`${p.day_of_week}:${p.recipe_id}`];
    if (c === 'prev') next[i].portions = p.portions;
    if (c === 'sum') next[i].portions = Math.min(1000, Number(next[i].portions) + Number(p.portions));
  }
  return [...past, ...next];
}

// ---------- Escolher dias para um prato, confirmar e resolver pratos repetidos ----------
export function PlanDays({ rec, doses, onCancel, onDone }) {
  const [days, setDays] = useState([]);
  const [stage, setStage] = useState('pick'); // pick | confirm | conflicts
  const [conflicts, setConflicts] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(choices = {}) {
    setBusy(true); setError('');
    try {
      const r = await addToPlan(rec.id, days, choices);
      if (r.conflicts) { setConflicts(r.conflicts); setStage('conflicts'); setBusy(false); return; }
      const n = days.filter((d) => choices[d.date] !== 'skip').length;
      onDone(n ? `Pronto: "${rec.name}" está no plano em ${n} dia(s).` : 'Não acrescentei nenhum dia.');
    } catch (e) { setError(e.message); setBusy(false); }
  }

  if (stage === 'conflicts') return <ConflictChoices conflicts={conflicts} onDone={send} onCancel={onCancel} />;
  if (stage === 'confirm') {
    return (
      <div className="review">
        <p>Vou acrescentar <strong>{rec.name}</strong>:</p>
        <ul className="plain">{days.map((d) => <li key={d.date}>{dayLong(d.date)}: {d.portions} doses</li>)}</ul>
        <Alert>{error}</Alert>
        <div className="actions">
          <button type="button" className="btn primary" onClick={() => send()} disabled={busy}>Confirmar</button>
          <button type="button" className="btn" onClick={() => setStage('pick')} disabled={busy}>Corrigir</button>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancelar</button>
        </div>
      </div>
    );
  }
  return (
    <div className="review">
      <DayPicker days={days} onChange={setDays} defaultPortions={doses} />
      <Alert>{error}</Alert>
      <div className="actions">
        <button type="button" className="btn primary" disabled={!days.length} onClick={() => { const e = daysError(days); if (e) setError(e); else { setError(''); setStage('confirm'); } }}>Continuar</button>
        <button type="button" className="btn" onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  );
}
