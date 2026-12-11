import jwt from 'jsonwebtoken';
import { unauthorized } from '../lib/errors.js';

// Valida o token (JWT) e confirma na BD que a conta continua ativa.
// Assim, desativar uma conta tem efeito imediato (não só quando o token expira).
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

      if (payload.purpose) throw unauthorized(); // token provisório (2.º fator) não é uma sessão

      const rows = await db.query(
        'SELECT id, username, name, role, active FROM users WHERE id = ?',
        [payload.sub],
      );
      const u = rows[0];
      if (!u || !u.active) throw unauthorized('Conta inexistente ou desativada');

      req.user = { id: u.id, username: u.username, name: u.name, role: u.role };
      next();
    } catch (err) {
      next(err);
    }
  };
}
