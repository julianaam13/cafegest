import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSalePrice } from '../src/lib/pricing.js';
import { startApp, tokenFor } from './helpers.js';

test('custo/preço de venda: absurdo recusa, abaixo do custo pede confirmação', () => {
  assert.equal(checkSalePrice({ salePrice: 1, unitCost: 0.25 }).level, 'ok');
  assert.equal(checkSalePrice({ salePrice: 1, unitCost: 1.2 }).level, 'confirm');
  assert.match(checkSalePrice({ salePrice: 1, unitCost: 1.2 }).reasons[0], /Vende abaixo do custo: custa 1,20 € e vende a 1,00 €/);
  assert.equal(checkSalePrice({ salePrice: 1, unitCost: 48 }).level, 'refuse', 'custo 48x o preço');
  assert.equal(checkSalePrice({ salePrice: 150, unitCost: null }).level, 'refuse', 'preço de venda >= 100 €');
  assert.equal(checkSalePrice({ salePrice: null, unitCost: 120 }).level, 'refuse', 'custo >= 100 € por unidade');
  assert.equal(checkSalePrice({ salePrice: null, unitCost: 48 }).level, 'ok', 'sem preço de venda só conta o limite fixo');
});

function app() {
  return startApp({ handler: (sql, params) => {
    if (/SELECT id, unit_cost FROM products WHERE id IN/.test(sql)) return params.map((id) => ({ id, unit_cost: id === 7 ? 10 : 0.5 }));
    if (/SELECT unit_cost FROM products WHERE id = \?/.test(sql)) return [{ unit_cost: 0.25 }];
    if (/SELECT id, name, unit, unit_cost FROM products/.test(sql)) return [];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 5, affectedRows: 1 };
    return [];
  } });
}
const water = (extra = {}) => ({ name: 'Água Vitalis 50 cl', category: 'Águas', unit: 'un', track_mode: 'quantidade', for_sale: true, ...extra });

test('novo produto: custo 48 € numa água a 1 € é recusado; abaixo do custo pede confirmação e entra confirmado', async () => {
  const a = await app();
  try {
    const t = tokenFor(1);
    const bad = await a.call('POST', '/products', { token: t, body: water({ unit_cost: 48, sale_price: 1 }) });
    assert.equal(bad.status, 400); assert.match(bad.data.error, /triplo do preço de venda/);
    const warn = await a.call('POST', '/products', { token: t, body: water({ unit_cost: 1.2, sale_price: 1 }) });
    assert.equal(warn.status, 409); assert.equal(warn.data.details?.code ?? warn.data.code, 'PRICE_CONFIRM');
    assert.ok(!a.db.calls.some((c) => c.sql.startsWith('INSERT INTO products')), 'nada gravado antes de confirmar');
    assert.equal((await a.call('POST', '/products', { token: t, body: water({ unit_cost: 1.2, sale_price: 1, confirm_price: true }) })).status, 201);
    assert.equal((await a.call('POST', '/products', { token: t, body: water({ unit_cost: 0.25, sale_price: 1 }) })).status, 201);
  } finally { await a.close(); }
});

test('editar produto: compara o preço de venda com o custo que já tem; artigo feito no café usa o custo dos ingredientes', async () => {
  const a = await app();
  try {
    const t = tokenFor(1);
    assert.equal((await a.call('PUT', '/products/3', { token: t, body: water({ sale_price: 0.2 }) })).status, 409, 'custo atual 0,25 > 0,20');
    assert.equal((await a.call('PUT', '/products/3', { token: t, body: water({ sale_price: 1.1 }) })).status, 200);
    const tosta = { name: 'Tosta', category: 'Feitos no café', unit: 'un', track_mode: 'sem_stock', sale_price: 2.2, components: [{ product_id: 7, qty: 0.3 }] };
    const r = await a.call('POST', '/products', { token: t, body: tosta }); // 0,3 x 10 € = 3 € > 2,20 €
    assert.equal(r.status, 409); assert.match(r.data.error, /custo dos ingredientes/);
  } finally { await a.close(); }
});

test('prato: preço de venda absurdo é recusado; abaixo do custo por dose pede confirmação', async () => {
  const a = await app();
  try {
    const t = tokenFor(1);
    const body = (price, extra = {}) => ({ name: 'Bacalhau à Brás', kind: 'prato', sale_price: price, items: [{ product_id: 7, qty: 0.15 }], ...extra });
    assert.equal((await a.call('POST', '/recipes', { token: t, body: body(950) })).status, 400);
    assert.equal((await a.call('POST', '/recipes', { token: t, body: body(1) })).status, 409, '1 € < 1,50 € de custo');
    assert.equal((await a.call('POST', '/recipes', { token: t, body: body(1, { confirm_price: true }) })).status, 201);
    assert.equal((await a.call('POST', '/recipes', { token: t, body: body(9.5) })).status, 201);
  } finally { await a.close(); }
});

test('média por dose dos ingredientes: os acompanhamentos de todos os dias (quantidade por dia) não contam', async () => {
  const a = await startApp({ handler: (sql) => {
    if (/FROM recipe_items ri JOIN products p/.test(sql)) return [
      { recipe_id: 1, valid_from: '2000-01-01', product_id: 4, qty: 0.15, unit: 'kg' }, // prato: 150 g por dose
      { recipe_id: 2, valid_from: '2000-01-01', product_id: 4, qty: 3, unit: 'kg' },    // acompanhamento: 3 kg por dia
    ];
    if (/SELECT id FROM recipes WHERE kind = 'diario'/.test(sql)) return [{ id: 2 }];
    return [];
  } });
  try {
    const r = await a.call('GET', '/recipes/ingredient-averages', { token: tokenFor(1) });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.map((x) => [x.product_id, x.avg_qty]), [[4, 0.15]]);
  } finally { await a.close(); }
});

test('épocas: prepara o ano atual; um registo do ano atual fica só nos Registos (não sugere nem cria cartão)', async () => {
  const year = new Date().getFullYear();
  const a = await startApp({ handler: (sql) => {
    if (/FROM seasonal_records WHERE season = \?/.test(sql)) return [
      { year: year - 1, product_name: 'Bolo-rei', bought: 6, sold: 6, leftover: 0 },
      { year, product_name: 'Bolo-rei', bought: 10, sold: 10, leftover: 0 },
      { year, product_name: 'Bolo de bolacha', bought: 53, sold: 53, leftover: 0 },
    ];
    return [];
  } });
  try {
    const r = await a.call('GET', '/seasonal/overview?season=Ano%20Novo', { token: tokenFor(1) });
    assert.equal(r.status, 200);
    assert.equal(r.data.target_year, year);
    assert.deepEqual(r.data.products.map((p) => p.product_name), ['Bolo-rei'], 'o Bolo de bolacha só tem registo deste ano');
    const bolo = r.data.products[0];
    assert.deepEqual(bolo.history.map((h) => h.year), [year - 1]);
    assert.equal(bolo.suggestion.suggested, 7, '6 do ano anterior + 15% (esgotou)');
  } finally { await a.close(); }
});

test('épocas: não deixa registar um ano seguinte ao atual', async () => {
  const year = new Date().getFullYear();
  const a = await startApp({ handler: (sql) => (/^\s*INSERT/i.test(sql) ? { insertId: 1, affectedRows: 1 } : []) });
  try {
    const body = (y) => ({ season: 'Ano Novo', year: y, product_name: 'Bolo de bolacha', bought: 14, sold: 14 });
    const bad = await a.call('POST', '/seasonal', { token: tokenFor(1), body: body(year + 2) });
    assert.equal(bad.status, 400); assert.match(bad.data.error, new RegExp(`depois de ${year}`));
    assert.equal((await a.call('POST', '/seasonal', { token: tokenFor(1), body: body(year) })).status, 201);
  } finally { await a.close(); }
});
