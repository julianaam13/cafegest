import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { notFound } from '../lib/errors.js';

// Sessões guardadas em telemóveis (só o gerente vê e revoga). Nunca devolve o token, só os dados da sessão.
export default function deviceSessionRoutes({ db, audit, requirePerm }) {
  const r = Router();

  r.get('/device-sessions', requirePerm('users:manage'), ah(async (req, res) => {
    const rows = await db.query(
      `SELECT d.id, u.username, d.device, d.created_at, d.last_used_at, d.expires_at, d.revoked_at,
              (d.revoked_at IS NULL AND d.expires_at > NOW()) AS active
         FROM device_sessions d JOIN users u ON u.id = d.user_id
        ORDER BY active DESC, d.id DESC LIMIT 100`,
    );
    res.json(rows.map((d) => ({ ...d, active: !!Number(d.active) })));
  }));

  r.delete('/device-sessions/:id', requirePerm('users:manage'), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const result = await db.query('UPDATE device_sessions SET revoked_at = NOW() WHERE id = ? AND revoked_at IS NULL', [id]);
    if (result.affectedRows === 0) throw notFound('Sessão não encontrada ou já terminada');
    await audit(req, 'sessao_telemovel_revogada', 'device_session', id, null);
    res.json({ ok: true });
  }));

  return r;
}
