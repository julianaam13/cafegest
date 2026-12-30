import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMovement, mondayOf, sundayOf, daysBetween, roundUp,
  computeChecklist, computeLevelRestock, computeOrderSuggestions, computeUrgentLow, groupBySupplier,
  summarizeProductStats, suggestSeasonalOrder,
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

test('datas: mondayOf e daysBetween', () => {
  assert.equal(mondayOf('2026-12-02'), '2026-11-30'); // quarta -> segunda
  assert.equal(mondayOf('2026-11-30'), '2026-11-30'); // já é segunda
  assert.equal(mondayOf('2026-12-06'), '2026-11-30'); // domingo -> segunda anterior
  assert.equal(daysBetween('2026-02-28', '2026-03-01'), 1);
  assert.equal(sundayOf('2026-12-02'), '2026-12-06');
  assert.equal(sundayOf('2026-12-06'), '2026-12-06');
});

// --- Lista de compras, encomendas e stock baixo ---
const P = (o) => ({ track_mode: 'quantidade', stock_level: 'ok', supplier_id: null, supplier_name: null, supplier_kind: 'compra', delivery_mode: 'semanal', for_sale: 0, ...o });
const need = (obj) => new Map(Object.entries(obj).map(([id, qty]) => [Number(id), { qty, days: [{ date: '2026-12-07', qty, recipes: ['Cozido'] }] }]));

test('arredondar: unidades inteiras, kg à décima, embalagens inteiras', () => {
  assert.equal(roundUp(2.01, 'un'), 3);
  assert.equal(roundUp(2.01, 'kg'), 2.1);
  assert.equal(roundUp(25, 'un', 24), 48);
  assert.equal(roundUp(24, 'un', 24), 24);
  assert.equal(roundUp(0, 'kg'), 0);
});

test('lista de compras: o que o plano ainda gasta - stock - já encomendado (sem mínimo)', () => {
  const products = [
    P({ id: 1, name: 'Batata', unit: 'kg', qty: 4 }),
    P({ id: 2, name: 'Arroz', unit: 'kg', qty: 10 }),
    P({ id: 3, name: 'Carne de vaca', unit: 'kg', qty: 0, supplier_kind: 'encomenda', supplier_name: 'Talho', supplier_id: 2 }),
    P({ id: 4, name: 'Cebola', unit: 'kg', qty: 1 }),
  ];
  const r = computeChecklist({ products, need: need({ 1: 9.5, 2: 6, 3: 5, 4: 3 }), incoming: { 4: 2 } });
  assert.deepEqual(r.items.map((i) => [i.name, i.to_buy]), [['Batata', 5.5]], 'arroz chega; a carne é de encomenda; a cebola já está encomendada');
  assert.deepEqual(r.items[0].days.map((d) => d.recipes[0]), ['Cozido'], 'leva os dias e os pratos (para o ⓘ)');
  assert.deepEqual(r.covered.map((c) => c.name), ['Cebola']);
});

test('produtos por nível aparecem quando pouco/acabou, sem quantidade (pergunta-se ao gerente)', () => {
  const products = [
    P({ id: 1, name: 'Sal', unit: 'kg', track_mode: 'nivel', stock_level: 'acabou' }),
    P({ id: 2, name: 'Açúcar', unit: 'kg', track_mode: 'nivel', stock_level: 'ok' }),
    P({ id: 3, name: 'Fermento', unit: 'un', track_mode: 'nivel', stock_level: 'pouco' }),
  ];
  const rs = computeLevelRestock({ products });
  assert.deepEqual(rs.map((x) => [x.name, x.to_buy]), [['Fermento', null], ['Sal', null]]);
  assert.equal(computeLevelRestock({ products, incoming: { 1: 1 } }).length, 1, 'já encomendado não volta a aparecer');
});

test('sugestões de encomenda: plano até ao fim da semana seguinte; balcão pelas vendas, em embalagens inteiras', () => {
  const enc = { supplier_kind: 'encomenda' };
  const products = [
    P({ id: 1, name: 'Carne de vaca', unit: 'kg', qty: 2, supplier_id: 2, supplier_name: 'Talho', ...enc }),
    P({ id: 2, name: 'Super Bock 33 cl', unit: 'un', qty: 100, for_sale: 1, pack_size: 24, pack_name: 'grade', supplier_id: 3, supplier_name: 'Super Bock', ...enc }),
    P({ id: 3, name: 'Pastel de nata', unit: 'un', qty: 0, for_sale: 1, supplier_id: 4, supplier_name: 'Pastelaria', delivery_mode: 'diario', ...enc }),
    P({ id: 4, name: 'Batata', unit: 'kg', qty: 0 }),
    P({ id: 5, name: 'Café em grão', unit: 'kg', qty: 10, for_sale: 0, supplier_id: 5, supplier_name: 'Delta', ...enc }),
  ];
  const lines = computeOrderSuggestions({ products, need: need({ 1: 12.3, 4: 5 }), incoming: { 1: 1 }, avgPerDay: new Map([[2, 68], [3, 60]]), rangeDays: 10 });
  assert.deepEqual(lines.map((l) => [l.name, l.qty, l.source]), [['Super Bock 33 cl', 600, 'vendas'], ['Carne de vaca', 9.3, 'plano']]);
  assert.equal(lines[0].per_week, 476);
  assert.equal(groupBySupplier(lines).length, 2);
});

test('sugestões: o que vai haver no dia da entrega (o stock gasta-se até lá); entregas diárias não entram', () => {
  const products = [
    P({ id: 1, name: 'Coca-Cola', unit: 'un', qty: 60, for_sale: 1, pack_size: 24, pack_name: 'pack', supplier_kind: 'encomenda', supplier_name: 'Coca-Cola' }),
    P({ id: 2, name: 'Fanta', unit: 'un', qty: 200, for_sale: 1, pack_size: 24, supplier_kind: 'encomenda', supplier_name: 'Coca-Cola' }),
    P({ id: 3, name: 'Croissant', unit: 'un', qty: 0, for_sale: 1, daily_qty: 25, supplier_kind: 'encomenda', supplier_name: 'Pastelaria' }),
  ];
  // segunda 28/12: a entrega é a 04/01 (7 dias); vende 22 por dia
  const lines = computeOrderSuggestions({ products, need: new Map(), avgPerDay: new Map([[1, 22], [2, 22], [3, 20]]), daysBefore: 7, rangeDays: 7 });
  assert.deepEqual(lines.map((l) => [l.name, l.qty, l.at_delivery]), [['Coca-Cola', 168, 0], ['Fanta', 120, 46]],
    'Coca-Cola: as 60 acabam antes; 22 x 7 = 154 -> 7 packs | Fanta: sobram 46; 154 - 46 = 108 -> 5 packs');
});

test('stock baixo: plano de hoje e amanhã, não chega até à próxima entrega, por nível; entregas diárias não contam', () => {
  const products = [
    P({ id: 1, name: 'Amêijoas', unit: 'kg', qty: 1 }),
    P({ id: 2, name: 'Arroz', unit: 'kg', qty: 9 }),
    P({ id: 3, name: 'Coca-Cola', unit: 'un', qty: 30, for_sale: 1, supplier_kind: 'encomenda' }),
    P({ id: 4, name: 'Pastel de nata', unit: 'un', qty: 0, for_sale: 1, supplier_kind: 'encomenda', delivery_mode: 'diario' }),
    P({ id: 5, name: 'Sal', unit: 'kg', track_mode: 'nivel', stock_level: 'pouco' }),
    P({ id: 6, name: 'Fanta', unit: 'un', qty: 100, for_sale: 1, supplier_kind: 'encomenda' }),
    P({ id: 7, name: 'Sprite', unit: 'un', qty: 10, for_sale: 1, supplier_kind: 'encomenda' }),
  ];
  const need2d = new Map([[1, { qty: 3, today: true }], [2, { qty: 4, today: false }]]);
  // quarta 30/12: a próxima entrega é segunda 04/01 (5 dias)
  const avgPerDay = new Map([[3, 20], [4, 60], [6, 15], [7, 4]]);
  const low = computeUrgentLow({ products, need2d, avgPerDay, incoming: { 7: 48 }, today: '2026-12-30', nextDelivery: '2027-01-04' });
  assert.deepEqual(low.map((p) => [p.name, p.reason]), [['Amêijoas', 'plano'], ['Coca-Cola', 'vendas'], ['Sal', 'nivel'], ['Sprite', 'vendas']],
    'a Fanta (100 = 6,7 dias) chega; a Sprite (10 = 2,5 dias) não: o que está encomendado só chega na segunda');
  assert.equal(low[0].missing, 2);
  assert.equal(low[0].when, 'hoje e amanhã');
  assert.equal(low[1].days_left, 1.5);
  assert.equal(low[1].runs_out, '2026-12-31', 'acaba ~quinta');
  assert.equal(low[1].missing, 70, 'para comprar no supermercado: 20 x 5 - 30');
  // à segunda, o que está a chegar (encomenda de sexta) conta
  const mon = computeUrgentLow({ products: [products[6]], need2d: new Map(), avgPerDay, incoming: { 7: 48 }, today: '2027-01-04', nextDelivery: '2027-01-11' });
  assert.equal(mon.length, 0);
});

// --- Estatísticas ---
test('estatísticas: desperdício, esgotados e ordenação', () => {
  const s = summarizeProductStats([
    { product_id: 1, name: 'Pastel', sold: 600, leftover: 0, days: 10, sellout_days: 10, leftover_days: 0 },
    { product_id: 2, name: 'Bola', sold: 100, leftover: 50, days: 10, sellout_days: 0, leftover_days: 8 },
    { product_id: 4, name: 'Queque', sold: 100, leftover: 3, days: 10, sellout_days: 7, leftover_days: 3 },
    { product_id: 3, name: 'Novo', sold: 5, leftover: 0, days: 2, sellout_days: 2 },
  ]);
  assert.equal(s.top[0].name, 'Pastel');
  assert.ok(!s.bottom.some((p) => p.name === 'Novo'), 'artigo com só 2 dias de vendas não entra nos menos vendidos');
  assert.equal(s.bottom[0].name, 'Queque');
  // período curto (7 dias): basta ter vendas em metade dos dias
  const w = summarizeProductStats([
    { product_id: 1, name: 'Pastel', sold: 300, leftover: 0, days: 7, sellout_days: 0 },
    { product_id: 2, name: 'Bola', sold: 20, leftover: 0, days: 4, sellout_days: 0 },
    { product_id: 3, name: 'Tosta nova', sold: 6, leftover: 0, days: 1, sellout_days: 0 },
  ]);
  assert.deepEqual(w.bottom.map((p) => p.name), ['Bola', 'Pastel']);
  assert.deepEqual(s.frequent_sellouts.map((p) => p.name), ['Pastel', 'Queque']); // 'Novo' tem poucos dias
  assert.deepEqual(s.excess.map((p) => p.name), ['Bola'], 'sobra em mais de metade dos dias (o Queque só em 3 de 10)');
  assert.equal(s.excess[0].avg_leftover_per_day, 5);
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

