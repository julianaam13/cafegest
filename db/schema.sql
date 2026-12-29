-- CafeGest - esquema da base de dados (MySQL 8)
-- Executado automaticamente no primeiro arranque do contentor MySQL.
-- A base de dados (MYSQL_DATABASE) já é criada e selecionada pelo contentor.

SET NAMES utf8mb4;

CREATE TABLE users (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username        VARCHAR(50)  NOT NULL UNIQUE,
  name            VARCHAR(100) NOT NULL,
  password_hash   VARCHAR(100) NOT NULL,            -- bcrypt, nunca texto simples
  role            ENUM('gerente','funcionario') NOT NULL,   -- 'funcionario' = gestor de stock (só há 2 contas)
  active          TINYINT(1)   NOT NULL DEFAULT 1,
  failed_attempts INT          NOT NULL DEFAULT 0,
  locked_until    DATETIME     NULL,
  last_login      DATETIME     NULL,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE suppliers (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name           VARCHAR(100) NOT NULL UNIQUE,
  phone          VARCHAR(30)  NULL,
  email          VARCHAR(120) NULL,
  delivery_days  VARCHAR(100) NULL,   -- ex.: "Seg, Qua, Sex"
  delivery_hours VARCHAR(200) NULL,   -- ex.: "07:00-09:00" ou por dia: "Seg 07:00-09:00; Sáb 08:00-10:00"
  notes          VARCHAR(255) NULL,
  kind           ENUM('encomenda','compra') NOT NULL DEFAULT 'encomenda',  -- encomenda: o gerente encomenda; compra: vai-se comprar à loja (checklist)
  delivery_mode  ENUM('semanal','diario') NOT NULL DEFAULT 'semanal'      -- semanal: encomenda-se à sexta e chega à segunda; diario: entrega todos os dias
) ENGINE=InnoDB;

CREATE TABLE products (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(100) NOT NULL UNIQUE,
  category    VARCHAR(50)  NOT NULL DEFAULT 'Geral',
  unit        VARCHAR(20)  NOT NULL,
  qty         DECIMAL(10,3) NOT NULL DEFAULT 0,
  for_sale    TINYINT(1)   NOT NULL DEFAULT 0,   -- 1 = vendido ao balcão (aparece nas Vendas)
  sale_price  DECIMAL(10,2) NULL,                -- preço de venda ao balcão (EUR)
  track_mode  ENUM('quantidade','nivel','sem_stock') NOT NULL DEFAULT 'quantidade', -- 'nivel' = sal...: há / pouco / acabou; 'sem_stock' = feito no café (tosta mista...): só nas Vendas, gasta os ingredientes
  stock_level ENUM('ok','pouco','acabou') NOT NULL DEFAULT 'ok',        -- só usado quando track_mode = 'nivel'
  unit_cost   DECIMAL(10,4) NULL,                -- custo médio por unidade (EUR), atualizado ao receber encomendas com preço
  pack_size   DECIMAL(10,3) NULL,                -- embalagem do fornecedor (ex.: 24 garrafas numa grade); o stock conta unidades
  pack_name   VARCHAR(20)  NULL,                 -- nome da embalagem (grade, pack, caixa)
  daily_qty   DECIMAL(10,3) NULL,                -- entrega diária combinada (pão, bolos...): aparece todos os dias em "A chegar"
  daily_price DECIMAL(10,4) NULL,                -- preço por unidade combinado nessa entrega diária
  supplier_id INT UNSIGNED NULL,
  created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_products_qty CHECK (qty >= 0),
  CONSTRAINT fk_products_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE stock_movements (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  type       ENUM('entrada','saida','perda','ajuste') NOT NULL,
  qty        DECIMAL(10,3) NOT NULL,
  qty_after  DECIMAL(10,3) NOT NULL,
  note       VARCHAR(255) NULL,
  user_id    INT UNSIGNED NULL,
  username   VARCHAR(50)  NULL,                 -- guardado também em texto: mantém-se se a conta for apagada
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_mov_product (product_id, id),
  CONSTRAINT fk_mov_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE recipes (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name         VARCHAR(100) NOT NULL UNIQUE,
  instructions TEXT NULL,
  sale_price   DECIMAL(10,2) NULL,                -- preço de venda de uma dose (EUR)
  weekly_portions INT UNSIGNED NULL,              -- estimativa de pratos por semana (até haver vendas registadas)
  kind         ENUM('prato','sopa','diario') NOT NULL DEFAULT 'prato' -- onde aparece no plano: pratos, sopas ou todos os dias
) ENGINE=InnoDB;

-- qty = quantidade do produto necessária por DOSE
-- valid_from = a partir de quando vale esta versão dos ingredientes (a 1.ª versão começa em 2000-01-01,
-- por isso vale sempre); os dias que já passaram usam a versão que estava em vigor nesse dia.
CREATE TABLE recipe_items (
  recipe_id  INT UNSIGNED NOT NULL,
  valid_from DATE NOT NULL DEFAULT '2000-01-01',
  product_id INT UNSIGNED NOT NULL,
  qty        DECIMAL(10,3) NOT NULL,
  PRIMARY KEY (recipe_id, valid_from, product_id),
  CONSTRAINT chk_item_qty CHECK (qty > 0),
  CONSTRAINT fk_item_recipe  FOREIGN KEY (recipe_id)  REFERENCES recipes(id)  ON DELETE CASCADE,
  CONSTRAINT fk_item_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE meal_plans (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  week_start DATE NOT NULL UNIQUE            -- segunda-feira da semana
) ENGINE=InnoDB;

CREATE TABLE meal_plan_entries (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  plan_id     INT UNSIGNED NOT NULL,
  day_of_week TINYINT UNSIGNED NOT NULL,     -- 1 = segunda ... 7 = domingo
  recipe_id   INT UNSIGNED NOT NULL,
  portions    INT UNSIGNED NOT NULL,
  CONSTRAINT chk_entry_day CHECK (day_of_week BETWEEN 1 AND 7),
  CONSTRAINT chk_entry_portions CHECK (portions > 0),
  CONSTRAINT fk_entry_plan   FOREIGN KEY (plan_id)   REFERENCES meal_plans(id) ON DELETE CASCADE,
  CONSTRAINT fk_entry_recipe FOREIGN KEY (recipe_id) REFERENCES recipes(id)    ON DELETE CASCADE
) ENGINE=InnoDB;

-- Encomendas decididas pelo gerente e executadas pelo responsável pelas compras
CREATE TABLE orders (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  item_name        VARCHAR(120) NOT NULL,
  product_id       INT UNSIGNED NULL,
  qty              DECIMAL(10,3) NOT NULL,
  unit             VARCHAR(20)  NULL,
  supplier_id      INT UNSIGNED NULL,
  status           ENUM('pendente','encomendado','recebido','cancelado') NOT NULL DEFAULT 'pendente',
  note             VARCHAR(255) NULL,
  unit_price       DECIMAL(10,4) NULL,               -- preço pago por unidade (EUR), indicado ao receber
  created_by_name  VARCHAR(50)  NULL,
  created_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_orders_status (status),
  CONSTRAINT chk_orders_qty CHECK (qty > 0),
  CONSTRAINT fk_orders_product  FOREIGN KEY (product_id)  REFERENCES products(id)  ON DELETE SET NULL,
  CONSTRAINT fk_orders_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Vendas diárias ao balcão: vendidos e dispensados (deitados fora) por produto. Ambos saem do stock.
CREATE TABLE sales (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id  INT UNSIGNED NOT NULL,
  sale_date   DATE NOT NULL,
  qty_sold    INT UNSIGNED NOT NULL,
  qty_leftover INT UNSIGNED NOT NULL DEFAULT 0, -- dispensados
  qty_received INT UNSIGNED NULL,            -- histórico antigo (o recebido passou a vir das entradas no stock)
  UNIQUE KEY uq_sales_product_day (product_id, sale_date),
  INDEX idx_sales_date (sale_date),
  CONSTRAINT fk_sales_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Pratos vendidos por dia (para o lucro por prato e para saber quantos pratos se fazem por semana)
CREATE TABLE dish_sales (
  recipe_id  INT UNSIGNED NOT NULL,
  sale_date  DATE NOT NULL,
  qty_sold   INT UNSIGNED NOT NULL,
  PRIMARY KEY (recipe_id, sale_date),
  INDEX idx_dish_sales_date (sale_date),
  CONSTRAINT fk_dish_sales_recipe FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Checklist sem login no telemóvel: só a conta de stock e só para a checklist.
-- Guarda só o hash do token de renovação; o gerente vê e revoga em Administração.
CREATE TABLE device_sessions (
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
) ENGINE=InnoDB;

-- Compras confirmadas na checklist. O op_id (gerado no telemóvel) impede somar duas vezes ao stock
-- se o pedido for reenviado depois de uma falha de ligação.
CREATE TABLE purchase_ops (
  op_id      VARCHAR(64)  PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  qty        DECIMAL(10,3) NOT NULL,
  username   VARCHAR(50)  NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_purchase_ops_created (created_at)
) ENGINE=InnoDB;

-- Preços pagos (encomendas recebidas e compras na loja): serve para avisar de preços fora do normal
-- e para corrigir o último preço (qty_before/cost_before permitem recalcular o custo médio).
CREATE TABLE price_log (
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
) ENGINE=InnoDB;

-- Ingredientes dos artigos feitos no café (tosta mista: 2 fatias de pão de forma, fiambre...).
-- Cada venda tira estas quantidades do stock.
CREATE TABLE product_components (
  product_id   INT UNSIGNED NOT NULL,
  component_id INT UNSIGNED NOT NULL,
  qty          DECIMAL(10,3) NOT NULL,
  PRIMARY KEY (product_id, component_id),
  CONSTRAINT chk_component_qty CHECK (qty > 0),
  CONSTRAINT fk_component_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  CONSTRAINT fk_component_item    FOREIGN KEY (component_id) REFERENCES products(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- Dias do plano cujo consumo já saiu do stock (às 9h de cada dia sai o que o plano desse dia usa)
CREATE TABLE plan_consumption (
  plan_date DATE PRIMARY KEY,
  done_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Entregas diárias confirmadas (pão, bolos...): uma por produto e por dia
CREATE TABLE daily_receipts (
  product_id   INT UNSIGNED NOT NULL,
  receipt_date DATE NOT NULL,
  qty          DECIMAL(10,3) NOT NULL,             -- 0 = não chegou
  unit_price   DECIMAL(10,4) NULL,                 -- preço combinado (conta no gasto por fornecedor)
  username     VARCHAR(50) NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (product_id, receipt_date),
  CONSTRAINT fk_daily_receipts_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Produtos de cada época festiva (aparecem mesmo sem histórico; o produto existe também no stock)
CREATE TABLE seasonal_products (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  season     VARCHAR(40)  NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  UNIQUE KEY uq_seasonal_product (season, product_id),
  CONSTRAINT fk_seasonal_products_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Histórico de épocas festivas (Natal, Páscoa, ...)
CREATE TABLE seasonal_records (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  season       VARCHAR(40)  NOT NULL,
  year         SMALLINT UNSIGNED NOT NULL,
  product_name VARCHAR(100) NOT NULL,
  bought       INT UNSIGNED NOT NULL,
  sold         INT UNSIGNED NOT NULL,
  leftover     INT UNSIGNED NOT NULL,
  UNIQUE KEY uq_seasonal (season, year, product_name),
  CONSTRAINT chk_seasonal_totals CHECK (sold + leftover <= bought)
) ENGINE=InnoDB;

-- Registo de auditoria: quem fez o quê e quando
CREATE TABLE audit_log (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NULL,
  username   VARCHAR(50)  NULL,
  action     VARCHAR(50)  NOT NULL,
  entity     VARCHAR(50)  NULL,
  entity_id  VARCHAR(50)  NULL,
  detail     VARCHAR(500) NULL,
  ip         VARCHAR(64)  NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at),
  INDEX idx_audit_user (username)
) ENGINE=InnoDB;

-- Pedidos do gerente para a lista de compras (comprar mesmo que haja stock; substitui a linha calculada)
CREATE TABLE IF NOT EXISTS shopping_requests (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    product_id  INT UNSIGNED NOT NULL,
    qty         DECIMAL(12,3) NULL,
    note        VARCHAR(200) NULL,
    created_by  VARCHAR(50)  NOT NULL,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    done_at     DATETIME     NULL,
    INDEX idx_shopping_requests_open (done_at),
    CONSTRAINT fk_shopping_requests_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  ) ENGINE=InnoDB;
