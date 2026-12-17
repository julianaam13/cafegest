// Fila de compras confirmadas que ainda não chegaram ao servidor (por falta de ligação).
// Tudo vive em localStorage, por isso sobrevive a fechar o separador ou a ficar sem rede.
// Cada compra tem um op_id próprio: se o envio for repetido, o servidor ignora as já registadas.

const QUEUE_KEY = 'cafegest_fila_compras';
const FAILED_KEY = 'cafegest_fila_erros';
const snapKey = (week) => `cafegest_lista_${week}`;

export function newOpId() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return `op-${c.randomUUID()}`.slice(0, 64);
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const readJson = (storage, key, fallback) => {
  try {
    const raw = storage.getItem(key);
    const v = raw ? JSON.parse(raw) : fallback;
    return Array.isArray(fallback) && !Array.isArray(v) ? fallback : v;
  } catch { return fallback; }
};
const writeJson = (storage, key, value) => {
  try { storage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
};

export function createQueue(storage, idFn = newOpId) {
  const read = () => readJson(storage, QUEUE_KEY, []);

  return {
    pending: read,
    failed: () => readJson(storage, FAILED_KEY, []),

    // Se o produto já está na fila, atualiza-o (mantém o op_id): nunca há duas compras do mesmo produto na fila.
    add({ product_id, name, unit, qty, unit_price = null, confirm_price = false }) {
      const list = read();
      const i = list.findIndex((o) => o.product_id === product_id);
      const op = { op_id: i >= 0 ? list[i].op_id : idFn(), product_id, name, unit, qty: Number(qty), unit_price: unit_price === '' ? null : unit_price, ...(confirm_price ? { confirm_price: true } : {}), at: Date.now() };
      if (i >= 0) list[i] = op; else list.push(op);
      writeJson(storage, QUEUE_KEY, list);
      return op;
    },

    dismissFailed(op_id) {
      writeJson(storage, FAILED_KEY, readJson(storage, FAILED_KEY, []).filter((f) => f.op_id !== op_id));
    },

    // sendFn(purchases) -> { results: [{ op_id, status: 'applied'|'duplicate'|'error', error? }] }
    // Se o envio falhar (sem rede, servidor ou BD em baixo), a fila fica intacta para a próxima tentativa.
    async flush(sendFn) {
      const list = read();
      if (!list.length) return { sent: false, applied: 0, duplicate: 0, failed: 0 };
      let response;
      try {
        response = await sendFn(list.map(({ op_id, product_id, qty, unit_price, confirm_price }) => ({ op_id, product_id, qty, ...(unit_price !== null && unit_price !== undefined ? { unit_price } : {}), ...(confirm_price ? { confirm_price: true } : {}) })));
      } catch (error) {
        return { sent: false, error, applied: 0, duplicate: 0, failed: 0 };
      }
      const byId = new Map((response?.results || []).map((r) => [r.op_id, r]));
      const keep = []; const failed = readJson(storage, FAILED_KEY, []);
      let applied = 0; let duplicate = 0; let nFailed = 0;
      const warnings = [];
      for (const op of list) {
        const r = byId.get(op.op_id);
        if (!r) keep.push(op); // o servidor não respondeu a esta: tenta-se de novo
        else if (r.status === 'applied') { applied += 1; if (r.warning) warnings.push({ name: op.name, warning: r.warning }); }
        else if (r.status === 'duplicate') duplicate += 1;
        else { nFailed += 1; failed.push({ ...op, error: r.error || 'Recusada pelo servidor' }); }
      }
      writeJson(storage, QUEUE_KEY, keep);
      writeJson(storage, FAILED_KEY, failed);
      return { sent: true, applied, duplicate, failed: nFailed, warnings };
    },
  };
}

// Cópia da última lista recebida, para a poder mostrar sem ligação.
export function saveSnapshot(storage, week, data) {
  return writeJson(storage, snapKey(week), { savedAt: Date.now(), data });
}
export function loadSnapshot(storage, week) {
  const s = readJson(storage, snapKey(week), null);
  return s && s.data ? s : null;
}
