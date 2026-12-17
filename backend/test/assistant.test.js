import test from 'node:test';
import assert from 'node:assert/strict';
import { aiSuggestion, convertQty, localSuggestion, mapToProducts, matchProduct, sanitizeSuggestion } from '../src/lib/assistant.js';
import { migrate } from '../src/migrate.js';

test('base local: reconhece o prato e prefere a chave mais específica', () => {
  assert.equal(localSuggestion('Arroz de frango da casa').ingredients[0].name, 'Frango');
  assert.equal(localSuggestion('qualquer coisa'), null);
});

test('sanitizeSuggestion: descarta lixo, unidades inválidas e limita tamanhos', () => {
  const s = sanitizeSuggestion({ ingredients: [
    { name: 'Frango', qty: 250, unit: 'g' }, { name: '', qty: 1, unit: 'g' }, { name: 'X', qty: -1, unit: 'g' },
    { name: 'Y', qty: 1, unit: 'colheres' }, { name: 'Z', qty: 'muito', unit: 'kg' },
  ], instructions: 'x'.repeat(5000) });
  assert.deepEqual(s.ingredients, [{ name: 'Frango', qty: 250, unit: 'g' }]);
  assert.equal(s.instructions.length, 1500);
  assert.equal(sanitizeSuggestion({ ingredients: [] }), null);
  assert.equal(sanitizeSuggestion(null), null);
});

test('convertQty: g<->kg e ml<->l; unidades incompatíveis ficam como estão', () => {
  assert.deepEqual(convertQty(250, 'g', 'kg'), { qty: 0.25, ok: true });
  assert.deepEqual(convertQty(0.5, 'l', 'ml'), { qty: 500, ok: true });
  assert.equal(convertQty(2, 'un', 'kg').ok, false);
});

test('matchProduct / mapToProducts: liga ao stock, ignora produtos por nível e marca os novos', () => {
  const prods = [
    { id: 1, name: 'Queijo fatiado', unit: 'kg', track_mode: 'quantidade' },
    { id: 2, name: 'Sal', unit: 'kg', track_mode: 'nivel' },
    { id: 3, name: 'Ovos', unit: 'un', track_mode: 'quantidade' },
  ];
  assert.equal(matchProduct('Queijo', prods).id, 1);
  assert.equal(matchProduct('ovo', prods).id, 3);
  assert.equal(matchProduct('Chocolate', prods), null);
  const m = mapToProducts({ ingredients: [{ name: 'Queijo', qty: 30, unit: 'g' }, { name: 'Sal', qty: 2, unit: 'g' }, { name: 'Chocolate', qty: 50, unit: 'g' }] }, prods);
  assert.equal(m.ingredients[0].qty, 0.03);
  assert.equal(m.ingredients[1].product_id, null);
  assert.equal(m.ignored[0].name, 'Sal');
});

test('IA: resposta válida é aceite; erro HTTP ou texto sem JSON lança erro (a rota usa a base local)', async () => {
  const ok = async () => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'Aqui está:\n```json\n{"ingredients":[{"name":"Ovos","qty":3,"unit":"un"}],"instructions":"Bater."}\n```' }] }) });
  const r = await aiSuggestion('Omelete', { apiKey: 'k', model: 'm' }, ok);
  assert.equal(r.ingredients[0].name, 'Ovos');
  await assert.rejects(() => aiSuggestion('x', { apiKey: 'k', model: 'm' }, async () => ({ ok: false, status: 500 })), /500/);
  await assert.rejects(() => aiSuggestion('x', { apiKey: 'k', model: 'm' }, async () => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'sem json' }] }) })), /sem JSON/);
});

test('migrate: acrescenta as colunas em falta e deixa só as duas contas', async () => {
  const sqls = [];
  const db = { query: async (sql) => {
    sqls.push(sql);
    if (/information_schema/.test(sql)) return [{ n: 0 }];
    if (/SELECT id FROM users WHERE username = 'stock'/.test(sql)) return [];
    if (/SELECT id FROM users WHERE username = 'funcionarios'/.test(sql)) return [{ id: 9 }];
    if (/^DELETE/.test(sql)) return { affectedRows: 2 };
    return [];
  } };
  await migrate(db, { info() {} });
  assert.equal(sqls.filter((s) => s.startsWith('ALTER TABLE')).length, 11);
  assert.ok(sqls.some((s) => s.includes("SET username = 'stock'")));
  assert.ok(sqls.some((s) => s.startsWith('DELETE FROM users')));
});
