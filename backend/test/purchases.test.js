import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, tokenFor, auditActions } from './helpers.js';
import { newApiKey } from '../src/lib/apikeys.js';

const botKey = newApiKey();
let seen = new Set(); // op_ids já registados (simula a PK da BD)
let products;
let dbDown = false;
const handler = (sql, params) => {
  if (/FROM api_keys k JOIN users u/.test(sql)) {
    return [{ id: 1, name: 'telegram', key_hash: botKey.hash, scope: 'checklist', revoked_at: null, uid: 2, username: 'stock', uname: 'Gestor de stock', role: 'funcionario', active: 1 }];
  }
  if (dbDown) { const e = new Error('connect ECONNREFUSED'); e.code = 'ECONNREFUSED'; throw e; }
  if (/INSERT IGNORE INTO purchase_ops/.test(sql)) {
    if (seen.has(params[0])) return { affectedRows: 0 };
    seen.add(params[0]); return { affectedRows: 1 };
  }
  if (/SELECT track_mode, qty, unit_cost FROM products/.test(sql)) return products[params[0]] ? [products[params[0]]] : [];
  if (/SELECT qty FROM products WHERE id = \? FOR UPDATE/.test(sql)) return products[params[0]] ? [{ qty: products[params[0]].qty }] : [];
  if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
  return [];
};
let app;
before(async () => { app = await startApp({ handler }); });
after(async () => { await app.close(); });
const reset = () => {
  seen = new Set(); dbDown = false;
  products = { 1: { track_mode: 'quantidade', qty: 5, unit_cost: 1 }, 2: { track_mode: 'nivel', qty: 0, unit_cost: null } };
};
const buy = (purchases, token = tokenFor(2)) => app.call('POST', '/shopping-list/purchases', { token, body: { purchases } });
const movements = () => app.db.calls.filter((c) => c.sql.startsWith('INSERT INTO stock_movements'));

test('compra confirmada entra no stock como "entrada" e fica auditada', async () => {
  reset();
  const r = await buy([{ op_id: 'op-aaaaaaaa-1', product_id: 1, qty: 3 }]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.results, [{ op_id: 'op-aaaaaaaa-1', status: 'applied' }]);
  const mv = movements().pop();
  assert.equal(mv.params[1], 'entrada');
  assert.equal(mv.params[3], 8, 'stock depois = 5 + 3');
  assert.ok(auditActions(app.db).includes('compras_checklist'));
});

test('reenvio do mesmo op_id (ligação falhou a meio) NÃO soma duas vezes', async () => {
  reset();
  await buy([{ op_id: 'op-bbbbbbbb-2', product_id: 1, qty: 3 }]);
  const before = movements().length;
  const again = await buy([{ op_id: 'op-bbbbbbbb-2', product_id: 1, qty: 3 }]);
  assert.equal(again.data.results[0].status, 'duplicate');
  assert.equal(movements().length, before, 'nenhum movimento novo');
});

test('lote misto: aplicada, repetida e com erro (produto inexistente) no mesmo pedido', async () => {
  reset();
  await buy([{ op_id: 'op-cccccccc-3', product_id: 1, qty: 1 }]);
  const r = await buy([
    { op_id: 'op-cccccccc-3', product_id: 1, qty: 1 },
    { op_id: 'op-dddddddd-4', product_id: 1, qty: 2 },
    { op_id: 'op-eeeeeeee-5', product_id: 99, qty: 2 },
  ]);
  assert.deepEqual(r.data.results.map((x) => x.status), ['duplicate', 'applied', 'error']);
  assert.match(r.data.results[2].error, /não encontrado/i);
});

test('preço pago atualiza o custo médio; produto por nível volta a "há"', async () => {
  reset();
  await buy([{ op_id: 'op-ffffffff-6', product_id: 1, qty: 5, unit_price: 3 }]);
  const upd = app.db.calls.filter((c) => c.sql.startsWith('UPDATE products SET unit_cost')).pop();
  assert.equal(upd.params[0], 2, 'média ponderada: (5x1 + 5x3) / 10');
  await buy([{ op_id: 'op-gggggggg-7', product_id: 2, qty: 1 }]);
  assert.ok(app.db.calls.some((c) => c.sql.includes("SET stock_level = 'ok'")));
});

test('validação: lote vazio/enorme, identificador mau, quantidade inválida -> 400', async () => {
  reset();
  assert.equal((await buy([])).status, 400);
  assert.equal((await buy(Array.from({ length: 101 }, (_, i) => ({ op_id: `op-${String(i).padStart(8, '0')}`, product_id: 1, qty: 1 })))).status, 400);
  assert.equal((await buy([{ op_id: 'x', product_id: 1, qty: 1 }])).status, 400);
  assert.equal((await buy([{ op_id: 'op-hhhhhhhh-8', product_id: 1, qty: -2 }])).status, 400);
  assert.equal((await buy([{ op_id: 'op-hhhhhhhh-8', product_id: 1, qty: 'muito' }])).status, 400);
});

test('BD em baixo: 503 (o telemóvel mantém a fila e tenta mais tarde)', async () => {
  reset();
  dbDown = true;
  const r = await buy([{ op_id: 'op-iiiiiiii-9', product_id: 1, qty: 1 }]);
  assert.equal(r.status, 503);
  dbDown = false;
});

test('sem sessão -> 401; a chave de API do bot confirma compras e a auditoria mostra qual chave', async () => {
  reset();
  assert.equal((await app.call('POST', '/shopping-list/purchases', { body: { purchases: [] } })).status, 401);
  const r = await app.call('POST', '/shopping-list/purchases', { apiKey: botKey.key, body: { purchases: [{ op_id: 'op-jjjjjjjj-10', product_id: 1, qty: 1 }] } });
  assert.equal(r.status, 200);
  assert.equal(r.data.results[0].status, 'applied');
  const aud = app.db.calls.filter((c) => c.sql.startsWith('INSERT INTO audit_log') && c.params[2] === 'compras_checklist').pop();
  assert.match(aud.params[5], /chave: telegram/);
  assert.equal(aud.params[1], 'stock');
});
