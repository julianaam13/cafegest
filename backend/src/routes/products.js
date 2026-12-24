import { Router } from 'express';
import { ah, todayStr } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound, forbidden } from '../lib/errors.js';
import { buildShopping, toOrderGroups, urgentLow } from '../lib/shopping.js';
import { isLowStock, LEVELS, MOVEMENT_TYPES, mondayOf, shelfStatus } from '../lib/logic.js';
import { weightedAvgCost } from '../lib/costs.js';
import { applyStockMovement } from '../lib/stock.js';
import { can } from '../permissions.js';
import { PRICE_MAX_UNIT } from '../lib/pricing.js';

const PRODUCT_COLS = `p.id, p.name, p.category, p.unit, p.qty, p.min_qty, p.expiry_date, p.for_sale,
       p.track_mode, p.stock_level, p.order_qty, p.unit_cost, p.shelf_days, p.last_delivery, p.supplier_id, s.name AS supplier_name, s.kind AS supplier_kind`;


const LOW_SQL = "((p.track_mode = 'quantidade' AND p.qty < p.min_qty) OR (p.track_mode = 'nivel' AND p.stock_level <> 'ok'))";

export default function productRoutes({ db, config, audit, requirePerm }) {
  const r = Router();
  const today = () => todayStr(config.timezone);

  const decorate = (p) => ({
    ...p,
    for_sale: Number(p.for_sale) === 1,
    low: isLowStock(p),
    shelf: shelfStatus(p.last_delivery, p.shelf_days, today(), p.qty),
  });
  // Custo médio: gerente e stock (quem compra escreve o preço pago)
  const view = (req) => (p) => {
    const d = decorate(p);
    if (!can(req.user.role, 'costs:read')) delete d.unit_cost;
    else d.unit_cost = d.unit_cost === null || d.unit_cost === undefined ? null : Number(d.unit_cost);
    return d;
  };
  const shelfOf = (b) => (b.shelf_days === undefined || b.shelf_days === null || b.shelf_days === '' ? null : v.integer(b.shelf_days, 'dura (dias)', { min: 1, max: 365 }));
  // O stock só mexe nos dados de produtos de compra (supermercado); os de encomenda (talho, padaria...)
  // são do gerente. Entradas, saídas e perdas pode registar em todos.
  const isManager = (req) => can(req.user.role, 'orders:create');
  async function supplierKind(q, supplierId) {
    if (!supplierId) return 'compra';
    const r2 = await q('SELECT kind FROM suppliers WHERE id = ?', [supplierId]);
    if (!r2.length) throw new HttpError(400, 'Fornecedor não encontrado');
    return r2[0].kind || 'encomenda';
  }
  async function assertCanEdit(req, q, { productId = null, supplierId = null }) {
    if (isManager(req)) return;
    if (productId) {
      const cur = await q('SELECT s.kind FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?', [productId]);
      if (cur.length && (cur[0].kind || 'compra') === 'encomenda') throw forbidden('Este produto é de encomenda: só o gerente o pode alterar.');
    }
    if ((await supplierKind(q, supplierId)) === 'encomenda') throw forbidden('Só o gerente pode associar produtos a fornecedores de encomenda.');
  }

  const costOf = (b) => (b.unit_cost === undefined ? undefined : (b.unit_cost === null || b.unit_cost === '' ? null : v.quantity(b.unit_cost, 'custo médio por unidade', { allowZero: true, max: 100000 })));

  r.get('/products', requirePerm('stock:read'), ah(async (req, res) => {
    const where = [];
    const params = [];
    if (req.query.search) { where.push('p.name LIKE ?'); params.push(`%${String(req.query.search).slice(0, 50)}%`); }
    if (req.query.category) { where.push('p.category = ?'); params.push(String(req.query.category).slice(0, 50)); }
    if (req.query.low === '1') where.push(LOW_SQL);
    if (req.query.for_sale === '1') where.push('p.for_sale = 1');
    const rows = await db.query(
      `SELECT ${PRODUCT_COLS} FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.name`,
      params,
    );
    res.json(rows.map(view(req)));
  }));

  r.get('/products/categories', requirePerm('stock:read'), ah(async (req, res) => {
    const rows = await db.query('SELECT DISTINCT category FROM products ORDER BY category');
    res.json(rows.map((x) => x.category));
  }));

  // Alertas para o painel inicial: stock baixo, validades e encomendas em curso
  r.get('/alerts', requirePerm('stock:read'), ah(async (req, res) => {
    // O stock só vê alertas dos produtos de compra; os de encomenda (e as encomendas) são do gerente
    const onlyCompra = !isManager(req);
    const isCompra = (p) => (p.supplier_kind || 'compra') === 'compra';
    const q = (sql, p) => db.query(sql, p);
    const t = today();
    const shop = await buildShopping(q, mondayOf(t));
    // Stock baixo = urgente: não chega para hoje e amanhã (ou abaixo do mínimo, se não está no plano destes dias)
    let low = (await urgentLow(q, t, shop.products)).map((p) => ({ ...p, incoming: shop.incoming[p.id] || 0 }));
    if (onlyCompra) low = low.filter(isCompra);
    // Prazo "dura N dias": produtos com entrega registada cujo prazo acabou (ou acaba hoje)
    const compraSql = onlyCompra ? " AND (s.kind IS NULL OR s.kind = 'compra')" : '';
    const withShelf = await db.query(
      `SELECT p.id, p.name, p.unit, p.qty, p.shelf_days, p.last_delivery FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.shelf_days IS NOT NULL AND p.last_delivery IS NOT NULL AND p.qty > 0 AND p.track_mode = 'quantidade'${compraSql} ORDER BY p.name`,
    );
    const shelf = withShelf.map((p) => ({ ...p, shelf: shelfStatus(p.last_delivery, p.shelf_days, t, p.qty) }))
      .filter((p) => p.shelf && p.shelf.status !== 'ok');
    const buy = [...shop.items, ...shop.restock].filter(isCompra);
    if (onlyCompra) {
      return res.json({ low, shelf, to_buy_count: buy.length, to_order: [], to_order_count: 0, pending_count: 0, waiting_count: 0 });
    }
    // Por encomendar: calculado (plano da semana + mínimo - stock - já encomendado), agrupado por fornecedor
    const groups = toOrderGroups(shop.items, shop.restock);
    const cnt = await db.query(
      "SELECT SUM(status = 'pendente') AS pending, SUM(status = 'encomendado') AS waiting FROM orders WHERE status IN ('pendente', 'encomendado')",
    );
    res.json({
      low,
      shelf,
      to_buy_count: buy.length,
      to_order: groups,
      to_order_count: groups.reduce((n, g) => n + g.items.length, 0),
      pending_count: Number(cnt[0]?.pending || 0), // encomendas criadas mas ainda não feitas ao fornecedor
      waiting_count: Number(cnt[0]?.waiting || 0),
    });
  }));

  r.get('/products/:id', requirePerm('stock:read'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rows = await db.query(
      `SELECT ${PRODUCT_COLS} FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?`,
      [id],
    );
    if (!rows.length) throw notFound('Produto não encontrado');
    res.json(view(req)(rows[0]));
  }));

  r.post('/products', requirePerm('stock:write'), ah(async (req, res) => {
    const b = req.body || {};
    const name = v.str(b.name, 'nome', { max: 100 });
    const category = v.str(b.category ?? 'Geral', 'categoria', { max: 50 });
    const unit = v.str(b.unit, 'unidade', { max: 20 });
    const minQty = b.min_qty === undefined ? 0 : v.quantity(b.min_qty, 'quantidade mínima', { allowZero: true });
    const initial = b.qty === undefined ? 0 : v.quantity(b.qty, 'quantidade inicial', { allowZero: true });
    const expiry = v.date(b.expiry_date, 'validade', { optional: true });
    const shelfDays = shelfOf(b);
    const supplierId = v.optionalId(b.supplier_id, 'fornecedor');
    const forSale = v.bool(b.for_sale);
    const trackMode = v.oneOf(b.track_mode ?? 'quantidade', ['quantidade', 'nivel', 'sem_stock'], 'controlo de stock');
    const orderQty = b.order_qty === undefined || b.order_qty === null || b.order_qty === '' ? null : v.quantity(b.order_qty, 'quantidade habitual de encomenda');
    const unitCost = can(req.user.role, 'costs:read') ? (costOf(b) ?? null) : null;

    const id = await db.tx(async (q) => {
      await assertCanEdit(req, q, { supplierId });
      const ins = await q(
        'INSERT INTO products (name, category, unit, qty, min_qty, expiry_date, supplier_id, for_sale, track_mode, order_qty, unit_cost, shelf_days) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)',
        [name, category, unit, trackMode === 'nivel' ? 0 : minQty, expiry, supplierId, forSale ? 1 : 0, trackMode, orderQty, unitCost, shelfDays],
      );
      if (initial > 0 && trackMode === 'quantidade') {
        await applyStockMovement(q, { productId: ins.insertId, type: 'entrada', qty: initial, note: 'Stock inicial', user: req.user });
      }
      return ins.insertId;
    });
    await audit(req, 'criar_produto', 'product', id, name);
    res.status(201).json({ id });
  }));

  // Edita os dados do produto. A quantidade só muda através de movimentos (fica registada).
  r.put('/products/:id', requirePerm('stock:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const b = req.body || {};
    const name = v.str(b.name, 'nome', { max: 100 });
    const category = v.str(b.category ?? 'Geral', 'categoria', { max: 50 });
    const unit = v.str(b.unit, 'unidade', { max: 20 });
    const minQty = v.quantity(b.min_qty ?? 0, 'quantidade mínima', { allowZero: true });
    const expiry = v.date(b.expiry_date, 'validade', { optional: true });
    const shelfDays = shelfOf(b);
    const supplierId = v.optionalId(b.supplier_id, 'fornecedor');
    const forSale = v.bool(b.for_sale);
    const trackMode = v.oneOf(b.track_mode ?? 'quantidade', ['quantidade', 'nivel', 'sem_stock'], 'controlo de stock');
    const orderQty = b.order_qty === undefined || b.order_qty === null || b.order_qty === '' ? null : v.quantity(b.order_qty, 'quantidade habitual de encomenda');

    await assertCanEdit(req, (sql, p2) => db.query(sql, p2), { productId: id, supplierId });
    const result = await db.query(
      'UPDATE products SET name = ?, category = ?, unit = ?, min_qty = ?, expiry_date = ?, supplier_id = ?, for_sale = ?, track_mode = ?, order_qty = ?, shelf_days = ? WHERE id = ?',
      [name, category, unit, trackMode === 'nivel' ? 0 : minQty, expiry, supplierId, forSale ? 1 : 0, trackMode, orderQty, shelfDays, id],
    );
    if (result.affectedRows === 0) throw notFound('Produto não encontrado');
    const unitCost = isManager(req) ? costOf(b) : undefined; // corrigir o custo à mão: só o gerente
    if (unitCost !== undefined) await db.query('UPDATE products SET unit_cost = ? WHERE id = ?', [unitCost, id]);
    await audit(req, 'editar_produto', 'product', id, name);
    res.json({ ok: true });
  }));

  // Produtos controlados por nível (sal, açúcar...): há / pouco / acabou
  r.put('/products/:id/level', requirePerm('stock:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const level = v.oneOf(req.body?.level, LEVELS, 'nível');
    const result = await db.query("UPDATE products SET stock_level = ? WHERE id = ? AND track_mode = 'nivel'", [level, id]);
    if (result.affectedRows === 0) throw notFound('Produto não encontrado ou não é controlado por nível');
    await audit(req, 'stock_nivel', 'product', id, level);
    res.json({ ok: true, level });
  }));

  // Corrige o preço da última receção/compra com preço (só o gerente) e recalcula o custo médio.
  r.get('/products/:id/last-price', requirePerm('costs:read'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rows = await db.query('SELECT id, source, qty, unit_price, username, created_at FROM price_log WHERE product_id = ? ORDER BY id DESC LIMIT 1', [id]);
    res.json(rows[0] ? { ...rows[0], qty: Number(rows[0].qty), unit_price: Number(rows[0].unit_price) } : null);
  }));

  // Corrigir o último preço (enganou-se na checklist): gerente em todos; stock só nos produtos de compra
  r.put('/products/:id/last-price', requirePerm('costs:read'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    await assertCanEdit(req, (sql, p) => db.query(sql, p), { productId: id });
    const price = v.quantity(req.body?.unit_price, 'preço por unidade', { max: PRICE_MAX_UNIT - 0.0001 });
    const cost = await db.tx(async (q) => {
      const rows = await q('SELECT id, source, ref, qty, qty_before, cost_before FROM price_log WHERE product_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE', [id]);
      if (!rows.length) throw notFound('Este produto ainda não tem preços registados');
      const e = rows[0];
      await q('UPDATE price_log SET unit_price = ? WHERE id = ?', [price, e.id]);
      if (e.source === 'encomenda') await q('UPDATE orders SET unit_price = ? WHERE id = ?', [price, Number(e.ref)]);
      const next = weightedAvgCost(e.cost_before, e.qty_before, e.qty, price);
      await q('UPDATE products SET unit_cost = ? WHERE id = ?', [next, id]);
      return next;
    });
    await audit(req, 'corrigir_preco', 'product', id, `${price}`);
    res.json({ ok: true, unit_cost: cost });
  }));

  // O stock também apaga produtos de compra (supermercado); os de encomenda só o gerente
  r.delete('/products/:id', requirePerm('stock:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    await assertCanEdit(req, (sql, p) => db.query(sql, p), { productId: id });
    const result = await db.query('DELETE FROM products WHERE id = ?', [id]);
    if (result.affectedRows === 0) throw notFound('Produto não encontrado');
    await audit(req, 'apagar_produto', 'product', id, null);
    res.json({ ok: true });
  }));

  // Entradas, saídas, perdas e acertos de inventário
  r.post('/products/:id/movements', requirePerm('stock:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const b = req.body || {};
    const type = v.oneOf(b.type, MOVEMENT_TYPES, 'tipo');
    if (type === 'ajuste' && !can(req.user.role, 'stock:adjust')) {
      // acertar inventário só para o gerente
      await audit(req, 'acesso_negado', 'stock:adjust', id, `${req.method} ${req.originalUrl}`);
      throw forbidden('Só o gerente pode acertar o inventário');
    }
    const qty = v.quantity(b.qty, 'quantidade', { allowZero: type === 'ajuste' });
    const note = v.str(b.note, 'nota', { max: 255, optional: true });
    const expiry = type === 'entrada' ? v.date(b.expiry_date, 'validade', { optional: true }) : null;

    const after = await db.tx((q) => applyStockMovement(q, { productId: id, type, qty, note, user: req.user, expiry }));
    await audit(req, `stock_${type}`, 'product', id, `${qty}${note ? ' - ' + note : ''}`);
    res.status(201).json({ product_id: id, qty_after: after });
  }));

  r.get('/products/:id/movements', requirePerm('stock:read'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const rows = await db.query(
      `SELECT id, type, qty, qty_after, note, username, created_at
         FROM stock_movements WHERE product_id = ? ORDER BY id DESC LIMIT ${limit}`,
      [id],
    );
    res.json(rows);
  }));

  return r;
}
