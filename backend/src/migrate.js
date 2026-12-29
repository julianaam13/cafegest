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
  ['products', 'unit_cost', 'ALTER TABLE products ADD COLUMN unit_cost DECIMAL(10,4) NULL'],
  ['orders', 'unit_price', 'ALTER TABLE orders ADD COLUMN unit_price DECIMAL(10,4) NULL'],
  ['recipes', 'sale_price', 'ALTER TABLE recipes ADD COLUMN sale_price DECIMAL(10,2) NULL'],
  ['recipes', 'weekly_portions', 'ALTER TABLE recipes ADD COLUMN weekly_portions INT UNSIGNED NULL'],
  ['sales', 'qty_received', 'ALTER TABLE sales ADD COLUMN qty_received INT UNSIGNED NULL'],
  ['suppliers', 'kind', "ALTER TABLE suppliers ADD COLUMN kind ENUM('encomenda','compra') NOT NULL DEFAULT 'encomenda'"],
  ['products', 'sale_price', 'ALTER TABLE products ADD COLUMN sale_price DECIMAL(10,2) NULL'],
  ['products', 'pack_size', 'ALTER TABLE products ADD COLUMN pack_size DECIMAL(10,3) NULL'],
  ['products', 'pack_name', 'ALTER TABLE products ADD COLUMN pack_name VARCHAR(20) NULL'],
  ['products', 'daily_qty', 'ALTER TABLE products ADD COLUMN daily_qty DECIMAL(10,3) NULL'],
  ['products', 'daily_price', 'ALTER TABLE products ADD COLUMN daily_price DECIMAL(10,4) NULL'],
  ['daily_receipts', 'unit_price', 'ALTER TABLE daily_receipts ADD COLUMN unit_price DECIMAL(10,4) NULL'],
  ['suppliers', 'delivery_mode', "ALTER TABLE suppliers ADD COLUMN delivery_mode ENUM('semanal','diario') NOT NULL DEFAULT 'semanal'"],
  // Versões das receitas: os ingredientes valem a partir de uma data (a 1.ª versão vale sempre)
  ['recipe_items', 'valid_from', "ALTER TABLE recipe_items ADD COLUMN valid_from DATE NOT NULL DEFAULT '2000-01-01', DROP PRIMARY KEY, ADD PRIMARY KEY (recipe_id, valid_from, product_id)"],
  // Onde aparece no plano: pratos, sopas ou "todos os dias" (acompanhamentos diários)
  ['recipes', 'kind', "ALTER TABLE recipes ADD COLUMN kind ENUM('prato','sopa','diario') NOT NULL DEFAULT 'prato'"],
];

// Ao criar a coluna "kind" numa BD que já existe: marca as sopas e os acompanhamentos conhecidos
const AFTER_COLUMN = {
  // Quem entrega todos os dias (pão, bolos...)
  'suppliers.delivery_mode': ["UPDATE suppliers SET delivery_mode = 'diario' WHERE delivery_days LIKE 'Todos%'"],
  'recipes.kind': [
    "UPDATE recipes SET kind = 'sopa' WHERE name LIKE 'Sopa%' OR name IN ('Canja', 'Caldo-verde', 'Papas de sarrabulho')",
    "UPDATE recipes SET kind = 'diario' WHERE name IN ('Acompanhamentos do dia', 'Arroz branco', 'Batata frita', 'Salada')",
  ],
};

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
  // Pedidos do gerente para a lista de compras (comprar mesmo que haja stock)
  `CREATE TABLE IF NOT EXISTS shopping_requests (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    product_id  INT UNSIGNED NOT NULL,
    qty         DECIMAL(12,3) NULL,
    note        VARCHAR(200) NULL,
    created_by  VARCHAR(50)  NOT NULL,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    done_at     DATETIME     NULL,
    INDEX idx_shopping_requests_open (done_at),
    CONSTRAINT fk_shopping_requests_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS device_sessions (
    id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id       INT UNSIGNED NOT NULL,
    token_prefix  CHAR(8)      NOT NULL UNIQUE,
    token_hash    CHAR(64)     NOT NULL,
    device        VARCHAR(100) NULL,
    created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at  DATETIME     NULL,
    expires_at    DATETIME     NOT NULL,
    revoked_at    DATETIME     NULL,
    CONSTRAINT fk_device_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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
  `CREATE TABLE IF NOT EXISTS product_components (
     product_id   INT UNSIGNED NOT NULL,
     component_id INT UNSIGNED NOT NULL,
     qty          DECIMAL(10,3) NOT NULL,
     PRIMARY KEY (product_id, component_id),
     CONSTRAINT fk_component_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
     CONSTRAINT fk_component_item    FOREIGN KEY (component_id) REFERENCES products(id) ON DELETE RESTRICT
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS plan_consumption (
     plan_date DATE PRIMARY KEY,
     done_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS daily_receipts (
     product_id   INT UNSIGNED NOT NULL,
     receipt_date DATE NOT NULL,
     qty          DECIMAL(10,3) NOT NULL,
     username     VARCHAR(50) NULL,
     created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     PRIMARY KEY (product_id, receipt_date),
     CONSTRAINT fk_daily_receipts_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS seasonal_products (
     id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     season     VARCHAR(40)  NOT NULL,
     product_id INT UNSIGNED NOT NULL,
     UNIQUE KEY uq_seasonal_product (season, product_id),
     CONSTRAINT fk_seasonal_products_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
   ) ENGINE=InnoDB`,
);

// Colunas retiradas: validades ("dura N dias", data de validade), mínimo e quantidade habitual de encomenda
const DROPPED = [
  ['products', 'chk_products_min', 'ALTER TABLE products DROP CHECK chk_products_min'],
  ['products', 'min_qty', 'ALTER TABLE products DROP COLUMN min_qty'],
  ['products', 'expiry_date', 'ALTER TABLE products DROP COLUMN expiry_date'],
  ['products', 'shelf_days', 'ALTER TABLE products DROP COLUMN shelf_days'],
  ['products', 'last_delivery', 'ALTER TABLE products DROP COLUMN last_delivery'],
  ['products', 'order_qty', 'ALTER TABLE products DROP COLUMN order_qty'],
];

async function hasCheck(db, table, name) {
  const rows = await db.query(
    'SELECT COUNT(*) AS n FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?',
    [table, name],
  );
  return Number(rows[0]?.n) > 0;
}

export async function migrate(db, logger) {
  for (const ddl of TABLES) await db.query(ddl);
  for (const [table, column, ddl] of COLUMNS) {
    if (!(await hasColumn(db, table, column))) {
      await db.query(ddl);
      for (const sql of AFTER_COLUMN[`${table}.${column}`] || []) await db.query(sql);
      logger.info('migration_column_added', { table, column });
    }
  }

  // Horário por dia (ex.: "Seg 07:00-09:00; Sáb 08:00-10:00") precisa de mais espaço que os 50 de antes
  const hl = await db.query("SELECT CHARACTER_MAXIMUM_LENGTH AS len FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suppliers' AND COLUMN_NAME = 'delivery_hours'");
  if (Number(hl[0]?.len) > 0 && Number(hl[0].len) < 200) {
    await db.query('ALTER TABLE suppliers MODIFY delivery_hours VARCHAR(200) NULL');
    logger?.info?.('migration', { widened: 'suppliers.delivery_hours' });
  }
  for (const [table, name, ddl] of DROPPED) {
    const exists = name.startsWith('chk_') ? await hasCheck(db, table, name) : await hasColumn(db, table, name);
    if (exists) {
      await db.query(ddl);
      logger.info('migration_dropped', { table, name });
    }
  }

  // As chaves de API foram retiradas (a checklist no telemóvel usa a checklist sem login)
  await db.query('DROP TABLE IF EXISTS api_keys');
  // Unidade "cx" passou a escrever-se "caixa"
  await db.query("UPDATE products SET unit = 'caixa' WHERE unit = 'cx'");
  // Produtos feitos no café e vendidos ao balcão (tosta mista...): sem stock, só vendas
  const tm = await db.query("SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'track_mode'");
  if (tm.length && !String(tm[0].t).includes('sem_stock')) {
    await db.query("ALTER TABLE products MODIFY track_mode ENUM('quantidade','nivel','sem_stock') NOT NULL DEFAULT 'quantidade'");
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
