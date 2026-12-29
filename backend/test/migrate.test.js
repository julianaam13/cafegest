import test from 'node:test';
import assert from 'node:assert/strict';
import { migrate } from '../src/migrate.js';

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
  assert.equal(sqls.filter((s) => s.startsWith('ALTER TABLE')).length, 18, '17 colunas + track_mode com sem_stock (nada para retirar)');
  assert.ok(sqls.some((s) => s.includes("SET kind = 'sopa'")), 'marca as sopas ao criar a coluna');
  assert.ok(sqls.some((s) => s.includes("SET unit = 'caixa' WHERE unit = 'cx'")));
  assert.ok(sqls.some((s) => s.includes("SET username = 'stock'")));
  assert.ok(sqls.some((s) => s.startsWith('DELETE FROM users')));
});
