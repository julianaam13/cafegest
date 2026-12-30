import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound } from '../lib/errors.js';
import { can } from '../permissions.js';
import { recipeCost, weeklyNeeds, weeklyPortions } from '../lib/costs.js';
import { checkSalePrice, enforcePrice } from '../lib/pricing.js';
import { todayStr } from '../lib/http.js';
import { BASE_DATE, currentItems, groupVersions, impactOf, versionAt } from '../lib/recipeVersions.js';

// Receitas/pratos: cada receita tem ingredientes com a quantidade necessária por dose.
// Os ingredientes têm versões (valid_from): uma alteração pode começar hoje ou numa data futura,
// e os dias que já passaram mantêm a receita que se usou.
// Onde a receita aparece no plano: pratos, sopas ou "todos os dias" (acompanhamentos diários)
export const KINDS = ['prato', 'sopa', 'diario'];

export default function recipeRoutes({ db, config, audit, requirePerm }) {
  const r = Router();
  const today = () => todayStr(config.timezone);

  function parseItems(raw) {
    if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'A receita precisa de pelo menos um ingrediente');
    if (raw.length > 60) throw new HttpError(400, 'Demasiados ingredientes (máximo 60)');
    const seen = new Set();
    return raw.map((it, i) => {
      const productId = v.id(it?.product_id, `ingrediente ${i + 1}: produto`);
      if (seen.has(productId)) throw new HttpError(400, 'Ingrediente repetido na receita');
      seen.add(productId);
      // 3 casas decimais (a BD guarda assim): 1 kg para 3 doses = 0,333 kg por dose
      const qty = Math.round(v.quantity(it?.qty, `ingrediente ${i + 1}: quantidade por dose`) * 1000) / 1000;
      if (qty <= 0) throw new HttpError(400, `Ingrediente ${i + 1}: quantidade por dose demasiado pequena`);
      return { product_id: productId, qty };
    });
  }

  function parseBody(b) {
    const name = v.str(b.name, 'nome', { max: 100 });
    const instructions = v.str(b.instructions, 'instruções', { max: 5000, optional: true });
    const items = parseItems(b.items);
    const price = b.sale_price === undefined || b.sale_price === null || b.sale_price === '' ? null : v.quantity(b.sale_price, 'preço de venda', { allowZero: true, max: 10000 });
    const weekly = b.weekly_portions === undefined || b.weekly_portions === null || b.weekly_portions === '' ? null : v.integer(b.weekly_portions, 'pratos por semana', { min: 0, max: 100000 });
    const kind = b.kind === undefined || b.kind === null || b.kind === '' ? 'prato' : v.oneOf(b.kind, KINDS, 'tipo');
    return { name, instructions, items, price, weekly, kind };
  }

  // Preço de venda do prato: recusado se absurdo; pede confirmação se fica abaixo do custo por dose
  async function checkRecipePrice(rec, confirmed) {
    if (rec.price === null || rec.kind === 'diario') return;
    let cost = null;
    if (rec.items.length) {
      const ids = rec.items.map((i) => i.product_id);
      const rows = await db.query(`SELECT id, unit_cost FROM products WHERE id IN (${ids.map(() => '?').join(', ')})`, ids);
      const by = new Map((rows || []).map((x) => [x.id, x.unit_cost]));
      cost = recipeCost(rec.items.map((i) => ({ qty: i.qty, unit_cost: by.get(i.product_id) ?? null }))).cost || null;
    }
    enforcePrice(checkSalePrice({ salePrice: rec.price, unitCost: cost, costLabel: 'custo por dose' }), confirmed);
  }

  async function writeItems(q, recipeId, items, validFrom = BASE_DATE) {
    await q('DELETE FROM recipe_items WHERE recipe_id = ? AND valid_from = ?', [recipeId, validFrom]);
    for (const it of items) {
      await q('INSERT INTO recipe_items (recipe_id, valid_from, product_id, qty) VALUES (?, ?, ?, ?)', [recipeId, validFrom, it.product_id, it.qty]);
    }
  }

  // Ingredientes de todas as receitas em vigor hoje, com o custo médio de cada produto
  async function itemsToday(cols = 'ri.recipe_id, ri.valid_from, ri.product_id, ri.qty, p.unit_cost') {
    return currentItems(await db.query(`SELECT ${cols} FROM recipe_items ri JOIN products p ON p.id = ri.product_id`), today());
  }

  r.get('/recipes', requirePerm('recipes:read'), ah(async (req, res) => {
    const rows = await db.query(
      'SELECT r.id, r.name, r.instructions, r.sale_price, r.weekly_portions, r.kind FROM recipes r ORDER BY r.name',
    );
    const items = await itemsToday();
    const count = new Map();
    for (const it of items) count.set(it.recipe_id, (count.get(it.recipe_id) || 0) + 1);
    for (const x of rows) x.n_items = count.get(x.id) || 0;
    if (!can(req.user.role, 'stats:read')) {
      return res.json(rows.map(({ sale_price, ...x }) => x)); // preços e custos só para o gerente
    }
    const by = new Map();
    for (const it of items) { if (!by.has(it.recipe_id)) by.set(it.recipe_id, []); by.get(it.recipe_id).push(it); }
    return res.json(rows.map((x) => {
      const c = recipeCost(by.get(x.id) || []);
      const price = x.sale_price === null ? null : Number(x.sale_price);
      return { ...x, sale_price: price, cost_per_dish: c.cost, missing_costs: c.missing, margin: price ? Math.round(((price - c.cost) / price) * 10000) / 100 : null };
    }));
  }));

  // Ingredientes gastos por semana: pratos/semana = média das vendas reais, contando só as semanas em que o prato
  // teve vendas registadas (nas últimas 8); sem vendas, a estimativa da receita.
  r.get('/recipes/weekly-needs', requirePerm('recipes:read'), ah(async (req, res) => {
    const weeks = 8;
    const to = todayStr(config.timezone);
    const from = new Date(Date.parse(`${to}T00:00:00Z`) - (weeks * 7 - 1) * 86400000).toISOString().slice(0, 10);
    const recs = await db.query('SELECT id, name, weekly_portions FROM recipes ORDER BY name');
    const sold = await db.query('SELECT recipe_id, SUM(qty_sold) AS n, COUNT(DISTINCT YEARWEEK(sale_date, 3)) AS w FROM dish_sales WHERE sale_date BETWEEN ? AND ? GROUP BY recipe_id', [from, to]);
    const soldBy = new Map(sold.map((x) => [x.recipe_id, Number(x.n)]));
    const weeksBy = new Map(sold.map((x) => [x.recipe_id, Number(x.w) || 1]));
    const items = await itemsToday('ri.recipe_id, ri.valid_from, ri.product_id, ri.qty, p.name, p.unit, p.unit_cost, p.qty AS stock');
    const stockBy = new Map(items.map((x) => [x.product_id, Number(x.stock)]));
    const showCost = can(req.user.role, 'stats:read');
    const list = recs.map((x) => ({
      id: x.id, name: x.name,
      ...weeklyPortions({ soldInPeriod: soldBy.get(x.id) || 0, weeks: weeksBy.get(x.id) || 1, estimate: x.weekly_portions }),
      weeks_with_sales: weeksBy.get(x.id) || 0,
      items: items.filter((i) => i.recipe_id === x.id).map((i) => ({ ...i, unit_cost: showCost ? i.unit_cost : null })),
    })).filter((x) => x.portions > 0);
    const out = weeklyNeeds(list, stockBy);
    if (!showCost) out.totals = out.totals.map(({ unit_cost, week_cost, ...t }) => t);
    res.json({ weeks, ...out });
  }));

  // Quantidade média por dose de cada produto nas receitas atuais (sugestão ao escrever uma receita)
  r.get('/recipes/ingredient-averages', requirePerm('recipes:read'), ah(async (req, res) => {
    const items = await itemsToday('ri.recipe_id, ri.valid_from, ri.product_id, ri.qty, p.unit');
    // Os acompanhamentos de todos os dias guardam a quantidade por dia (não por dose): não entram na média.
    const daily = new Set((await db.query("SELECT id FROM recipes WHERE kind = 'diario'")).map((x) => x.id));
    const by = new Map();
    for (const it of items) {
      if (daily.has(it.recipe_id)) continue;
      const x = by.get(it.product_id) || { product_id: it.product_id, unit: it.unit, sum: 0, n: 0 };
      x.sum += Number(it.qty); x.n += 1;
      by.set(it.product_id, x);
    }
    res.json([...by.values()].map(({ sum, ...x }) => ({ ...x, avg_qty: Math.round((sum / x.n) * 1000) / 1000 })));
  }));

  // O que muda se a receita passar a ter estes ingredientes a partir de uma data:
  // dias do plano afetados, diferença nas quantidades a comprar e custo por dose antes/depois.
  r.post('/recipes/impact', requirePerm('recipes:write'), ah(async (req, res) => {
    const b = req.body || {};
    const items = parseItems(b.items);
    const from = b.valid_from ? v.date(b.valid_from, 'data de início') : today();
    if (from < today()) throw new HttpError(400, 'A alteração não pode começar num dia que já passou');
    const recipeId = b.recipe_id ? v.id(b.recipe_id, 'receita') : null;
    let versions = [];
    let entries = [];
    if (recipeId) {
      const rows = await db.query('SELECT recipe_id, valid_from, product_id, qty FROM recipe_items WHERE recipe_id = ?', [recipeId]);
      versions = groupVersions(rows).get(recipeId) || [];
      entries = (await db.query(
        `SELECT DATE_FORMAT(DATE_ADD(p.week_start, INTERVAL e.day_of_week - 1 DAY), '%Y-%m-%d') AS date, e.portions
           FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id
          WHERE e.recipe_id = ? AND DATE_ADD(p.week_start, INTERVAL e.day_of_week - 1 DAY) >= ?
          ORDER BY date`,
        [recipeId, from],
      )).map((e) => ({ date: String(e.date).slice(0, 10), portions: Number(e.portions) }));
      // Sem substituir uma alteração já marcada para mais tarde, os dias a partir dela não mudam
      const later = versions.find((x) => x.valid_from > from);
      if (later && b.replace_future !== true) entries = entries.filter((e) => e.date < later.valid_from);
    }
    const products = await db.query('SELECT id, name, unit, unit_cost FROM products');
    const pBy = new Map(products.map((p) => [p.id, p]));
    const withCost = (list) => list.map((i) => ({ qty: i.qty, unit_cost: pBy.get(i.product_id)?.unit_cost ?? null }));
    const before = recipeId ? (versionAt(versions, from)?.items || []) : [];
    const changes = impactOf({ versions, items, entries }).map((c) => ({ ...c, name: pBy.get(c.product_id)?.name, unit: pBy.get(c.product_id)?.unit }));
    const out = { valid_from: from, days: entries, changes };
    if (can(req.user.role, 'stats:read')) {
      const a = recipeCost(withCost(before));
      const c = recipeCost(withCost(items));
      Object.assign(out, { cost_before: recipeId ? a.cost : null, cost_after: c.cost, missing_costs: c.missing });
    }
    res.json(out);
  }));

  r.get('/recipes/:id', requirePerm('recipes:read'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rows = await db.query('SELECT id, name, instructions, sale_price, weekly_portions, kind FROM recipes WHERE id = ?', [id]);
    if (!rows.length) throw notFound('Receita não encontrada');
    const all = await db.query(
      `SELECT ri.recipe_id, ri.valid_from, ri.product_id, ri.qty, p.name, p.unit, p.unit_cost
         FROM recipe_items ri JOIN products p ON p.id = ri.product_id
        WHERE ri.recipe_id = ? ORDER BY p.name`,
      [id],
    );
    const versions = groupVersions(all).get(id) || [];
    const t = today();
    // custo de cada ingrediente (quantidade x custo médio): só para quem vê custos
    const showCost = can(req.user.role, 'costs:read');
    const clean = (list) => list.map(({ recipe_id, valid_from, unit_cost, ...i }) => (showCost
      ? { ...i, unit_cost: unit_cost == null ? null : Number(unit_cost), cost: unit_cost == null ? null : Math.round(Number(i.qty) * Number(unit_cost) * 10000) / 10000 }
      : i));
    const current = versionAt(versions, t);
    // Doses do plano: o próximo dia (a partir de hoje) em que o prato está planeado; senão a última vez
    const planQ = (cmp, order) => db.query(
      `SELECT DATE_ADD(p.week_start, INTERVAL e.day_of_week - 1 DAY) AS date, e.portions
         FROM meal_plan_entries e JOIN meal_plans p ON p.id = e.plan_id
        WHERE e.recipe_id = ? AND DATE_ADD(p.week_start, INTERVAL e.day_of_week - 1 DAY) ${cmp} ? ORDER BY date ${order} LIMIT 1`,
      [id, t],
    );
    const nextP = (await planQ('>=', 'ASC'))[0];
    const lastP = nextP ? null : (await planQ('<', 'DESC'))[0];
    const plan = nextP || lastP;
    const rec = { ...rows[0], sale_price: rows[0].sale_price === null ? null : Number(rows[0].sale_price),
      plan_doses: plan ? { date: String(plan.date).slice(0, 10), portions: Number(plan.portions), upcoming: !!nextP } : null };
    if (!can(req.user.role, 'stats:read')) delete rec.sale_price;
    res.json({
      ...rec,
      items: clean(current?.items || []),
      // alterações já marcadas para dias futuros
      scheduled: versions.filter((x) => x.valid_from > t).map((x) => ({ valid_from: x.valid_from, items: clean(x.items) })),
    });
  }));

  r.post('/recipes', requirePerm('recipes:write'), ah(async (req, res) => {
    const rec = parseBody(req.body || {});
    await checkRecipePrice(rec, req.body?.confirm_price === true);
    const id = await db.tx(async (q) => {
      const ins = await q('INSERT INTO recipes (name, instructions, sale_price, weekly_portions, kind) VALUES (?, ?, ?, ?, ?)', [rec.name, rec.instructions, rec.price, rec.weekly, rec.kind]);
      await writeItems(q, ins.insertId, rec.items);
      return ins.insertId;
    });
    await audit(req, 'criar_receita', 'recipe', id, rec.name);
    res.status(201).json({ id });
  }));

  // Editar: nome, preço e instruções mudam já; os ingredientes mudam a partir de valid_from (hoje por omissão).
  // Se já houver uma alteração marcada para depois dessa data, pede uma escolha: replace_future (apaga-a)
  // ou keep_future (mantém-na: esta vale só até lá).
  r.put('/recipes/:id', requirePerm('recipes:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const body = req.body || {};
    const rec = parseBody(body);
    await checkRecipePrice(rec, body.confirm_price === true);
    const t = today();
    const from = body.valid_from ? v.date(body.valid_from, 'data de início') : t;
    if (from < t) throw new HttpError(400, 'A alteração não pode começar num dia que já passou');
    await db.tx(async (q) => {
      const upd = await q('UPDATE recipes SET name = ?, instructions = ?, sale_price = ?, weekly_portions = ?, kind = ? WHERE id = ?', [rec.name, rec.instructions, rec.price, rec.weekly, rec.kind, id]);
      if (upd.affectedRows === 0) {
        const exists = await q('SELECT id FROM recipes WHERE id = ?', [id]);
        if (!exists.length) throw notFound('Receita não encontrada');
      }
      const rows = await q('SELECT recipe_id, valid_from, product_id, qty FROM recipe_items WHERE recipe_id = ?', [id]);
      const versions = groupVersions(rows).get(id) || [];
      const later = versions.filter((x) => x.valid_from > from).map((x) => x.valid_from);
      if (later.length && body.replace_future !== true && body.keep_future !== true) {
        throw new HttpError(409, `Já existe uma alteração desta receita marcada para ${later.map((d) => d.split('-').reverse().join('/')).join(', ')}.`, { code: 'RECIPE_LATER_VERSION', dates: later });
      }
      if (later.length && body.replace_future === true) await q('DELETE FROM recipe_items WHERE recipe_id = ? AND valid_from > ?', [id, from]);
      const cur = versionAt(versions, from);
      // Ingredientes iguais aos que já estão em vigor nessa data: só mudou o nome, o preço ou as instruções
      const same = cur && cur.items.length === rec.items.length
        && rec.items.every((it) => cur.items.some((x) => x.product_id === it.product_id && Math.abs(Number(x.qty) - it.qty) < 0.0005));
      if (same) return;
      let target = from;
      if (!cur) target = BASE_DATE;
      else if (cur.valid_from !== from) {
        // Se a versão atual não foi usada entre o início dela e a nova data (nem no plano nem em vendas),
        // não há histórico a preservar: reescreve-se em vez de criar outra versão.
        const used = await q(
          `SELECT (SELECT COUNT(*) FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id
                    WHERE e.recipe_id = ? AND DATE_ADD(p.week_start, INTERVAL e.day_of_week - 1 DAY) >= ?
                      AND DATE_ADD(p.week_start, INTERVAL e.day_of_week - 1 DAY) < ?)
                + (SELECT COUNT(*) FROM dish_sales WHERE recipe_id = ? AND sale_date >= ? AND sale_date < ?) AS n`,
          [id, cur.valid_from, from, id, cur.valid_from, from],
        );
        if (!Number(used[0]?.n)) target = cur.valid_from;
      }
      await writeItems(q, id, rec.items, target);
    });
    await audit(req, 'editar_receita', 'recipe', id, `${rec.name} (ingredientes a partir de ${from})`);
    res.json({ ok: true, valid_from: from });
  }));

  r.delete('/recipes/:id', requirePerm('recipes:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const result = await db.query('DELETE FROM recipes WHERE id = ?', [id]);
    if (result.affectedRows === 0) throw notFound('Receita não encontrada');
    await audit(req, 'apagar_receita', 'recipe', id, null);
    res.json({ ok: true });
  }));

  return r;
}
