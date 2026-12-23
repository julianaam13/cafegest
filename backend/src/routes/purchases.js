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

export default function purchaseRoutes({ db, audit, requirePerm }) {
  const r = Router();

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
      };
    });

    const results = [];
    for (const op of ops) {
      try {
        let reasons = null;
        const status = await db.tx(async (q) => {
          const prod = await q('SELECT name, unit, track_mode, qty, unit_cost FROM products WHERE id = ? FOR UPDATE', [op.product_id]);
          if (!prod.length) throw new HttpError(404, 'Produto não encontrado');
          const p = prod[0];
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
      `${n('applied')} aplicadas, ${n('duplicate')} repetidas, ${n('needs_confirm') + n('rejected')} com preço por rever, ${n('error')} com erro${req.user.viaKey ? ` (chave: ${req.user.viaKey})` : ''}`);
    res.json({ results });
  }));

  return r;
}
