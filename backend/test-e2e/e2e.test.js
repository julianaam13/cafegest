// Testes de integração: correm contra a API REAL (com MySQL e dados de demonstração).
//
//   Com Docker Compose a correr:
//     cd backend && E2E_URL=http://localhost:8080/api npm run test:e2e
//
// Pressupõe: SEED_DEMO=true e as palavras-passe de demonstração do .env.example.
// Não é pensado para correr contra dados reais: cria e altera registos.

import test, { before } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.E2E_URL;
const GERENTE_PW = process.env.GERENTE_PASSWORD || 'gerente123';
const FUNC_PW = process.env.STOCK_PASSWORD || process.env.FUNCIONARIO_PASSWORD || 'stock123';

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
let pastel; // produto de venda direta
let leite;

before(async () => {
  if (skip) return;
  G = (await login('gerente', GERENTE_PW)).data?.token;
  F = (await login('stock', FUNC_PW)).data?.token;
  const prods = (await call('GET', '/products', { token: G })).data || [];
  pastel = prods.find((p) => p.name === 'Pastel de nata');
  leite = prods.find((p) => p.name === 'Leite');
});

test('arranque: health, login e dados de demonstração', { skip }, async () => {
  assert.equal((await call('GET', '/health')).status, 200);
  assert.ok(G && F, 'gerente e stock entram');
  assert.ok(pastel && leite, 'produtos de demonstração existem');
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

test('permissões: funcionário não apaga, não vê estatísticas nem administração', { skip }, async () => {
  assert.equal((await call('DELETE', `/products/${leite.id}`, { token: F })).status, 403);
  assert.equal((await call('GET', '/sales/stats', { token: F })).status, 403);
  assert.equal((await call('GET', '/users', { token: F })).status, 403);
  assert.equal((await call('GET', '/sales/stats', { token: G })).status, 200);
});

test('planeamento: guardar plano e gerar lista de compras', { skip }, async () => {
  // Semana futura aleatória (uma segunda-feira) para o teste poder repetir-se sem planos antigos
  const week = new Date(Date.UTC(2031, 0, 6) + Math.floor(Math.random() * 5000) * 7 * 86400000).toISOString().slice(0, 10);
  const recipes = (await call('GET', '/recipes', { token: G })).data;
  const arroz = recipes.find((r) => r.name === 'Arroz de frango');
  const empty = (await call('GET', `/shopping-list?week=${week}`, { token: G })).data;
  assert.equal(empty.has_plan, false);

  const put = await call('PUT', `/plans/${week}`, { token: G, body: { entries: [{ day_of_week: 1, recipe_id: arroz.id, portions: 100 }] } });
  assert.equal(put.status, 200);
  const list = (await call('GET', `/shopping-list?week=${week}`, { token: F })).data;
  assert.equal(list.has_plan, true);
  const frango = list.items.find((i) => i.name === 'Frango');
  assert.ok(frango, 'frango em falta para 100 doses');
  assert.equal(frango.required, 25); // 0,25 kg * 100
  assert.equal(frango.reason, 'falta_plano');
  assert.equal((await call('PUT', `/plans/${week}`, { token: F, body: { entries: [] } })).status, 403);
});

test('encomendas: gerente cria, funcionário recebe e o stock entra', { skip }, async () => {
  const before = (await call('GET', `/products/${leite.id}`, { token: G })).data.qty;
  assert.equal((await call('POST', '/orders', { token: F, body: { items: [{ product_id: leite.id, qty: 5 }] } })).status, 403);
  const created = await call('POST', '/orders', { token: G, body: { items: [{ product_id: leite.id, qty: 5 }] } });
  assert.equal(created.status, 201);
  const id = created.data.ids[0];
  assert.equal((await call('PATCH', `/orders/${id}/status`, { token: F, body: { status: 'encomendado' } })).status, 200);
  const rec = await call('PATCH', `/orders/${id}/status`, { token: F, body: { status: 'recebido' } });
  assert.equal(rec.data.stock_added, true);
  assert.equal((await call('GET', `/products/${leite.id}`, { token: G })).data.qty, before + 5);
  assert.equal((await call('PATCH', `/orders/${id}/status`, { token: F, body: { status: 'cancelado' } })).status, 409, 'encomenda fechada');
});

test('vendas e estatísticas: registar o dia e consultar', { skip }, async () => {
  const date = new Date().toLocaleDateString('sv-SE');
  const r = await call('POST', '/sales/bulk', { token: F, body: { sale_date: date, rows: [{ product_id: pastel.id, qty_sold: 50, qty_leftover: 5 }] } });
  assert.equal(r.status, 201);
  const again = await call('POST', '/sales/bulk', { token: F, body: { sale_date: date, rows: [{ product_id: pastel.id, qty_sold: 55, qty_leftover: 0 }] } });
  assert.equal(again.status, 201, 'registar de novo atualiza em vez de duplicar');
  const day = (await call('GET', `/sales?date=${date}`, { token: F })).data;
  assert.equal(day.rows.find((x) => x.product_id === pastel.id).qty_sold, 55);
  const stats = (await call('GET', '/sales/stats?period=week', { token: G })).data;
  assert.ok(stats.products.length >= 4);
  assert.ok(stats.top.length > 0 && stats.series.length > 0 && stats.by_weekday.length > 0);
  assert.ok(stats.excess.some((p) => p.name === 'Bola de Berlim'), 'bola de berlim sobra em excesso nos dados de demo');
  assert.equal((await call('POST', '/sales/bulk', { token: F, body: { sale_date: '2999-01-01', rows: [{ product_id: pastel.id, qty_sold: 1 }] } })).status, 400);
});

test('sazonais: comparação entre anos e sugestão (exemplo do documento do projeto)', { skip }, async () => {
  const o = (await call('GET', '/seasonal/overview?season=Natal&target_year=2026', { token: G })).data;
  const sug = (name) => o.products.find((p) => p.product_name === name).suggestion;
  // Valores de 2025 do documento: comprado/vendido/sobras = 10/8/2, 15/15/0, 12/9/3, 100/85/15
  assert.ok(sug('Bolo-rainha').sold_out_last_year);
  assert.equal(sug('Bolo-rainha').margin_pct, 15);
  assert.equal(sug('Bolo-rei').margin_pct, 5);
  assert.ok(sug('Sonhos').suggested > 0 && sug('Sonhos').explanation.length > 10);
  assert.equal((await call('GET', '/seasonal/overview?season=Natal', { token: F })).status, 403);
  const bad = await call('POST', '/seasonal', { token: F, body: { season: 'Natal', year: 2026, product_name: 'Teste', bought: 5, sold: 4, leftover: 3 } });
  assert.equal(bad.status, 400);
});

test('segurança: bloqueio após 5 tentativas falhadas e desbloqueio pelo gerente', { skip }, async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('rui', 'palavra-errada-123')).status, 401);
  const locked = await login('rui', FUNC_PW); // mesmo com a palavra-passe certa
  assert.equal(locked.status, 423);
  const users = (await call('GET', '/users', { token: G })).data;
  const rui = users.find((u) => u.username === 'rui');
  assert.equal(rui.locked, true);
  assert.equal((await call('PATCH', `/users/${rui.id}`, { token: G, body: { unlock: true } })).status, 200);
  assert.equal((await login('rui', FUNC_PW)).status, 200);
});

test('segurança: palavras-passe estão em hash e a auditoria regista quem fez o quê', { skip }, async () => {
  const audit = (await call('GET', '/audit?limit=200', { token: G })).data;
  const actions = audit.map((a) => a.action);
  for (const a of ['login', 'login_falhado', 'login_bloqueado', 'stock_entrada', 'stock_saida', 'acesso_negado', 'criar_encomendas', 'registar_vendas', 'desbloquear_utilizador']) {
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
