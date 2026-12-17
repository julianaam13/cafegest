import test from 'node:test';
import assert from 'node:assert/strict';
import { createBot, mondayOf } from '../src/bot/telegram.js';

// Telegram e CafeGest simulados: guardam os pedidos para se poder verificar o que o bot enviou.
function setup({ chats = ['111'], apiFails = false, listing } = {}) {
  const sent = []; const apiCalls = [];
  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    const json = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });
    if (url.startsWith('https://api.telegram.org/')) {
      const method = url.split('/').pop();
      sent.push({ method, ...body });
      return json({ ok: true, result: method === 'sendMessage' ? { message_id: 50 } : true });
    }
    apiCalls.push({ url, method: opts.method, headers: opts.headers, body });
    if (apiFails) throw new Error('fetch failed');
    if (url.includes('/shopping-list?')) return json(listing ?? { items: [{ product_id: 1, name: 'Arroz', unit: 'kg', to_buy: 2 }, { product_id: 3, name: 'Leite', unit: 'l', to_buy: 6 }], restock: [{ product_id: 9, name: 'Sal', unit: 'kg', to_buy: 1 }] });
    if (url.endsWith('/shopping-list/purchases')) return json({ results: body.purchases.map((p) => ({ op_id: p.op_id, status: 'applied' })) });
    if (url.endsWith('/alerts')) return json({ to_order_count: 2, low: [{ name: 'Café' }], shelf: [] });
    return json({ error: 'não encontrado' }, false, 404);
  };
  const bot = createBot({ token: 'TKN', chats, apiUrl: 'http://backend:3000/api', apiKey: 'cg_aaaaaaaa_' + 'b'.repeat(32), fetchImpl, today: () => new Date(2026, 11, 11) });
  return { bot, sent, apiCalls };
}
const msg = (chat, text) => ({ update_id: 1, message: { chat: { id: chat }, text } });
const cb = (chat, data, message_id = 50) => ({ update_id: 2, callback_query: { id: 'q1', data, message: { chat: { id: chat }, message_id } } });

test('mondayOf: semana a começar à segunda-feira', () => {
  assert.equal(mondayOf(new Date(2026, 11, 11)), '2026-12-07'); // sexta
  assert.equal(mondayOf(new Date(2026, 11, 13)), '2026-12-07'); // domingo
  assert.equal(mondayOf(new Date(2026, 11, 14)), '2026-12-14'); // segunda
});

test('chat NÃO autorizado: nada é pedido à API e só /start revela o ID', async () => {
  const { bot, sent, apiCalls } = setup();
  await bot.handleUpdate(msg(999, '/lista'));
  assert.equal(sent.length, 0);
  assert.equal(apiCalls.length, 0);
  await bot.handleUpdate(msg(999, '/start'));
  assert.match(sent[0].text, /999/);
  await bot.handleUpdate(cb(999, 't:1'));
  assert.equal(apiCalls.length, 0);
});

test('/lista: pede a lista com a chave de API e mostra uma linha por produto', async () => {
  const { bot, sent, apiCalls } = setup();
  await bot.handleUpdate(msg(111, '/lista'));
  assert.match(apiCalls[0].url, /\/shopping-list\?week=2026-12-07$/);
  assert.ok(apiCalls[0].headers['x-api-key'].startsWith('cg_'));
  const kb = sent[0].reply_markup.inline_keyboard;
  assert.equal(kb.length, 4, '3 produtos + botão de confirmar');
  assert.match(kb[0][0].text, /^\[ \] Arroz — 2 kg$/);
});

test('marcar, desmarcar e confirmar: envia só o marcado, com op_id estável', async () => {
  const { bot, sent, apiCalls } = setup();
  await bot.handleUpdate(msg(111, '/lista'));
  await bot.handleUpdate(cb(111, 't:1'));
  await bot.handleUpdate(cb(111, 't:3'));
  await bot.handleUpdate(cb(111, 't:3')); // desmarca
  const edit = sent.filter((s) => s.method === 'editMessageReplyMarkup').pop();
  assert.match(edit.reply_markup.inline_keyboard[0][0].text, /^\[x\] Arroz/);
  assert.match(edit.reply_markup.inline_keyboard[1][0].text, /^\[ \] Leite/);
  await bot.handleUpdate(cb(111, 'ok'));
  const post = apiCalls.find((c) => c.method === 'POST');
  assert.deepEqual(post.body.purchases, [{ op_id: 'tg_111_50_1', product_id: 1, qty: 2 }]);
  assert.match(sent.filter((s) => s.method === 'sendMessage').pop().text, /1 compra\(s\) registada\(s\)/);
});

test('confirmar sem marcar nada, ou numa lista antiga, não envia nada', async () => {
  const { bot, apiCalls } = setup();
  await bot.handleUpdate(msg(111, '/lista'));
  await bot.handleUpdate(cb(111, 'ok'));
  await bot.handleUpdate(cb(111, 't:1', 49)); // outra mensagem
  assert.equal(apiCalls.filter((c) => c.method === 'POST').length, 0);
});

test('falha de rede ao confirmar: a lista mantém-se e repetir usa o mesmo op_id (sem duplicar)', async () => {
  let fail = false; const posts = []; const sent = [];
  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    const json = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data });
    if (url.startsWith('https://api.telegram.org/')) { sent.push({ method: url.split('/').pop(), ...body }); return json({ ok: true, result: { message_id: 50 } }); }
    if (url.includes('/shopping-list?')) return json({ items: [{ product_id: 1, name: 'Arroz', unit: 'kg', to_buy: 2 }], restock: [] });
    if (url.endsWith('/purchases')) { posts.push(body); if (fail) throw new Error('fetch failed'); return json({ results: [{ op_id: body.purchases[0].op_id, status: 'applied' }] }); }
    return json({}, false);
  };
  const bot = createBot({ token: 'T', chats: ['111'], apiUrl: 'http://x/api', apiKey: 'k', fetchImpl, today: () => new Date(2026, 11, 11) });
  await bot.handleUpdate(msg(111, '/lista'));
  await bot.handleUpdate(cb(111, 't:1'));
  fail = true;
  await bot.handleUpdate(cb(111, 'ok'));
  assert.match(sent.filter((s) => s.method === 'answerCallbackQuery').pop().text, /Sem ligação/);
  fail = false;
  await bot.handleUpdate(cb(111, 'ok'));
  assert.equal(posts.length, 2);
  assert.equal(posts[0].purchases[0].op_id, posts[1].purchases[0].op_id, 'mesmo op_id nas duas tentativas');
  assert.match(sent.filter((s) => s.method === 'sendMessage').pop().text, /1 compra\(s\) registada/);
});

test('/alertas e /ajuda respondem; erro da API é comunicado sem rebentar', async () => {
  const a = setup();
  await a.bot.handleUpdate(msg(111, '/alertas'));
  assert.match(a.sent[0].text, /2 encomenda\(s\) por fazer/);
  assert.match(a.sent[0].text, /Café/);
  await a.bot.handleUpdate(msg(111, '/ajuda'));
  assert.match(a.sent[1].text, /\/lista/);
  const bad = setup({ apiFails: true });
  await bad.bot.handleUpdate(msg(111, '/lista'));
  assert.match(bad.sent[0].text, /Não consegui falar com o CafeGest/);
});

test('lista vazia: avisa que não há nada para comprar', async () => {
  const { bot, sent } = setup({ listing: { items: [], restock: [] } });
  await bot.handleUpdate(msg(111, '/lista'));
  assert.match(sent[0].text, /Nada para comprar/);
});
