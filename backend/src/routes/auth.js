import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';
import { permissionsFor } from '../permissions.js';
import { DEVICE_RE, DEVICE_ROLE, newDeviceToken } from '../lib/deviceSessions.js';
import { keyMatches } from '../lib/apikeys.js';

// Hash falso para igualar o tempo de resposta quando o utilizador não existe
const DUMMY_HASH = bcrypt.hashSync('palavra-passe-falsa', 10);

export default function authRoutes({ db, config, audit, authenticate }) {
  const r = Router();

  const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: config.loginRateLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiadas tentativas de início de sessão. Tente novamente mais tarde.' },
  });

  // Renovar o acesso da checklist do telemóvel: limite próprio (não gasta as tentativas de login)
  const refreshLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: Math.max(30, config.loginRateLimit * 2),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiados pedidos. Tente novamente daqui a um minuto.' },
  });

  const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });
  // Sessão de telemóvel (âmbito "checklist"): sem permissões das páginas; a app só mostra a checklist.
  const session = (u, scope = null) => (scope === 'checklist'
    ? { user: publicUser(u), permissions: ['shopping:read', 'stock:write'], scope }
    : { user: publicUser(u), permissions: permissionsFor(u.role) });

  // Procura uma sessão de telemóvel válida a partir do token de renovação
  async function findDevice(raw) {
    const m = DEVICE_RE.exec(String(raw || ''));
    if (!m) return null;
    const rows = await db.query(
      `SELECT d.id, d.token_hash, d.expires_at, d.revoked_at, (d.expires_at > NOW()) AS valid,
              u.id AS uid, u.username, u.name, u.role, u.active
         FROM device_sessions d JOIN users u ON u.id = d.user_id WHERE d.token_prefix = ?`,
      [m[1]],
    );
    const d = rows[0];
    if (!d || !keyMatches(raw, d.token_hash)) return null;
    return d;
  }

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
    const out = { token, ...session(u) };
    res.json(out);
  }

  // "Usar a checklist neste telemóvel sem login": só o stock, com a sessão normal (palavra-passe) iniciada.
  // Devolve o token do telemóvel uma única vez; na BD fica só o hash. O gerente vê e revoga em Administração.
  r.post('/auth/device-session', authenticate, ah(async (req, res) => {
    if (req.user.scope === 'checklist' || req.user.viaKey) throw new HttpError(403, 'Inicie sessão com a palavra-passe para ativar.');
    if (req.user.role !== DEVICE_ROLE) throw new HttpError(403, 'Só a conta de stock pode usar a checklist sem login.');
    if (!(config.deviceSessionDays > 0)) throw new HttpError(409, 'A checklist sem login está desligada neste servidor (SESSION_DAYS_STOCK=0).');
    const device = typeof req.body?.device === 'string' ? req.body.device.trim().slice(0, 100) : '';
    const { token: deviceToken, prefix, hash } = newDeviceToken();
    const days = Number(config.deviceSessionDays);
    const ins = await db.query(
      `INSERT INTO device_sessions (user_id, token_prefix, token_hash, device, expires_at)
       VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ${days} DAY))`,
      [req.user.id, prefix, hash, device || String(req.headers['user-agent'] || '').slice(0, 100) || null],
    );
    await audit(req, 'sessao_telemovel_criada', 'device_session', ins.insertId, `${days} dias`);
    res.status(201).json({ token: deviceToken, days });
  }));

  // Trocar o token de renovação do telemóvel por um token de acesso (2 h, só checklist), sem palavra-passe
  r.post('/auth/refresh', refreshLimiter, ah(async (req, res) => {
    const d = await findDevice(req.body?.token);
    if (!d || d.revoked_at || !Number(d.valid)) throw new HttpError(401, 'A sessão guardada neste telemóvel já não é válida. Inicie sessão.');
    if (!d.active || d.role !== DEVICE_ROLE) throw new HttpError(401, 'Conta inexistente ou desativada');
    await db.query('UPDATE device_sessions SET last_used_at = NOW() WHERE id = ?', [d.id]);
    const u = { id: d.uid, username: d.username, name: d.name, role: d.role };
    const token = jwt.sign({ sub: u.id, role: u.role, scope: 'checklist', sid: d.id }, config.jwtSecret, { expiresIn: config.jwtExpiresIn, algorithm: 'HS256' });
    res.json({ token, ...session(u, 'checklist') });
  }));

  // Terminar a sessão guardada no telemóvel (basta ter o token)
  r.post('/auth/device-logout', ah(async (req, res) => {
    const d = await findDevice(req.body?.token);
    if (d && !d.revoked_at) {
      await db.query('UPDATE device_sessions SET revoked_at = NOW() WHERE id = ?', [d.id]);
      req.user = { id: d.uid, username: d.username };
      await audit(req, 'sessao_telemovel_terminada', 'device_session', d.id, null);
    }
    res.json({ ok: true });
  }));

  r.get('/auth/me', authenticate, ah(async (req, res) => {
    const rows = await db.query('SELECT id, username, name, role FROM users WHERE id = ?', [req.user.id]);
    res.json(session(rows[0], req.user.scope));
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
    // Mudar a palavra-passe termina as sessões guardadas em telemóveis
    await db.query('UPDATE device_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL', [req.user.id]);
    await audit(req, 'alterar_password', 'user', req.user.id, null);
    res.json({ ok: true });
  }));

  return r;
}
