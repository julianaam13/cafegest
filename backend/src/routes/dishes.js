import { Router } from 'express';
import { ah, todayStr } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';
import { profitRows } from '../lib/costs.js';
import { currentItems } from '../lib/recipeVersions.js';

// Pratos vendidos por dia, lucro por prato e custos médios dos ingredientes.
export default function dishRoutes({ db, config, audit, requirePerm }) {
  const r = Router();

  // Pratos com o que ficou registado num dia
  r.get('/dish-sales', requirePerm('sales:read'), ah(async (req, res) => {
    const date = v.date(req.query.date || todayStr(config.timezone), 'data');
    const rows = await db.query(
      `SELECT r.id AS recipe_id, r.name, r.kind, d.qty_sold
         FROM recipes r LEFT JOIN dish_sales d ON d.recipe_id = r.id AND d.sale_date = ?
        ORDER BY r.name`,
      [date],
    );
    // Pratos que estavam no plano nesse dia (a página mostra só esses, com "Mostrar todos")
    const dow = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const monday = new Date(Date.parse(`${date}T00:00:00Z`) - (dow - 1) * 86400000).toISOString().slice(0, 10);
    const planned = new Set((await db.query(
      'SELECT e.recipe_id FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id WHERE p.week_start = ? AND e.day_of_week = ?',
      [monday, dow],
    )).map((x) => x.recipe_id));
    res.json({ date, rows: rows.map((x) => ({ ...x, kind: x.kind || 'prato', planned: planned.has(x.recipe_id) })) });
  }));

  r.post('/dish-sales/bulk', requirePerm('sales:write'), ah(async (req, res) => {
    const date = v.date(req.body?.sale_date, 'data');
    if (date > todayStr(config.timezone)) throw new HttpError(400, 'Não é possível registar vendas de uma data futura');
    const raw = req.body?.rows;
    if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Indique pelo menos um prato');
    if (raw.length > 200) throw new HttpError(400, 'Demasiados pratos de uma só vez');
    const rows = raw.map((x, i) => ({
      recipe_id: v.id(x?.recipe_id, `linha ${i + 1}: prato`),
      qty_sold: v.integer(x?.qty_sold, `linha ${i + 1}: vendidos`, { min: 0, max: 100000 }),
    }));
    await db.tx(async (q) => {
      for (const x of rows) {
        await q(
          'INSERT INTO dish_sales (recipe_id, sale_date, qty_sold) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE qty_sold = VALUES(qty_sold)',
          [x.recipe_id, date, x.qty_sold],
        );
      }
    });
    await audit(req, 'registar_pratos', 'dish_sales', date, `${rows.length} pratos`);
    res.status(201).json({ ok: true, saved: rows.length });
  }));

  // Lucro por prato: vendidos x preço de venda, menos o custo dos ingredientes gastos nesses pratos
  // Pratos vendidos: média por dia em que o prato foi servido (dias com vendas registadas)
  // e por semana, contando só as semanas em que teve vendas (uma semana sem o prato não baixa a média)
  r.get('/stats/dishes', requirePerm('stats:read'), ah(async (req, res) => {
    const to = v.date(req.query.to || todayStr(config.timezone), 'até');
    const from = v.date(req.query.from || new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10), 'de');
    const rows = await db.query(
      `SELECT r.id AS recipe_id, r.name, r.kind, SUM(d.qty_sold) AS sold, COUNT(*) AS days, COUNT(DISTINCT YEARWEEK(d.sale_date, 3)) AS weeks
         FROM dish_sales d JOIN recipes r ON r.id = d.recipe_id
        WHERE d.sale_date BETWEEN ? AND ? GROUP BY r.id, r.name, r.kind ORDER BY sold DESC`,
      [from, to],
    );
    const r1 = (n) => Math.round(n * 10) / 10;
    res.json({ from, to, rows: rows.map((x) => ({
      recipe_id: x.recipe_id, name: x.name, kind: x.kind, sold: Number(x.sold), days: Number(x.days), weeks: Number(x.weeks),
      per_day: r1(Number(x.sold) / Number(x.days)), per_week: r1(Number(x.sold) / Number(x.weeks)),
    })) });
  }));

  r.get('/stats/profit', requirePerm('stats:read'), ah(async (req, res) => {
    const to = v.date(req.query.to || todayStr(config.timezone), 'até');
    const from = v.date(req.query.from || new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10), 'de');
    const recs = await db.query('SELECT id, name, sale_price FROM recipes ORDER BY name');
    // custo com a receita em vigor no fim do período
    const items = currentItems(await db.query('SELECT ri.recipe_id, ri.valid_from, ri.qty, p.unit_cost FROM recipe_items ri JOIN products p ON p.id = ri.product_id'), to);
    const sold = await db.query('SELECT recipe_id, SUM(qty_sold) AS n FROM dish_sales WHERE sale_date BETWEEN ? AND ? GROUP BY recipe_id', [from, to]);
    const soldBy = new Map(sold.map((x) => [x.recipe_id, Number(x.n)]));
    const list = recs.map((x) => ({ ...x, items: items.filter((i) => i.recipe_id === x.id) }));
    res.json({ from, to, ...profitRows(list, soldBy) });
  }));

  // Custo médio por ingrediente (com o fornecedor) e gasto médio por fornecedor
  r.get('/stats/costs', requirePerm('stats:read'), ah(async (req, res) => {
    const products = await db.query(
      `SELECT p.id, p.name, p.unit, p.unit_cost, s.name AS supplier_name,
              (SELECT o.unit_price FROM orders o WHERE o.product_id = p.id AND o.status = 'recebido' AND o.unit_price IS NOT NULL ORDER BY o.updated_at DESC, o.id DESC LIMIT 1) AS last_price,
              (SELECT COUNT(*) FROM orders o WHERE o.product_id = p.id AND o.status = 'recebido' AND o.unit_price IS NOT NULL) AS n_priced
         FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.track_mode = 'quantidade' ORDER BY p.name`,
    );
    const suppliers = await db.query(
      // encomendas recebidas com preço + entregas diárias (com o preço combinado)
      `SELECT supplier, COUNT(*) AS n_orders, SUM(total) AS spent, AVG(total) AS avg_order FROM (
          SELECT COALESCE(s.name, 'Sem fornecedor') AS supplier, o.qty * o.unit_price AS total
            FROM orders o LEFT JOIN suppliers s ON s.id = o.supplier_id
           WHERE o.status = 'recebido' AND o.unit_price IS NOT NULL
          UNION ALL
          SELECT COALESCE(s.name, 'Sem fornecedor') AS supplier, d.qty * d.unit_price AS total
            FROM daily_receipts d JOIN products p ON p.id = d.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id
           WHERE d.unit_price IS NOT NULL AND d.qty > 0
        ) t GROUP BY supplier ORDER BY spent DESC`,
    );
    const n = (x) => (x === null || x === undefined ? null : Math.round(Number(x) * 100) / 100);
    res.json({
      products: products.map((p) => ({ ...p, unit_cost: p.unit_cost === null ? null : Number(p.unit_cost), last_price: p.last_price === null ? null : Number(p.last_price), n_priced: Number(p.n_priced) })),
      suppliers: suppliers.map((s) => ({ supplier: s.supplier, n_orders: Number(s.n_orders), spent: n(s.spent), avg_order: n(s.avg_order) })),
    });
  }));

  return r;
}
