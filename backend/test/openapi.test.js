import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { startApp } from './helpers.js';

// Contrato "design-first": o documento OpenAPI tem de ser válido e as rotas que descreve têm de existir.
const spec = parse(readFileSync(new URL('../../docs/openapi.yaml', import.meta.url), 'utf8'));
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

let app;
before(async () => { app = await startApp({ handler: () => [] }); });
after(async () => { await app.close(); });

test('OpenAPI: estrutura básica 3.0.x com esquemas de segurança Bearer e API key', () => {
  assert.match(spec.openapi, /^3\.0\./);
  assert.ok(spec.info.title && spec.info.version);
  assert.equal(spec.components.securitySchemes.bearerAuth.scheme, 'bearer');
  assert.deepEqual(
    [spec.components.securitySchemes.apiKeyAuth.type, spec.components.securitySchemes.apiKeyAuth.in, spec.components.securitySchemes.apiKeyAuth.name],
    ['apiKey', 'header', 'X-API-Key'],
  );
});

test('OpenAPI: cada operação tem resumo e respostas; todos os $ref apontam para algo que existe', () => {
  const text = readFileSync(new URL('../../docs/openapi.yaml', import.meta.url), 'utf8');
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const m of METHODS.filter((x) => item[x])) {
      const op = item[m];
      assert.ok(op.summary, `${m.toUpperCase()} ${path}: falta resumo`);
      assert.ok(op.responses && Object.keys(op.responses).length, `${m.toUpperCase()} ${path}: faltam respostas`);
    }
  }
  for (const [, ref] of text.matchAll(/\$ref:\s*'#\/([^']+)'/g)) {
    const target = ref.split('/').reduce((o, k) => o?.[k], spec);
    assert.ok(target, `$ref sem destino: #/${ref}`);
  }
});

test('OpenAPI: cada caminho documentado existe na aplicação (nada responde 404)', async () => {
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const m of METHODS.filter((x) => item[x])) {
      const r = await app.call(m.toUpperCase(), path.replace(/\{[^}]+\}/g, '1'), m === 'post' ? { body: {} } : {});
      assert.notEqual(r.status, 404, `${m.toUpperCase()} ${path} não existe na aplicação`);
    }
  }
});

test('OpenAPI: rotas que o contrato marca como protegidas recusam pedidos sem credenciais', async () => {
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const m of METHODS.filter((x) => item[x])) {
      const op = item[m];
      const secured = (op.security ?? spec.security ?? []).length > 0;
      if (!secured) continue;
      const r = await app.call(m.toUpperCase(), path.replace(/\{[^}]+\}/g, '1'), m === 'post' ? { body: {} } : {});
      assert.equal(r.status, 401, `${m.toUpperCase()} ${path} devia exigir autenticação`);
    }
  }
});
