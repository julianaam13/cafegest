// Configuração lida das variáveis de ambiente.

const num = (v, d) => {
  if (v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

export const DEFAULT_JWT_SECRET = 'segredo-de-desenvolvimento-nao-usar-em-producao';

export function loadConfig(env = process.env) {
  const config = {
    port: num(env.PORT, 3000),
    timezone: env.TZ || 'Europe/Lisbon',
    db: {
      host: env.DB_HOST || 'localhost',
      port: num(env.DB_PORT, 3306),
      user: env.DB_USER || 'cafegest',
      password: env.DB_PASSWORD || '',
      database: env.DB_NAME || 'cafegest',
      // true por omissão (ligação backend-BD numa rede interna). Pôr "false" se usar TLS na ligação à BD.
      allowPublicKeyRetrieval: (env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL || 'true').toLowerCase() !== 'false',
    },
    jwtSecret: env.JWT_SECRET || DEFAULT_JWT_SECRET,
    jwtExpiresIn: env.JWT_EXPIRES_IN || '2h',
    // Dias que vale a checklist sem login num telemóvel (só stock, só checklist). 0 = desligado.
    deviceSessionDays: Math.max(0, Math.min(365, Number(env.SESSION_DAYS_STOCK ?? 30) || 0)),
    seedDemo: (env.SEED_DEMO || 'false').toLowerCase() === 'true',
    passwords: {
      gerente: env.GERENTE_PASSWORD || 'gerente123',
      stock: env.STOCK_PASSWORD || env.FUNCIONARIO_PASSWORD || 'stock123',
    },
    logDir: env.LOG_DIR || './logs',
    maxFailedLogins: num(env.MAX_FAILED_LOGINS, 5),
    lockMinutes: num(env.LOCK_MINUTES, 1), // bloqueio curto: o suficiente para travar tentativas em massa
    loginRateLimit: num(env.LOGIN_RATE_LIMIT, 15), // pedidos de login por IP / minuto
    apiRateLimit: num(env.API_RATE_LIMIT, 600), // pedidos por IP / minuto
    // Endereço para abrir a app (só para o aviso "Pronto" no terminal)
    appUrl: env.APP_URL || 'http://localhost:8080',
    runtime: { ready: false },
  };

  config.warnings = [];
  if (config.jwtSecret === DEFAULT_JWT_SECRET || config.jwtSecret.length < 32 || /demo|mude-me/i.test(config.jwtSecret)) {
    config.warnings.push('JWT_SECRET é fraco ou de demonstração: gere um valor aleatório (ex.: openssl rand -hex 32).');
  }
  if (config.passwords.gerente === 'gerente123' || config.passwords.stock === 'stock123') {
    config.warnings.push('Palavras-passe de demonstração (gerente123/stock123) em uso: servem só para testes. Defina GERENTE_PASSWORD e STOCK_PASSWORD no .env.');
  }
  if (config.seedDemo) {
    config.warnings.push('SEED_DEMO=true: contas e dados de demonstração ativos. Não use assim em produção.');
  }
  return config;
}
