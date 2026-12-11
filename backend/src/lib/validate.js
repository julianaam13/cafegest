import { HttpError } from './errors.js';

// Validação de entradas. Qualquer valor inválido gera um erro 400 com mensagem
// em português, que a interface mostra ao utilizador.

const bad = (msg) => new HttpError(400, msg);

export function str(v, field, { min = 1, max = 100, optional = false } = {}) {
  const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  if (empty) {
    if (optional) return null;
    throw bad(`Campo obrigatório: ${field}`);
  }
  if (typeof v !== 'string') throw bad(`Campo inválido: ${field}`);
  const s = v.trim();
  if (s.length < min || s.length > max) throw bad(`"${field}" deve ter entre ${min} e ${max} caracteres`);
  return s;
}

// Quantidade decimal (até 3 casas). Rejeita texto, negativos, zero (por omissão) e valores absurdos.
export function quantity(v, field = 'quantidade', { allowZero = false, max = 100000 } = {}) {
  let n;
  if (typeof v === 'number') {
    n = v;
  } else if (typeof v === 'string' && /^\s*\d+([.,]\d{1,3})?\s*$/.test(v)) {
    n = Number(v.trim().replace(',', '.'));
  } else {
    throw bad(`Quantidade inválida em "${field}": introduza um número positivo`);
  }
  if (!Number.isFinite(n)) throw bad(`Quantidade inválida em "${field}"`);
  if (n < 0) throw bad(`"${field}" não pode ser negativa`);
  if (n === 0 && !allowZero) throw bad(`"${field}" tem de ser maior que zero`);
  if (n > max) throw bad(`"${field}" é demasiado grande (máximo ${max})`);
  if (Math.abs(n * 1000 - Math.round(n * 1000)) > 1e-6) throw bad(`"${field}" admite no máximo 3 casas decimais`);
  return Math.round(n * 1000) / 1000;
}

export function integer(v, field, { min = 0, max = 1_000_000 } = {}) {
  let n = v;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) n = Number(v.trim());
  if (!Number.isInteger(n)) throw bad(`"${field}" tem de ser um número inteiro`);
  if (n < min || n > max) throw bad(`"${field}" tem de estar entre ${min} e ${max}`);
  return n;
}

export const id = (v, field = 'id') => integer(v, field, { min: 1, max: 2_147_483_647 });

export function optionalId(v, field) {
  return v === undefined || v === null || v === '' ? null : id(v, field);
}

export function date(v, field = 'data', { optional = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    throw bad(`Campo obrigatório: ${field}`);
  }
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`"${field}" tem de ter o formato AAAA-MM-DD`);
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) throw bad(`"${field}" não é uma data válida`);
  return v;
}

export function oneOf(v, list, field) {
  if (!list.includes(v)) throw bad(`"${field}" inválido (valores aceites: ${list.join(', ')})`);
  return v;
}

export function bool(v, def = false) {
  if (v === undefined || v === null || v === '') return def;
  return v === true || v === 1 || v === '1' || v === 'true';
}

export function password(v, username = '') {
  if (typeof v !== 'string') throw bad('Palavra-passe inválida');
  if (v.length < 8) throw bad('A palavra-passe deve ter pelo menos 8 caracteres');
  if (Buffer.byteLength(v) > 72) throw bad('A palavra-passe é demasiado longa (máximo 72 bytes)');
  if (username && v.toLowerCase() === String(username).toLowerCase()) throw bad('A palavra-passe não pode ser igual ao nome de utilizador');
  return v;
}
