import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { notFound } from '../lib/errors.js';

export default function supplierRoutes({ db, audit, requirePerm }) {
  const r = Router();

  const parse = (b) => ({
    name: v.str(b.name, 'nome', { max: 100 }),
    phone: v.str(b.phone, 'telefone', { max: 30, optional: true }),
    email: v.str(b.email, 'email', { max: 120, optional: true }),
    delivery_days: v.str(b.delivery_days, 'dias de entrega', { max: 100, optional: true }),
    delivery_hours: v.str(b.delivery_hours, 'horário de entrega', { max: 200, optional: true }),
    notes: v.str(b.notes, 'notas', { max: 255, optional: true }),
    kind: v.oneOf(b.kind ?? 'encomenda', ['encomenda', 'compra'], 'tipo'),
    delivery_mode: v.oneOf(b.delivery_mode ?? 'semanal', ['semanal', 'diario'], 'entrega'),
  });

  r.get('/suppliers', requirePerm('suppliers:read'), ah(async (req, res) => {
    const rows = await db.query(
      `SELECT s.id, s.name, s.phone, s.email, s.delivery_days, s.delivery_hours, s.notes, s.kind, s.delivery_mode,
              (SELECT COUNT(*) FROM products p WHERE p.supplier_id = s.id) AS n_products
         FROM suppliers s ORDER BY s.name`,
    );
    res.json(rows);
  }));

  r.post('/suppliers', requirePerm('suppliers:write'), ah(async (req, res) => {
    const s = parse(req.body || {});
    const ins = await db.query(
      'INSERT INTO suppliers (name, phone, email, delivery_days, delivery_hours, notes, kind, delivery_mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [s.name, s.phone, s.email, s.delivery_days, s.delivery_hours, s.notes, s.kind, s.delivery_mode],
    );
    await audit(req, 'criar_fornecedor', 'supplier', ins.insertId, s.name);
    res.status(201).json({ id: ins.insertId });
  }));

  r.put('/suppliers/:id', requirePerm('suppliers:write'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const s = parse(req.body || {});
    const result = await db.query(
      'UPDATE suppliers SET name = ?, phone = ?, email = ?, delivery_days = ?, delivery_hours = ?, notes = ?, kind = ?, delivery_mode = ? WHERE id = ?',
      [s.name, s.phone, s.email, s.delivery_days, s.delivery_hours, s.notes, s.kind, s.delivery_mode, id],
    );
    if (result.affectedRows === 0) throw notFound('Fornecedor não encontrado');
    await audit(req, 'editar_fornecedor', 'supplier', id, s.name);
    res.json({ ok: true });
  }));

  r.delete('/suppliers/:id', requirePerm('suppliers:delete'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const result = await db.query('DELETE FROM suppliers WHERE id = ?', [id]);
    if (result.affectedRows === 0) throw notFound('Fornecedor não encontrado');
    await audit(req, 'apagar_fornecedor', 'supplier', id, null);
    res.json({ ok: true });
  }));

  return r;
}
