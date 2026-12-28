import { Router } from 'express';
import { ah, todayStr } from '../lib/http.js';
import { dailyDeliveries } from '../lib/shopping.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound } from '../lib/errors.js';
import { applyStockMovement } from '../lib/stock.js';
import { weightedAvgCost } from '../lib/costs.js';
import { checkPrice, recentPrices } from '../lib/pricing.js';

const STATUSES = ['pendente', 'encomendado', 'recebido', 'cancelado'];

// Fluxo: o gerente decide as quantidades (cria encomendas) e o responsável pelas
// compras contacta o fornecedor e acompanha até à receção.
export default function orderRoutes({ db, config, audit, requirePerm }) {
  const r = Router();
  const today = () => todayStr(config?.timezone);

  // Entregas diárias (pão, bolos...): a quantidade combinada aparece todos os dias em "A chegar";
  // o gerente confirma que chegou (pode corrigir a quantidade) e entra no stock.
  r.get('/deliveries/today', requirePerm('orders:read'), ah(async (req, res) => {
    res.json({ date: today(), rows: await dailyDeliveries((sql, p) => db.query(sql, p), today()) });
  }));

  r.post('/deliveries/today', requirePerm('orders:update'), ah(async (req, res) => {
    const productId = v.id(req.body?.product_id, 'produto');
    const qty = v.quantity(req.body?.qty, 'quantidade', { allowZero: true, max: 100000 });
    const day = today();
    await db.tx(async (q) => {
      const p = await q("SELECT p.name FROM products p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ? AND s.delivery_mode = 'diario'", [productId]);
      if (!p.length) throw new HttpError(400, 'Este produto não tem entrega diária');
      const ins = await q('INSERT IGNORE INTO daily_receipts (product_id, receipt_date, qty, username) VALUES (?, ?, ?, ?)', [productId, day, qty, req.user.username]);
      if (!ins.affectedRows) throw new HttpError(409, `${p[0].name}: a entrega de hoje já foi confirmada`);
      if (qty > 0) await applyStockMovement(q, { productId, type: 'entrada', qty, note: 'Entrega diária', user: req.user });
    });
    await audit(req, 'entrega_diaria', 'product', productId, String(qty));
    res.status(201).json({ ok: true });
  }));

  r.get('/orders', requirePerm('orders:read'), ah(async (req, res) => {
    const where = [];
    const params = [];
    if (req.query.status) { where.push('o.status = ?'); params.push(v.oneOf(String(req.query.status), STATUSES, 'estado')); }
    const rows = await db.query(
      `SELECT o.id, o.item_name, o.product_id, o.qty, o.unit, o.supplier_id, s.name AS supplier_name, s.delivery_days,
              o.status, o.note, o.unit_price, o.created_by_name, o.created_at, o.updated_at, p.pack_size, p.pack_name
         FROM orders o LEFT JOIN suppliers s ON s.id = o.supplier_id LEFT JOIN products p ON p.id = o.product_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY FIELD(o.status, 'pendente', 'encomendado', 'recebido', 'cancelado'), o.id DESC
        LIMIT 300`,
      params,
    );
    res.json(rows);
  }));

  r.post('/orders', requirePerm('orders:create'), ah(async (req, res) => {
    const raw = req.body?.items;
    if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Indique pelo menos um item a encomendar');
    if (raw.length > 50) throw new HttpError(400, 'Demasiados itens de uma só vez (máximo 50)');
    // "Já encomendei" (sugestões): criam-se logo como feitas ao fornecedor
    const initial = v.oneOf(req.body?.status ?? 'pendente', ['pendente', 'encomendado'], 'estado');

    const ids = await db.tx(async (q) => {
      const created = [];
      for (const [i, it] of raw.entries()) {
        const productId = v.optionalId(it?.product_id, `item ${i + 1}: produto`);
        let name = v.str(it?.item_name, `item ${i + 1}: nome`, { max: 120, optional: true });
        let unit = v.str(it?.unit, `item ${i + 1}: unidade`, { max: 20, optional: true });
        let supplierId = v.optionalId(it?.supplier_id, `item ${i + 1}: fornecedor`);
        const qty = v.quantity(it?.qty, `item ${i + 1}: quantidade`);
        const note = v.str(it?.note, `item ${i + 1}: nota`, { max: 255, optional: true });

        if (productId) {
          const p = await q('SELECT name, unit, supplier_id FROM products WHERE id = ?', [productId]);
          if (!p.length) throw new HttpError(400, `Item ${i + 1}: produto inexistente`);
          name = name || p[0].name;
          unit = unit || p[0].unit;
          supplierId = supplierId || p[0].supplier_id;
        }
        if (!name) throw new HttpError(400, `Item ${i + 1}: indique o nome ou o produto`);
        // O supermercado não recebe encomendas: essas compras vão para a lista de compras (checklist)
        if (supplierId) {
          const sk = await q('SELECT kind FROM suppliers WHERE id = ?', [supplierId]);
          if (sk[0]?.kind === 'compra') throw new HttpError(400, `${name}: é de compra no supermercado. Acrescente-o à lista de compras.`);
        }

        const ins = await q(
          'INSERT INTO orders (item_name, product_id, qty, unit, supplier_id, note, created_by_name, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [name, productId, qty, unit, supplierId, note, req.user.username, initial],
        );
        created.push(ins.insertId);
      }
      return created;
    });
    await audit(req, 'criar_encomendas', 'order', ids.join(','), `${ids.length} itens`);
    res.status(201).json({ ids });
  }));

  // pendente -> encomendado -> recebido (ou cancelado). Ao receber, entra no stock.
  r.patch('/orders/:id/status', requirePerm('orders:update'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const status = v.oneOf(req.body?.status, STATUSES, 'estado');
    const addToStock = req.body?.add_to_stock !== false;
    const rawPrice = req.body?.unit_price;
    const unitPrice = rawPrice === undefined || rawPrice === null || rawPrice === '' ? null : v.quantity(rawPrice, 'preço por unidade', { allowZero: true, max: 100000 });
    const confirmPrice = req.body?.confirm_price === true;
    let stockAdded = false;

    await db.tx(async (q) => {
      const rows = await q('SELECT id, status, product_id, qty FROM orders WHERE id = ? FOR UPDATE', [id]);
      if (!rows.length) throw notFound('Encomenda não encontrada');
      const o = rows[0];
      if (o.status === 'recebido' || o.status === 'cancelado') throw new HttpError(409, 'Esta encomenda já está fechada');

      // Preço fora do normal: recusa (absurdo) ou pede confirmação (nada é gravado até confirmar)
      if (status === 'recebido' && unitPrice !== null && unitPrice > 0) {
        const pr = o.product_id ? await q('SELECT unit_cost, unit FROM products WHERE id = ?', [o.product_id]) : [];
        const history = o.product_id ? await recentPrices(q, o.product_id) : [];
        const check = checkPrice({ unitPrice, qty: o.qty, history, unitCost: pr[0]?.unit_cost, unit: pr[0]?.unit || 'unidade' });
        if (check.level === 'refuse') throw new HttpError(400, check.reasons[0]);
        if (check.level === 'confirm' && !confirmPrice) {
          throw new HttpError(409, check.reasons.join(' '), { code: 'PRICE_CONFIRM', reasons: check.reasons });
        }
      }

      await q('UPDATE orders SET status = ?, unit_price = COALESCE(?, unit_price) WHERE id = ?', [status, status === 'recebido' ? unitPrice : null, id]);
      if (status === 'recebido' && addToStock && o.product_id) {
        const prod = await q('SELECT track_mode, qty, unit_cost FROM products WHERE id = ?', [o.product_id]);
        // custo médio: média ponderada entre o que havia e o que chegou
        if (unitPrice !== null) {
          const before = prod[0]?.track_mode === 'nivel' ? 0 : Number(prod[0]?.qty || 0);
          const avg = weightedAvgCost(prod[0]?.unit_cost, before, o.qty, unitPrice);
          await q('UPDATE products SET unit_cost = ? WHERE id = ?', [avg, o.product_id]);
          await q(
            'INSERT INTO price_log (product_id, source, ref, qty, unit_price, qty_before, cost_before, username) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [o.product_id, 'encomenda', String(id), o.qty, unitPrice, before, prod[0]?.unit_cost ?? null, req.user.username],
          );
        }
        if (prod[0]?.track_mode === 'nivel') {
          // sal, açúcar...: não tem quantidade; ao chegar volta a "há"
          await q("UPDATE products SET stock_level = 'ok' WHERE id = ?", [o.product_id]);
        } else {
          await applyStockMovement(q, { productId: o.product_id, type: 'entrada', qty: o.qty, note: `Receção da encomenda #${id}`, user: req.user });
        }
        stockAdded = true;
      }
    });
    await audit(req, 'estado_encomenda', 'order', id, `${status}${stockAdded ? ' (stock atualizado)' : ''}`);
    res.json({ ok: true, stock_added: stockAdded });
  }));

  return r;
}
