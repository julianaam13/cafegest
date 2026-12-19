// Versões das receitas: cada versão (conjunto de ingredientes) vale a partir de uma data (valid_from).
// O plano de um dia usa a versão em vigor nesse dia; o que já passou mantém a receita que se usou.
// A primeira versão de uma receita começa em BASE_DATE, por isso vale para qualquer data.

export const BASE_DATE = '2000-01-01';

const ymd = (d) => String(d ?? BASE_DATE).slice(0, 10);

export function addDays(day, n) {
  const d = new Date(`${ymd(day)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Data de uma refeição do plano (semana a começar à segunda + dia 1..7)
export const entryDate = (weekStart, dayOfWeek) => addDays(weekStart, Number(dayOfWeek) - 1);

// Linhas de recipe_items -> Map(recipe_id -> [{ valid_from, items }]) por ordem de data
export function groupVersions(rows) {
  const by = new Map();
  for (const r of rows) {
    const vf = ymd(r.valid_from);
    if (!by.has(r.recipe_id)) by.set(r.recipe_id, new Map());
    const m = by.get(r.recipe_id);
    if (!m.has(vf)) m.set(vf, []);
    m.get(vf).push(r);
  }
  const out = new Map();
  for (const [id, m] of by) {
    out.set(id, [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([valid_from, items]) => ({ valid_from, items })));
  }
  return out;
}

// Versão em vigor num dia (a última que começou até esse dia)
export function versionAt(versions, day) {
  let cur = null;
  for (const v of versions || []) {
    if (v.valid_from <= day) cur = v;
    else break;
  }
  return cur;
}

export const itemsAt = (grouped, recipeId, day) => versionAt(grouped.get(recipeId), day)?.items || [];

// Ingredientes em vigor num dia, como lista plana (para custos, médias, etc.)
export function currentItems(rows, day) {
  const grouped = groupVersions(rows);
  const out = [];
  for (const id of grouped.keys()) out.push(...itemsAt(grouped, id, day));
  return out;
}

// Diferença nas quantidades precisas quando se troca a receita a partir de uma data.
// entries: [{ date, portions }] dessa receita; versions: versões atuais; items: nova lista por dose.
export function impactOf({ versions, items, entries }) {
  const delta = new Map();
  for (const e of entries) {
    const old = versionAt(versions, e.date)?.items || [];
    const oldBy = new Map(old.map((i) => [i.product_id, Number(i.qty)]));
    const newBy = new Map(items.map((i) => [i.product_id, Number(i.qty)]));
    for (const pid of new Set([...oldBy.keys(), ...newBy.keys()])) {
      const d = ((newBy.get(pid) || 0) - (oldBy.get(pid) || 0)) * Number(e.portions);
      delta.set(pid, (delta.get(pid) || 0) + d);
    }
  }
  return [...delta.entries()]
    .map(([product_id, d]) => ({ product_id, delta: Math.round(d * 1000) / 1000 }))
    .filter((x) => x.delta !== 0);
}
