import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';
import { permissionsFor } from '../permissions.js';

// Hash falso para igualar o tempo de resposta quando o utilizador não existe
const DUMMY_HASH = bcrypt.hashSync('palavra-passe-falsa', 10);

export default function authRoutes({ db, config, audit, authenticate }) {
  const r = Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.loginRateLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiadas tentativas de início de sessão. Tente novamente mais tarde.' },
  });

  const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });
  const session = (u) => ({ user: publicUser(u), permissions: permissionsFor(u.role) });

  r.post('/auth/login', loginLimiter, ah(async (req, res) => {
    const username = v.str(req.body?.username, 'utilizador', { max: 50 });
    const password = req.body?.password;
    if (typeof password !== 'string' || password === '' || password.length > 200) {
      throw new HttpError(400, 'Campo obrigatório: palavra-passe');
    }
    req.auditUsername = username;

    const rows = await db.query(
      `SELECT id, username, name, password_hash, role, active,
              (locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked,
              TIMESTAMPDIFF(MINUTE, NOW(), locked_until) + 1 AS lock_minutes
         FROM users WHERE username = ?`,
      [username],
    );
    const u = rows[0];

    if (!u) {
      await bcrypt.compare(password, DUMMY_HASH);
      await audit(req, 'login_falhado', 'user', null, 'utilizador desconhecido');
      throw new HttpError(401, 'Utilizador ou palavra-passe incorretos');
    }

    if (Number(u.is_locked) === 1) {
      await audit(req, 'login_bloqueado', 'user', u.id, 'conta bloqueada');
      throw new HttpError(423, `Conta bloqueada por tentativas falhadas. Tente novamente dentro de ${u.lock_minutes} minuto(s).`);
    }

    const ok = await bcrypt.compare(password, u.password_hash);
    if (!ok) {
      // locked_until é calculado antes de failed_attempts (MySQL avalia as atribuições da esquerda para a direita)
      await db.query(
        `UPDATE users
            SET locked_until = IF(failed_attempts + 1 >= ?, DATE_ADD(NOW(), INTERVAL ${Number(config.lockMinutes)} MINUTE), locked_until),
                failed_attempts = IF(failed_attempts + 1 >= ?, 0, failed_attempts + 1)
          WHERE id = ?`,
        [config.maxFailedLogins, config.maxFailedLogins, u.id],
      );
      await audit(req, 'login_falhado', 'user', u.id, 'palavra-passe incorreta');
      throw new HttpError(401, 'Utilizador ou palavra-passe incorretos');
    }

    if (!u.active) {
      await audit(req, 'login_recusado', 'user', u.id, 'conta desativada');
      throw new HttpError(403, 'Conta desativada. Fale com o gerente.');
    }

    await finishLogin(req, res, u);
  }));

  async function finishLogin(req, res, u) {
    await db.query('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login = NOW() WHERE id = ?', [u.id]);
    const token = jwt.sign({ sub: u.id, role: u.role }, config.jwtSecret, { expiresIn: config.jwtExpiresIn, algorithm: 'HS256' });
    req.user = publicUser(u);
    await audit(req, 'login', 'user', u.id, null);
    res.json({ token, ...session(u) });
  }

  r.get('/auth/me', authenticate, ah(async (req, res) => {
    const rows = await db.query('SELECT id, username, name, role FROM users WHERE id = ?', [req.user.id]);
    res.json(session(rows[0]));
  }));

  r.post('/auth/logout', authenticate, ah(async (req, res) => {
    await audit(req, 'logout', 'user', req.user.id, null);
    res.json({ ok: true });
  }));

  r.post('/auth/change-password', authenticate, ah(async (req, res) => {
    const current = req.body?.current_password;
    const next = v.password(req.body?.new_password, req.user.username);
    const rows = await db.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (typeof current !== 'string' || !(await bcrypt.compare(current, rows[0].password_hash))) {
      await audit(req, 'alterar_password_falhado', 'user', req.user.id, 'palavra-passe atual incorreta');
      throw new HttpError(400, 'A palavra-passe atual está incorreta');
    }
    await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(next, 10), req.user.id]);
    await audit(req, 'alterar_password', 'user', req.user.id, null);
    res.json({ ok: true });
  }));

  return r;
}
