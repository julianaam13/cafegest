import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_DATE, addDays, currentItems, entryDate, groupVersions, impactOf, itemsAt, versionAt } from '../src/lib/recipeVersions.js';
import { planRev } from '../src/routes/plans.js';
import { needBetween } from '../src/lib/shopping.js';

const rows = [
  { recipe_id: 1, valid_from: BASE_DATE, product_id: 10, qty: '0.200' },
  { recipe_id: 1, valid_from: BASE_DATE, product_id: 11, qty: '0.050' },
  { recipe_id: 1, valid_from: '2027-01-05', product_id: 10, qty: '0.250' },
  { recipe_id: 2, valid_from: BASE_DATE, product_id: 12, qty: '1' },
];

test('datas: dias da semana e somar dias', () => {
  assert.equal(entryDate('2026-12-14', 1), '2026-12-14');
  assert.equal(entryDate('2026-12-14', 7), '2026-12-20');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('versões: cada dia usa a versão em vigor nesse dia', () => {
  const g = groupVersions(rows);
  assert.deepEqual(g.get(1).map((v) => v.valid_from), [BASE_DATE, '2027-01-05']);
  assert.equal(versionAt(g.get(1), '2027-01-04').valid_from, BASE_DATE);
  assert.equal(versionAt(g.get(1), '2027-01-05').valid_from, '2027-01-05');
  assert.equal(itemsAt(g, 1, '2026-12-20').length, 2);
  assert.equal(itemsAt(g, 1, '2027-02-01').length, 1, 'a versão nova já não leva o produto 11');
  assert.deepEqual(itemsAt(g, 99, '2027-01-01'), []);
  assert.equal(currentItems(rows, '2026-12-20').length, 3);
});

test('impacto: diferença por produto nos dias afetados', () => {
  const g = groupVersions(rows);
  const items = [{ product_id: 10, qty: 0.3 }, { product_id: 13, qty: 0.1 }];
  const out = impactOf({ versions: g.get(1), items, entries: [{ date: '2026-12-22', portions: 10 }, { date: '2027-01-06', portions: 20 }] });
  const by = Object.fromEntries(out.map((x) => [x.product_id, x.delta]));
  assert.equal(by[10], 2);    // (0,3-0,2)x10 + (0,3-0,25)x20
  assert.equal(by[11], -0.5); // sai o produto 11 da versão antiga (0,05x10)
  assert.equal(by[13], 3);    // novo: 0,1x30
});

test('plano: a revisão muda quando as refeições mudam (a ordem não conta)', () => {
  const a = [{ day_of_week: 1, recipe_id: 1, portions: 10 }, { day_of_week: 2, recipe_id: 2, portions: 5 }];
  assert.equal(planRev(a), planRev([...a].reverse()));
  assert.notEqual(planRev(a), planRev([{ ...a[0], portions: 11 }, a[1]]));
});

test('lista de compras: o mesmo prato em dois dias usa a versão em vigor em cada dia', async () => {
  const q = async (sql) => {
    if (/FROM meal_plans p JOIN meal_plan_entries/.test(sql)) {
      return [
        { week_start: '2027-01-04', recipe_id: 1, portions: 10, day_of_week: 1, recipe_name: 'Bacalhau à Brás' }, // 04/01: versão antiga
        { week_start: '2027-01-04', recipe_id: 1, portions: 10, day_of_week: 2, recipe_name: 'Bacalhau à Brás' }, // 05/01: versão nova
      ];
    }
    if (/FROM recipe_items/.test(sql)) return rows;
    return [];
  };
  const need = await needBetween(q, '2027-01-04', '2027-01-10');
  assert.equal(need.get(10).qty, 4.5); // 10 x 0,2 + 10 x 0,25
  assert.deepEqual(need.get(10).days.map((d) => [d.date, d.qty]), [['2027-01-04', 2], ['2027-01-05', 2.5]]);
});

// ---------- API ----------
import { startApp, tokenFor } from './helpers.js';

test('API: não se acrescentam pratos a dias que já passaram; o stock não mexe no plano', async () => {
  const app = await startApp({ handler: () => [] });
  const ger = tokenFor(1);
  const past = await app.call('POST', '/plans/entries', { token: ger, body: { entries: [{ date: '2020-01-06', recipe_id: 1, portions: 5 }] } });
  assert.equal(past.status, 400);
  assert.equal((await app.call('POST', '/plans/entries', { token: tokenFor(2), body: { entries: [{ date: '2099-01-05', recipe_id: 1, portions: 5 }] } })).status, 403);
  const old = await app.call('PUT', '/recipes/1', { token: ger, body: { name: 'X', items: [{ product_id: 1, qty: 1 }], valid_from: '2020-01-01' } });
  assert.equal(old.status, 400);
  await app.close();
});
