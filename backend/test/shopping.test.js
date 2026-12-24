import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildShopping, toOrderGroups, urgentLow } from '../src/lib/shopping.js';
import { startApp, tokenFor } from './helpers.js';

// BD falsa só com o necessário para a lista de compras
function fakeQ({ products, entries = [], items = [], orders = [], requests = [] }) {
  return async (sql) => {
    if (/FROM meal_plans p JOIN meal_plan_entries/.test(sql)) return entries;
    if (/FROM recipe_items/.test(sql)) return items;
    if (/FROM products p LEFT JOIN suppliers s/.test(sql)) return products;
    if (/FROM orders/.test(sql)) return orders;
    if (/FROM shopping_requests/.test(sql)) return requests;
    return [];
  };
}
const P = (o) => ({ qty: 0, min_qty: 0, track_mode: 'quantidade', stock_level: 'ok', supplier_kind: 'compra', supplier_id: 9, supplier_name: 'Supermercado', ...o });

test('comprar = plano da semana + mínimo - stock - já encomendado; encomenda vai para "por encomendar" por fornecedor', async () => {
  const products = [
    P({ id: 1, name: 'Arroz', unit: 'kg', qty: 1, min_qty: 1 }),
    P({ id: 2, name: 'Bacalhau', unit: 'kg', qty: 0, supplier_kind: 'encomenda', supplier_id: 3, supplier_name: 'Peixaria' }),
  ];
  const entries = [{ recipe_id: 7, portions: 10, day_of_week: 1 }];
  const items = [{ recipe_id: 7, valid_from: '2000-01-01', product_id: 1, qty: 0.2 }, { recipe_id: 7, valid_from: '2000-01-01', product_id: 2, qty: 0.25 }];
  const s = await buildShopping(fakeQ({ products, entries, items, orders: [{ product_id: 2, qty: 1 }] }), '2026-12-21');
  const by = Object.fromEntries(s.items.map((i) => [i.name, i]));
  assert.equal(by.Arroz.to_buy, 2, '2 kg do plano + 1 extra - 1 em stock');
  assert.equal(by.Bacalhau.to_buy, 1.5, '2,5 kg - 1 kg já encomendado');
  const g = toOrderGroups(s.items, s.restock);
  assert.deepEqual(g.map((x) => [x.supplier_name, x.items.map((i) => [i.name, i.qty])]), [['Peixaria', [['Bacalhau', 1.5]]]]);
});

test('pedido do gerente: substitui a linha do mesmo produto (uma só linha) ou acrescenta uma nova', async () => {
  const products = [
    P({ id: 1, name: 'Azeite', unit: 'l', qty: 0, min_qty: 1 }),
    P({ id: 2, name: 'Salsa', unit: 'ramo', track_mode: 'nivel', stock_level: 'pouco' }),
    P({ id: 3, name: 'Manteiga', unit: 'un', qty: 5, min_qty: 1 }),
  ];
  const requests = [
    { id: 1, product_id: 1, qty: 3, note: 'para o fim de semana', created_by: 'gerente', name: 'Azeite', unit: 'l', track_mode: 'quantidade', supplier_kind: 'compra' },
    { id: 2, product_id: 2, qty: 2, note: null, created_by: 'gerente', name: 'Salsa', unit: 'ramo', track_mode: 'nivel', supplier_kind: 'compra' },
    { id: 3, product_id: 3, qty: null, note: 'acabou a de cima', created_by: 'gerente', name: 'Manteiga', unit: 'un', track_mode: 'quantidade', supplier_kind: 'compra' },
  ];
  const s = await buildShopping(fakeQ({ products, requests }), '2026-12-21');
  const azeite = s.items.filter((i) => i.name === 'Azeite');
  assert.equal(azeite.length, 1, 'sem duplicados');
  assert.equal(azeite[0].to_buy, 3);
  assert.equal(azeite[0].request.note, 'para o fim de semana');
  assert.equal(s.restock.find((i) => i.name === 'Salsa').to_buy, 2, 'por nível: o pedido dá a quantidade');
  const m = s.items.find((i) => i.name === 'Manteiga');
  assert.equal(m.reason, 'pedido', 'há stock, mas o gerente pediu');
});

test('stock baixo (urgente): o que não chega para hoje e amanhã; fora do plano conta o mínimo', async () => {
  const products = [
    P({ id: 1, name: 'Bacalhau', unit: 'kg', qty: 1 }),
    P({ id: 2, name: 'Arroz', unit: 'kg', qty: 10 }),
    P({ id: 3, name: 'Café', unit: 'kg', qty: 0, min_qty: 2 }),
    P({ id: 4, name: 'Sal', unit: 'kg', track_mode: 'nivel', stock_level: 'acabou' }),
  ];
  // quarta 23/12: bacalhau 0,25 x 10 hoje; quinta: arroz 0,2 x 10
  const entries = [{ recipe_id: 1, portions: 10, day_of_week: 3 }, { recipe_id: 2, portions: 10, day_of_week: 4 }];
  const items = [{ recipe_id: 1, valid_from: '2000-01-01', product_id: 1, qty: 0.25 }, { recipe_id: 2, valid_from: '2000-01-01', product_id: 2, qty: 0.2 }];
  const low = await urgentLow(fakeQ({ products, entries, items }), '2026-12-23', products);
  assert.deepEqual(low.map((p) => p.name), ['Bacalhau', 'Café', 'Sal']);
  assert.equal(low[0].missing, 1.5);
});

// --- API: pedidos do gerente, encomendas e apagar ---
let app;
const kinds = { 1: 'compra', 2: 'encomenda' };
let open = [];
before(async () => {
  app = await startApp({
    handler: (sql, params) => {
      if (/SELECT p.name, s.kind FROM products p/.test(sql)) return kinds[params[0]] ? [{ name: `P${params[0]}`, kind: kinds[params[0]] }] : [];
      if (/SELECT id FROM shopping_requests WHERE product_id/.test(sql)) return open.filter((o) => o.product_id === params[0]);
      if (/INSERT INTO shopping_requests/.test(sql)) { open.push({ id: open.length + 1, product_id: params[0] }); return { insertId: open.length, affectedRows: 1 }; }
      if (/SELECT name, unit, supplier_id FROM products WHERE id/.test(sql)) return [{ name: 'Água Luso 33 cl', unit: 'un', supplier_id: 5 }];
      if (/SELECT kind FROM suppliers WHERE id/.test(sql)) return [{ kind: params[0] === 5 ? 'compra' : 'encomenda' }];
      if (/SELECT s\.kind FROM products p LEFT JOIN suppliers s/.test(sql)) return [{ kind: kinds[params[0]] }];
      if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
      return [];
    },
  });
});
after(async () => { await app.close(); });

test('pedido do gerente: só o gerente, só produtos de compra, pedir outra vez atualiza (sem duplicados)', async () => {
  open = [];
  assert.equal((await app.call('POST', '/shopping-requests', { token: tokenFor(2), body: { product_id: 1 } })).status, 403);
  assert.equal((await app.call('POST', '/shopping-requests', { token: tokenFor(1), body: { product_id: 2 } })).status, 400, 'encomenda');
  assert.equal((await app.call('POST', '/shopping-requests', { token: tokenFor(1), body: { product_id: 1, qty: 2, note: 'x' } })).status, 201);
  const again = await app.call('POST', '/shopping-requests', { token: tokenFor(1), body: { product_id: 1, qty: 3 } });
  assert.equal(again.status, 200);
  assert.equal(again.data.updated, true);
  assert.equal(open.length, 1);
});

test('encomenda ao supermercado é recusada (vai para a lista de compras)', async () => {
  const r = await app.call('POST', '/orders', { token: tokenFor(1), body: { items: [{ product_id: 7, qty: 2 }] } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /lista de compras/);
});

test('apagar produto: o stock apaga os de compra, não os de encomenda', async () => {
  assert.equal((await app.call('DELETE', '/products/1', { token: tokenFor(2) })).status, 200);
  assert.equal((await app.call('DELETE', '/products/2', { token: tokenFor(2) })).status, 403);
});
