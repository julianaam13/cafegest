// Bot do Telegram (opcional): mostra a checklist da lista de compras ao gestor de stock e
// regista as compras. Não fala com a base de dados: usa a API do CafeGest com uma chave de API
// de âmbito limitado ("checklist"), por isso só consegue o que essa chave permite.
// Só responde aos chats autorizados em TELEGRAM_CHATS. Usa "long polling": só faz ligações de
// saída ao Telegram, não precisa de portas abertas nem de domínio.

const pad = (n) => String(n).padStart(2, '0');
export function mondayOf(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const fmt = (n) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');
// Abaixo de 1 kg / 1 l mostra g / ml (0,2 kg -> 200 g)
export function fmtQty(n, unit) {
  const x = Number(n);
  if (x > 0 && x < 1 && unit === 'kg') return `${Math.round(x * 1000)} g`;
  if (x > 0 && x < 1 && unit === 'l') return `${Math.round(x * 1000)} ml`;
  return `${fmt(x)} ${unit}`;
}

const HELP = [
  'CafeGest — comandos:',
  '/lista  checklist da lista de compras desta semana',
  '/alertas  o que precisa de atenção',
  '/ajuda  esta mensagem',
  '',
  'Na /lista, toque num produto para o marcar como comprado e depois em "Confirmar compras".',
].join('\n');

export function createBot({ token, chats, apiUrl, apiKey, fetchImpl = fetch, today = () => new Date(), log = () => {} }) {
  const allowed = new Set(chats.map(String));
  const state = new Map(); // chat -> { week, messageId, lines, marked:Set }

  async function tg(method, body) {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!data?.ok) throw new Error(`Telegram ${method}: ${data?.description || res.status}`);
    return data.result;
  }

  async function api(method, path, body) {
    const res = await fetchImpl(apiUrl + path, {
      method,
      headers: { 'x-api-key': apiKey, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `API ${res.status}`);
    return data;
  }

  const keyboard = (st) => ({
    inline_keyboard: [
      ...st.lines.map((l) => [{
        text: `${st.marked.has(l.product_id) ? '[x]' : '[ ]'} ${l.name} — ${fmtQty(l.to_buy, l.unit)}`,
        callback_data: `t:${l.product_id}`,
      }]),
      [{ text: `Confirmar compras (${st.marked.size})`, callback_data: 'ok' }],
    ],
  });

  async function sendList(chat) {
    const week = mondayOf(today());
    const d = await api('GET', `/shopping-list?week=${week}`);
    // Só as compras (supermercado, etc.). O que é encomenda a fornecedor trata o gerente.
    const lines = [...d.items, ...d.restock].filter((i) => i.supplier_kind !== 'encomenda').map((i) => ({ product_id: i.product_id, name: i.name, unit: i.unit, to_buy: i.to_buy }));
    if (!lines.length) return tg('sendMessage', { chat_id: chat, text: 'Nada para comprar esta semana.' });
    const st = { week, lines, marked: new Set(), messageId: null };
    const sent = await tg('sendMessage', { chat_id: chat, text: `Lista de compras (semana de ${week.split('-').reverse().join('/')}):`, reply_markup: keyboard(st) });
    st.messageId = sent.message_id;
    state.set(String(chat), st);
    return sent;
  }

  async function sendAlerts(chat) {
    const a = await api('GET', '/alerts');
    const parts = [
      a.to_order_count ? `${a.to_order_count} encomenda(s) por fazer.` : 'Nada por encomendar.',
      a.low.length ? `Stock baixo: ${a.low.map((p) => p.name).join(', ')}.` : 'Nenhum produto abaixo do mínimo.',
      (a.shelf || []).length ? `Prazo ultrapassado: ${a.shelf.map((p) => p.name).join(', ')}.` : 'Nenhum produto com o prazo ultrapassado.',
    ];
    return tg('sendMessage', { chat_id: chat, text: parts.join('\n') });
  }

  async function onMessage(msg) {
    const chat = msg.chat.id;
    const cmd = String(msg.text || '').trim().split(/[\s@]/)[0].toLowerCase();
    if (!allowed.has(String(chat))) {
      log('chat_nao_autorizado', { chat });
      if (cmd === '/start' || cmd === '/id') {
        await tg('sendMessage', { chat_id: chat, text: `Chat não autorizado. O seu ID é ${chat}. Peça ao gerente para o acrescentar a TELEGRAM_CHATS.` });
      }
      return;
    }
    try {
      if (cmd === '/lista') await sendList(chat);
      else if (cmd === '/alertas') await sendAlerts(chat);
      else if (cmd === '/start' || cmd === '/ajuda' || cmd === '/help') await tg('sendMessage', { chat_id: chat, text: HELP });
    } catch (err) {
      log('erro_comando', { cmd, error: err.message });
      await tg('sendMessage', { chat_id: chat, text: `Não consegui falar com o CafeGest: ${err.message}` }).catch(() => {});
    }
  }

  async function onCallback(cb) {
    const chat = cb.message?.chat?.id;
    const answer = (text) => tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text } : {}) }).catch(() => {});
    if (!allowed.has(String(chat))) { log('chat_nao_autorizado', { chat }); return answer(); }
    const st = state.get(String(chat));
    if (!st || cb.message.message_id !== st.messageId) return answer('Esta lista já não está ativa. Use /lista.');

    if (cb.data?.startsWith('t:')) {
      const id = Number(cb.data.slice(2));
      if (!st.lines.some((l) => l.product_id === id)) return answer();
      if (st.marked.has(id)) st.marked.delete(id); else st.marked.add(id);
      await tg('editMessageReplyMarkup', { chat_id: chat, message_id: st.messageId, reply_markup: keyboard(st) }).catch(() => {});
      return answer();
    }

    if (cb.data === 'ok') {
      if (!st.marked.size) return answer('Marque primeiro o que comprou.');
      // op_id estável: se o pedido for repetido (ligação falhou), o servidor não soma duas vezes
      const purchases = st.lines.filter((l) => st.marked.has(l.product_id)).map((l) => ({
        op_id: `tg_${chat}_${st.messageId}_${l.product_id}`, product_id: l.product_id, qty: l.to_buy,
      }));
      try {
        const { results } = await api('POST', '/shopping-list/purchases', { purchases });
        const n = (s) => results.filter((r) => r.status === s).length;
        const errors = results.filter((r) => r.status === 'error');
        state.delete(String(chat));
        await tg('editMessageReplyMarkup', { chat_id: chat, message_id: st.messageId, reply_markup: { inline_keyboard: [] } }).catch(() => {});
        await tg('sendMessage', { chat_id: chat, text: [
          `${n('applied')} compra(s) registada(s) no stock.`,
          n('duplicate') ? `${n('duplicate')} já estavam registadas.` : null,
          errors.length ? `Com erro: ${errors.map((e) => e.error).join('; ')}` : null,
        ].filter(Boolean).join('\n') });
        return answer('Feito');
      } catch (err) {
        log('erro_confirmar', { error: err.message });
        return answer('Sem ligação ao servidor. Tente outra vez.'); // a lista mantém-se; é seguro repetir
      }
    }
    return answer();
  }

  async function handleUpdate(u) {
    if (u.message) return onMessage(u.message);
    if (u.callback_query) return onCallback(u.callback_query);
    return undefined;
  }

  async function run({ signal, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    let offset = 0;
    while (!signal?.aborted) {
      try {
        const updates = await tg('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
        for (const u of updates) { offset = u.update_id + 1; await handleUpdate(u); }
      } catch (err) {
        log('erro_polling', { error: err.message });
        await sleep(5000);
      }
    }
  }

  return { handleUpdate, run };
}
