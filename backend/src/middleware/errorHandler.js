import { HttpError, isDbDown } from '../lib/errors.js';

export function makeErrorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return function errorHandler(err, req, res, next) {
    // Base de dados indisponível -> 503 (a aplicação continua viva e diz o que se passa)
    if (isDbDown(err)) {
      logger.error('db_unavailable', { path: req.originalUrl, code: err.code || err.errors?.[0]?.code, error: err.message });
      res.set('Retry-After', '10');
      return res.status(503).json({ error: 'Base de dados indisponível. Tente novamente dentro de instantes.', code: 'DB_UNAVAILABLE' });
    }

    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
    }

    // JSON mal formado / corpo demasiado grande
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Pedido inválido (JSON mal formado)' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Pedido demasiado grande' });

    // Erros de integridade do MySQL traduzidos para mensagens úteis
    switch (err.code) {
      case 'ER_DUP_ENTRY':
        return res.status(409).json({ error: 'Já existe um registo com esses dados' });
      case 'ER_ROW_IS_REFERENCED_2':
        return res.status(409).json({ error: 'Não é possível apagar: o registo está a ser utilizado noutro local' });
      case 'ER_NO_REFERENCED_ROW_2':
        return res.status(400).json({ error: 'Referência inválida (produto, receita ou fornecedor inexistente)' });
      case 'ER_CHECK_CONSTRAINT_VIOLATED':
        return res.status(400).json({ error: 'Valores inválidos para este registo' });
      default:
    }

    logger.error('unhandled_error', { path: req.originalUrl, error: err.message, stack: err.stack });
    return res.status(500).json({ error: 'Erro interno. Tente novamente.' });
  };
}
