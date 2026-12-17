import { HttpError } from './errors.js';
import { applyMovement } from './logic.js';

// Aplica um movimento de stock dentro de uma transação (q = função de query da transação).
// Bloqueia a linha do produto (FOR UPDATE) para evitar que dois registos simultâneos
// deixem o stock inconsistente.
export async function applyStockMovement(q, { productId, type, qty, note, user, expiry }) {
  const rows = await q('SELECT qty FROM products WHERE id = ? FOR UPDATE', [productId]);
  if (!rows.length) throw new HttpError(404, 'Produto não encontrado');

  const next = applyMovement(rows[0].qty, type, qty);

  if (type === 'entrada') {
    // regista também quando chegou a última entrega (para o prazo "dura N dias")
    await q('UPDATE products SET qty = ?, last_delivery = CURDATE()' + (expiry ? ', expiry_date = ?' : '') + ' WHERE id = ?',
      expiry ? [next, expiry, productId] : [next, productId]);
  } else {
    await q('UPDATE products SET qty = ? WHERE id = ?', [next, productId]);
  }

  await q(
    'INSERT INTO stock_movements (product_id, type, qty, qty_after, note, user_id, username) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [productId, type, qty, next, note ?? null, user?.id ?? null, user?.username ?? null],
  );
  return next;
}
