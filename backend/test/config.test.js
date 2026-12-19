import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

// MySQL 8 (caching_sha2_password) precisa disto numa ligação sem TLS; sem isto a BD fica "indisponível".
test('config: allowPublicKeyRetrieval é true por omissão e pode ser desligado', () => {
  assert.equal(loadConfig({}).db.allowPublicKeyRetrieval, true);
  assert.equal(loadConfig({ DB_ALLOW_PUBLIC_KEY_RETRIEVAL: 'false' }).db.allowPublicKeyRetrieval, false);
  assert.equal(loadConfig({ DB_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true' }).db.allowPublicKeyRetrieval, true);
});

test('config: só há duas contas (gerente e stock)', () => {
  const c = loadConfig({});
  assert.deepEqual(Object.keys(c.passwords).sort(), ['gerente', 'stock']);
  assert.equal(loadConfig({ FUNCIONARIO_PASSWORD: 'antiga-1234' }).passwords.stock, 'antiga-1234', 'compatível com o .env antigo');
});
