import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound } from '../lib/errors.js';
import { can } from '../permissions.js';
import { recipeCost, weeklyNeeds, weeklyPortions } from '../lib/costs.js';
import { todayStr } from '../lib/http.js';

// Receitas/pratos: cada receita tem ingredientes com a quantidade necessária por dose.
export default function recipeRoutes({ db, config, audit, requirePerm }) {
  const r = Router();

  function parseBody(b) {
    const name = v.str(b.name, 'nome', { max: 100 });
    const instructions = v.str(b.instructions, 'instruções', { max: 5000, optional: true });
    if (!Array.isArray(b.items) || b.items.length === 0) throw new HttpError(400, 'A receita precisa de pelo menos um ingrediente');
    if (b.items.length > 60) throw new HttpError(400, 'Demasiados ingredientes (máximo 60)');
    const seen = new Set();
    const items = b.items.map((it, i) => {
      const productId = v.id(it?.product_id, `ingrediente ${i + 1}: produto`);
      if (seen.has(productId)) throw new HttpError(400, 'Ingrediente repetido na receita');
      seen.add(productId);
      return { product_id: productId, qty: v.quantity(it?.qty, `ingrediente ${i + 1}: quantidade por dose`) };
    });
    const price = b.sale_price === undefined || b.sale_price === null || b.sale_price === '' ? null : v.quantity(b.sale_price, 'preço de venda', { allowZero: true, max: 10000 });
    const weekly = b.weekly_portions === undefined || b.weekly_portions === null || b.weekly_portions === '' ? null : v.integer(b.weekly_portions, 'pratos por semana', { min: 0, max: 100000 });
    return { name, instructions, items, price, weekly };
  }

  async function writeItems(q, recipeId, items) {
    await q('DELETE FROM recipe_items WHERE recipe_id = ?', [recipeId]);
    for (const it of items) {
      await q('INSERT INTO recipe_items (recipe_id, product_id, qty) VALUES (?, ?, ?)', [recipeId, it.product_id, it.qty]);
    }
  }

  r.get('/recipes', requirePerm('recipes:read'), ah(async (req, res) => {
    const rows = await db.query(
      `SELECT r.id, r.name, r.instructions, r.sale_price, r.weekly_portions, COUNT(ri.product_id) AS n_items
         FROM recipes r LEFT JOIN recipe_items ri ON ri.recipe_id = r.id
        GROUP BY r.id, r.name, r.instructions, r.sale_price, r.weekly_portions ORDER BY r.name`,
    );
    if (!can(req.user.role, 'stats:read')) {
      return res.json(rows.map(({ sale_price, ...x }) => x)); // preços e custos só para o gerente
    }
    const items = await db.query('SELECT ri.recipe_id, ri.qty, p.unit_cost FROM recipe_items ri JOIN products p ON p.id = ri.product_id');
    const by = new Map();
    for (const it of items) { if (!by.has(it.recipe_id)) by.set(it.recipe_id, []); by.get(it.recipe_id).push(it); }
    return res.json(rows.map((x) => {
      const c = recipeCost(by.get(x.id) || []);
      const price = x.sale_price === null ? null : Number(x.sale_price);
      return { ...x, sale_price: price, cost_per_dish: c.cost, missing_costs: c.missing, margin: price ? Math.round(((price - c.cost) / price) * 10000) / 100 : null };
    }));
  }));

  // Ingredientes que costumam ser precisos por semana: pratos/semana = média das vendas reais (4 semanas)
  // se houver, senão a estimativa da receita. Compara com o stock.
  r.get('/recipes/weekly-needs', requirePerm('recipes:read'), ah(async (req, res) => {
    const weeks = 4;
    const to = todayStr(config.timezone);
    const from = new Date(Date.parse(`${to}T00:00:00Z`) - (weeks * 7 - 1) * 86400000).toISOString().slice(0, 10);
    const recs = await db.query('SELECT id, name, weekly_portions FROM recipes ORDER BY name');
    const sold = await db.query('SELECT recipe_id, SUM(qty_sold) AS n FROM dish_sales WHERE sale_date BETWEEN ? AND ? GROUP BY recipe_id', [from, to]);
    const soldBy = new Map(sold.map((x) => [x.recipe_id, Number(x.n)]));
    const items = await db.query(
      `SELECT ri.recipe_id, ri.product_id, ri.qty, p.name, p.unit, p.unit_cost, p.qty AS stock
         FROM recipe_items ri JOIN products p ON p.id = ri.product_id`,
    );
    const stockBy = new Map(items.map((x) => [x.product_id, Number(x.stock)]));
    const showCost = can(req.user.role, 'stats:read');
    const list = recs.map((x) => ({
      id: x.id, name: x.name,
      ...weeklyPortions({ soldInPeriod: soldBy.get(x.id) || 0, weeks, estimate: x.weekly_portions }),
      items: items.filter((i) => i.recipe_id === x.id).map((i) => ({ ...i, unit_cost: showCost ? i.unit_cost : null })),
    })).filter((x) => x.portions > 0);
    const out = weeklyNeeds(list, stockBy);
    if (!showCost) out.totals = out.totals.map(({ unit_cost, week_cost, ...t }) => t);
    res.json({ weeks, ...out });
  }));

  r.get('/recipes/:id', requirePerm('recipes:read'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rows = await db.query('SELECT id, name, instructions, sale_price, weekly_portions FROM recipes WHERE id = ?', [id]);
    if (!rows.length) throw notFound('Receita não encontrada');
    const items = await db.query(
      `SELECT ri.product_id, ri.qty, p.name, p.unit
         FROM recipe_items ri JOIN products p ON p.id = ri.product_id
        WHERE ri.recipe_id = ? ORDER BY p.name`,
      [id],
    );
    const rec = { ...rows[0], sale_price: rows[0].sale_price === null ? null : Number(rows[0].sale_price) };
    if (!can(req.user.role, 'stats:read')) delete rec.sale_price;
    res.json({ ...rec, items });
  }));

  r.post('/recipes', requirePerm('recipes:write'), ah(async (req, res) => {
    const rec = parseBody(req.body || {});
    const id = await db.tx(async (q) => {
      const ins = await q('INSERT INTO recipes (name, instructions, sale_price, weekly_portions) VALUES (?, ?, ?, ?)', [rec.name, rec.instructions, rec.price, rec.weekly]);
      await writeItems(q, ins.insertId, rec.items);
      return ins.insertId;
    });
    await audit(req, 'criar_receita', 'recipe', id, rec.name);
    res.status(201).json({ id });
  }));

  r.put('/recipes/:id', requirePerm('recipes:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rec = parseBody(req.body || {});
    await db.tx(async (q) => {
      const upd = await q('UPDATE recipes SET name = ?, instructions = ?, sale_price = ?, weekly_portions = ? WHERE id = ?', [rec.name, rec.instructions, rec.price, rec.weekly, id]);
      if (upd.affectedRows === 0) {
        const exists = await q('SELECT id FROM recipes WHERE id = ?', [id]);
        if (!exists.length) throw notFound('Receita não encontrada');
      }
      await writeItems(q, id, rec.items);
    });
    await audit(req, 'editar_receita', 'recipe', id, rec.name);
    res.json({ ok: true });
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
