import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, tokenFor, auditActions } from './helpers.js';
import { DEVICE_RE } from '../src/lib/deviceSessions.js';
import { hashKey } from '../src/lib/deviceSessions.js';

// Checklist no telemóvel sem login: só o stock, só a checklist, revogável, só o hash na BD.
let sessions; // id -> { token_hash, token_prefix, revoked_at, valid }
let nextId;
const handler = (sql, params) => {
  if (/INSERT INTO device_sessions/.test(sql)) {
    const id = nextId++;
    sessions[id] = { id, token_prefix: params[1], token_hash: params[2], revoked_at: null, valid: 1 };
    return { insertId: id, affectedRows: 1 };
  }
  if (/FROM device_sessions d JOIN users u/.test(sql)) {
    const d = Object.values(sessions).find((x) => x.token_prefix === params[0]);
    return d ? [{ ...d, uid: 2, username: 'stock', name: 'Gestor de stock', role: 'funcionario', active: 1 }] : [];
  }
  if (/FROM device_sessions WHERE id = \? AND revoked_at IS NULL/.test(sql)) {
    const d = sessions[params[0]];
    return d && !d.revoked_at && d.valid ? [{ id: d.id }] : [];
  }
  if (/UPDATE device_sessions SET revoked_at = NOW\(\) WHERE id = \?/.test(sql)) {
    const d = sessions[params[0]];
    if (d && !d.revoked_at) { d.revoked_at = 'agora'; return { affectedRows: 1 }; }
    return { affectedRows: 0 };
  }
  if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 1, affectedRows: 1 };
  return [];
};
let app;
before(async () => { app = await startApp({ handler }); });
after(async () => { await app.close(); });
const reset = () => { sessions = {}; nextId = 1; };

async function activate() {
  const r = await app.call('POST', '/auth/device-session', { token: tokenFor(2), body: { device: 'Telemóvel da Ana' } });
  assert.equal(r.status, 201);
  return r.data.token;
}

test('ativar: só o stock com sessão normal; o token só aparece uma vez e na BD fica o hash', async () => {
  reset();
  assert.equal((await app.call('POST', '/auth/device-session', { token: tokenFor(1), body: {} })).status, 403, 'gerente não');
  assert.equal((await app.call('POST', '/auth/device-session', { body: {} })).status, 401);
  const tok = await activate();
  assert.match(tok, DEVICE_RE);
  assert.equal(sessions[1].token_hash, hashKey(tok));
  assert.ok(!JSON.stringify(app.db.calls).includes(tok), 'o token nunca vai para a BD');
  assert.ok(auditActions(app.db).includes('sessao_telemovel_criada'));
});

test('sem palavra-passe: o token do telemóvel dá acesso à checklist e a mais nada', async () => {
  reset();
  const tok = await activate();
  const r = await app.call('POST', '/auth/refresh', { body: { token: tok } });
  assert.equal(r.status, 200);
  assert.equal(r.data.scope, 'checklist');
  assert.deepEqual(r.data.permissions, ['shopping:read', 'stock:write']);
  const t = r.data.token;
  assert.equal((await app.call('GET', '/shopping-list?week=2026-12-21', { token: t })).status, 200);
  assert.equal((await app.call('POST', '/shopping-list/purchases', { token: t, body: { purchases: [] } })).status, 400, 'passa a autenticação (lote vazio é 400)');
  for (const [m, p] of [['GET', '/products'], ['GET', '/plans/2026-12-21'], ['POST', '/auth/device-session'], ['POST', '/auth/change-password'], ['GET', '/users']]) {
    assert.equal((await app.call(m, p, { token: t, body: m === 'GET' ? undefined : {} })).status, 403, `${m} ${p}`);
  }
});

test('revogado pelo gerente: o telemóvel recebe 401 no próximo contacto', async () => {
  reset();
  const tok = await activate();
  const t = (await app.call('POST', '/auth/refresh', { body: { token: tok } })).data.token;
  assert.equal((await app.call('DELETE', '/device-sessions/1', { token: tokenFor(2) })).status, 403, 'só o gerente revoga');
  assert.equal((await app.call('DELETE', '/device-sessions/1', { token: tokenFor(1) })).status, 200);
  assert.equal((await app.call('GET', '/shopping-list?week=2026-12-21', { token: t })).status, 401);
  assert.equal((await app.call('POST', '/auth/refresh', { body: { token: tok } })).status, 401);
});

test('token errado ou mal formado -> 401', async () => {
  reset();
  await activate();
  assert.equal((await app.call('POST', '/auth/refresh', { body: { token: 'cgd_00000000_' + '0'.repeat(64) } })).status, 401);
  assert.equal((await app.call('POST', '/auth/refresh', { body: { token: 'lixo' } })).status, 401);
});
