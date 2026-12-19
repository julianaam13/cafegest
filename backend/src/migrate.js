// Migrações leves e idempotentes: atualizam uma base de dados já existente sem apagar dados.
// (db/schema.sql só corre quando o volume da BD é criado pela primeira vez.)

async function hasColumn(db, table, column) {
  const rows = await db.query(
    'SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [table, column],
  );
  return Number(rows[0]?.n) > 0;
}

const COLUMNS = [
  ['products', 'track_mode', "ALTER TABLE products ADD COLUMN track_mode ENUM('quantidade','nivel') NOT NULL DEFAULT 'quantidade'"],
  ['products', 'stock_level', "ALTER TABLE products ADD COLUMN stock_level ENUM('ok','pouco','acabou') NOT NULL DEFAULT 'ok'"],
  ['products', 'order_qty', 'ALTER TABLE products ADD COLUMN order_qty DECIMAL(10,3) NULL'],
  ['products', 'unit_cost', 'ALTER TABLE products ADD COLUMN unit_cost DECIMAL(10,4) NULL'],
  ['orders', 'unit_price', 'ALTER TABLE orders ADD COLUMN unit_price DECIMAL(10,4) NULL'],
  ['recipes', 'sale_price', 'ALTER TABLE recipes ADD COLUMN sale_price DECIMAL(10,2) NULL'],
  ['recipes', 'weekly_portions', 'ALTER TABLE recipes ADD COLUMN weekly_portions INT UNSIGNED NULL'],
  ['sales', 'qty_received', 'ALTER TABLE sales ADD COLUMN qty_received INT UNSIGNED NULL'],
  ['suppliers', 'kind', "ALTER TABLE suppliers ADD COLUMN kind ENUM('encomenda','compra') NOT NULL DEFAULT 'encomenda'"],
  ['products', 'shelf_days', 'ALTER TABLE products ADD COLUMN shelf_days SMALLINT UNSIGNED NULL'],
  ['products', 'last_delivery', 'ALTER TABLE products ADD COLUMN last_delivery DATE NULL'],
  // Versões das receitas: os ingredientes valem a partir de uma data (a 1.ª versão vale sempre)
  ['recipe_items', 'valid_from', "ALTER TABLE recipe_items ADD COLUMN valid_from DATE NOT NULL DEFAULT '2000-01-01', DROP PRIMARY KEY, ADD PRIMARY KEY (recipe_id, valid_from, product_id)"],
];

const TABLES = [
  `CREATE TABLE IF NOT EXISTS dish_sales (
     recipe_id INT UNSIGNED NOT NULL,
     sale_date DATE NOT NULL,
     qty_sold  INT UNSIGNED NOT NULL,
     PRIMARY KEY (recipe_id, sale_date),
     INDEX idx_dish_sales_date (sale_date),
     CONSTRAINT fk_dish_sales_recipe FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE
   ) ENGINE=InnoDB`,
];

TABLES.push(
  `CREATE TABLE IF NOT EXISTS api_keys (
     id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     name         VARCHAR(60) NOT NULL,
     key_prefix   CHAR(8)     NOT NULL UNIQUE,
     key_hash     CHAR(64)    NOT NULL,
     scope        VARCHAR(20) NOT NULL DEFAULT 'checklist',
     user_id      INT UNSIGNED NOT NULL,
     created_at   TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
     last_used_at DATETIME    NULL,
     revoked_at   DATETIME    NULL,
     CONSTRAINT fk_api_keys_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS purchase_ops (
     op_id      VARCHAR(64)  PRIMARY KEY,
     product_id INT UNSIGNED NOT NULL,
     qty        DECIMAL(10,3) NOT NULL,
     username   VARCHAR(50)  NULL,
     created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
     INDEX idx_purchase_ops_created (created_at)
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS price_log (
     id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     product_id  INT UNSIGNED NOT NULL,
     source      ENUM('encomenda','compra') NOT NULL,
     ref         VARCHAR(64) NOT NULL,
     qty         DECIMAL(10,3) NOT NULL,
     unit_price  DECIMAL(10,4) NOT NULL,
     qty_before  DECIMAL(10,3) NOT NULL DEFAULT 0,
     cost_before DECIMAL(10,4) NULL,
     username    VARCHAR(50) NULL,
     created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     INDEX idx_price_log_product (product_id, id),
     CONSTRAINT fk_price_log_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
   ) ENGINE=InnoDB`,
);

export async function migrate(db, logger) {
  for (const ddl of TABLES) await db.query(ddl);
  for (const [table, column, ddl] of COLUMNS) {
    if (!(await hasColumn(db, table, column))) {
      await db.query(ddl);
      logger.info('migration_column_added', { table, column });
    }
  }

  // Passou a haver só duas contas: gerente e gestor de stock ("stock").
  // A conta partilhada antiga passa a ser o gestor de stock; as contas individuais são removidas.
  const stock = await db.query("SELECT id FROM users WHERE username = 'stock'");
  if (!stock.length) {
    const old = await db.query("SELECT id FROM users WHERE username = 'funcionarios'");
    if (old.length) {
      await db.query("UPDATE users SET username = 'stock', name = 'Gestor de stock' WHERE id = ?", [old[0].id]);
      logger.info('migration_user_renamed', { from: 'funcionarios', to: 'stock' });
    }
  }
  const removed = await db.query("DELETE FROM users WHERE role = 'funcionario' AND username <> 'stock'");
  if (removed?.affectedRows) logger.info('migration_users_removed', { count: removed.affectedRows });
}
