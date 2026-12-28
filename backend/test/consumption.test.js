import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeDay, localNow, runPlanConsumption } from '../src/lib/planConsumption.js';
import { startApp, tokenFor } from './helpers.js';

// BD falsa: plano de quarta 23/12 com 10 doses (0,2 kg de arroz e 0,5 kg de carne por dose)
function fakeDb({ stock, done = [] }) {
  const moves = [];
  const q = async (sql, params = []) => {
    if (/FROM plan_consumption WHERE plan_date = \?/.test(sql)) return done.includes(params[0]) ? [{ x: 1 }] : [];
    if (/MAX\(plan_date\)/.test(sql)) return [{ d: done.length ? [...done].sort().at(-1) : null }];
    if (/INSERT INTO plan_consumption/.test(sql)) { done.push(params[0]); return { affectedRows: 1 }; }
    if (/FROM meal_plans p JOIN meal_plan_entries/.test(sql)) return [{ week_start: '2026-12-21', day_of_week: 3, recipe_id: 7, portions: 10, recipe_name: 'Cozido' }];
    if (/FROM recipe_items/.test(sql)) return [{ recipe_id: 7, valid_from: '2000-01-01', product_id: 1, qty: 0.2 }, { recipe_id: 7, valid_from: '2000-01-01', product_id: 2, qty: 0.5 }];
    if (/SELECT qty FROM products WHERE id = \? AND track_mode/.test(sql)) return [{ qty: stock[params[0]] }];
    if (/SELECT qty FROM products WHERE id = \? FOR UPDATE/.test(sql)) return [{ qty: stock[params[0]] }];
    if (/^UPDATE products SET qty/.test(sql)) { stock[params[1]] = params[0]; return { affectedRows: 1 }; }
    if (/INSERT INTO stock_movements/.test(sql)) { moves.push({ product: params[0], type: params[1], qty: params[2], note: params[4] }); return { insertId: 1 }; }
    return [];
  };
  return { db: { query: q, tx: (fn) => fn(q) }, moves, done, stock };
}

test('hora local do café', () => {
  assert.deepEqual(localNow('Europe/Lisbon', new Date('2026-12-23T09:30:00Z')), { date: '2026-12-23', hour: 9 });
  assert.deepEqual(localNow('Europe/Lisbon', new Date('2026-07-01T07:30:00Z')), { date: '2026-07-01', hour: 8 }, 'hora de verão');
});

test('às 9h sai do stock o que o plano do dia usa; nunca fica negativo; cada dia só uma vez', async () => {
  const f = fakeDb({ stock: { 1: 10, 2: 3 }, done: ['2026-12-22'] });
  await consumeDay(f.db, '2026-12-23');
  assert.deepEqual(f.moves.map((m) => [m.product, m.type, m.qty, m.note]), [[1, 'saida', 2, 'Plano de 23/12'], [2, 'saida', 3, 'Plano de 23/12']], 'carne: precisava de 5, havia 3');
  assert.deepEqual(f.stock, { 1: 8, 2: 0 });
  await consumeDay(f.db, '2026-12-23');
  assert.equal(f.moves.length, 2, 'não sai duas vezes');
});

test('antes das 9h não sai nada de hoje; depois das 9h sai (e faz os dias em falta)', async () => {
  const f = fakeDb({ stock: { 1: 10, 2: 10 }, done: ['2026-12-22'] });
  await runPlanConsumption(f.db, { timezone: 'Europe/Lisbon' }, null, new Date('2026-12-23T08:59:00Z'));
  assert.equal(f.moves.length, 0);
  await runPlanConsumption(f.db, { timezone: 'Europe/Lisbon' }, null, new Date('2026-12-23T09:01:00Z'));
  assert.equal(f.moves.length, 2);
  assert.ok(f.done.includes('2026-12-23'));
});

test('entregas diárias: o gerente confirma (entra no stock); o stock não; não se confirma duas vezes', async () => {
  let confirmed = false;
  const app = await startApp({ handler: (sql) => {
    if (/FROM products p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = \? AND s.delivery_mode = 'diario'/.test(sql)) return [{ name: 'Pastel de nata' }];
    if (/INSERT IGNORE INTO daily_receipts/.test(sql)) { const r = { affectedRows: confirmed ? 0 : 1 }; confirmed = true; return r; }
    if (/SELECT qty FROM products WHERE id = \? FOR UPDATE/.test(sql)) return [{ qty: 2 }];
    if (/^\s*(INSERT|UPDATE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
    return [];
  } });
  try {
    assert.equal((await app.call('POST', '/deliveries/today', { token: tokenFor(2), body: { product_id: 5, qty: 60 } })).status, 403);
    const before = app.db.calls.length;
    assert.equal((await app.call('POST', '/deliveries/today', { token: tokenFor(1), body: { product_id: 5, qty: 58 } })).status, 201);
    const mv = app.db.calls.slice(before).find((c) => c.sql.startsWith('INSERT INTO stock_movements'));
    assert.deepEqual([mv.params[1], mv.params[2], mv.params[4]], ['entrada', 58, 'Entrega diária']);
    assert.equal((await app.call('POST', '/deliveries/today', { token: tokenFor(1), body: { product_id: 5, qty: 58 } })).status, 409);
  } finally { await app.close(); }
});
