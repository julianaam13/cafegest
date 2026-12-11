import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound } from '../lib/errors.js';

// Receitas/pratos: cada receita tem ingredientes com a quantidade necessária por dose.
export default function recipeRoutes({ db, audit, requirePerm }) {
  const r = Router();

  function parseBody(b) {
    const name = v.str(b.name, 'nome', { max: 100 });
    const instructions = v.str(b.instructions, 'instruções', { max: 5000, optional: true });
    if (!Array.isArray(b.items) || b.items.length === 0) throw new HttpError(400, 'A receita precisa de pelo menos um ingrediente');
    if (b.items.length > 60) throw new HttpError(400, 'Demasiados ingredientes (máximo 60)');
    const seen = new Set();
    const items = b.items.map((it, i) => {
      const productId = v.id(it?.product_id, `ingrediente ${i + 1}: produto`);
      if (seen.has(productId)) throw new HttpError(400, 'Ingrediente repetido na receita');
      seen.add(productId);
      return { product_id: productId, qty: v.quantity(it?.qty, `ingrediente ${i + 1}: quantidade por dose`) };
    });
    return { name, instructions, items };
  }

  async function writeItems(q, recipeId, items) {
    await q('DELETE FROM recipe_items WHERE recipe_id = ?', [recipeId]);
    for (const it of items) {
      await q('INSERT INTO recipe_items (recipe_id, product_id, qty) VALUES (?, ?, ?)', [recipeId, it.product_id, it.qty]);
    }
  }

  r.get('/recipes', requirePerm('recipes:read'), ah(async (req, res) => {
    const rows = await db.query(
      `SELECT r.id, r.name, r.instructions, COUNT(ri.product_id) AS n_items
         FROM recipes r LEFT JOIN recipe_items ri ON ri.recipe_id = r.id
        GROUP BY r.id, r.name, r.instructions ORDER BY r.name`,
    );
    res.json(rows);
  }));

  r.get('/recipes/:id', requirePerm('recipes:read'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rows = await db.query('SELECT id, name, instructions FROM recipes WHERE id = ?', [id]);
    if (!rows.length) throw notFound('Receita não encontrada');
    const items = await db.query(
      `SELECT ri.product_id, ri.qty, p.name, p.unit
         FROM recipe_items ri JOIN products p ON p.id = ri.product_id
        WHERE ri.recipe_id = ? ORDER BY p.name`,
      [id],
    );
    res.json({ ...rows[0], items });
  }));

  r.post('/recipes', requirePerm('recipes:write'), ah(async (req, res) => {
    const rec = parseBody(req.body || {});
    const id = await db.tx(async (q) => {
      const ins = await q('INSERT INTO recipes (name, instructions) VALUES (?, ?)', [rec.name, rec.instructions]);
      await writeItems(q, ins.insertId, rec.items);
      return ins.insertId;
    });
    await audit(req, 'criar_receita', 'recipe', id, rec.name);
    res.status(201).json({ id });
  }));

  r.put('/recipes/:id', requirePerm('recipes:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const rec = parseBody(req.body || {});
    await db.tx(async (q) => {
      const upd = await q('UPDATE recipes SET name = ?, instructions = ? WHERE id = ?', [rec.name, rec.instructions, id]);
      if (upd.affectedRows === 0) {
        const exists = await q('SELECT id FROM recipes WHERE id = ?', [id]);
        if (!exists.length) throw notFound('Receita não encontrada');
      }
      await writeItems(q, id, rec.items);
    });
    await audit(req, 'editar_receita', 'recipe', id, rec.name);
    res.json({ ok: true });
  }));

  r.delete('/recipes/:id', requirePerm('recipes:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const result = await db.query('DELETE FROM recipes WHERE id = ?', [id]);
    if (result.affectedRows === 0) throw notFound('Receita não encontrada');
    await audit(req, 'apagar_receita', 'recipe', id, null);
    res.json({ ok: true });
  }));

  return r;
}
