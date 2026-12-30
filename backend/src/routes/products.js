import { Router } from 'express';
import { ah, todayStr } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound, forbidden } from '../lib/errors.js';
import { buildOrderSuggestions, buildShopping, dailyDeliveries, incomingOrders, loadProducts, urgentLow } from '../lib/shopping.js';
import { LEVELS, MOVEMENT_TYPES } from '../lib/logic.js';
import { weightedAvgCost } from '../lib/costs.js';
import { applyStockMovement } from '../lib/stock.js';
import { can } from '../permissions.js';
import { PRICE_MAX_UNIT, checkSalePrice, enforcePrice } from '../lib/pricing.js';

const PRODUCT_COLS = `p.id, p.name, p.category, p.unit, p.qty, p.for_sale, p.sale_price,
       p.track_mode, p.stock_level, p.unit_cost, p.pack_size, p.pack_name, p.daily_qty, p.supplier_id,
       s.name AS supplier_name, s.kind AS supplier_kind, s.delivery_mode`;
const num = (x) => (x === null || x === undefined ? null : Number(x));

export default function productRoutes({ db, config, audit, requirePerm }) {
  const r = Router();
  const today = () => todayStr(config.timezone);

  // Stock baixo: o que não chega para hoje e amanhã (plano), não chega até à próxima entrega (vendas), ou por nível pouco / acabou
  const lowIds = async () => {
    const q = (sql, p) => db.query(sql, p);
    return new Set((await urgentLow(q, today())).map((p) => p.id));
  };
  const decorate = (p, low) => ({
    ...p,
    for_sale: Number(p.for_sale) === 1,
    sale_price: num(p.sale_price),
    pack_size: num(p.pack_size),
    daily_qty: num(p.daily_qty),
    low: low ? low.has(p.id) : undefined,
  });
  // Custo médio: gerente e stock (quem compra escreve o preço pago)
  const view = (req, low) => (p) => {
    const d = decorate(p, low);
    if (!can(req.user.role, 'costs:read')) delete d.unit_cost;
    else d.unit_cost = d.unit_cost === null || d.unit_cost === undefined ? null : Number(d.unit_cost);
    return d;
  };
  const optQty = (x, label, opts = {}) => (x === undefined || x === null || x === '' ? null : v.quantity(x, label, opts));
  const packOf = (b) => {
    const size = optQty(b.pack_size, 'unidades por embalagem', { max: 10000 });
    return { size, name: size ? v.str(b.pack_name || 'caixa', 'nome da embalagem', { max: 20 }) : null };
  };
  // Ingredientes de um artigo feito no café (tosta mista...): [{ product_id, qty }]
  function componentsOf(b) {
    if (!Array.isArray(b.components)) return null;
    if (b.components.length > 20) throw new HttpError(400, 'Demasiados ingredientes');
    return b.components.map((c, i) => ({ product_id: v.id(c?.product_id, `ingrediente ${i + 1}`), qty: v.quantity(c?.qty, `ingrediente ${i + 1}: quantidade`, { max: 1000 }) }));
  }
  // Custo e preço de venda coerentes (artigo feito no café: o custo é a soma dos ingredientes)
  async function checkPrices(q, { forSale, salePrice, unitCost, comps, unit, confirmed }) {
    let cost = unitCost;
    let costLabel = 'custo';
    if (comps && comps.length) {
      const ids = comps.map((c) => c.product_id);
      const rows = await q(`SELECT id, unit_cost FROM products WHERE id IN (${ids.map(() => '?').join(', ')})`, ids);
      const by = new Map((rows || []).map((x) => [x.id, Number(x.unit_cost) || 0]));
      cost = Math.round(comps.reduce((n, c) => n + c.qty * (by.get(c.product_id) || 0), 0) * 100) / 100;
      costLabel = 'custo dos ingredientes';
    }
    enforcePrice(checkSalePrice({ salePrice: forSale ? salePrice : null, unitCost: cost, unit, costLabel }), confirmed);
  }
  async function saveComponents(q, id, comps) {
    if (!comps) return;
    await q('DELETE FROM product_components WHERE product_id = ?', [id]);
    for (const c of comps) {
      if (c.product_id === id) throw new HttpError(400, 'Um artigo não pode ser ingrediente de si próprio');
      await q('INSERT INTO product_components (product_id, component_id, qty) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE qty = VALUES(qty)', [id, c.product_id, c.qty]);
    }
  }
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
    if (req.query.for_sale === '1') where.push('p.for_sale = 1');
    if (req.query.supplier) { where.push('p.supplier_id = ?'); params.push(v.id(req.query.supplier, 'fornecedor')); }
    // Os artigos feitos no café (tosta mista...) só aparecem nas Vendas (ou com made=1)
    where.push(req.query.made === '1' ? "p.track_mode = 'sem_stock'" : "p.track_mode <> 'sem_stock'");
    let rows = await db.query(
      `SELECT ${PRODUCT_COLS} FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.name`,
      params,
    );
    const low = await lowIds();
    if (req.query.low === '1') rows = rows.filter((p) => low.has(p.id));
    if (req.query.made === '1' && rows.length) {
      const comps = await db.query(
        `SELECT c.product_id, c.component_id, c.qty, p.name, p.unit FROM product_components c JOIN products p ON p.id = c.component_id
          WHERE c.product_id IN (${rows.map(() => '?').join(', ')}) ORDER BY p.name`, rows.map((p) => p.id));
      for (const p of rows) p.components = comps.filter((c) => c.product_id === p.id).map((c) => ({ product_id: c.component_id, name: c.name, unit: c.unit, qty: Number(c.qty) }));
    }
    res.json(rows.map(view(req, low)));
  }));

  r.get('/products/categories', requirePerm('stock:read'), ah(async (req, res) => {
    const rows = await db.query("SELECT DISTINCT category FROM products WHERE track_mode <> 'sem_stock' ORDER BY category");
    res.json(rows.map((x) => x.category));
  }));

  // Alertas para o Início: stock baixo, lista de compras, por encomendar e a chegar
  r.get('/alerts', requirePerm('stock:read'), ah(async (req, res) => {
    // O stock só vê alertas dos produtos de compra; os de encomenda (e as encomendas) são do gerente
    const onlyCompra = !isManager(req);
    const isCompra = (p) => (p.supplier_kind || 'compra') === 'compra';
    const q = (sql, p) => db.query(sql, p);
    const t = today();
    const products = await loadProducts(q);
    const incoming = await incomingOrders(q);
    let low = await urgentLow(q, t, { products, incoming });
    // Estado de cada produto do stock baixo: já pedido para a lista de compras (pedido do gerente)?
    const reqs = await db.query('SELECT product_id, qty FROM shopping_requests WHERE done_at IS NULL');
    const reqBy = new Map(reqs.map((x) => [x.product_id, x.qty == null ? null : Number(x.qty)]));
    low = low.map((p) => (reqBy.has(p.id) ? { ...p, requested: { qty: reqBy.get(p.id) } } : p));
    if (onlyCompra) low = low.filter(isCompra);
    const shop = await buildShopping(q, t);
    const buy = [...shop.items, ...shop.restock].filter((l) => isCompra(l) || l.request);
    if (onlyCompra) return res.json({ low, to_buy_count: buy.length, to_order: [], to_order_count: 0, pending: [], arriving: [], daily: [] });

    // Por encomendar: sugestões (plano / vendas) + encomendas criadas à mão ainda não feitas ao fornecedor
    const sug = await buildOrderSuggestions(q, t, { products, incoming });
    const orders = await db.query(
      `SELECT o.id, o.item_name, o.product_id, o.qty, o.unit, o.status, o.note, o.created_at, o.updated_at, s.name AS supplier_name, p.pack_size, p.pack_name
         FROM orders o LEFT JOIN suppliers s ON s.id = o.supplier_id LEFT JOIN products p ON p.id = o.product_id
        WHERE o.status IN ('pendente', 'encomendado') ORDER BY o.id`,
    );
    const fix = (o) => ({ ...o, qty: Number(o.qty), pack_size: num(o.pack_size) });
    const pending = orders.filter((o) => o.status === 'pendente').map(fix);
    const arriving = orders.filter((o) => o.status === 'encomendado').map(fix);
    const daily = (await dailyDeliveries(q, t)).filter((d) => d.received == null);
    res.json({
      low,
      to_buy_count: buy.length,
      to_order: sug.groups,
      to_order_count: sug.lines.length,
      order_from: sug.delivery,
      order_until: sug.end,
      pending,
      arriving,
      daily,
    });
  }));

  r.get('/products/:id', requirePerm('stock:read'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rows = await db.query(
      `SELECT ${PRODUCT_COLS} FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?`,
      [id],
    );
    if (!rows.length) throw notFound('Produto não encontrado');
    const p = rows[0];
    if (p.track_mode === 'sem_stock') {
      p.components = (await db.query('SELECT c.component_id AS product_id, c.qty, p.name, p.unit FROM product_components c JOIN products p ON p.id = c.component_id WHERE c.product_id = ? ORDER BY p.name', [id]))
        .map((c) => ({ ...c, qty: Number(c.qty) }));
    }
    res.json(view(req)(p));
  }));

  r.post('/products', requirePerm('stock:write'), ah(async (req, res) => {
    const b = req.body || {};
    const name = v.str(b.name, 'nome', { max: 100 });
    const category = v.str(b.category ?? 'Geral', 'categoria', { max: 50 });
    const unit = v.str(b.unit, 'unidade', { max: 20 });
    const initial = b.qty === undefined ? 0 : v.quantity(b.qty, 'quantidade inicial', { allowZero: true });
    const supplierId = v.optionalId(b.supplier_id, 'fornecedor');
    const trackMode = v.oneOf(b.track_mode ?? 'quantidade', ['quantidade', 'nivel', 'sem_stock'], 'controlo de stock');
    const forSale = trackMode === 'sem_stock' ? true : v.bool(b.for_sale);
    const salePrice = optQty(b.sale_price, 'preço de venda', { max: 10000 });
    const pack = packOf(b);
    const dailyQty = optQty(b.daily_qty, 'entrega diária', { max: 100000 });
    const comps = componentsOf(b);
    const unitCost = can(req.user.role, 'costs:read') ? (costOf(b) ?? null) : null;
    const confirmed = b.confirm_price === true;

    const id = await db.tx(async (q) => {
      await assertCanEdit(req, q, { supplierId });
      await checkPrices(q, { forSale, salePrice, unitCost, comps: trackMode === 'sem_stock' ? comps : null, unit, confirmed });
      const ins = await q(
        'INSERT INTO products (name, category, unit, qty, supplier_id, for_sale, sale_price, track_mode, unit_cost, pack_size, pack_name, daily_qty) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)',
        [name, category, unit, supplierId, forSale ? 1 : 0, salePrice, trackMode, unitCost, pack.size, pack.name, dailyQty],
      );
      await saveComponents(q, ins.insertId, comps);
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
    const supplierId = v.optionalId(b.supplier_id, 'fornecedor');
    const trackMode = v.oneOf(b.track_mode ?? 'quantidade', ['quantidade', 'nivel', 'sem_stock'], 'controlo de stock');
    const forSale = trackMode === 'sem_stock' ? true : v.bool(b.for_sale);
    const salePrice = optQty(b.sale_price, 'preço de venda', { max: 10000 });
    const pack = packOf(b);
    // A entrega diária combinada muda-se nas Encomendas; só se altera aqui se vier no pedido
    const dailyQty = b.daily_qty === undefined ? undefined : optQty(b.daily_qty, 'entrega diária', { max: 100000 });
    const comps = componentsOf(b);

    await assertCanEdit(req, (sql, p2) => db.query(sql, p2), { productId: id, supplierId });
    const unitCost = isManager(req) ? costOf(b) : undefined; // corrigir o custo à mão: só o gerente
    {
      const cur = unitCost !== undefined ? unitCost : (await db.query('SELECT unit_cost FROM products WHERE id = ?', [id]))?.[0]?.unit_cost ?? null;
      await checkPrices((sql, p2) => db.query(sql, p2), { forSale, salePrice, unitCost: cur, comps: trackMode === 'sem_stock' ? comps : null, unit, confirmed: b.confirm_price === true });
    }
    await db.tx(async (q) => {
      const result = await q(
        `UPDATE products SET name = ?, category = ?, unit = ?, supplier_id = ?, for_sale = ?, sale_price = ?, track_mode = ?, pack_size = ?, pack_name = ?${dailyQty === undefined ? '' : ', daily_qty = ?'} WHERE id = ?`,
        [name, category, unit, supplierId, forSale ? 1 : 0, salePrice, trackMode, pack.size, pack.name, ...(dailyQty === undefined ? [] : [dailyQty]), id],
      );
      if (result.affectedRows === 0) throw notFound('Produto não encontrado');
      await saveComponents(q, id, comps);
    });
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

    const after = await db.tx((q) => applyStockMovement(q, { productId: id, type, qty, note, user: req.user }));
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
