import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createDb } from './db.js';
import { createApp } from './app.js';
import { seedAll } from './seed.js';
import { migrate } from './migrate.js';
import { runPlanConsumption } from './lib/planConsumption.js';

const config = loadConfig();
const logger = createLogger({ dir: config.logDir });
const db = createDb(config.db);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const w of config.warnings) logger.warn('config_warning', { warning: w });
logger.info('starting', { port: config.port, seedDemo: config.seedDemo });

// 1) Aceitar ligações já, mesmo sem base de dados: /api/live responde 200 (healthcheck do Docker)
//    e os restantes pedidos dão 503 com aviso claro até a BD estar disponível.
const app = createApp({ db, config, logger });
const server = app.listen(config.port, () => logger.info('listening', { port: config.port }));

// 2) Sinais tratados logo. Num contentor o Node é o processo 1 e, sem handler, ignora o SIGTERM:
//    o Docker espera 10 s e mata-o (código de saída 137).
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info('shutdown', { signal });
  server.close(async () => {
    try { await db.close(); } catch { /* ignora */ }
    process.exit(0);
  });
  server.closeIdleConnections?.();
  setTimeout(() => { server.closeAllConnections?.(); process.exit(0); }, 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// 3) Em segundo plano: esperar pela base de dados (sem limite) e preparar os dados iniciais.
const HINTS = {
  ER_ACCESS_DENIED_ERROR:
    'O MySQL recusou o utilizador/palavra-passe. Se já existia um volume de dados de uma execução anterior com outras palavras-passe, ' +
    'reponha as antigas no .env ou apague o volume com "docker compose down -v" (apaga os dados).',
  PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED:
    'O MySQL 8 usa caching_sha2_password e a ligação sem TLS precisa de DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true (é o valor por omissão).',
  ER_BAD_DB_ERROR: 'A base de dados não existe: confirme DB_NAME no .env.',
  ENOTFOUND: 'Não foi possível encontrar o servidor da base de dados (DB_HOST).',
  ECONNREFUSED: 'O MySQL ainda não aceita ligações (a arrancar?) ou está parado.',
};

(async () => {
  for (let attempt = 1; !stopping; attempt++) {
    try {
      await db.ping();
      break;
    } catch (err) {
      const code = err.code || err.errors?.[0]?.code;
      if (attempt === 1 || attempt % 5 === 0) {
        logger.warn('db_wait', { attempt, code, error: err.message, hint: HINTS[code] });
      }
      await sleep(3000);
    }
  }
  if (stopping) return;
  logger.info('db_connected', {});
  try {
    await migrate(db, logger);
    await seedAll(db, config, logger);
  } catch (err) {
    logger.error('seed_failed', { error: err.message, code: err.code, hint: 'O esquema (db/schema.sql) só é carregado quando o volume da BD é criado; as migrações (src/migrate.js) atualizam bases antigas.' });
  }
  // Às 9h sai do stock o que o plano do dia usa (verifica a cada 5 minutos; ao ligar, faz o que faltar)
  const consume = () => runPlanConsumption(db, config, logger).catch((err) => logger.error('plan_consumption_failed', { error: err.message }));
  await consume();
  setInterval(consume, 5 * 60 * 1000).unref();
  // Pronto: aviso legível no terminal (docker compose logs / docker compose up) com o endereço para abrir
  config.runtime.ready = true;
  logger.info('ready', { url: config.appUrl });
  console.log(`\n  CafeGest pronto: abra ${config.appUrl}\n`);
})();
