import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { checkPrice, median } from '../src/lib/pricing.js';
import { shelfStatus, computeShoppingPlan } from '../src/lib/logic.js';
import { startApp, tokenFor } from './helpers.js';

test('median: par, ímpar e vazio', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

test('preço: 100 € ou mais por unidade é recusado; 99 não', () => {
  assert.equal(checkPrice({ unitPrice: 2000, qty: 1 }).level, 'refuse');
  assert.equal(checkPrice({ unitPrice: 100, qty: 1 }).level, 'refuse');
  assert.equal(checkPrice({ unitPrice: 99, qty: 1 }).level, 'ok');
  assert.match(checkPrice({ unitPrice: 800, qty: 1, unit: 'kg' }).reasons[0], /800,00 € por kg é demasiado alto/);
});

test('preço: total da linha >= 500 € pede confirmação', () => {
  const c = checkPrice({ unitPrice: 20, qty: 30 });
  assert.equal(c.level, 'confirm');
  assert.match(c.reasons[0], /total é 600,00 €/);
});

test('preço: compara com o ÚLTIMO preço: +50% confirma, 3x recusa; metade confirma, 1/3 recusa', () => {
  const history = [8, 2, 2]; // o mais recente primeiro: conta o 8
  assert.equal(checkPrice({ unitPrice: 11, qty: 1, history }).level, 'ok');
  const hi = checkPrice({ unitPrice: 13, qty: 1, history, unit: 'kg' });
  assert.equal(hi.level, 'confirm');
  assert.match(hi.reasons[0], /parece alto \(o último preço: 8,00 €\)\. Confirme o valor que pagou/);
  assert.equal(checkPrice({ unitPrice: 24, qty: 1, history }).level, 'refuse');
  assert.equal(checkPrice({ unitPrice: 4, qty: 1, history }).level, 'confirm');
  assert.equal(checkPrice({ unitPrice: 2.6, qty: 1, history }).level, 'refuse');
  assert.ok(!/vírgula/.test(JSON.stringify(checkPrice({ unitPrice: 24, qty: 1, history }))));
});

test('preço: sem histórico usa o custo médio; sem nada só os limites fixos', () => {
  assert.equal(checkPrice({ unitPrice: 9, qty: 1, history: [], unitCost: 8 }).level, 'ok');
  assert.equal(checkPrice({ unitPrice: 13, qty: 1, history: [], unitCost: 8 }).level, 'confirm');
  assert.match(checkPrice({ unitPrice: 13, qty: 1, history: [], unitCost: 8 }).reasons[0], /custo médio/);
  assert.equal(checkPrice({ unitPrice: 30, qty: 1, history: [], unitCost: 8 }).level, 'refuse');
  assert.equal(checkPrice({ unitPrice: 60, qty: 1 }).level, 'ok');
});

test('prazo "dura N dias": ok, último dia, passou, sem prazo e sem stock', () => {
  assert.equal(shelfStatus('2026-12-10', 2, '2026-12-11', 5).status, 'ok');
  assert.equal(shelfStatus('2026-12-10', 2, '2026-12-12', 5).status, 'ultimo_dia');
  const p = shelfStatus('2026-12-10', 2, '2026-12-13', 5);
  assert.equal(p.status, 'passou');
  assert.equal(p.age, 3);
  assert.equal(shelfStatus('2026-12-10', null, '2026-12-13', 5), null);
  assert.equal(shelfStatus('2026-12-10', 2, '2026-12-13', 0), null);
});

test('lista de compras: leva o tipo de fornecedor e avisa itens sem quantidade habitual', () => {
  const products = [
    { id: 1, name: 'Filetes', unit: 'kg', qty: 1, min_qty: 2, supplier_name: 'Talho', supplier_kind: 'encomenda', order_qty: 4, track_mode: 'quantidade' },
    { id: 2, name: 'Salsa', unit: 'ramo', qty: 0, min_qty: 2, supplier_name: 'Supermercado', supplier_kind: 'compra', order_qty: null, track_mode: 'quantidade' },
    { id: 3, name: 'Sem fornecedor', unit: 'un', qty: 0, min_qty: 1, supplier_name: null, supplier_kind: null, order_qty: 2, track_mode: 'quantidade' },
  ];
  const { items } = computeShoppingPlan({ entries: [], recipeItems: [], products });
  const by = Object.fromEntries(items.map((i) => [i.name, i]));
  assert.equal(by.Filetes.supplier_kind, 'encomenda');
  assert.equal(by.Filetes.no_order_qty, false);
  assert.equal(by.Salsa.no_order_qty, true);
  assert.equal(by['Sem fornecedor'].supplier_kind, 'compra', 'sem fornecedor conta como compra');
});

// --- API: receber encomenda com preço estranho ---
let order; let history;
let app;
const handler = (sql, params) => {
  if (/FROM orders WHERE id = \? FOR UPDATE/.test(sql)) return [order];
  if (/SELECT unit_cost, unit FROM products/.test(sql)) return [{ unit_cost: 8, unit: 'kg' }];
  if (/SELECT unit_price FROM price_log/.test(sql)) return history.map((unit_price) => ({ unit_price }));
  if (/SELECT track_mode, qty, unit_cost FROM products/.test(sql)) return [{ track_mode: 'quantidade', qty: 1, unit_cost: 8 }];
  if (/SELECT qty FROM products WHERE id = \? FOR UPDATE/.test(sql)) return [{ qty: 1 }];
  if (/FROM price_log WHERE product_id = \? ORDER BY id DESC LIMIT 1/.test(sql)) return [{ id: 7, source: 'encomenda', ref: '5', qty: 3, qty_before: 1, cost_before: 8 }];
  if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
  return [];
};
before(async () => { app = await startApp({ handler }); });
after(async () => { await app.close(); });
const receive = (body, token = tokenFor(1)) => app.call('PATCH', '/orders/5/status', { token, body: { status: 'recebido', ...body } });
const fresh = () => { order = { id: 5, status: 'encomendado', product_id: 1, qty: 3 }; history = [7.8, 8, 8.2]; };

test('encomenda: preço absurdo (2000 €) é recusado com 400', async () => {
  fresh();
  const r = await receive({ unit_price: 2000 });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /demasiado alto/);
});

test('encomenda: 3x o último preço é recusado (400)', async () => {
  fresh();
  const r = await receive({ unit_price: 30 });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /triplo/);
});

test('encomenda: preço 50% acima do último pede confirmação (409) e nada fica gravado', async () => {
  fresh();
  const before = app.db.calls.length;
  const r = await receive({ unit_price: 13 });
  assert.equal(r.status, 409);
  assert.equal(r.data.details.code, 'PRICE_CONFIRM');
  assert.ok(r.data.details.reasons.length >= 1);
  assert.equal(app.db.calls.slice(before).filter((c) => /^(UPDATE orders|INSERT INTO price_log)/.test(c.sql)).length, 0);
});

test('encomenda: com confirm_price grava e regista o preço no histórico', async () => {
  fresh();
  const r = await receive({ unit_price: 13, confirm_price: true });
  assert.equal(r.status, 200);
  assert.ok(app.db.calls.some((c) => c.sql.startsWith('INSERT INTO price_log')));
});

test('encomenda: preço normal passa sem confirmação', async () => {
  fresh();
  const r = await receive({ unit_price: 8.5 });
  assert.equal(r.status, 200);
});

test('corrigir o último preço: só o gerente; recalcula o custo médio', async () => {
  fresh();
  const denied = await app.call('PUT', '/products/1/last-price', { token: tokenFor(2), body: { unit_price: 9 } });
  assert.equal(denied.status, 403);
  const r = await app.call('PUT', '/products/1/last-price', { token: tokenFor(1), body: { unit_price: 9 } });
  assert.equal(r.status, 200);
  // custo antes 8 com 1 em stock; entraram 3 a 9 -> (8*1 + 9*3) / 4 = 8,75
  assert.equal(r.data.unit_cost, 8.75);
  const tooBig = await app.call('PUT', '/products/1/last-price', { token: tokenFor(1), body: { unit_price: 2000 } });
  assert.equal(tooBig.status, 400);
});
