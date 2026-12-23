import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError, notFound } from '../lib/errors.js';

// Só existem duas contas: o gerente e o gestor de stock. O gerente pode repor palavras-passe,
// desbloquear e desativar contas, e consultar o registo de auditoria.
export default function userRoutes({ db, audit, requirePerm }) {
  const r = Router();

  r.get('/users', requirePerm('users:manage'), ah(async (req, res) => {
    const rows = await db.query(
      `SELECT id, username, name, role, active, last_login, created_at,
              (locked_until IS NOT NULL AND locked_until > NOW()) AS locked
         FROM users ORDER BY role, username`,
    );
    res.json(rows.map((u) => ({ ...u, active: Number(u.active) === 1, locked: Number(u.locked) === 1 })));
  }));

  // Ativar/desativar, repor palavra-passe, desbloquear
  r.patch('/users/:id', requirePerm('users:manage'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const b = req.body || {};
    const rows = await db.query('SELECT id, username FROM users WHERE id = ?', [id]);
    if (!rows.length) throw notFound('Utilizador não encontrado');
    const target = rows[0];

    if (b.active !== undefined) {
      const active = v.bool(b.active);
      if (!active && id === req.user.id) throw new HttpError(400, 'Não pode desativar a sua própria conta');
      await db.query('UPDATE users SET active = ? WHERE id = ?', [active ? 1 : 0, id]);
      await audit(req, active ? 'ativar_utilizador' : 'desativar_utilizador', 'user', id, target.username);
    }
    if (b.password !== undefined) {
      const password = v.password(b.password, target.username);
      await db.query('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?', [await bcrypt.hash(password, 10), id]);
      // Repor a palavra-passe termina as sessões guardadas nos telemóveis dessa conta
      await db.query('UPDATE device_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL', [id]);
      await audit(req, 'repor_password', 'user', id, target.username);
    }
    if (b.unlock === true) {
      await db.query('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [id]);
      await audit(req, 'desbloquear_utilizador', 'user', id, target.username);
    }
    res.json({ ok: true });
  }));

  r.get('/audit', requirePerm('audit:read'), ah(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const where = [];
    const params = [];
    if (req.query.user) { where.push('username = ?'); params.push(String(req.query.user).slice(0, 50)); }
    if (req.query.action) { where.push('action = ?'); params.push(String(req.query.action).slice(0, 50)); }
    const rows = await db.query(
      `SELECT id, username, action, entity, entity_id, detail, created_at
         FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY id DESC LIMIT ${limit}`,
      params,
    );
    res.json(rows);
  }));

  return r;
}
