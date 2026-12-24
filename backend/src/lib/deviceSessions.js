// Sessões guardadas num telemóvel (só a conta de stock, só para a checklist de compras).
// Com a sessão normal iniciada, o stock ativa "Usar a checklist neste telemóvel sem login" e o servidor dá
// um token do telemóvel (cgd_<8 hex>_<64 hex>) que vale SESSION_DAYS_STOCK dias. Com ele, o telemóvel pede tokens de acesso de 2 h com âmbito "checklist",
// sem palavra-passe. Só o hash fica na BD; o gerente vê e revoga as sessões em Administração.
import crypto from 'node:crypto';

// Só o hash (SHA-256) do token fica na BD; a comparação é feita em tempo constante
export const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');
export function keyMatches(key, storedHash) {
  const a = Buffer.from(hashKey(key), 'hex');
  const b = Buffer.from(String(storedHash || ''), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const DEVICE_RE = /^cgd_([0-9a-f]{8})_([0-9a-f]{64})$/;
export const DEVICE_ROLE = 'funcionario'; // só o perfil de stock

export function newDeviceToken() {
  const prefix = crypto.randomBytes(4).toString('hex');
  const token = `cgd_${prefix}_${crypto.randomBytes(32).toString('hex')}`;
  return { token, prefix, hash: hashKey(token) };
}

// O que um token de acesso com âmbito "checklist" pode fazer: ver a lista de compras, confirmar compras,
// ver os alertas, confirmar a própria sessão e terminá-la. Mais nada.
const CHECKLIST_ROUTES = [
  ['GET', '/shopping-list'], ['POST', '/shopping-list/purchases'], ['GET', '/alerts'],
  ['GET', '/auth/me'], ['POST', '/auth/logout'],
];
export const checklistAllows = (method, path) => CHECKLIST_ROUTES.some(([m, p]) => m === method && p === path);
