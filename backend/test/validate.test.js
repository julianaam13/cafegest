import test from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../src/lib/validate.js';

const rejects = (fn, re) => assert.throws(fn, (e) => e.status === 400 && (!re || re.test(e.message)));

test('quantity: aceita números e texto numérico (com vírgula)', () => {
  assert.equal(v.quantity(5), 5);
  assert.equal(v.quantity('2,5'), 2.5);
  assert.equal(v.quantity(' 3.125 '), 3.125);
  assert.equal(v.quantity(0, 'q', { allowZero: true }), 0);
});

test('quantity: rejeita valores inválidos (casos-limite)', () => {
  rejects(() => v.quantity(-5), /negativa/);
  rejects(() => v.quantity(0), /maior que zero/);
  rejects(() => v.quantity('abc'), /inválida/);
  rejects(() => v.quantity(''), /inválida/);
  rejects(() => v.quantity(null), /inválida/);
  rejects(() => v.quantity(undefined), /inválida/);
  rejects(() => v.quantity(NaN), /inválida/);
  rejects(() => v.quantity(Infinity), /inválida/);
  rejects(() => v.quantity('5e3'), /inválida/);
  rejects(() => v.quantity('-2'), /inválida/);
  rejects(() => v.quantity(1e9), /demasiado grande/);
  rejects(() => v.quantity(1.2345), /3 casas decimais/);
  rejects(() => v.quantity({}), /inválida/);
  rejects(() => v.quantity([5]), /inválida/);
});

test('integer: só inteiros dentro dos limites', () => {
  assert.equal(v.integer('7', 'x'), 7);
  rejects(() => v.integer(1.5, 'x'));
  rejects(() => v.integer(-1, 'x'));
  rejects(() => v.integer('abc', 'x'));
  rejects(() => v.integer(8, 'x', { min: 1, max: 7 }));
});

test('id: inteiro positivo', () => {
  assert.equal(v.id('12'), 12);
  rejects(() => v.id(0));
  rejects(() => v.id('1; DROP TABLE users'));
});

test('date: formato e existência reais', () => {
  assert.equal(v.date('2026-02-28'), '2026-02-28');
  rejects(() => v.date('2026-02-30'), /não é uma data válida/);
  rejects(() => v.date('28/02/2026'), /AAAA-MM-DD/);
  assert.equal(v.date(undefined, 'x', { optional: true }), null);
});

test('str: obrigatório, limites e tipo', () => {
  assert.equal(v.str('  Café  ', 'nome'), 'Café');
  rejects(() => v.str('', 'nome'), /obrigatório/);
  rejects(() => v.str('   ', 'nome'), /obrigatório/);
  rejects(() => v.str(5, 'nome'), /inválido/);
  rejects(() => v.str('x'.repeat(101), 'nome'));
  assert.equal(v.str('', 'nome', { optional: true }), null);
});

test('password: comprimento mínimo/máximo e diferente do utilizador', () => {
  assert.equal(v.password('Boa-Pass-123', 'ana'), 'Boa-Pass-123');
  rejects(() => v.password('curta'), /8 caracteres/);
  rejects(() => v.password('ana-ana-ana', 'ANA-ANA-ANA'), /igual ao nome/);
  rejects(() => v.password('x'.repeat(73)), /demasiado longa/);
  rejects(() => v.password(12345678), /inválida/);
});

test('oneOf e bool', () => {
  assert.equal(v.oneOf('entrada', ['entrada', 'saida'], 'tipo'), 'entrada');
  rejects(() => v.oneOf('x', ['entrada'], 'tipo'));
  assert.equal(v.bool('true'), true);
  assert.equal(v.bool(undefined), false);
});
