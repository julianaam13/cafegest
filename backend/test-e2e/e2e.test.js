// Testes de integração: correm contra a API REAL (com MySQL e dados de demonstração).
//
//   Com Docker Compose a correr:
//     cd backend && E2E_URL=http://localhost:8080/api npm run test:e2e
//
// Pressupõe: SEED_DEMO=true. Usa as palavras-passe de GERENTE_PASSWORD e STOCK_PASSWORD (se não estiverem
// definidas, as do .env.example: gerente12345678 e stock12345678). Para repetir, espere 1 minuto (o servidor limita os logins por minuto).
// Não é pensado para correr contra dados reais: cria e altera registos.

import test, { before } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.E2E_URL;
const GERENTE_PW = process.env.GERENTE_PASSWORD || 'gerente12345678';
const FUNC_PW = process.env.STOCK_PASSWORD || process.env.FUNCIONARIO_PASSWORD || 'stock12345678';

const skip = BASE ? false : 'defina E2E_URL (ex.: http://localhost:8080/api) para correr os testes de integração';

async function call(method, path, { token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const login = async (username, password) => (await call('POST', '/auth/login', { body: { username, password } }));

let G; // token do gerente
let F; // token do gestor de stock
let coca; // produto de encomenda (fornecedor), também vendido ao balcão
let leite; // produto de compra no supermercado

before(async () => {
  if (skip) return;
  G = (await login('gerente', GERENTE_PW)).data?.token;
  F = (await login('stock', FUNC_PW)).data?.token;
  const prods = (await call('GET', '/products', { token: G })).data || [];
  coca = prods.find((p) => p.name === 'Coca-Cola lata 33 cl');
  leite = prods.find((p) => p.name === 'Leite');
});

test('arranque: health, login e dados de demonstração', { skip }, async () => {
  assert.equal((await call('GET', '/health')).status, 200);
  assert.ok(G && F, 'gerente e stock entram');
  assert.ok(coca && leite, 'produtos de demonstração existem');
});

test('stock: entrada e saída atualizam a quantidade e ficam no histórico com o utilizador', { skip }, async () => {
  const before = (await call('GET', `/products/${leite.id}`, { token: F })).data.qty;
  const e = await call('POST', `/products/${leite.id}/movements`, { token: F, body: { type: 'entrada', qty: 10, note: 'teste e2e' } });
  assert.equal(e.status, 201);
  assert.equal(e.data.qty_after, before + 10);
  const s = await call('POST', `/products/${leite.id}/movements`, { token: F, body: { type: 'saida', qty: '2,5' } });
  assert.equal(s.data.qty_after, before + 7.5);
  const hist = (await call('GET', `/products/${leite.id}/movements?limit=2`, { token: F })).data;
  assert.equal(hist[0].username, 'stock');
  assert.equal(hist[0].type, 'saida');
});

test('CASO-LIMITE: quantidades inválidas dão aviso e o stock não muda', { skip }, async () => {
  const before = (await call('GET', `/products/${leite.id}`, { token: F })).data.qty;
  for (const qty of [-5, 0, 'abc', '', null, 1e9, 1.2345]) {
    const r = await call('POST', `/products/${leite.id}/movements`, { token: F, body: { type: 'saida', qty } });
    assert.equal(r.status, 400, `qty=${JSON.stringify(qty)}`);
    assert.ok(r.data.error);
  }
  const tooMuch = await call('POST', `/products/${leite.id}/movements`, { token: F, body: { type: 'saida', qty: before + 1000 } });
  assert.equal(tooMuch.status, 400);
  assert.match(tooMuch.data.error, /Stock insuficiente/);
  assert.equal((await call('GET', `/products/${leite.id}`, { token: F })).data.qty, before);
});

test('integridade: 20 saídas simultâneas nunca deixam o stock negativo', { skip }, async () => {
  const created = await call('POST', '/products', { token: G, body: { name: `Teste concorrência ${Date.now()}`, unit: 'un', qty: 10, min_qty: 0 } });
  assert.equal(created.status, 201);
  const id = created.data.id;
  const results = await Promise.all(Array.from({ length: 20 }, () => call('POST', `/products/${id}/movements`, { token: F, body: { type: 'saida', qty: 1 } })));
  assert.equal(results.filter((r) => r.status === 201).length, 10, 'só 10 saídas passam');
  assert.equal(results.filter((r) => r.status === 400).length, 10, 'as outras 10 são recusadas');
  assert.equal((await call('GET', `/products/${id}`, { token: G })).data.qty, 0);
});

test('permissões: o gestor de stock não apaga produtos de encomenda, nem vê vendas, estatísticas ou administração', { skip }, async () => {
  assert.equal((await call('DELETE', `/products/${coca.id}`, { token: F })).status, 403);
  for (const path of ['/sales/stats', '/orders', '/users', '/audit', '/seasonal/overview?season=Natal']) {
    assert.equal((await call('GET', path, { token: F })).status, 403, path);
  }
  assert.equal((await call('GET', '/sales/stats', { token: G })).status, 200);
  assert.equal((await call('GET', '/shopping-list', { token: F })).status, 200, 'vê a lista de compras');
});

test('planeamento: guardar o plano de uma semana; o stock só vê', { skip }, async () => {
  // Semana futura aleatória (uma segunda-feira) para o teste poder repetir-se sem planos antigos
  const week = new Date(Date.UTC(2031, 0, 6) + Math.floor(Math.random() * 5000) * 7 * 86400000).toISOString().slice(0, 10);
  const recipes = (await call('GET', '/recipes', { token: G })).data;
  const prato = recipes.find((r) => r.kind === 'prato');
  const put = await call('PUT', `/plans/${week}`, { token: G, body: { entries: [{ day_of_week: 1, recipe_id: prato.id, portions: 20 }] } });
  assert.equal(put.status, 200);
  const plan = await call('GET', `/plans/${week}`, { token: F });
  assert.equal(plan.status, 200);
  assert.ok(JSON.stringify(plan.data).includes(prato.name), 'o stock vê o prato no plano');
  assert.equal((await call('PUT', `/plans/${week}`, { token: F, body: { entries: [] } })).status, 403);
  const list = (await call('GET', '/shopping-list', { token: F })).data;
  assert.ok(Array.isArray(list.items) && list.start && list.end, 'lista de compras de hoje até ao fim da semana');
});

test('encomendas: só o gerente encomenda e recebe; o stock entra; o supermercado não aceita encomendas', { skip }, async () => {
  const before = (await call('GET', `/products/${coca.id}`, { token: G })).data.qty;
  assert.equal((await call('POST', '/orders', { token: F, body: { items: [{ product_id: coca.id, qty: 24 }] } })).status, 403);
  const sup = await call('POST', '/orders', { token: G, body: { items: [{ product_id: leite.id, qty: 5 }] } });
  assert.equal(sup.status, 400, 'produto do supermercado vai para a lista de compras');
  const created = await call('POST', '/orders', { token: G, body: { items: [{ product_id: coca.id, qty: 24 }] } });
  assert.equal(created.status, 201);
  const id = created.data.ids[0];
  assert.equal((await call('PATCH', `/orders/${id}/status`, { token: F, body: { status: 'recebido' } })).status, 403);
  assert.equal((await call('PATCH', `/orders/${id}/status`, { token: G, body: { status: 'encomendado' } })).status, 200);
  const rec = await call('PATCH', `/orders/${id}/status`, { token: G, body: { status: 'recebido' } });
  assert.equal(rec.data.stock_added, true);
  assert.equal((await call('GET', `/products/${coca.id}`, { token: G })).data.qty, before + 24);
  assert.equal((await call('PATCH', `/orders/${id}/status`, { token: G, body: { status: 'cancelado' } })).status, 409, 'encomenda fechada');
});

test('vendas e estatísticas: registar o dia, corrigir sem duplicar e consultar', { skip }, async () => {
  const date = new Date().toLocaleDateString('sv-SE');
  const before = (await call('GET', `/products/${coca.id}`, { token: G })).data.qty;
  assert.equal((await call('POST', '/sales/bulk', { token: F, body: { sale_date: date, rows: [{ product_id: coca.id, qty_sold: 1 }] } })).status, 403);
  const day0 = (await call('GET', `/sales?date=${date}`, { token: G })).data.rows.find((x) => x.product_id === coca.id);
  const sold0 = day0?.qty_sold || 0;
  assert.equal((await call('POST', '/sales/bulk', { token: G, body: { sale_date: date, rows: [{ product_id: coca.id, qty_sold: sold0 + 3 }] } })).status, 201);
  const again = await call('POST', '/sales/bulk', { token: G, body: { sale_date: date, rows: [{ product_id: coca.id, qty_sold: sold0 + 5 }] } });
  assert.equal(again.status, 201, 'registar de novo atualiza em vez de duplicar');
  const day = (await call('GET', `/sales?date=${date}`, { token: G })).data;
  assert.equal(day.rows.find((x) => x.product_id === coca.id).qty_sold, sold0 + 5);
  assert.equal((await call('GET', `/products/${coca.id}`, { token: G })).data.qty, before - 5, 'o stock desce só pela diferença');
  const stats = (await call('GET', '/sales/stats?period=week', { token: G })).data;
  assert.ok(stats.products.length >= 4);
  assert.ok(stats.top.length > 0 && stats.series.length > 0 && stats.by_weekday.length > 0);
  assert.equal((await call('POST', '/sales/bulk', { token: G, body: { sale_date: '2999-01-01', rows: [{ product_id: coca.id, qty_sold: 1 }] } })).status, 400);
});

test('épocas festivas: sugestão pelos 3 anos anteriores e validação dos registos', { skip }, async () => {
  const o = (await call('GET', '/seasonal/overview?season=Natal', { token: G })).data;
  assert.equal(o.target_year, new Date().getFullYear());
  assert.ok(o.years.every((y) => y < o.target_year), 'só usa anos anteriores');
  const withSug = o.products.filter((p) => p.suggestion);
  assert.ok(withSug.length > 0);
  for (const p of withSug) {
    assert.ok(p.suggestion.suggested > 0 && p.suggestion.explanation.length > 10, p.product_name);
    assert.equal(p.suggestion.margin_pct, p.suggestion.sold_out_last_year ? 15 : 5, `${p.product_name}: 15% se esgotou, senão 5%`);
  }
  const year = new Date().getFullYear() - 1;
  const bad = await call('POST', '/seasonal', { token: G, body: { season: 'Natal', year, product_name: 'Teste', bought: 5, sold: 6 } });
  assert.equal(bad.status, 400, 'vendido > comprado');
  const future = await call('POST', '/seasonal', { token: G, body: { season: 'Natal', year: year + 2, product_name: 'Teste', bought: 5, sold: 4 } });
  assert.equal(future.status, 400, 'ano depois do atual');
});

test('segurança: bloqueio após 5 tentativas falhadas e desbloqueio pelo gerente', { skip }, async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('stock', 'palavra-errada-123')).status, 401);
  const locked = await login('stock', FUNC_PW); // mesmo com a palavra-passe certa
  assert.equal(locked.status, 423);
  const users = (await call('GET', '/users', { token: G })).data;
  const stock = users.find((u) => u.username === 'stock');
  assert.equal(stock.locked, true);
  assert.equal((await call('PATCH', `/users/${stock.id}`, { token: G, body: { unlock: true } })).status, 200);
  assert.equal((await login('stock', FUNC_PW)).status, 200);
});

test('segurança: palavras-passe estão em hash e a auditoria regista quem fez o quê', { skip }, async () => {
  const audit = (await call('GET', '/audit?limit=200', { token: G })).data;
  const actions = audit.map((a) => a.action);
  for (const a of ['login', 'login_falhado', 'login_bloqueado', 'stock_entrada', 'stock_saida', 'acesso_negado', 'criar_encomendas', 'estado_encomenda', 'registar_vendas', 'guardar_plano', 'desbloquear_utilizador']) {
    assert.ok(actions.includes(a), `auditoria tem "${a}"`);
  }
  assert.ok(audit.find((a) => a.action === 'stock_saida').username, 'inclui o utilizador');
  assert.ok(!JSON.stringify((await call('GET', '/users', { token: G })).data).includes('$2'), 'a API nunca devolve hashes');
});

test('segurança: SQL injection na pesquisa não parte nada nem devolve tudo', { skip }, async () => {
  const r = await call('GET', `/products?search=${encodeURIComponent("' OR '1'='1")}`, { token: F });
  assert.equal(r.status, 200);
  assert.equal(r.data.length, 0);
  assert.equal((await call('GET', '/products', { token: F })).status, 200, 'a tabela continua intacta');
});
