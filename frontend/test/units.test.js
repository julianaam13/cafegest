import test from 'node:test';
import assert from 'node:assert/strict';
import { displayUnit, fmtQty, toBase } from '../src/lib/units.js';

test('abaixo de 1 kg / 1 l mostra g / ml; de 1 para cima fica igual', () => {
  assert.equal(fmtQty(0.2, 'kg'), '200 g');
  assert.equal(fmtQty(0.25, 'l'), '250 ml');
  assert.equal(fmtQty(0.5, 'kg'), '500 g');
  assert.equal(fmtQty(1, 'kg'), '1 kg');
  assert.equal(fmtQty(1.5, 'kg'), '1,5 kg');
});

test('unidades que não são kg nem l não mudam', () => {
  assert.equal(fmtQty(0.5, 'un'), '0,5 un');
  assert.equal(fmtQty(3, 'cx'), '3 cx');
  assert.equal(fmtQty(0, 'kg'), '0 kg');
});

test('conversão de volta para a unidade base ao gravar', () => {
  const d = displayUnit(0.2, 'kg');
  assert.deepEqual(d, { unit: 'g', factor: 1000 });
  assert.equal(toBase('200', d.factor), 0.2);
  assert.equal(toBase('1,5'.replace(',', '.'), 1), 1.5);
});

test('embalagens: 480 un = 20 grades; 30 un = 1 caixa; sem embalagem fica só a quantidade', async () => {
  const { fmtPack } = await import('../src/lib/units.js');
  assert.equal(fmtPack(480, 'un', 24, 'grade'), '20 grades (480 un)');
  assert.equal(fmtPack(30, 'un', 30, 'caixa'), '1 caixa (30 un)');
  assert.equal(fmtPack(36, 'un', 24, 'pack'), '36 un', 'sem embalagens inteiras: só a quantidade');
  assert.equal(fmtPack(2.5, 'kg', null, null), '2,5 kg');
});
