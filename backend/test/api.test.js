import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, tokenFor, HASH, PASSWORD, auditActions } from './helpers.js';

// BD simulada com comportamento mínimo
let userRow;
let dbDown = false;
const handler = (sql) => {
  if (dbDown) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  if (/FROM users WHERE username = \?/.test(sql)) return userRow ? [userRow] : [];
  if (/SELECT qty FROM products WHERE id = \? FOR UPDATE/.test(sql)) return [{ qty: 10 }];
  if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
  return [];
};

let app;
before(async () => { app = await startApp({ handler }); });
after(async () => { await app.close(); });

const ger = () => tokenFor(1);
const fun = () => tokenFor(2);

// ---------- Disponibilidade ----------
test('health: 200 com a BD ligada', async () => {
  const r = await app.call('GET', '/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { status: 'ok', db: 'up' });
});

test('FALHA da BD: health e pedidos devolvem 503 sem rebentar, e recuperam depois', async () => {
  dbDown = true;
  const h = await app.call('GET', '/health');
  assert.equal(h.status, 503);
  assert.equal(h.data.db, 'down');
  assert.equal((await app.call('GET', '/live')).status, 200, '/live continua a responder 200 (o processo está vivo)');

  const p = await app.call('GET', '/products', { token: ger() });
  assert.equal(p.status, 503);
  assert.equal(p.data.code, 'DB_UNAVAILABLE');
  assert.match(p.data.error, /Base de dados indisponível/);
  assert.equal(p.headers.get('retry-after'), '10');

  dbDown = false; // a BD volta
  assert.equal((await app.call('GET', '/health')).status, 200);
  assert.equal((await app.call('GET', '/products', { token: ger() })).status, 200);
});

// ---------- Autenticação ----------
test('sem token ou com token inválido: 401', async () => {
  assert.equal((await app.call('GET', '/products')).status, 401);
  assert.equal((await app.call('GET', '/products', { token: 'lixo.lixo.lixo' })).status, 401);
});

test('login: sucesso devolve token, perfil e permissões', async () => {
  userRow = { id: 2, username: 'stock', name: 'Gestor de stock', password_hash: HASH, role: 'funcionario', active: 1, is_locked: 0 };
  const r = await app.call('POST', '/auth/login', { body: { username: 'stock', password: PASSWORD } });
  assert.equal(r.status, 200);
  assert.ok(r.data.token);
  assert.equal(r.data.user.role, 'funcionario');
  assert.ok(r.data.permissions.includes('stock:write'));
  assert.ok(!r.data.permissions.includes('stats:read'));
  assert.ok(!JSON.stringify(r.data).includes(HASH), 'o hash nunca sai da API');
});

test('login: palavra-passe errada -> 401 genérico e conta as tentativas', async () => {
  userRow = { id: 2, username: 'stock', name: 'Gestor de stock', password_hash: HASH, role: 'funcionario', active: 1, is_locked: 0 };
  const before = app.db.calls.length;
  const r = await app.call('POST', '/auth/login', { body: { username: 'stock', password: 'errada-errada' } });
  assert.equal(r.status, 401);
  assert.equal(r.data.error, 'Utilizador ou palavra-passe incorretos');
  const sqls = app.db.calls.slice(before).map((c) => c.sql);
  assert.ok(sqls.some((s) => s.startsWith('UPDATE users SET locked_until')), 'incrementa tentativas falhadas');
  assert.ok(auditActions(app.db).includes('login_falhado'));
});

test('login: utilizador inexistente dá a mesma mensagem (não revela se existe)', async () => {
  userRow = null;
  const r = await app.call('POST', '/auth/login', { body: { username: 'fantasma', password: 'qualquer-coisa' } });
  assert.equal(r.status, 401);
  assert.equal(r.data.error, 'Utilizador ou palavra-passe incorretos');
});

test('login: conta bloqueada -> 423, mesmo com a palavra-passe certa', async () => {
  userRow = { id: 2, username: 'stock', name: 'Gestor de stock', password_hash: HASH, role: 'funcionario', active: 1, is_locked: 1, lock_minutes: 12 };
  const r = await app.call('POST', '/auth/login', { body: { username: 'stock', password: PASSWORD } });
  assert.equal(r.status, 423);
  assert.match(r.data.error, /12 minuto/);
});

test('login: conta desativada -> 403', async () => {
  userRow = { id: 2, username: 'stock', name: 'Gestor de stock', password_hash: HASH, role: 'funcionario', active: 0, is_locked: 0 };
  const r = await app.call('POST', '/auth/login', { body: { username: 'stock', password: PASSWORD } });
  assert.equal(r.status, 403);
});

test('login: pedido sem campos -> 400', async () => {
  assert.equal((await app.call('POST', '/auth/login', { body: {} })).status, 400);
  assert.equal((await app.call('POST', '/auth/login', { body: { username: 'stock', password: 123 } })).status, 400);
});

test('JSON mal formado -> 400; rota desconhecida -> 404', async () => {
  const r = await app.call('POST', '/auth/login', { raw: '{"username": ' });
  assert.equal(r.status, 400);
  assert.equal((await app.call('GET', '/nao-existe', { token: ger() })).status, 404);
});

// ---------- Permissões (RBAC) ----------
test('gestor de stock NÃO pode: apagar produtos, ver estatísticas, gerir utilizadores, criar encomendas', async () => {
  const t = fun();
  assert.equal((await app.call('DELETE', '/products/1', { token: t })).status, 403);
  assert.equal((await app.call('GET', '/sales/stats', { token: t })).status, 403);
  assert.equal((await app.call('GET', '/users', { token: t })).status, 403);
  assert.equal((await app.call('GET', '/audit', { token: t })).status, 403);
  assert.equal((await app.call('POST', '/orders', { token: t, body: { items: [{ item_name: 'x', qty: 1 }] } })).status, 403);
  assert.equal((await app.call('PUT', '/plans/2026-11-30', { token: t, body: { entries: [] } })).status, 403);
  assert.equal((await app.call('GET', '/seasonal/overview?season=Natal', { token: t })).status, 403);
  assert.ok(auditActions(app.db).includes('acesso_negado'), 'tentativas negadas ficam na auditoria');
});

test('gestor de stock NÃO pode acertar inventário (ajuste), mas pode registar entradas e saídas', async () => {
  const t = fun();
  assert.equal((await app.call('POST', '/products/1/movements', { token: t, body: { type: 'ajuste', qty: 3 } })).status, 403);
  assert.equal((await app.call('POST', '/products/1/movements', { token: t, body: { type: 'entrada', qty: 3 } })).status, 201);
  assert.equal((await app.call('POST', '/products/1/movements', { token: t, body: { type: 'saida', qty: 3 } })).status, 201);
});

test('gerente pode: apagar produtos, ver estatísticas, utilizadores e auditoria, ajustar stock', async () => {
  const t = ger();
  assert.equal((await app.call('DELETE', '/products/1', { token: t })).status, 200);
  assert.equal((await app.call('GET', '/sales/stats', { token: t })).status, 200);
  assert.equal((await app.call('GET', '/users', { token: t })).status, 200);
  assert.equal((await app.call('GET', '/audit', { token: t })).status, 200);
  assert.equal((await app.call('POST', '/products/1/movements', { token: t, body: { type: 'ajuste', qty: 0 } })).status, 201);
});

// ---------- Casos-limite: quantidades inválidas ----------
test('CASO-LIMITE: quantidades inválidas são recusadas com aviso e não alteram o stock', async () => {
  const before = app.db.calls.length;
  for (const qty of [-5, 0, 'abc', '', null, 1e9, 1.2345, '5e3', {}, [3]]) {
    const r = await app.call('POST', '/products/1/movements', { token: fun(), body: { type: 'entrada', qty } });
    assert.equal(r.status, 400, `qty=${JSON.stringify(qty)} devia ser recusada`);
    assert.ok(r.data.error, 'tem mensagem de aviso');
  }
  const wrote = app.db.calls.slice(before).filter((c) => /^(UPDATE products|INSERT INTO stock_movements)/.test(c.sql));
  assert.equal(wrote.length, 0, 'nada foi escrito na BD');
});

test('CASO-LIMITE: tentar retirar mais do que existe -> 400 "Stock insuficiente"', async () => {
  const before = app.db.calls.length;
  const r = await app.call('POST', '/products/1/movements', { token: fun(), body: { type: 'saida', qty: 50 } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Stock insuficiente: existem 10 e tentou retirar 50/);
  assert.equal(app.db.calls.slice(before).filter((c) => c.sql.startsWith('UPDATE products SET qty')).length, 0);
});

test('quantidade válida com vírgula decimal é aceite e guardada com o utilizador', async () => {
  const before = app.db.calls.length;
  const r = await app.call('POST', '/products/1/movements', { token: fun(), body: { type: 'saida', qty: '2,5', note: 'café da manhã' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.qty_after, 7.5);
  const ins = app.db.calls.slice(before).find((c) => c.sql.startsWith('INSERT INTO stock_movements'));
  assert.equal(ins.params[6], 'stock', 'o movimento fica associado a quem o fez');
});

test('vendas: data futura e sobras inválidas são recusadas', async () => {
  const t = fun();
  const r1 = await app.call('POST', '/sales/bulk', { token: t, body: { sale_date: '2999-01-01', rows: [{ product_id: 1, qty_sold: 1 }] } });
  assert.equal(r1.status, 400);
  const r2 = await app.call('POST', '/sales/bulk', { token: t, body: { sale_date: '2026-01-10', rows: [{ product_id: 1, qty_sold: -1 }] } });
  assert.equal(r2.status, 400);
  const r3 = await app.call('POST', '/sales/bulk', { token: t, body: { sale_date: '2026-01-10', rows: [{ product_id: 1, qty_sold: 5, qty_leftover: 2 }] } });
  assert.equal(r3.status, 201);
});

test('sazonais: vendido + sobras não pode exceder o comprado', async () => {
  const body = { season: 'Natal', year: 2025, product_name: 'Bolo-rei', bought: 10, sold: 9, leftover: 3 };
  const r = await app.call('POST', '/seasonal', { token: fun(), body });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /não pode ser maior que o comprado/);
  assert.equal((await app.call('POST', '/seasonal', { token: fun(), body: { ...body, sold: 8, leftover: 2 } })).status, 201);
});

test('SQL injection: texto malicioso é tratado como dados (parâmetros), nunca como SQL', async () => {
  const evil = "'; DROP TABLE products; --";
  const before = app.db.calls.length;
  await app.call('GET', `/products?search=${encodeURIComponent(evil)}`, { token: fun() });
  const q = app.db.calls.slice(before).find((c) => c.sql.includes('FROM products p'));
  assert.ok(!q.sql.includes('DROP'), 'o SQL não contém o texto do utilizador');
  assert.deepEqual(q.params, [`%${evil}%`]);
  assert.equal((await app.call('GET', '/products/1;DROP', { token: fun() })).status, 400);
});

// ---------- Contas: só o gerente e o gestor de stock ----------
test('não há criação de contas: só existem o gerente e o gestor de stock', async () => {
  const r = await app.call('POST', '/users', { token: ger(), body: { username: 'joao', name: 'João', password: 'Palavra-Longa-1', role: 'funcionario' } });
  assert.equal(r.status, 404);
});

test('auditoria: o IP só é guardado nos eventos de início de sessão', async () => {
  userRow = { id: 2, username: 'stock', name: 'Gestor de stock', password_hash: HASH, role: 'funcionario', active: 1, is_locked: 0 };
  await app.call('POST', '/auth/login', { body: { username: 'stock', password: PASSWORD } });
  await app.call('POST', '/products/1/movements', { token: fun(), body: { type: 'saida', qty: 1 } });
  const inserts = app.db.calls.filter((c) => c.sql.startsWith('INSERT INTO audit_log'));
  const login = [...inserts].reverse().find((c) => c.params[2] === 'login');
  const stockOut = [...inserts].reverse().find((c) => c.params[2] === 'stock_saida');
  assert.ok(login.params[6], 'login guarda o IP');
  assert.equal(stockOut.params[6], null, 'ações normais não guardam o IP');
  const aud = await app.call('GET', '/audit', { token: ger() });
  assert.equal(aud.status, 200);
  assert.ok(!app.db.calls.find((c) => c.sql.includes('FROM audit_log') && /\bip\b/.test(c.sql.split('FROM')[0])), 'a consulta não devolve o IP');
});

test('utilizadores: não pode desativar a própria conta; palavra-passe fraca é recusada', async () => {
  assert.equal((await app.call('PATCH', '/users/1', { token: ger(), body: { active: false } })).status, 400);
  const r = await app.call('PATCH', '/users/2', { token: ger(), body: { password: '123' } });
  assert.equal(r.status, 400);
});

// ---------- Stock por nível (sal, açúcar...) ----------
test('nível: o gestor de stock pode marcar há/pouco/acabou; valor inválido é recusado', async () => {
  assert.equal((await app.call('PUT', '/products/1/level', { token: fun(), body: { level: 'pouco' } })).status, 200);
  assert.equal((await app.call('PUT', '/products/1/level', { token: fun(), body: { level: 'meio' } })).status, 400);
  assert.ok(auditActions(app.db).includes('stock_nivel'));
});

// ---------- Vendas: recebido ----------
test('vendas: o "recebido" é opcional e validado', async () => {
  const ok = await app.call('POST', '/sales/bulk', { token: fun(), body: { sale_date: '2026-01-10', rows: [{ product_id: 1, qty_sold: 5, qty_leftover: 2, qty_received: 20 }, { product_id: 2, qty_sold: 1, qty_received: '' }] } });
  assert.equal(ok.status, 201);
  const ins = app.db.calls.filter((c) => c.sql.startsWith('INSERT INTO sales')).slice(-2);
  assert.equal(ins[0].params[4], 20);
  assert.equal(ins[1].params[4], null);
  const bad = await app.call('POST', '/sales/bulk', { token: fun(), body: { sale_date: '2026-01-10', rows: [{ product_id: 1, qty_sold: 5, qty_received: -3 }] } });
  assert.equal(bad.status, 400);
});

// ---------- Assistente ----------
test('assistente: sugere ingredientes da base local e só o gerente o usa', async () => {
  assert.equal((await app.call('POST', '/assistant/recipe', { token: fun(), body: { name: 'Bitoque' } })).status, 403);
  const r = await app.call('POST', '/assistant/recipe', { token: ger(), body: { name: 'Bacalhau com natas' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.source, 'local');
  assert.ok(r.data.ingredients.length >= 4);
  const none = await app.call('POST', '/assistant/recipe', { token: ger(), body: { name: 'Prato inventado qualquer' } });
  assert.equal(none.data.source, 'nenhuma');
  assert.equal((await app.call('POST', '/assistant/recipe', { token: ger(), body: {} })).status, 400);
  assert.equal((await app.call('GET', '/assistant/status', { token: fun() })).data.ai, false);
});

// ---------- Contas de demonstração e fim do 2FA ----------
import { seedAll } from '../src/seed.js';

test('seed (demonstração): repõe a palavra-passe do .env, reativa e desbloqueia contas existentes', async () => {
  const bcrypt = (await import('bcryptjs')).default;
  const updates = [];
  const db = { query: async (sql, params = []) => {
    if (/SELECT id, password_hash FROM users/.test(sql)) return [{ id: 7, password_hash: bcrypt.hashSync('outra-antiga', 4) }];
    if (/^UPDATE users SET password_hash/.test(sql)) { updates.push(params); return { affectedRows: 1 }; }
    if (/COUNT\(\*\) AS n FROM products/.test(sql)) return [{ n: 1 }];
    if (/COUNT\(\*\) AS n FROM seasonal_records/.test(sql)) return [{ n: 1 }];
    return [];
  } };
  const config = { seedDemo: true, passwords: { gerente: 'gerente123', stock: 'stock123' }, timezone: 'Europe/Lisbon' };
  await seedAll(db, config, { info() {}, warn() {} });
  assert.equal(updates.length, 2, 'as duas contas são atualizadas');
  assert.ok(bcrypt.compareSync('gerente123', updates[0][0]));
  assert.ok(bcrypt.compareSync('stock123', updates[1][0]));
});

test('login: não pede segundo fator, mesmo que a conta tenha dados antigos de 2FA', async () => {
  const bcrypt = (await import('bcryptjs')).default;
  const row = { id: 1, username: 'gerente', name: 'Gerente', password_hash: bcrypt.hashSync('gerente123', 4), role: 'gerente', active: 1, is_locked: 0, totp_enabled: 1 };
  const app = await startApp({ handler: (sql) => {
    if (/FROM users WHERE username = \?/.test(sql)) return [row];
    if (/^\s*(INSERT|UPDATE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
    return [];
  } });
  const r = await app.call('POST', '/auth/login', { body: { username: 'gerente', password: 'gerente123' } });
  assert.equal(r.status, 200);
  assert.ok(r.data.token);
  assert.equal(r.data.need_2fa, undefined);
  assert.equal((await app.call('POST', '/auth/2fa/setup', { token: r.data.token })).status, 404, 'rotas de 2FA já não existem');
  await app.close();
});
