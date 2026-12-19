import jwt from 'jsonwebtoken';
import { forbidden, unauthorized } from '../lib/errors.js';
import { KEY_RE, keyMatches, scopeAllows } from '../lib/apikeys.js';

// Dois modos de autenticação:
//  - Bearer <JWT>: sessão do navegador (confirma na BD que a conta continua ativa).
//  - X-API-Key: clientes não-navegador (integrações). A chave age como a conta do gestor de stock, mas só
//    nas rotas permitidas pelo seu âmbito, e pode ser revogada a qualquer momento.
// Em ambos, desativar a conta tem efeito imediato.
export function makeAuthenticate({ db, config }) {
  async function byApiKey(req, rawKey) {
    const m = KEY_RE.exec(String(rawKey));
    if (!m) throw unauthorized('Chave de API inválida');
    const rows = await db.query(
      `SELECT k.id, k.name, k.key_hash, k.scope, k.revoked_at, u.id AS uid, u.username, u.name AS uname, u.role, u.active
         FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_prefix = ?`,
      [m[1]],
    );
    const k = rows[0];
    if (!k || !keyMatches(rawKey, k.key_hash) || k.revoked_at) throw unauthorized('Chave de API inválida ou revogada');
    if (!k.active) throw unauthorized('Conta inexistente ou desativada');
    if (!scopeAllows(k.scope, req.method, req.path)) throw forbidden('Esta chave de API não tem permissão para esta ação');
    await db.query('UPDATE api_keys SET last_used_at = NOW() WHERE id = ?', [k.id]).catch(() => {});
    req.user = { id: k.uid, username: k.username, name: k.uname, role: k.role, viaKey: k.name };
  }

  return async function authenticate(req, res, next) {
    try {
      const apiKey = req.headers['x-api-key'];
      if (apiKey && !req.headers.authorization) {
        await byApiKey(req, apiKey);
        return next();
      }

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
      next();
    } catch (err) {
      next(err);
    }
  };
}
