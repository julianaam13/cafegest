import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPrice } from '../src/lib/priceCheck.js';

test('telemóvel: as mesmas regras de preço do servidor (100 €, último preço, +30%/-30%, 3x, total 300 €)', () => {
  const r = checkPrice({ unitPrice: 800, qty: 1, unit: 'kg', name: 'Fiambre (bloco)' });
  assert.equal(r.level, 'refuse');
  assert.equal(r.reasons[0], 'Fiambre (bloco): 800,00 € por kg é demasiado alto. Corrija o valor que pagou.');
  assert.equal(checkPrice({ unitPrice: 10, qty: 1, lastPrice: 8 }).level, 'ok');
  assert.equal(checkPrice({ unitPrice: 11, qty: 1, lastPrice: 8 }).level, 'confirm');
  assert.equal(checkPrice({ unitPrice: 6, qty: 1, lastPrice: 8 }).level, 'ok');
  assert.equal(checkPrice({ unitPrice: 5.5, qty: 1, lastPrice: 8 }).level, 'confirm');
  assert.equal(checkPrice({ unitPrice: 13, qty: 1, lastPrice: 8 }).level, 'confirm');
  assert.equal(checkPrice({ unitPrice: 24, qty: 1, lastPrice: 8 }).level, 'refuse');
  assert.equal(checkPrice({ unitPrice: 4, qty: 1, lastPrice: 8 }).level, 'confirm');
  assert.equal(checkPrice({ unitPrice: 2.6, qty: 1, lastPrice: 8 }).level, 'refuse');
  assert.equal(checkPrice({ unitPrice: 20, qty: 30 }).level, 'confirm');
  assert.equal(checkPrice({ unitPrice: 20, qty: 16 }).level, 'confirm', 'total 320 €');
  assert.equal(checkPrice({ unitPrice: 20, qty: 14 }).level, 'ok', 'total 280 €');
  assert.equal(checkPrice({ unitPrice: 60, qty: 1 }).level, 'ok', 'sem último preço: só os limites fixos');
  assert.ok(!/vírgula/.test(JSON.stringify(checkPrice({ unitPrice: 150, qty: 1 }))));
});
