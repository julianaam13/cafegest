// Pequenos utilitários HTTP

// Encaminha erros de handlers async para o middleware de erros
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Data de hoje (AAAA-MM-DD) no fuso horário do café
export function todayStr(tz = process.env.TZ || 'Europe/Lisbon') {
  return new Date().toLocaleDateString('sv-SE', { timeZone: tz });
}
