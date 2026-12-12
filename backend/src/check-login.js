// Diagnóstico de login: confirma se as contas existem e se a palavra-passe configurada no .env confere com a BD.
//   docker compose exec backend node src/check-login.js           (ou ./scripts/verificar-login.sh)
// Nunca mostra hashes. Mostra a palavra-passe esperada só em modo de demonstração (SEED_DEMO=true).
import bcrypt from 'bcryptjs';
import { loadConfig } from './config.js';
import { createDb } from './db.js';

const config = loadConfig();
const db = createDb(config.db);
try {
  const rows = await db.query(
    `SELECT username, role, active, failed_attempts,
            (locked_until IS NOT NULL AND locked_until > NOW()) AS locked, password_hash
       FROM users ORDER BY username`,
  );
  const expected = { gerente: config.passwords.gerente, stock: config.passwords.stock };
  console.log(`SEED_DEMO=${config.seedDemo}  (com true, as palavras-passe do .env são repostas a cada arranque)\n`);
  for (const name of ['gerente', 'stock']) {
    const u = rows.find((r) => r.username === name);
    if (!u) { console.log(`${name}: NÃO EXISTE na base de dados`); continue; }
    const match = await bcrypt.compare(expected[name], u.password_hash);
    const flags = [u.active ? 'ativa' : 'DESATIVADA', Number(u.locked) ? 'BLOQUEADA' : 'não bloqueada', `${u.failed_attempts} falhas`];
    console.log(`${name}: ${flags.join(', ')}; palavra-passe do .env ${match ? 'CONFERE' : 'NÃO CONFERE'}${config.seedDemo ? ` (esperada: ${expected[name]})` : ''}`);
  }
} catch (e) {
  console.log(`Não consegui ler a base de dados: ${e.code || e.message}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
