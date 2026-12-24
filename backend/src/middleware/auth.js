import jwt from 'jsonwebtoken';
import { forbidden, unauthorized } from '../lib/errors.js';
import { checklistAllows } from '../lib/deviceSessions.js';

// Autenticação: Bearer <JWT> (confirma na BD que a conta continua ativa: desativar tem efeito imediato).
// Um JWT com scope "checklist" vem da checklist sem login de um telemóvel e só serve para a checklist.
export function makeAuthenticate({ db, config }) {
  return async function authenticate(req, res, next) {
    try {
      const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
      if (!m) throw unauthorized('Inicie sessão para continuar');

      let payload;
      try {
        payload = jwt.verify(m[1], config.jwtSecret, { algorithms: ['HS256'] });
      } catch {
        throw unauthorized();
      }

      const rows = await db.query(
        'SELECT id, username, name, role, active FROM users WHERE id = ?',
        [payload.sub],
      );
      const u = rows[0];
      if (!u || !u.active) throw unauthorized('Conta inexistente ou desativada');

      req.user = { id: u.id, username: u.username, name: u.name, role: u.role };

      // Token de uma sessão guardada no telemóvel: só a checklist, e deixa de valer logo que a sessão é revogada
      if (payload.scope === 'checklist') {
        const s = await db.query('SELECT id FROM device_sessions WHERE id = ? AND revoked_at IS NULL AND expires_at > NOW()', [payload.sid]);
        if (!s.length) throw unauthorized('A sessão guardada neste telemóvel foi terminada. Inicie sessão.');
        if (!checklistAllows(req.method, req.path)) throw forbidden('Esta sessão só dá acesso à checklist de compras. Entre com a palavra-passe para o resto.');
        req.user.scope = 'checklist';
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
