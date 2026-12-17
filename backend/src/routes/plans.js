import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';
import { computeLevelRestock, computeShoppingPlan, mondayOf } from '../lib/logic.js';

// Planeamento semanal de refeições + lista de compras gerada a partir do plano.
export default function planRoutes({ db, audit, requirePerm }) {
  const r = Router();

  const weekParam = (raw) => mondayOf(v.date(raw, 'semana'));

  r.get('/plans/:week', requirePerm('plan:read'), ah(async (req, res) => {
    const week = weekParam(req.params.week);
    const entries = await db.query(
      `SELECT e.id, e.day_of_week, e.recipe_id, r.name AS recipe_name, e.portions
         FROM meal_plans p
         JOIN meal_plan_entries e ON e.plan_id = p.id
         JOIN recipes r ON r.id = e.recipe_id
        WHERE p.week_start = ? ORDER BY e.day_of_week, e.id`,
      [week],
    );
    res.json({ week_start: week, entries });
  }));

  // Substitui todas as refeições da semana
  r.put('/plans/:week', requirePerm('plan:write'), ah(async (req, res) => {
    const week = weekParam(req.params.week);
    const raw = req.body?.entries;
    if (!Array.isArray(raw)) throw new HttpError(400, 'Indique a lista de refeições (entries)');
    if (raw.length > 100) throw new HttpError(400, 'Demasiadas refeições na semana (máximo 100)');
    const entries = raw.map((e, i) => ({
      day_of_week: v.integer(e?.day_of_week, `refeição ${i + 1}: dia da semana`, { min: 1, max: 7 }),
      recipe_id: v.id(e?.recipe_id, `refeição ${i + 1}: receita`),
      portions: v.integer(e?.portions, `refeição ${i + 1}: doses`, { min: 1, max: 1000 }),
    }));

    await db.tx(async (q) => {
      await q('INSERT INTO meal_plans (week_start) VALUES (?) ON DUPLICATE KEY UPDATE week_start = week_start', [week]);
      const plan = await q('SELECT id FROM meal_plans WHERE week_start = ?', [week]);
      const planId = plan[0].id;
      await q('DELETE FROM meal_plan_entries WHERE plan_id = ?', [planId]);
      for (const e of entries) {
        await q('INSERT INTO meal_plan_entries (plan_id, day_of_week, recipe_id, portions) VALUES (?, ?, ?, ?)',
          [planId, e.day_of_week, e.recipe_id, e.portions]);
      }
    });
    await audit(req, 'guardar_plano', 'meal_plan', week, `${entries.length} refeições`);
    res.json({ ok: true, week_start: week });
  }));

  // Compara o necessário para o plano com o stock e devolve o que falta comprar.
  r.get('/shopping-list', requirePerm('shopping:read'), ah(async (req, res) => {
    const week = weekParam(req.query.week);
    const entries = await db.query(
      `SELECT e.recipe_id, e.portions
         FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id
        WHERE p.week_start = ?`,
      [week],
    );
    const recipeItems = await db.query('SELECT recipe_id, product_id, qty FROM recipe_items');
    const products = await db.query(
      `SELECT p.id, p.name, p.unit, p.qty, p.min_qty, p.supplier_id, s.name AS supplier_name, s.kind AS supplier_kind,
              p.track_mode, p.stock_level, p.order_qty
         FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id`,
    );
    // O que já está encomendado e ainda não chegou conta como stock a caminho
    const open = await db.query(
      `SELECT product_id, SUM(qty) AS qty FROM orders
        WHERE status IN ('pendente', 'encomendado') AND product_id IS NOT NULL GROUP BY product_id`,
    );
    const incoming = Object.fromEntries(open.map((o) => [o.product_id, Number(o.qty)]));
    const { items, covered } = computeShoppingPlan({ entries, recipeItems, products, incoming });
    const restock = computeLevelRestock({ products, incoming });
    res.json({ week_start: week, has_plan: entries.length > 0, items, covered, restock });
  }));

  return r;
}
