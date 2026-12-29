import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderSuggestions, buildShopping, urgentLow } from '../src/lib/shopping.js';
import { startApp, tokenFor } from './helpers.js';

// BD falsa só com o necessário para a lista de compras
function fakeQ({ products, entries = [], items = [], orders = [], requests = [], sales = [], consumed = [] }) {
  return async (sql, params = []) => {
    if (/FROM meal_plans p JOIN meal_plan_entries/.test(sql)) return entries.filter((e) => params.includes(e.week_start));
    if (/FROM recipe_items/.test(sql)) return items;
    if (/FROM plan_consumption/.test(sql)) return consumed.includes(params[0]) ? [{ x: 1 }] : [];
    if (/FROM products p LEFT JOIN suppliers s/.test(sql)) return products;
    if (/FROM orders/.test(sql)) return orders;
    if (/FROM shopping_requests/.test(sql)) return requests;
    if (/FROM sales/.test(sql)) return sales;
    return [];
  };
}
const P = (o) => ({ qty: 0, track_mode: 'quantidade', stock_level: 'ok', supplier_kind: 'compra', delivery_mode: 'semanal', supplier_id: 9, supplier_name: 'Supermercado', for_sale: 0, ...o });
const E = (week, day, recipe, portions) => ({ week_start: week, day_of_week: day, recipe_id: recipe, portions, recipe_name: `Prato ${recipe}` });
const I = (recipe, product, qty) => ({ recipe_id: recipe, valid_from: '2000-01-01', product_id: product, qty });

test('lista de compras: de hoje até ao fim da semana; depois das 9h (plano de hoje já saiu do stock) conta a partir de amanhã', async () => {
  const products = [
    P({ id: 1, name: 'Arroz', unit: 'kg', qty: 1 }),
    P({ id: 2, name: 'Bacalhau', unit: 'kg', qty: 0, supplier_kind: 'encomenda', supplier_id: 3, supplier_name: 'Peixaria' }),
  ];
  // semana de 21/12: segunda (já passou), quarta (hoje) e sexta
  const entries = [E('2026-12-21', 1, 7, 50), E('2026-12-21', 3, 7, 10), E('2026-12-21', 5, 7, 10)];
  const items = [I(7, 1, 0.2), I(7, 2, 0.25)];
  const before9 = await buildShopping(fakeQ({ products, entries, items }), '2026-12-23');
  assert.deepEqual(before9.items.map((i) => [i.name, i.to_buy]), [['Arroz', 3]], 'quarta + sexta: 4 kg - 1; segunda já passou; bacalhau é de encomenda');
  assert.deepEqual(before9.items[0].days.map((d) => d.date), ['2026-12-23', '2026-12-25']);
  const after9 = await buildShopping(fakeQ({ products, entries, items, consumed: ['2026-12-23'] }), '2026-12-23');
  assert.equal(after9.items[0].to_buy, 1, 'só sexta: 2 kg - 1');
});

test('lista de compras: ao sábado à tarde e ao domingo mostra o próximo dia com plano (segunda)', async () => {
  const products = [P({ id: 1, name: 'Arroz', unit: 'kg', qty: 0 })];
  const entries = [E('2026-12-28', 1, 7, 10)];
  const s = await buildShopping(fakeQ({ products, entries, items: [I(7, 1, 0.2)] }), '2026-12-27');
  assert.equal(s.end, '2026-12-28');
  assert.equal(s.items[0].to_buy, 2);
});

test('pedido do gerente: substitui a linha do mesmo produto ou acrescenta uma nova (também de encomenda)', async () => {
  const products = [
    P({ id: 1, name: 'Azeite', unit: 'l', qty: 0 }),
    P({ id: 2, name: 'Salsa', unit: 'kg', track_mode: 'nivel', stock_level: 'pouco' }),
    P({ id: 3, name: 'Manteiga', unit: 'kg', qty: 5 }),
  ];
  const requests = [
    { id: 1, product_id: 1, qty: 3, note: 'para o fim de semana', created_by: 'gerente', name: 'Azeite', unit: 'l', track_mode: 'quantidade', supplier_kind: 'compra' },
    { id: 2, product_id: 2, qty: 2, note: null, created_by: 'gerente', name: 'Salsa', unit: 'kg', track_mode: 'nivel', supplier_kind: 'compra' },
    { id: 3, product_id: 3, qty: null, note: 'acabou a de cima', created_by: 'gerente', name: 'Manteiga', unit: 'kg', track_mode: 'quantidade', supplier_kind: 'compra' },
    { id: 4, product_id: 4, qty: 2, note: 'acabou a meio da semana', created_by: 'gerente', name: 'Carne de vaca', unit: 'kg', stock: 0, track_mode: 'quantidade', supplier_kind: 'encomenda', supplier_name: 'Talho' },
  ];
  const entries = [E('2026-12-21', 3, 7, 10)];
  const s = await buildShopping(fakeQ({ products, requests, entries, items: [I(7, 1, 0.1)] }), '2026-12-23');
  const azeite = s.items.filter((i) => i.name === 'Azeite');
  assert.equal(azeite.length, 1, 'sem duplicados');
  assert.equal(azeite[0].to_buy, 3);
  assert.equal(azeite[0].request.note, 'para o fim de semana');
  assert.equal(s.restock.find((i) => i.name === 'Salsa').to_buy, 2, 'por nível: o pedido dá a quantidade');
  assert.equal(s.items.find((i) => i.name === 'Manteiga').reason, 'pedido', 'há stock, mas o gerente pediu');
  assert.equal(s.items.find((i) => i.name === 'Carne de vaca').supplier_name, 'Supermercado', 'pedido do gerente: sempre no supermercado');
  assert.equal(azeite[0].supplier_name, 'Supermercado');
});

test('sugestões de encomenda: da entrega (segunda) ao domingo seguinte, descontando o que vai haver nesse dia', async () => {
  const enc = { supplier_kind: 'encomenda', supplier_id: 3, supplier_name: 'Talho' };
  const products = [
    P({ id: 1, name: 'Carne de vaca', unit: 'kg', qty: 3, ...enc }),
    P({ id: 2, name: 'Super Bock 33 cl', unit: 'un', qty: 100, for_sale: 1, pack_size: 24, pack_name: 'grade', supplier_kind: 'encomenda', supplier_id: 4, supplier_name: 'Super Bock' }),
  ];
  const entries = [E('2026-12-21', 5, 7, 10), E('2026-12-28', 1, 7, 20)];
  const s = await buildOrderSuggestions(fakeQ({ products, entries, items: [I(7, 1, 0.2)], sales: [{ product_id: 2, sold: 28 * 68 }] }), '2026-12-23');
  assert.equal(s.delivery, '2026-12-28');
  assert.equal(s.end, '2027-01-03');
  const by = Object.fromEntries(s.lines.map((l) => [l.name, l]));
  assert.equal(by['Carne de vaca'].qty, 3, 'segunda 4 kg - (3 em stock - 2 de sexta = 1 que sobra)');
  assert.deepEqual(by['Carne de vaca'].days.map((d) => d.date), ['2026-12-28']);
  assert.equal(by['Super Bock 33 cl'].qty, 480, 'as 100 acabam antes de segunda; 68 x 7 = 476 -> 20 grades');
  assert.equal(by['Super Bock 33 cl'].at_delivery, 0);
});

test('stock baixo (urgente): plano de hoje e amanhã; por nível', async () => {
  const products = [
    P({ id: 1, name: 'Bacalhau', unit: 'kg', qty: 1 }),
    P({ id: 2, name: 'Arroz', unit: 'kg', qty: 10 }),
    P({ id: 4, name: 'Sal', unit: 'kg', track_mode: 'nivel', stock_level: 'acabou' }),
  ];
  // quarta 23/12: bacalhau 0,25 x 10 hoje; quinta: arroz 0,2 x 10
  const entries = [E('2026-12-21', 3, 1, 10), E('2026-12-21', 4, 2, 10)];
  const items = [I(1, 1, 0.25), I(2, 2, 0.2)];
  const low = await urgentLow(fakeQ({ products, entries, items }), '2026-12-23');
  assert.deepEqual(low.map((p) => p.name), ['Bacalhau', 'Sal']);
  assert.equal(low[0].missing, 1.5);
  assert.equal(low[0].when, 'hoje e amanhã');
});

// --- API: pedidos do gerente, encomendas e apagar ---
let app;
const kinds = { 1: 'compra', 2: 'encomenda' };
let open = [];
before(async () => {
  app = await startApp({
    handler: (sql, params) => {
      if (/SELECT name FROM products WHERE id = \? AND track_mode/.test(sql)) return kinds[params[0]] ? [{ name: `P${params[0]}` }] : [];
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

test('pedido do gerente: só o gerente; produtos de encomenda também (acabou a meio da semana); pedir outra vez atualiza', async () => {
  open = [];
  assert.equal((await app.call('POST', '/shopping-requests', { token: tokenFor(2), body: { product_id: 1 } })).status, 403);
  assert.equal((await app.call('POST', '/shopping-requests', { token: tokenFor(1), body: { product_id: 9 } })).status, 404, 'produto inexistente');
  assert.equal((await app.call('POST', '/shopping-requests', { token: tokenFor(1), body: { product_id: 2 } })).status, 201, 'encomenda: vai à loja se o gerente pedir');
  open = [];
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
