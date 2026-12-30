import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, tokenFor, auditActions } from './helpers.js';

let seen = new Set(); // op_ids já registados (simula a PK da BD)
let products;
let dbDown = false;
const handler = (sql, params) => {
  if (dbDown) { const e = new Error('connect ECONNREFUSED'); e.code = 'ECONNREFUSED'; throw e; }
  if (/INSERT IGNORE INTO purchase_ops/.test(sql)) {
    if (seen.has(params[0])) return { affectedRows: 0 };
    seen.add(params[0]); return { affectedRows: 1 };
  }
  if (/SELECT p.name, p.unit, p.track_mode, p.qty, p.unit_cost, s.kind FROM products p/.test(sql)) return products[params[0]] ? [products[params[0]]] : [];
  if (/SELECT qty FROM products WHERE id = \? FOR UPDATE/.test(sql)) return products[params[0]] ? [{ qty: products[params[0]].qty }] : [];
  if (/FROM device_sessions WHERE token_prefix IN/.test(sql)) {
    // aaaa1111: telemóvel ativo; dead0000: acesso terminado; outro qualquer: não existe
    return params.filter((p) => p === 'aaaa1111' || p === 'dead0000').map((p) => ({ token_prefix: p, dead: p === 'dead0000' ? 1 : 0 }));
  }
  if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
  return [];
};
let app;
before(async () => { app = await startApp({ handler }); });
after(async () => { await app.close(); });
const reset = () => {
  seen = new Set(); dbDown = false;
  products = { 1: { name: 'Fiambre (bloco)', unit: 'kg', track_mode: 'quantidade', qty: 5, unit_cost: 2 }, 2: { name: 'Sal', unit: 'kg', track_mode: 'nivel', qty: 0, unit_cost: null } };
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
  await buy([{ op_id: 'op-ffffffff-6', product_id: 1, qty: 5, unit_price: 2.4 }]);
  const upd = app.db.calls.filter((c) => c.sql.startsWith('UPDATE products SET unit_cost')).pop();
  assert.equal(upd.params[0], 2.2, 'média ponderada: (5x2 + 5x2,4) / 10');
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

test('sem sessão -> 401; uma chave X-API-Key já não é aceite (as chaves de API foram retiradas)', async () => {
  reset();
  assert.equal((await app.call('POST', '/shopping-list/purchases', { body: { purchases: [] } })).status, 401);
  const r = await app.call('POST', '/shopping-list/purchases', { apiKey: 'cg_00000000_' + '0'.repeat(32), body: { purchases: [{ op_id: 'op-jjjjjjjj-10', product_id: 1, qty: 1 }] } });
  assert.equal(r.status, 401);
});

test('preço fora do normal: a compra NÃO entra e volta para corrigir ou confirmar; confirmada entra no custo', async () => {
  reset();
  const before = movements().length;
  // último preço/custo 2 €: 3,5 € é +75% -> pede confirmação
  const r = await buy([{ op_id: 'op-kkkkkkkk-11', product_id: 1, qty: 1, unit_price: 3.5 }]);
  assert.equal(r.data.results[0].status, 'needs_confirm');
  assert.match(r.data.results[0].reasons[0], /^Fiambre \(bloco\): 3,50 € por kg parece alto.*Confirme o valor que pagou/);
  assert.equal(movements().length, before, 'nada entrou no stock');
  assert.ok(!seen.has('op-kkkkkkkk-11'), 'o op_id não fica gasto: pode reenviar');
  // 7 € é mais do triplo -> recusado, mesmo com confirmação
  const bad = await buy([{ op_id: 'op-kkkkkkkk-11', product_id: 1, qty: 1, unit_price: 7, confirm_price: true }]);
  assert.equal(bad.data.results[0].status, 'rejected');
  assert.match(bad.data.results[0].reasons[0], /triplo.*Corrija o valor/);
  assert.equal(movements().length, before);
  // 800 € por kg: recusado
  const absurd = await buy([{ op_id: 'op-kkkkkkkk-11', product_id: 1, qty: 1, unit_price: 800, confirm_price: true }]);
  assert.match(absurd.data.results[0].reasons[0], /800,00 € por kg é demasiado alto/);
  // confirmado: entra no stock e no custo médio
  const ok = await buy([{ op_id: 'op-kkkkkkkk-11', product_id: 1, qty: 5, unit_price: 3.5, confirm_price: true }]);
  assert.equal(ok.data.results[0].status, 'applied');
  assert.equal(movements().length, before + 1);
  const upd = app.db.calls.filter((c) => c.sql.startsWith('UPDATE products SET unit_cost')).pop();
  assert.equal(upd.params[0], 2.75, '(5x2 + 5x3,5) / 10');
});

test('compras feitas num telemóvel cujo acesso foi terminado não entram (nem com outra sessão válida)', async () => {
  reset();
  const before = movements().length;
  const r = await buy([
    { op_id: 'op-dddddddd-1', product_id: 1, qty: 2, unit_price: 3, device: 'dead0000' }, // terminado
    { op_id: 'op-dddddddd-2', product_id: 1, qty: 1, device: 'ffff9999' }, // telemóvel que não existe
    { op_id: 'op-dddddddd-3', product_id: 1, qty: 1, device: 'aaaa1111' }, // ativo: entra
  ], tokenFor(1)); // até com a sessão do gerente
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.results.map((x) => x.status), ['revoked', 'revoked', 'applied']);
  assert.equal(movements().length - before, 1, 'só a do telemóvel ativo mexe no stock');
  assert.ok(!seen.has('op-dddddddd-1'), 'nem fica registada como feita');
  assert.ok(!app.db.calls.some((c) => c.sql.startsWith('INSERT INTO price_log') && c.params.includes('op-dddddddd-1')), 'o preço não é registado');
});
