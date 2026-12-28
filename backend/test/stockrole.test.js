import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, tokenFor } from './helpers.js';

// Perfil de stock: compra no supermercado, regista movimentos e vê o plano. Encomendas, fornecedores,
// vendas, estatísticas, épocas e administração são do gerente. Produtos de encomenda só o gerente edita.
const SUPPLIERS = { 1: 'encomenda', 2: 'compra' };
const PRODUCTS = { 10: 1, 11: 2, 12: null }; // produto -> fornecedor
const handler = (sql, params) => {
  if (/SELECT s\.kind FROM products p LEFT JOIN suppliers s/.test(sql)) {
    const sid = PRODUCTS[params[0]];
    return [{ kind: sid ? SUPPLIERS[sid] : null }];
  }
  if (/SELECT kind FROM suppliers WHERE id = \?/.test(sql)) return SUPPLIERS[params[0]] ? [{ kind: SUPPLIERS[params[0]] }] : [];
  // loadProducts: um de compra e um de encomenda, ambos "acabou"
  if (/s\.delivery_mode, p\.track_mode/.test(sql) && /WHERE p\.track_mode <> 'sem_stock'/.test(sql)) {
    return [
      { id: 1, name: 'Sal', unit: 'kg', qty: 0, track_mode: 'nivel', stock_level: 'acabou', supplier_kind: 'compra' },
      { id: 2, name: 'Pimenta (talho)', unit: 'kg', qty: 0, track_mode: 'nivel', stock_level: 'acabou', supplier_kind: 'encomenda' },
    ];
  }
  if (/SELECT qty FROM products WHERE id = \? FOR UPDATE/.test(sql)) return [{ qty: 10 }];
  if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
  return [];
};
let app;
before(async () => { app = await startApp({ handler }); });
after(async () => { await app.close(); });
const stock = () => tokenFor(2);
const ger = () => tokenFor(1);
const body = (supplier_id) => ({ name: 'Produto', unit: 'kg', supplier_id, track_mode: 'quantidade' });

test('stock: sem acesso a encomendas, fornecedores (escrita), vendas, estatísticas e épocas', async () => {
  const t = stock();
  for (const [m, p, b] of [
    ['GET', '/orders'], ['PATCH', '/orders/1/status', { status: 'recebido' }],
    ['POST', '/suppliers', { name: 'X' }], ['GET', '/sales?date=2026-12-01'],
    ['POST', '/sales/bulk', { sale_date: '2026-12-01', rows: [] }], ['GET', '/seasonal/overview?season=Natal'],
    ['GET', '/stats/profit'], ['GET', '/users'],
  ]) {
    assert.equal((await app.call(m, p, { token: t, body: b })).status, 403, `${m} ${p}`);
  }
  assert.equal((await app.call('GET', '/suppliers', { token: t })).status, 200, 'lê os nomes para escolher o fornecedor');
  assert.equal((await app.call('GET', '/orders', { token: ger() })).status, 200);
});

test('stock: vê custos e o plano; cria produtos de compra; não mexe nos de encomenda', async () => {
  const t = stock();
  const me = await app.call('GET', '/auth/me', { token: t });
  assert.ok(me.data.permissions.includes('costs:read'));
  assert.ok(me.data.permissions.includes('plan:read'));
  assert.ok(!me.data.permissions.includes('plan:write'));
  assert.equal((await app.call('POST', '/products', { token: t, body: body(2) })).status, 201);
  assert.equal((await app.call('POST', '/products', { token: t, body: body(null) })).status, 201);
  assert.equal((await app.call('POST', '/products', { token: t, body: body(1) })).status, 403, 'fornecedor de encomenda');
  assert.equal((await app.call('PUT', '/products/11', { token: t, body: body(2) })).status, 200);
  const r = await app.call('PUT', '/products/10', { token: t, body: body(1) });
  assert.equal(r.status, 403);
  assert.match(r.data.error, /só o gerente/);
  assert.equal((await app.call('PUT', '/products/11', { token: t, body: body(1) })).status, 403, 'não pode passar para encomenda');
  assert.equal((await app.call('PUT', '/products/10', { token: ger(), body: body(1) })).status, 200);
});

test('stock: regista entradas, saídas e perdas em todos os produtos (também os de encomenda)', async () => {
  const r = await app.call('POST', '/products/10/movements', { token: stock(), body: { type: 'perda', qty: 1 } });
  assert.equal(r.status, 201);
});

test('stock: alertas só dos produtos de compra e sem encomendas', async () => {
  const r = await app.call('GET', '/alerts', { token: stock() });
  assert.deepEqual(r.data.low.map((p) => p.name), ['Sal']);
  assert.deepEqual(r.data.to_order, []);
  assert.deepEqual(r.data.arriving, []);
  const g = await app.call('GET', '/alerts', { token: ger() });
  assert.deepEqual(g.data.low.map((p) => p.name), ['Pimenta (talho)', 'Sal']);
});
