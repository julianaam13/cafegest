import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { createApp } from '../src/app.js';

export const SECRET = 'x'.repeat(48);
export const PASSWORD = 'Correta-123';
export const HASH = bcrypt.hashSync(PASSWORD, 4);

// BD simulada: handler(sql, params) devolve as linhas (ou lança um erro).
export function fakeDb(handler) {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
    return handler(sql, params);
  };
  return {
    calls,
    query,
    tx: async (fn) => fn(query),
    ping: async () => handler('SELECT 1', []),
    close: async () => {},
  };
}

export const USERS = {
  1: { id: 1, username: 'gerente', name: 'Gerente', role: 'gerente', active: 1 },
  2: { id: 2, username: 'stock', name: 'Gestor de stock', role: 'funcionario', active: 1 },
};

export const tokenFor = (id) => jwt.sign({ sub: id }, SECRET, { expiresIn: '1h', algorithm: 'HS256' });

export async function startApp({ handler }) {
  const db = fakeDb((sql, params) => {
    if (/FROM users WHERE id = \?/.test(sql)) return [USERS[params[0]]].filter(Boolean);
    return handler(sql, params);
  });
  const config = loadConfig({
    JWT_SECRET: SECRET,
    LOGIN_RATE_LIMIT: '1000',
    API_RATE_LIMIT: '100000',
  });
  const app = createApp({ db, config, logger: createLogger({ silent: true }) });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function call(method, path, { token, body, raw, apiKey } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined || raw ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(apiKey ? { 'X-API-Key': apiKey } : {}) },
      body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data, headers: res.headers };
  }

  return { db, call, close: () => new Promise((r) => server.close(r)) };
}

export const auditActions = (db) =>
  db.calls.filter((c) => c.sql.startsWith('INSERT INTO audit_log')).map((c) => c.params[2]);
