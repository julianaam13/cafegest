import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { makeAuthenticate } from './middleware/auth.js';
import { makeErrorHandler } from './middleware/errorHandler.js';
import { makeRequirePerm } from './permissions.js';
import { makeAudit } from './lib/audit.js';
import { ah } from './lib/http.js';
import { HttpError } from './lib/errors.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import productRoutes from './routes/products.js';
import supplierRoutes from './routes/suppliers.js';
import recipeRoutes from './routes/recipes.js';
import planRoutes from './routes/plans.js';
import orderRoutes from './routes/orders.js';
import salesRoutes from './routes/sales.js';
import seasonalRoutes from './routes/seasonal.js';
import dishRoutes from './routes/dishes.js';
import deviceSessionRoutes from './routes/deviceSessions.js';
import purchaseRoutes from './routes/purchases.js';

export function createApp({ db, config, logger }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // atrás do nginx: usa o IP real do cliente (X-Forwarded-For)

  app.use(helmet()); // cabeçalhos de segurança
  app.use(express.json({ limit: '100kb' }));

  // Registo de cada pedido (sem corpo, sem tokens, sem palavras-passe)
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      logger.info('request', {
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        ms: Date.now() - start,
        user: req.user?.username,
        ip: req.ip,
      });
    });
    next();
  });

  const audit = makeAudit(db, logger);
  const requirePerm = makeRequirePerm(audit);
  const authenticate = makeAuthenticate({ db, config });
  const ctx = { db, config, logger, audit, authenticate, requirePerm };

  const api = express.Router();
  api.use(rateLimit({
    windowMs: 60 * 1000,
    limit: config.apiRateLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiados pedidos. Aguarde um momento.' },
  }));

  // --- Rotas públicas ---
  // Liveness: o processo está vivo (não depende da BD). Usado pelo healthcheck do Docker.
  api.get('/live', (req, res) => res.json({ status: 'alive' }));
  // Readiness: confirma também a ligação à base de dados.
  api.get('/health', async (req, res) => {
    try {
      await db.ping();
      // ready: a base de dados já foi preparada (migrações e dados iniciais) — o iniciar.bat espera por isto
      res.json({ status: 'ok', db: 'up', ready: config.runtime?.ready !== false });
    } catch (err) {
      logger.error('health_db_down', { code: err.code, error: err.message });
      res.status(503).json({ status: 'degraded', db: 'down' });
    }
  });
  api.use(authRoutes(ctx)); // /auth/login é público; as restantes rotas de /auth autenticam por si

  // --- A partir daqui é obrigatório ter sessão ---
  api.use(authenticate);
  api.use(userRoutes(ctx));
  api.use(deviceSessionRoutes(ctx));
  api.use(purchaseRoutes(ctx));
  api.use(productRoutes(ctx));
  api.use(supplierRoutes(ctx));
  api.use(recipeRoutes(ctx));
  api.use(planRoutes(ctx));
  api.use(orderRoutes(ctx));
  api.use(salesRoutes(ctx));
  api.use(dishRoutes(ctx));
  api.use(seasonalRoutes(ctx));

  api.use(ah(async () => { throw new HttpError(404, 'Rota não encontrada'); }));

  app.use('/api', api);
  app.use(makeErrorHandler(logger));
  return app;
}
