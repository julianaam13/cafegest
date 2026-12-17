import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound } from '../lib/errors.js';
import { newApiKey } from '../lib/apikeys.js';

// Gestão das chaves de API (só o gerente). A chave completa só é devolvida na criação.
export default function apiKeyRoutes({ db, audit, requirePerm }) {
  const r = Router();

  r.get('/api-keys', requirePerm('users:manage'), ah(async (req, res) => {
    const rows = await db.query(
      `SELECT k.id, k.name, k.key_prefix, k.scope, u.username, k.created_at, k.last_used_at, k.revoked_at
         FROM api_keys k JOIN users u ON u.id = k.user_id ORDER BY k.id DESC`,
    );
    res.json(rows.map((k) => ({ ...k, revoked: !!k.revoked_at })));
  }));

  r.post('/api-keys', requirePerm('users:manage'), ah(async (req, res) => {
    const name = v.str(req.body?.name, 'nome da chave', { max: 60 });
    const stock = await db.query("SELECT id FROM users WHERE username = 'stock' AND active = 1");
    if (!stock.length) throw new HttpError(409, 'A conta do gestor de stock não está ativa');
    const { key, prefix, hash } = newApiKey();
    const ins = await db.query(
      "INSERT INTO api_keys (name, key_prefix, key_hash, scope, user_id) VALUES (?, ?, ?, 'checklist', ?)",
      [name, prefix, hash, stock[0].id],
    );
    await audit(req, 'chave_api_criada', 'api_key', ins.insertId, name);
    res.status(201).json({ id: ins.insertId, name, key, prefix });
  }));

  r.delete('/api-keys/:id', requirePerm('users:manage'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const result = await db.query('UPDATE api_keys SET revoked_at = NOW() WHERE id = ? AND revoked_at IS NULL', [id]);
    if (result.affectedRows === 0) throw notFound('Chave não encontrada ou já revogada');
    await audit(req, 'chave_api_revogada', 'api_key', id, null);
    res.json({ ok: true });
  }));

  return r;
}
