import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound } from '../lib/errors.js';
import { suggestSeasonalOrder } from '../lib/logic.js';

export default function seasonalRoutes({ db, audit, requirePerm }) {
  const r = Router();

  function parse(b) {
    const season = v.str(b.season, 'época', { max: 40 });
    const year = v.integer(b.year, 'ano', { min: 2000, max: 2100 });
    const product_name = v.str(b.product_name, 'produto', { max: 100 });
    const bought = v.integer(b.bought, 'comprado', { min: 0, max: 100000 });
    const sold = v.integer(b.sold, 'vendido', { min: 0, max: 100000 });
    const leftover = v.integer(b.leftover, 'sobras', { min: 0, max: 100000 });
    if (sold + leftover > bought) {
      throw new HttpError(400, `Vendido (${sold}) + sobras (${leftover}) não pode ser maior que o comprado (${bought})`);
    }
    return { season, year, product_name, bought, sold, leftover };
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
    const rows = await db.query('SELECT DISTINCT season FROM seasonal_records ORDER BY season');
    res.json(rows.map((x) => x.season));
  }));

  // Produtos já registados (da época indicada, ou de todas) para escolher numa lista
  r.get('/seasonal/products', requirePerm('seasonal:read'), ah(async (req, res) => {
    const season = req.query.season ? String(req.query.season).slice(0, 40) : null;
    const rows = await db.query(
      `SELECT DISTINCT product_name FROM seasonal_records ${season ? 'WHERE season = ?' : ''} ORDER BY product_name`,
      season ? [season] : [],
    );
    res.json(rows.map((x) => x.product_name));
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
    const maxYear = rows.reduce((m, x) => Math.max(m, Number(x.year)), 0);
    // Ano a preparar: a próxima vez que a época acontece (o Ano Novo de dezembro já é o do ano seguinte)
    const now = new Date();
    const upcoming = now.getFullYear() + (season === 'Ano Novo' && now.getMonth() === 11 ? 1 : 0);
    const targetYear = req.query.target_year ? v.integer(req.query.target_year, 'ano alvo', { min: 2000, max: 2100 }) : Math.max((maxYear || 0) + 1, upcoming);

    const byProduct = new Map();
    for (const x of rows) {
      if (!byProduct.has(x.product_name)) byProduct.set(x.product_name, []);
      byProduct.get(x.product_name).push({ year: Number(x.year), bought: Number(x.bought), sold: Number(x.sold), leftover: Number(x.leftover) });
    }

    const products = [...byProduct.entries()].map(([product_name, history]) => ({
      product_name,
      // só os 3 anos mais recentes (chega para decidir)
      history: [...history].sort((a, b) => b.year - a.year).slice(0, 3).map((h) => ({ ...h, waste_rate: h.bought ? Math.round((h.leftover / h.bought) * 1000) / 10 : 0 })),
      suggestion: suggestSeasonalOrder(history, targetYear),
    }));
    const years = [...new Set(rows.map((x) => Number(x.year)))].sort((a, b) => a - b);

    res.json({ season, target_year: targetYear, years, products });
  }));

  return r;
}
