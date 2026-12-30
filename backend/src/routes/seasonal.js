import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound } from '../lib/errors.js';
import { suggestSeasonalOrder } from '../lib/logic.js';

export default function seasonalRoutes({ db, audit, requirePerm }) {
  const r = Router();

  function parse(b) {
    const season = v.str(b.season, 'época', { max: 40 });
    // Só anos que já aconteceram (ou o atual): não há registos de anos seguintes
    const thisYear = new Date().getFullYear();
    const year = v.integer(b.year, 'ano', { min: 2000, max: 2100 });
    if (year > thisYear) throw new HttpError(400, `O ano não pode ser depois de ${thisYear}.`);
    const product_name = v.str(b.product_name, 'produto', { max: 100 });
    const bought = v.integer(b.bought, 'comprado', { min: 0, max: 100000 });
    const sold = v.integer(b.sold, 'vendido', { min: 0, max: 100000 });
    if (sold > bought) throw new HttpError(400, `Vendido (${sold}) não pode ser maior que o comprado (${bought})`);
    // As sobras são calculadas: comprado - vendido
    return { season, year, product_name, bought, sold, leftover: bought - sold };
  }

  r.get('/seasonal', requirePerm('seasonal:read'), ah(async (req, res) => {
    const where = [];
    const params = [];
    if (req.query.season) { where.push('season = ?'); params.push(String(req.query.season).slice(0, 40)); }
    const rows = await db.query(
      `SELECT id, season, year, product_name, bought, sold, leftover FROM seasonal_records
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY season, year DESC, product_name`,
      params,
    );
    res.json(rows);
  }));

  r.get('/seasonal/seasons', requirePerm('seasonal:read'), ah(async (req, res) => {
    const rows = await db.query('SELECT season FROM seasonal_records UNION SELECT season FROM seasonal_products ORDER BY season');
    res.json(rows.map((x) => x.season));
  }));

  // Produtos já registados (da época indicada, ou de todas) para escolher numa lista
  r.get('/seasonal/products', requirePerm('seasonal:read'), ah(async (req, res) => {
    const season = req.query.season ? String(req.query.season).slice(0, 40) : null;
    const rows = await db.query(
      `SELECT product_name AS name FROM seasonal_records ${season ? 'WHERE season = ?' : ''}
       UNION SELECT p.name FROM seasonal_products sp JOIN products p ON p.id = sp.product_id ${season ? 'WHERE sp.season = ?' : ''}
       ORDER BY name`,
      season ? [season, season] : [],
    );
    res.json(rows.map((x) => x.name));
  }));

  // Novo produto festivo: fica na época e também no stock (a 0), com o fornecedor, para se poder encomendar
  r.post('/seasonal/products', requirePerm('seasonal:write'), ah(async (req, res) => {
    const season = v.str(req.body?.season, 'época', { max: 40 });
    const name = v.str(req.body?.name, 'nome', { max: 100 });
    const supplierId = v.id(req.body?.supplier_id, 'fornecedor');
    const productId = await db.tx(async (q) => {
      const sup = await q('SELECT kind FROM suppliers WHERE id = ?', [supplierId]);
      if (!sup.length) throw new HttpError(400, 'Fornecedor não encontrado');
      const ex = await q('SELECT id FROM products WHERE name = ?', [name]);
      const id = ex.length ? ex[0].id
        : (await q("INSERT INTO products (name, category, unit, qty, supplier_id, track_mode) VALUES (?, 'Épocas festivas', 'un', 0, ?, 'quantidade')", [name, supplierId])).insertId;
      if (ex.length) await q('UPDATE products SET supplier_id = ? WHERE id = ?', [supplierId, id]);
      await q('INSERT IGNORE INTO seasonal_products (season, product_id) VALUES (?, ?)', [season, id]);
      return id;
    });
    await audit(req, 'criar_produto_sazonal', 'product', productId, `${season}: ${name}`);
    res.status(201).json({ product_id: productId });
  }));

  // Editar um produto festivo: nome e fornecedor (muda também no stock e no histórico)
  r.put('/seasonal/products/:id', requirePerm('seasonal:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const name = v.str(req.body?.name, 'nome', { max: 100 });
    const supplierId = v.id(req.body?.supplier_id, 'fornecedor');
    await db.tx(async (q) => {
      const cur = await q('SELECT name FROM products WHERE id = ?', [id]);
      if (!cur.length) throw notFound('Produto não encontrado');
      const clash = await q('SELECT id FROM products WHERE name = ? AND id <> ?', [name, id]);
      if (clash.length) throw new HttpError(409, `Já existe um produto chamado ${name}`);
      await q('UPDATE products SET name = ?, supplier_id = ? WHERE id = ?', [name, supplierId, id]);
      await q('UPDATE seasonal_records SET product_name = ? WHERE product_name = ?', [name, cur[0].name]);
    });
    await audit(req, 'editar_produto_sazonal', 'product', id, name);
    res.json({ ok: true });
  }));

  r.post('/seasonal', requirePerm('seasonal:write'), ah(async (req, res) => {
    const rec = parse(req.body || {});
    const ins = await db.query(
      'INSERT INTO seasonal_records (season, year, product_name, bought, sold, leftover) VALUES (?, ?, ?, ?, ?, ?)',
      [rec.season, rec.year, rec.product_name, rec.bought, rec.sold, rec.leftover],
    );
    await audit(req, 'criar_registo_sazonal', 'seasonal', ins.insertId, `${rec.season} ${rec.year} ${rec.product_name}`);
    res.status(201).json({ id: ins.insertId });
  }));

  r.put('/seasonal/:id', requirePerm('seasonal:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rec = parse(req.body || {});
    const result = await db.query(
      'UPDATE seasonal_records SET season = ?, year = ?, product_name = ?, bought = ?, sold = ?, leftover = ? WHERE id = ?',
      [rec.season, rec.year, rec.product_name, rec.bought, rec.sold, rec.leftover, id],
    );
    if (result.affectedRows === 0) throw notFound('Registo não encontrado');
    await audit(req, 'editar_registo_sazonal', 'seasonal', id, `${rec.season} ${rec.year} ${rec.product_name}`);
    res.json({ ok: true });
  }));

  r.delete('/seasonal/:id', requirePerm('seasonal:delete'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const result = await db.query('DELETE FROM seasonal_records WHERE id = ?', [id]);
    if (result.affectedRows === 0) throw notFound('Registo não encontrado');
    await audit(req, 'apagar_registo_sazonal', 'seasonal', id, null);
    res.json({ ok: true });
  }));

  // Comparação entre anos + quantidade sugerida para o próximo ano (só o gerente)
  r.get('/seasonal/overview', requirePerm('seasonal:suggest'), ah(async (req, res) => {
    const season = v.str(req.query.season, 'época', { max: 40 });
    const rows = await db.query(
      'SELECT year, product_name, bought, sold, leftover FROM seasonal_records WHERE season = ? ORDER BY product_name, year',
      [season],
    );
    // Ano a preparar: o ano atual, em todas as épocas (o Ano Novo tem o ano do dia 31 de dezembro:
    // "Ano Novo 2026" é a passagem de 2026 para 2027). As sugestões só usam os anos anteriores; um registo
    // do ano atual fica só nos Registos até ao ano seguinte.
    const targetYear = req.query.target_year ? v.integer(req.query.target_year, 'ano alvo', { min: 2000, max: 2100 }) : new Date().getFullYear();

    const byProduct = new Map();
    // Produtos da época (mesmo sem histórico), com o produto do stock e o fornecedor
    const listed = await db.query(
      `SELECT p.id, p.name, p.supplier_id, s.name AS supplier_name FROM seasonal_products sp
         JOIN products p ON p.id = sp.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE sp.season = ? ORDER BY p.name`,
      [season],
    );
    for (const p of listed) byProduct.set(p.name, []);
    for (const x of rows) {
      if (Number(x.year) >= targetYear) continue; // ano atual (ou seguinte): só registo, ainda não conta
      if (!byProduct.has(x.product_name)) byProduct.set(x.product_name, []);
      byProduct.get(x.product_name).push({ year: Number(x.year), bought: Number(x.bought), sold: Number(x.sold), leftover: Number(x.leftover) });
    }
    const stock = await db.query(
      `SELECT p.id, p.name, p.supplier_id, s.name AS supplier_name FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.name IN (${[...byProduct.keys()].map(() => '?').join(', ') || 'NULL'})`,
      [...byProduct.keys()],
    );
    const stockBy = new Map(stock.map((p) => [p.name, p]));
    // Já encomendado para esta época (encomenda com a nota "<época> <ano>"): o cartão fica a cinzento
    const ordered = await db.query(
      "SELECT product_id, item_name, MIN(created_at) AS at FROM orders WHERE note = ? AND status <> 'cancelado' GROUP BY product_id, item_name",
      [`${season} ${targetYear}`],
    );

    const products = [...byProduct.entries()].map(([product_name, history]) => ({
      product_name,
      product_id: stockBy.get(product_name)?.id ?? null,
      supplier_id: stockBy.get(product_name)?.supplier_id ?? null,
      supplier_name: stockBy.get(product_name)?.supplier_name ?? null,
      ordered_at: ordered.find((o) => o.product_id === stockBy.get(product_name)?.id || o.item_name === product_name)?.at ?? null,
      // só os 3 anos mais recentes (chega para decidir)
      history: [...history].sort((a, b) => b.year - a.year).slice(0, 3).map((h) => ({ ...h, waste_rate: h.bought ? Math.round((h.leftover / h.bought) * 1000) / 10 : 0 })),
      suggestion: suggestSeasonalOrder(history, targetYear),
    }));
    const years = [...new Set(rows.map((x) => Number(x.year)))].sort((a, b) => a - b);

    res.json({ season, target_year: targetYear, years, products });
  }));

  return r;
}
