export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (msg, d) => new HttpError(400, msg, d);
export const unauthorized = (msg = 'Sessão inválida ou expirada') => new HttpError(401, msg);
export const forbidden = (msg = 'Não tem permissão para esta ação') => new HttpError(403, msg);
export const notFound = (msg = 'Não encontrado') => new HttpError(404, msg);
export const conflict = (msg) => new HttpError(409, msg);

// Erros do driver MySQL que significam "base de dados indisponível"
const DB_DOWN_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH',
  'PROTOCOL_CONNECTION_LOST', 'POOL_CLOSED', 'ER_CON_COUNT_ERROR', 'ER_SERVER_SHUTDOWN',
  'ER_ACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR',
]);

export function isDbDown(err) {
  if (!err) return false;
  if (DB_DOWN_CODES.has(err.code)) return true;
  if (err.fatal === true) return true;
  // AggregateError (ex.: ECONNREFUSED em IPv4 e IPv6)
  if (Array.isArray(err.errors) && err.errors.some((e) => DB_DOWN_CODES.has(e?.code))) return true;
  return false;
}
