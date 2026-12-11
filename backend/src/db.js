import mysql from 'mysql2/promise';

// Camada de acesso à BD. Todas as queries usam parâmetros (?), nunca concatenação
// de valores do utilizador -> proteção contra SQL injection.

export function createDb(cfg) {
  const pool = mysql.createPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    waitForConnections: true,
    connectionLimit: 10,
    connectTimeout: 5000,
    decimalNumbers: true, // DECIMAL como número (não texto)
    dateStrings: true, // DATE/DATETIME como texto 'AAAA-MM-DD'
    charset: 'utf8mb4',
    // MySQL 8 autentica por omissão com caching_sha2_password, que precisa da chave RSA do servidor.
    // Sem TLS, o mysql2 só a aceita com esta opção. O risco (troca da chave por alguém no caminho) não
    // se aplica aqui: backend e BD falam numa rede Docker "internal", isolada. Ver docs/seguranca-e-redes.md.
    allowPublicKeyRetrieval: cfg.allowPublicKeyRetrieval,
  });

  return {
    async query(sql, params = []) {
      const [rows] = await pool.execute(sql, params);
      return rows;
    },

    // Executa fn(q) numa transação; q(sql, params) corre na mesma ligação.
    async tx(fn) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const q = async (sql, params = []) => {
          const [rows] = await conn.execute(sql, params);
          return rows;
        };
        const result = await fn(q);
        await conn.commit();
        return result;
      } catch (err) {
        try { await conn.rollback(); } catch { /* ligação já perdida */ }
        throw err;
      } finally {
        conn.release();
      }
    },

    async ping() {
      await pool.query('SELECT 1');
    },

    async close() {
      await pool.end();
    },
  };
}
