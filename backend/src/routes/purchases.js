import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, badRequest, isDbDown } from '../lib/errors.js';
import { applyStockMovement } from '../lib/stock.js';
import { weightedAvgCost } from '../lib/costs.js';
import { PRICE_MAX_UNIT, checkPrice, recentPrices } from '../lib/pricing.js';

// Confirmação de compras feitas na loja (checklist da lista de compras).
// Cada compra traz um op_id gerado no telemóvel. Se a ligação falhar e o telemóvel reenviar,
// o servidor reconhece o op_id e NÃO volta a somar ao stock (sem duplicados, mesmo com falhas a meio).
export const PRICE_LIMIT = PRICE_MAX_UNIT;
const OP_ID = /^[A-Za-z0-9_-]{8,64}$/;
const DEVICE_PREFIX = /^[0-9a-f]{8}$/;

export default function purchaseRoutes({ db, audit, requirePerm }) {
  const r = Router();

  // Pedido do gerente para a lista de compras: comprar este produto, mesmo que haja stock.
  // Também serve para os produtos de encomenda que acabaram a meio da semana (vai-se buscar ao supermercado).
  // Um só pedido aberto por produto: pedir outra vez atualiza o mesmo (sem duplicados).
  r.post('/shopping-requests', requirePerm('orders:create'), ah(async (req, res) => {
    const b = req.body || {};
    const productId = v.id(b.product_id, 'produto');
    const qty = b.qty === undefined || b.qty === null || b.qty === '' ? null : v.quantity(b.qty, 'quantidade', { max: 100000 });
    const note = v.str(b.note, 'nota', { max: 40, optional: true });
    const p = await db.query("SELECT name FROM products WHERE id = ? AND track_mode <> 'sem_stock'", [productId]);
    if (!p.length) throw new HttpError(404, 'Produto não encontrado');
    const open = await db.query('SELECT id FROM shopping_requests WHERE product_id = ? AND done_at IS NULL', [productId]);
    let id;
    if (open.length) {
      id = open[0].id;
      await db.query('UPDATE shopping_requests SET qty = ?, note = ?, created_by = ?, created_at = NOW() WHERE id = ?', [qty, note, req.user.username, id]);
    } else {
      id = (await db.query('INSERT INTO shopping_requests (product_id, qty, note, created_by) VALUES (?, ?, ?, ?)', [productId, qty, note, req.user.username])).insertId;
    }
    await audit(req, 'pedido_compra', 'product', productId, `${p[0].name}${qty != null ? ` ${qty}` : ''}`);
    res.status(open.length ? 200 : 201).json({ id, updated: open.length > 0 });
  }));

  r.delete('/shopping-requests/:id', requirePerm('orders:create'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const r2 = await db.query('DELETE FROM shopping_requests WHERE id = ? AND done_at IS NULL', [id]);
    if (!r2.affectedRows) throw new HttpError(404, 'Pedido não encontrado');
    await audit(req, 'pedido_compra_cancelado', 'shopping_request', id, null);
    res.json({ ok: true });
  }));

  r.post('/shopping-list/purchases', requirePerm('stock:write'), ah(async (req, res) => {
    const list = req.body?.purchases;
    if (!Array.isArray(list) || list.length === 0 || list.length > 100) {
      throw badRequest('Envie entre 1 e 100 compras');
    }
    const ops = list.map((x, i) => {
      if (typeof x?.op_id !== 'string' || !OP_ID.test(x.op_id)) throw badRequest(`Compra ${i + 1}: identificador inválido`);
      const raw = x.unit_price;
      return {
        op_id: x.op_id,
        product_id: v.id(x.product_id, `compra ${i + 1}: produto`),
        qty: v.quantity(x.qty, `compra ${i + 1}: quantidade`),
        unit_price: raw === undefined || raw === null || raw === '' ? null : v.quantity(raw, `compra ${i + 1}: preço`, { allowZero: true, max: 100000 }),
        confirm_price: x.confirm_price === true,
        // Compra feita na checklist sem login (modo telemóvel): leva o identificador desse telemóvel
        device: typeof x.device === 'string' && DEVICE_PREFIX.test(x.device) ? x.device : null,
      };
    });

    // Telemóveis cujas compras chegam agora: se o acesso foi terminado (ou expirou), essas compras não entram,
    // mesmo que cheguem com outra sessão válida (ex.: alguém iniciou sessão com a palavra-passe e reenviou).
    const devices = [...new Set(ops.map((o) => o.device).filter(Boolean))];
    const blocked = new Set();
    if (devices.length) {
      const rows = await db.query(
        `SELECT token_prefix, (revoked_at IS NOT NULL OR expires_at <= NOW()) AS dead FROM device_sessions WHERE token_prefix IN (${devices.map(() => '?').join(', ')})`,
        devices,
      );
      const known = new Map(rows.map((x) => [x.token_prefix, Number(x.dead) === 1]));
      for (const d of devices) if (!known.has(d) || known.get(d)) blocked.add(d);
    }

    const results = [];
    for (const op of ops) {
      if (op.device && blocked.has(op.device)) {
        results.push({ op_id: op.op_id, status: 'revoked', error: 'Feita na checklist de um telemóvel cujo acesso foi terminado: não foi registada.' });
        continue;
      }
      try {
        let reasons = null;
        const status = await db.tx(async (q) => {
          const prod = await q('SELECT p.name, p.unit, p.track_mode, p.qty, p.unit_cost, s.kind FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ? FOR UPDATE', [op.product_id]);
          if (!prod.length) throw new HttpError(404, 'Produto não encontrado');
          const p = prod[0];
          // Produtos de encomenda só se compram na loja quando o gerente pediu
          if (p.kind === 'encomenda') {
            const asked = await q('SELECT id FROM shopping_requests WHERE product_id = ? AND done_at IS NULL', [op.product_id]);
            if (!asked.length) throw new HttpError(400, `${p.name} é de encomenda: só se compra na loja se o gerente pedir.`);
          }
          // Preço fora do normal: a compra NÃO é aplicada e volta ao telemóvel para corrigir ou confirmar.
          // (Não se grava o op_id, por isso a mesma compra pode ser reenviada depois de corrigida.)
          const hasPrice = op.unit_price !== null && op.unit_price > 0;
          if (hasPrice) {
            const check = checkPrice({ unitPrice: op.unit_price, qty: op.qty, history: await recentPrices(q, op.product_id), unitCost: p.unit_cost, unit: p.unit });
            if (check.level === 'refuse') { reasons = check.reasons.map((t) => `${p.name}: ${t}`); return 'rejected'; }
            if (check.level === 'confirm' && !op.confirm_price) { reasons = check.reasons.map((t) => `${p.name}: ${t}`); return 'needs_confirm'; }
          }
          const ins = await q('INSERT IGNORE INTO purchase_ops (op_id, product_id, qty, username) VALUES (?, ?, ?, ?)', [op.op_id, op.product_id, op.qty, req.user.username]);
          if (!ins.affectedRows) return 'duplicate';
          // Confirmado (ou normal): entra sempre no custo médio
          if (hasPrice) {
            const before = p.track_mode === 'nivel' ? 0 : Number(p.qty || 0);
            await q('UPDATE products SET unit_cost = ? WHERE id = ?', [weightedAvgCost(p.unit_cost, before, op.qty, op.unit_price), op.product_id]);
            await q(
              'INSERT INTO price_log (product_id, source, ref, qty, unit_price, qty_before, cost_before, username) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
              [op.product_id, 'compra', op.op_id, op.qty, op.unit_price, before, p.unit_cost ?? null, req.user.username],
            );
          }
          if (p.track_mode === 'nivel') {
            await q("UPDATE products SET stock_level = 'ok' WHERE id = ?", [op.product_id]);
          } else {
            await applyStockMovement(q, { productId: op.product_id, type: 'entrada', qty: op.qty, note: 'Compra (checklist)', user: req.user });
          }
          // Pedido do gerente para este produto: fica feito
          await q('UPDATE shopping_requests SET done_at = NOW() WHERE product_id = ? AND done_at IS NULL', [op.product_id]);
          return 'applied';
        });
        results.push({ op_id: op.op_id, status, ...(reasons ? { reasons } : {}) });
      } catch (err) {
        if (isDbDown(err)) throw err; // BD em baixo: o cliente mantém a fila e tenta mais tarde
        results.push({ op_id: op.op_id, status: 'error', error: err.message });
      }
    }

    const n = (s) => results.filter((x) => x.status === s).length;
    await audit(req, 'compras_checklist', 'shopping', null,
      `${n('applied')} aplicadas, ${n('duplicate')} repetidas, ${n('needs_confirm') + n('rejected')} com preço por rever, ${n('revoked')} de telemóvel terminado, ${n('error')} com erro`);
    res.json({ results });
  }));

  return r;
}
