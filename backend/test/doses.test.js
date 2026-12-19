import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestDoses } from '../src/lib/doseSuggestions.js';
import { startApp, tokenFor } from './helpers.js';

const today = '2026-12-19'; // sábado
const entry = (date, portions) => ({ date, recipe_id: 1, name: 'Filetes', portions });
const hist = (pairs) => new Map(pairs.map(([d, n]) => [`1:${d}`, n]));

test('doses: vende bastante menos do que o planeado -> sugere diminuir', () => {
  const sold = hist([['2026-12-14', 14], ['2026-12-07', 13], ['2026-11-30', 15]]);
  const [s] = suggestDoses({ entries: [entry('2026-12-21', 20)], sold, planned: new Map(), today });
  assert.equal(s.reason, 'sobra');
  assert.equal(s.avg_sold, 14);
  assert.equal(s.suggested, 16); // 14 x 1,1 arredondado para cima
});

test('doses: esgotou 2 vezes -> sugere aumentar', () => {
  const sold = hist([['2026-12-14', 20], ['2026-12-07', 20], ['2026-11-30', 15]]);
  const planned = hist([['2026-12-14', 20], ['2026-12-07', 20], ['2026-11-30', 20]]);
  const [s] = suggestDoses({ entries: [entry('2026-12-21', 20)], sold, planned, today });
  assert.equal(s.reason, 'esgotou');
  assert.ok(s.suggested > 20);
});

test('doses: dentro do normal ou com poucos registos -> nada', () => {
  const ok = hist([['2026-12-14', 19], ['2026-12-07', 18]]);
  assert.equal(suggestDoses({ entries: [entry('2026-12-21', 20)], sold: ok, planned: new Map(), today }).length, 0);
  const one = hist([['2026-12-14', 5]]);
  assert.equal(suggestDoses({ entries: [entry('2026-12-21', 20)], sold: one, planned: new Map(), today }).length, 0);
});

test('API: sugestões de doses só para o gerente', async () => {
  const app = await startApp({ handler: () => [] });
  assert.equal((await app.call('GET', '/plans/dose-suggestions', { token: tokenFor(2) })).status, 403);
  const r = await app.call('GET', '/plans/dose-suggestions', { token: tokenFor(1) });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.suggestions, []);
  await app.close();
});
