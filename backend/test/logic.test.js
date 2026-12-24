import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMovement, isLowStock, expiryStatus, mondayOf, daysBetween,
  computeShoppingList, summarizeProductStats, suggestSeasonalOrder,
} from '../src/lib/logic.js';

test('applyMovement: entrada soma, saída e perda subtraem, ajuste define', () => {
  assert.equal(applyMovement(10, 'entrada', 5), 15);
  assert.equal(applyMovement(10, 'saida', 4), 6);
  assert.equal(applyMovement(10, 'perda', 10), 0);
  assert.equal(applyMovement(10, 'ajuste', 7), 7);
});

test('applyMovement: nunca deixa o stock negativo', () => {
  assert.throws(() => applyMovement(2, 'saida', 5), /Stock insuficiente/);
  assert.throws(() => applyMovement(0, 'perda', 0.001), /Stock insuficiente/);
});

test('applyMovement: evita erros de vírgula flutuante', () => {
  assert.equal(applyMovement(0.1, 'entrada', 0.2), 0.3);
  assert.equal(applyMovement(0.3, 'saida', 0.1), 0.2);
});

test('applyMovement: tipo inválido', () => {
  assert.throws(() => applyMovement(1, 'roubo', 1), /Tipo de movimento inválido/);
});

test('isLowStock: só quando está abaixo do mínimo', () => {
  assert.equal(isLowStock({ qty: 3, min_qty: 4 }), true);
  assert.equal(isLowStock({ qty: 4, min_qty: 4 }), false);
});

test('expiryStatus: expirado, a expirar, ok e sem validade', () => {
  assert.deepEqual(expiryStatus('2026-12-01', '2026-12-02'), { status: 'expirado', days: -1 });
  assert.deepEqual(expiryStatus('2026-12-02', '2026-12-02'), { status: 'a_expirar', days: 0 });
  assert.deepEqual(expiryStatus('2026-12-09', '2026-12-02'), { status: 'a_expirar', days: 7 });
  assert.deepEqual(expiryStatus('2026-12-10', '2026-12-02'), { status: 'ok', days: 8 });
  assert.equal(expiryStatus(null, '2026-12-02'), null);
});

test('datas: mondayOf e daysBetween', () => {
  assert.equal(mondayOf('2026-12-02'), '2026-11-30'); // quarta -> segunda
  assert.equal(mondayOf('2026-11-30'), '2026-11-30'); // já é segunda
  assert.equal(mondayOf('2026-12-06'), '2026-11-30'); // domingo -> segunda anterior
  assert.equal(daysBetween('2026-02-28', '2026-03-01'), 1);
});

// --- Lista de compras ---
const products = [
  { id: 1, name: 'Arroz', unit: 'kg', qty: 6, min_qty: 4, supplier_id: 1, supplier_name: 'Armazém' },
  { id: 2, name: 'Frango', unit: 'kg', qty: 6, min_qty: 3, supplier_id: 1, supplier_name: 'Armazém' },
  { id: 3, name: 'Sal', unit: 'kg', qty: 3, min_qty: 1, supplier_id: null, supplier_name: null },
  { id: 4, name: 'Massa', unit: 'kg', qty: 3, min_qty: 4, supplier_id: null, supplier_name: null },
];
const recipeItems = [
  { recipe_id: 10, product_id: 1, qty: 0.1 },
  { recipe_id: 10, product_id: 2, qty: 0.25 },
  { recipe_id: 10, product_id: 3, qty: 0.002 },
];

test('lista de compras: soma o necessário de várias refeições e compara com o stock', () => {
  const entries = [{ recipe_id: 10, portions: 30 }, { recipe_id: 10, portions: 30 }]; // 60 doses
  const list = computeShoppingList({ entries, recipeItems, products });
  const frango = list.find((i) => i.name === 'Frango');
  assert.equal(frango.required, 15); // 0.25 * 60
  assert.equal(frango.missing_for_plan, 9); // 15 - 6
  assert.equal(frango.to_buy, 12); // 15 + 3(mínimo) - 6
  assert.equal(frango.reason, 'falta_plano');
  const arroz = list.find((i) => i.name === 'Arroz');
  assert.equal(arroz.required, 6);
  assert.equal(arroz.to_buy, 4); // 6 + 4 - 6
});

test('lista de compras: sem plano só repõe o que está abaixo do mínimo', () => {
  const list = computeShoppingList({ entries: [], recipeItems, products });
  assert.deepEqual(list.map((i) => i.name), ['Massa']);
  assert.equal(list[0].to_buy, 1); // 4 - 3
  assert.equal(list[0].reason, 'stock_baixo');
});

test('lista de compras: não inclui produtos com stock suficiente e agrupa por fornecedor', () => {
  const entries = [{ recipe_id: 10, portions: 2 }];
  const list = computeShoppingList({ entries, recipeItems, products });
  assert.ok(!list.some((i) => i.name === 'Sal'));
  assert.ok(!list.some((i) => i.name === 'Arroz'));
  // com fornecedor primeiro, sem fornecedor no fim
  assert.equal(list[list.length - 1].supplier_name, null);
});

test('lista de compras: aviso quando o plano deixa o stock abaixo do mínimo', () => {
  // Arroz: stock 6, mínimo 4; plano gasta 3 -> sobram 3 (< 4)
  const entries = [{ recipe_id: 10, portions: 30 }];
  const list = computeShoppingList({ entries, recipeItems, products });
  const arroz = list.find((i) => i.name === 'Arroz');
  assert.equal(arroz.reason, 'abaixo_minimo_apos_plano');
  assert.equal(arroz.to_buy, 1); // 3 + 4 - 6
});

// --- Estatísticas ---
test('estatísticas: desperdício, esgotados e ordenação', () => {
  const s = summarizeProductStats([
    { product_id: 1, name: 'Pastel', sold: 600, leftover: 0, days: 10, sellout_days: 10 },
    { product_id: 2, name: 'Bola', sold: 100, leftover: 50, days: 10, sellout_days: 0 },
    { product_id: 3, name: 'Novo', sold: 5, leftover: 0, days: 2, sellout_days: 2 },
  ]);
  assert.equal(s.top[0].name, 'Pastel');
  assert.equal(s.bottom[0].name, 'Novo');
  assert.deepEqual(s.frequent_sellouts.map((p) => p.name), ['Pastel']); // 'Novo' tem poucos dias
  assert.deepEqual(s.excess.map((p) => p.name), ['Bola']);
  assert.equal(s.products.find((p) => p.name === 'Bola').waste_rate, 33.3);
});

// --- Sugestão sazonal ---
test('sazonal: exemplo do documento do projeto (valores de 2025)', () => {
  const h = (bought, sold, leftover) => [{ year: 2025, bought, sold, leftover }];
  assert.equal(suggestSeasonalOrder(h(10, 8, 2), 2026).suggested, 9); // bolo-rei: 8*1.05
  assert.equal(suggestSeasonalOrder(h(15, 15, 0), 2026).suggested, 18); // bolo-rainha esgotou: 15*1.15
  assert.equal(suggestSeasonalOrder(h(12, 9, 3), 2026).suggested, 10); // pão de ló
  assert.equal(suggestSeasonalOrder(h(100, 85, 15), 2026).suggested, 90); // sonhos: menos 10 que em 2025
});

test('sazonal: média ponderada dos últimos 3 anos (o mais recente pesa mais)', () => {
  const history = [
    { year: 2023, bought: 12, sold: 10, leftover: 2 },
    { year: 2024, bought: 11, sold: 9, leftover: 2 },
    { year: 2025, bought: 10, sold: 8, leftover: 2 },
  ];
  const s = suggestSeasonalOrder(history, 2026);
  assert.equal(s.avg_sold, 8.7); // (3*8 + 2*9 + 1*10) / 6
  assert.equal(s.suggested, 10); // ceil(8.667*1.05)
  assert.deepEqual(s.based_on_years, [2025, 2024, 2023]);
  assert.equal(s.sold_out_last_year, false);
});

test('sazonal: ignora anos iguais ou posteriores ao alvo e usa no máximo 3 anos', () => {
  const history = [2021, 2022, 2023, 2024, 2025, 2026].map((year) => ({ year, bought: 10, sold: 10, leftover: 0 }));
  const s = suggestSeasonalOrder(history, 2026);
  assert.deepEqual(s.based_on_years, [2025, 2024, 2023]);
});

test('sazonal: sem histórico não inventa um número', () => {
  const s = suggestSeasonalOrder([{ year: 2027, bought: 1, sold: 1, leftover: 0 }], 2026);
  assert.equal(s.suggested, null);
});

test('sazonal: não sobe por erro de arredondamento (100 * 1.05 = 105)', () => {
  assert.equal(suggestSeasonalOrder([{ year: 2025, bought: 120, sold: 100, leftover: 20 }], 2026).suggested, 105);
});

// ---------- Lista de compras: encomendas em curso, hábito de encomenda, nível ----------
import { computeShoppingPlan, computeLevelRestock } from '../src/lib/logic.js';

const P = (o) => ({ track_mode: 'quantidade', stock_level: 'ok', order_qty: null, supplier_id: null, supplier_name: null, min_qty: 0, ...o });

test('lista de compras: encomenda que cobre tudo faz o produto sair da lista', () => {
  const products = [P({ id: 1, name: 'Arroz', unit: 'kg', qty: 1, min_qty: 2 })];
  const none = computeShoppingPlan({ entries: [], recipeItems: [], products });
  assert.equal(none.items[0].to_buy, 1);
  const full = computeShoppingPlan({ entries: [], recipeItems: [], products, incoming: { 1: 1 } });
  assert.equal(full.items.length, 0);
  assert.deepEqual(full.covered.map((c) => c.name), ['Arroz']);
});

test('lista de compras: encomenda parcial deixa só o que falta', () => {
  const products = [P({ id: 1, name: 'Arroz', unit: 'kg', qty: 1, min_qty: 5 })];
  const r = computeShoppingPlan({ entries: [], recipeItems: [], products, incoming: { 1: 1.5 } });
  assert.equal(r.items[0].to_buy, 2.5);
  assert.equal(r.items[0].incoming, 1.5);
});

test('lista de compras: compra-se o que falta (plano + mínimo - stock - encomendado), sem quantidade habitual', () => {
  const products = [P({ id: 1, name: 'Cerveja', unit: 'un', qty: 10, min_qty: 12, order_qty: 24 })];
  assert.equal(computeShoppingPlan({ entries: [], recipeItems: [], products }).items[0].to_buy, 2);
  assert.equal(computeShoppingPlan({ entries: [], recipeItems: [], products, incoming: { 1: 1 } }).items[0].to_buy, 1);
  assert.equal(computeShoppingPlan({ entries: [], recipeItems: [], products: [P({ id: 2, name: 'Tosta mista', unit: 'un', qty: 0, min_qty: 5, track_mode: 'sem_stock' })] }).items.length, 0, 'sem stock: nunca entra');
});

test('produtos por nível não entram na lista por quantidade e aparecem em "repor" quando pouco/acabou', () => {
  const products = [
    P({ id: 1, name: 'Sal', unit: 'kg', track_mode: 'nivel', stock_level: 'acabou' }),
    P({ id: 2, name: 'Açúcar', unit: 'kg', track_mode: 'nivel', stock_level: 'ok' }),
    P({ id: 3, name: 'Fermento', unit: 'un', track_mode: 'nivel', stock_level: 'pouco', order_qty: 2 }),
  ];
  assert.equal(computeShoppingPlan({ entries: [], recipeItems: [], products }).items.length, 0);
  const rs = computeLevelRestock({ products });
  assert.deepEqual(rs.map((x) => [x.name, x.to_buy]), [['Fermento', null], ['Sal', null]], 'sem número: quem compra escreve');
  assert.equal(computeLevelRestock({ products, incoming: { 1: 1 } }).length, 1, 'já encomendado não volta a aparecer');
  assert.equal(isLowStock(products[0]), true);
  assert.equal(isLowStock(products[1]), false);
});
