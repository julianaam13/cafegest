import test from 'node:test';
import assert from 'node:assert/strict';
import { weightedAvgCost, recipeCost, profitRows, weeklyPortions, weeklyNeeds } from '../src/lib/costs.js';

test('custo médio: média ponderada pelas quantidades', () => {
  assert.equal(weightedAvgCost(null, 0, 10, 2), 2);          // primeiro preço
  assert.equal(weightedAvgCost(2, 10, 10, 4), 3);            // 10 a 2 + 10 a 4 = 3
  assert.equal(weightedAvgCost(2, 0, 5, 4), 4);              // sem stock: fica o novo
  assert.equal(weightedAvgCost(2, 10, 10, null), 2);         // sem preço, mantém
});

test('custo da dose e ingredientes sem custo', () => {
  const r = recipeCost([{ qty: 0.25, unit_cost: 5.2 }, { qty: 0.1, unit_cost: 1.4 }, { qty: 1, unit_cost: null }]);
  assert.equal(r.cost, 1.44);
  assert.equal(r.missing, 1);
});

test('lucro por prato: receita, custo e margem', () => {
  const recipes = [
    { id: 1, name: 'Arroz de frango', sale_price: 8.5, items: [{ qty: 0.25, unit_cost: 5.2 }, { qty: 0.1, unit_cost: 1.4 }] },
    { id: 2, name: 'Sopa', sale_price: null, items: [{ qty: 0.2, unit_cost: 1.8 }] },
    { id: 3, name: 'Nada vendido', sale_price: 5, items: [] },
  ];
  const { rows, totals } = profitRows(recipes, new Map([[1, 10], [2, 4]]));
  assert.equal(rows.length, 2);
  const a = rows.find((x) => x.recipe_id === 1);
  assert.equal(a.revenue, 85);
  assert.equal(a.cost, 14.4);
  assert.equal(a.profit, 70.6);
  assert.equal(a.margin, 83.06);
  assert.equal(rows.find((x) => x.recipe_id === 2).profit, null, 'sem preço de venda não há lucro');
  assert.equal(totals.revenue, 85);     // só entra o que tem preço
  assert.equal(totals.sold, 14);
});

test('pratos por semana: vendas reais mandam, senão a estimativa', () => {
  assert.deepEqual(weeklyPortions({ soldInPeriod: 200, weeks: 4, estimate: 30 }), { portions: 50, source: 'vendas' });
  assert.deepEqual(weeklyPortions({ soldInPeriod: 0, weeks: 4, estimate: 30 }), { portions: 30, source: 'estimativa' });
  assert.deepEqual(weeklyPortions({ soldInPeriod: 0, weeks: 4, estimate: null }), { portions: 0, source: 'sem dados' });
});

test('necessidade semanal: soma por produto e compara com o stock', () => {
  const recipes = [
    { id: 1, name: 'A', portions: 40, source: 'vendas', items: [{ product_id: 7, name: 'Frango', unit: 'kg', qty: 0.25, unit_cost: 5 }] },
    { id: 2, name: 'B', portions: 20, source: 'estimativa', items: [{ product_id: 7, name: 'Frango', unit: 'kg', qty: 0.3, unit_cost: 5 }] },
  ];
  const out = weeklyNeeds(recipes, new Map([[7, 6]]));
  assert.equal(out.totals[0].per_week, 16);   // 10 + 6
  assert.equal(out.totals[0].missing, 10);    // 16 - 6
  assert.equal(out.totals[0].week_cost, 80);
});

// ---------- API ----------
import { startApp, tokenFor } from './helpers.js';

test('API: lucro e custos só para o gerente', async () => {
  const app = await startApp({ handler: (sql) => {
    if (/FROM recipes ORDER BY name/.test(sql) && /sale_price/.test(sql) && !/dish_sales/.test(sql)) return [{ id: 1, name: 'Arroz de frango', sale_price: '8.50' }];
    if (/FROM recipe_items ri JOIN products p ON p.id = ri.product_id$/.test(sql.trim())) return [{ recipe_id: 1, qty: '0.25', unit_cost: '5.2' }];
    if (/FROM dish_sales/.test(sql)) return [{ recipe_id: 1, n: '10' }];
    if (/FROM products ORDER BY name/.test(sql)) return [{ id: 1, name: 'Carne de porco', unit: 'kg', qty: '0.5', track_mode: 'quantidade' }];
    if (/SELECT id, name FROM recipes/.test(sql)) return [];
    if (/^\s*INSERT/i.test(sql)) return { insertId: 1, affectedRows: 1 };
    return [];
  } });
  const ger = tokenFor(1); const fun = tokenFor(2);
  assert.equal((await app.call('GET', '/stats/profit', { token: fun })).status, 403);
  assert.equal((await app.call('GET', '/stats/costs', { token: fun })).status, 403);
  const p = await app.call('GET', '/stats/profit', { token: ger });
  assert.equal(p.status, 200);
  assert.equal(p.data.rows[0].profit, 72); // 85 - 10 x 1,30
  await app.close();
});
