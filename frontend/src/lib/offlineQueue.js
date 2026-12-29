// Fila de compras confirmadas que ainda não chegaram ao servidor (por falta de ligação).
// Tudo vive em localStorage, por isso sobrevive a fechar o separador ou a ficar sem rede.
// Cada compra tem um op_id próprio: se o envio for repetido, o servidor ignora as já registadas.

const QUEUE_KEY = 'cafegest_fila_compras';
const FAILED_KEY = 'cafegest_fila_erros';
const REVIEW_KEY = 'cafegest_fila_rever'; // preço fora do normal: voltou para corrigir ou confirmar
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
    review: () => readJson(storage, REVIEW_KEY, []),
    dismissReview(product_id) {
      writeJson(storage, REVIEW_KEY, readJson(storage, REVIEW_KEY, []).filter((r) => r.product_id !== product_id));
    },

    // Se o produto já está na fila, atualiza-o (mantém o op_id): nunca há duas compras do mesmo produto na fila.
    // device: identificador do telemóvel quando a compra é feita na checklist sem login
    add({ product_id, name, unit, qty, unit_price = null, confirm_price = false, device = null }) {
      this.dismissReview(product_id); // voltou a ser enviada: já não está por rever
      const list = read();
      const i = list.findIndex((o) => o.product_id === product_id);
      const op = { op_id: i >= 0 ? list[i].op_id : idFn(), product_id, name, unit, qty: Number(qty), unit_price: unit_price === '' ? null : unit_price, ...(confirm_price ? { confirm_price: true } : {}), ...(device ? { device } : {}), at: Date.now() };
      if (i >= 0) list[i] = op; else list.push(op);
      writeJson(storage, QUEUE_KEY, list);
      return op;
    },

    // O acesso deste telemóvel foi terminado: as compras feitas na checklist sem login saem da fila (não se enviam
    // mais tarde com outra sessão). Devolve as que saíram, para avisar quem está ao telemóvel.
    discardDevice() {
      const list = read();
      const dropped = list.filter((o) => o.device);
      writeJson(storage, QUEUE_KEY, list.filter((o) => !o.device));
      return dropped;
    },

    dismissFailed(op_id) {
      writeJson(storage, FAILED_KEY, readJson(storage, FAILED_KEY, []).filter((f) => f.op_id !== op_id));
    },

    // sendFn(purchases) -> { results: [{ op_id, status: 'applied'|'duplicate'|'needs_confirm'|'rejected'|'error', reasons?, error? }] }
    // needs_confirm / rejected: o servidor não aplicou (preço fora do normal); volta para a lista "por rever".
    // Se o envio falhar (sem rede, servidor ou BD em baixo), a fila fica intacta para a próxima tentativa.
    async flush(sendFn) {
      const list = read();
      if (!list.length) return { sent: false, applied: 0, duplicate: 0, failed: 0, revoked: [] };
      let response;
      try {
        response = await sendFn(list.map(({ op_id, product_id, qty, unit_price, confirm_price, device }) => ({ op_id, product_id, qty, ...(unit_price !== null && unit_price !== undefined ? { unit_price } : {}), ...(confirm_price ? { confirm_price: true } : {}), ...(device ? { device } : {}) })));
      } catch (error) {
        return { sent: false, error, applied: 0, duplicate: 0, failed: 0, revoked: [] };
      }
      const byId = new Map((response?.results || []).map((r) => [r.op_id, r]));
      const keep = []; const failed = readJson(storage, FAILED_KEY, []);
      const review = readJson(storage, REVIEW_KEY, []);
      let applied = 0; let duplicate = 0; let nFailed = 0; let nReview = 0; const revoked = [];
      for (const op of list) {
        const r = byId.get(op.op_id);
        if (!r) keep.push(op); // o servidor não respondeu a esta: tenta-se de novo
        else if (r.status === 'applied') applied += 1;
        else if (r.status === 'duplicate') duplicate += 1;
        else if (r.status === 'revoked') revoked.push(op); // telemóvel com o acesso terminado: não entra, sai da fila
        else if (r.status === 'needs_confirm' || r.status === 'rejected') {
          nReview += 1;
          const i = review.findIndex((x) => x.product_id === op.product_id);
          const entry = { ...op, level: r.status === 'rejected' ? 'refuse' : 'confirm', reasons: r.reasons || [] };
          if (i >= 0) review[i] = entry; else review.push(entry);
        }
        else { nFailed += 1; failed.push({ ...op, error: r.error || 'Recusada pelo servidor' }); }
      }
      writeJson(storage, QUEUE_KEY, keep);
      writeJson(storage, FAILED_KEY, failed);
      writeJson(storage, REVIEW_KEY, review);
      return { sent: true, applied, duplicate, failed: nFailed, review: nReview, revoked };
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

// Apaga as listas guardadas (ex.: a checklist sem login foi desativada neste telemóvel)
export function clearSnapshots(storage) {
  try {
    const keys = [];
    for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k && k.startsWith('cafegest_lista_')) keys.push(k); }
    keys.forEach((k) => storage.removeItem(k));
  } catch { /* ignora */ }
}
