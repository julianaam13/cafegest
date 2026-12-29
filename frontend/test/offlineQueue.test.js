import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue, loadSnapshot, saveSnapshot } from '../src/lib/offlineQueue.js';

const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const seq = () => { let n = 0; return () => `op-test-${String(++n).padStart(4, '0')}`; };
const item = (id, qty = 2) => ({ product_id: id, name: `P${id}`, unit: 'kg', qty });

test('a fila sobrevive a "recarregar" (nova instância sobre o mesmo armazenamento)', () => {
  const st = memory();
  createQueue(st, seq()).add(item(1));
  assert.equal(createQueue(st, seq()).pending().length, 1);
});

test('o mesmo produto não entra duas vezes: atualiza a quantidade e mantém o op_id', () => {
  const q = createQueue(memory(), seq());
  const a = q.add(item(1, 2));
  const b = q.add(item(1, 5));
  assert.equal(q.pending().length, 1);
  assert.equal(b.op_id, a.op_id);
  assert.equal(q.pending()[0].qty, 5);
});

test('sem ligação: o envio falha, nada se perde e o op_id mantém-se para a repetição', async () => {
  const q = createQueue(memory(), seq());
  q.add(item(1)); q.add(item(2));
  const ids = q.pending().map((o) => o.op_id);
  const r = await q.flush(async () => { throw new Error('NETWORK'); });
  assert.equal(r.sent, false);
  assert.deepEqual(q.pending().map((o) => o.op_id), ids);
});

test('envio com sucesso esvazia a fila; "duplicate" também conta como feito', async () => {
  const q = createQueue(memory(), seq());
  q.add(item(1)); q.add(item(2));
  const [a, b] = q.pending();
  const r = await q.flush(async () => ({ results: [{ op_id: a.op_id, status: 'applied' }, { op_id: b.op_id, status: 'duplicate' }] }));
  assert.deepEqual([r.sent, r.applied, r.duplicate, r.failed], [true, 1, 1, 0]);
  assert.equal(q.pending().length, 0);
});

test('compra recusada vai para a lista de erros, sem bloquear as outras', async () => {
  const q = createQueue(memory(), seq());
  q.add(item(1)); q.add(item(2));
  const [a, b] = q.pending();
  const r = await q.flush(async () => ({ results: [{ op_id: a.op_id, status: 'error', error: 'Produto não encontrado' }, { op_id: b.op_id, status: 'applied' }] }));
  assert.equal(r.failed, 1);
  assert.equal(q.pending().length, 0);
  assert.equal(q.failed()[0].error, 'Produto não encontrado');
  q.dismissFailed(a.op_id);
  assert.equal(q.failed().length, 0);
});

test('resposta parcial do servidor: o que ficou sem resposta continua na fila', async () => {
  const q = createQueue(memory(), seq());
  q.add(item(1)); q.add(item(2));
  const [a] = q.pending();
  await q.flush(async () => ({ results: [{ op_id: a.op_id, status: 'applied' }] }));
  assert.deepEqual(q.pending().map((o) => o.product_id), [2]);
});

test('o envio leva só o necessário (op_id, produto, quantidade e preço se houver)', async () => {
  const q = createQueue(memory(), seq());
  q.add({ ...item(1), unit_price: 1.5 }); q.add(item(2));
  let sent;
  await q.flush(async (p) => { sent = p; return { results: [] }; });
  assert.deepEqual(sent[0], { op_id: 'op-test-0001', product_id: 1, qty: 2, unit_price: 1.5 });
  assert.deepEqual(Object.keys(sent[1]).sort(), ['op_id', 'product_id', 'qty']);
});

test('dados corrompidos ou armazenamento cheio/bloqueado não rebentam', async () => {
  const st = memory(); st.setItem('cafegest_fila_compras', '{lixo');
  assert.deepEqual(createQueue(st).pending(), []);
  const broken = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('cheio'); } };
  const q = createQueue(broken, seq());
  q.add(item(1));
  assert.deepEqual(q.pending(), []);
  assert.equal(saveSnapshot(broken, '2026-12-07', { items: [] }), false);
  assert.equal(loadSnapshot(broken, '2026-12-07'), null);
});

test('cópia da lista: guarda e recupera, por semana', () => {
  const st = memory();
  saveSnapshot(st, '2026-12-07', { items: [{ product_id: 1 }] });
  assert.equal(loadSnapshot(st, '2026-12-07').data.items[0].product_id, 1);
  assert.ok(loadSnapshot(st, '2026-12-07').savedAt > 0);
  assert.equal(loadSnapshot(st, '2026-12-14'), null);
});

test('preço fora do normal (needs_confirm / rejected): sai da fila e fica "por rever" com os motivos', async () => {
  const q = createQueue(memory(), seq());
  q.add({ ...item(1), unit_price: 13 }); q.add({ ...item(2), unit_price: 900 });
  const [a, b] = q.pending();
  const r = await q.flush(async () => ({ results: [
    { op_id: a.op_id, status: 'needs_confirm', reasons: ['P1: 13,00 € por kg parece alto'] },
    { op_id: b.op_id, status: 'rejected', reasons: ['P2: demasiado alto'] },
  ] }));
  assert.equal(r.review, 2);
  assert.equal(q.pending().length, 0);
  assert.deepEqual(q.review().map((x) => [x.product_id, x.level]), [[1, 'confirm'], [2, 'refuse']]);
  // "Está certo": volta à fila com confirmação e deixa de estar por rever
  q.add({ ...item(1), unit_price: 13, confirm_price: true });
  assert.deepEqual(q.review().map((x) => x.product_id), [2]);
  assert.equal(q.pending()[0].confirm_price, true);
});

test('telemóvel com o acesso terminado: as compras da checklist sem login não se enviam nem entram depois', async () => {
  const q = createQueue(memory(), seq());
  q.add({ ...item(1), device: 'aaaa1111' }); q.add({ ...item(2) }); // a 2.ª foi feita com sessão normal
  let sent;
  const r = await q.flush(async (list) => { sent = list; return { results: [{ op_id: list[0].op_id, status: 'revoked' }, { op_id: list[1].op_id, status: 'applied' }] }; });
  assert.equal(sent[0].device, 'aaaa1111', 'o identificador do telemóvel vai com a compra');
  assert.deepEqual(r.revoked.map((o) => o.product_id), [1]);
  assert.equal(q.pending().length, 0, 'a recusada sai da fila (não se tenta outra vez)');
  assert.equal(q.failed().length, 0);
  // descartar ao saber que o acesso foi terminado (antes de enviar)
  q.add({ ...item(3), device: 'aaaa1111' }); q.add({ ...item(4) });
  assert.deepEqual(q.discardDevice().map((o) => o.product_id), [3]);
  assert.deepEqual(q.pending().map((o) => o.product_id), [4]);
});
