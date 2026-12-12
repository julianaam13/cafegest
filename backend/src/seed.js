import bcrypt from 'bcryptjs';
import { todayStr } from './lib/http.js';
import { mondayOf } from './lib/logic.js';

// Utilizadores e dados de demonstração. É idempotente: só insere o que ainda não existe.

// Gerador pseudo-aleatório com semente fixa -> vendas de demonstração reproduzíveis
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// Ano Novo (2024 e 2025)
const NEW_YEAR = [
  ['Ano Novo', 2024, 'Bolo-rei', 6, 5, 1], ['Ano Novo', 2025, 'Bolo-rei', 6, 6, 0],
  ['Ano Novo', 2024, 'Sonhos', 50, 42, 8], ['Ano Novo', 2025, 'Sonhos', 55, 50, 5],
  ['Ano Novo', 2024, 'Filhós', 40, 31, 9], ['Ano Novo', 2025, 'Filhós', 40, 38, 2],
];

export async function seedAll(db, config, logger) {
  await seedUsers(db, config, logger);
  if (config.seedDemo) {
    const [{ n }] = await db.query('SELECT COUNT(*) AS n FROM products');
    if (Number(n) === 0) {
      await seedDemoData(db, config, logger);
    } else {
      logger.info('seed_skipped', { reason: 'já existem produtos' });
      // bases já existentes: acrescenta o histórico de Ano Novo se ainda não houver
      const [{ n: ny }] = await db.query("SELECT COUNT(*) AS n FROM seasonal_records WHERE season = 'Ano Novo'");
      if (Number(ny) === 0) {
        for (const row of NEW_YEAR) {
          await db.query('INSERT INTO seasonal_records (season, year, product_name, bought, sold, leftover) VALUES (?, ?, ?, ?, ?, ?)', row);
        }
        logger.info('seed_new_year_added', {});
      }
    }
  }
}

async function ensureUser(db, logger, { username, name, password, role }, { sync = false } = {}) {
  const rows = await db.query('SELECT id, password_hash FROM users WHERE username = ?', [username]);
  if (rows.length) {
    // Modo demonstração: a palavra-passe do .env manda. Assim, mudar o .env (ou ter um volume antigo
    // criado com outras palavras-passe) nunca deixa a conta inacessível. Também desbloqueia e reativa.
    if (sync && !(await bcrypt.compare(password, rows[0].password_hash))) {
      await db.query(
        'UPDATE users SET password_hash = ?, active = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?',
        [await bcrypt.hash(password, 10), rows[0].id],
      );
      logger.info('user_password_synced', { username });
    } else if (sync) {
      await db.query('UPDATE users SET active = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?', [rows[0].id]);
    }
    return;
  }
  const hash = await bcrypt.hash(password, 10);
  await db.query(
    'INSERT INTO users (username, name, password_hash, role) VALUES (?, ?, ?, ?)',
    [username, name, hash, role],
  );
  logger.info('user_created', { username, role });
}

// Só há duas contas: o gerente e o gestor de stock. Ambas existem sempre, para ser possível entrar.
async function seedUsers(db, config, logger) {
  const sync = !!config.seedDemo;
  await ensureUser(db, logger, { username: 'gerente', name: 'Gerente', password: config.passwords.gerente, role: 'gerente' }, { sync });
  await ensureUser(db, logger, { username: 'stock', name: 'Gestor de stock', password: config.passwords.stock, role: 'funcionario' }, { sync });
  logger.info('accounts_ready', { users: ['gerente', 'stock'], passwords_from_env: sync });
}

async function seedDemoData(db, config, logger) {
  const today = todayStr(config.timezone);

  await db.tx(async (q) => {
    // Fornecedores (fictícios)
    const suppliers = {};
    const supplierRows = [
      ['Laticínios Demo', '910 000 001', 'laticinios@exemplo.pt', 'Seg, Qua, Sex', '07:00-09:00'],
      ['Padaria Demo', '910 000 002', 'padaria@exemplo.pt', 'Todos os dias', '06:00-07:30'],
      ['Armazém Demo', '910 000 003', 'armazem@exemplo.pt', 'Ter, Qui', '09:00-12:00'],
    ];
    for (const [name, phone, email, days, hours] of supplierRows) {
      const r = await q('INSERT INTO suppliers (name, phone, email, delivery_days, delivery_hours) VALUES (?, ?, ?, ?, ?)', [name, phone, email, days, hours]);
      suppliers[name] = r.insertId;
    }
    const LAT = suppliers['Laticínios Demo'];
    const PAD = suppliers['Padaria Demo'];
    const ARM = suppliers['Armazém Demo'];

    // nome, categoria, unidade, qtd, mínimo, validade (dias a partir de hoje), fornecedor, venda direta
    const products = [
      ['Açúcar', 'Mercearia', 'kg', 12, 5, null, ARM, 0],
      ['Farinha de trigo', 'Mercearia', 'kg', 8, 5, null, ARM, 0],
      ['Arroz', 'Mercearia', 'kg', 6, 4, null, ARM, 0],
      ['Massa esparguete', 'Mercearia', 'kg', 3, 4, null, ARM, 0],
      ['Atum em lata', 'Mercearia', 'un', 20, 10, null, ARM, 0],
      ['Azeite', 'Mercearia', 'l', 4, 2, null, ARM, 0],
      ['Sal', 'Mercearia', 'kg', 3, 1, null, ARM, 0],
      ['Leite', 'Laticínios', 'l', 30, 20, 5, LAT, 0],
      ['Manteiga', 'Laticínios', 'kg', 2, 1.5, 20, LAT, 0],
      ['Queijo fatiado', 'Laticínios', 'kg', 1.2, 1, 9, LAT, 0],
      ['Fiambre', 'Laticínios', 'kg', 0.8, 1, 3, LAT, 0],
      ['Natas', 'Laticínios', 'l', 1, 1, -2, LAT, 0],
      ['Ovos', 'Laticínios', 'un', 60, 30, null, LAT, 0],
      ['Café em grão', 'Cafés e bebidas', 'kg', 10, 4, null, ARM, 0],
      ['Chocolate em pó', 'Cafés e bebidas', 'kg', 2, 1, null, ARM, 0],
      ['Sumo de laranja', 'Cafés e bebidas', 'l', 6, 5, 6, ARM, 0],
      ['Tomate', 'Frescos', 'kg', 3, 2, 4, ARM, 0],
      ['Alface', 'Frescos', 'un', 4, 3, 2, ARM, 0],
      ['Cebola', 'Frescos', 'kg', 5, 2, null, ARM, 0],
      ['Batata', 'Frescos', 'kg', 10, 5, null, ARM, 0],
      ['Frango', 'Frescos', 'kg', 6, 3, 2, ARM, 0],
      ['Legumes para sopa', 'Frescos', 'kg', 4, 2, 3, ARM, 0],
      ['Pão de forma', 'Padaria', 'un', 6, 4, 2, PAD, 0],
      ['Pão', 'Padaria', 'un', 40, 30, 1, PAD, 0],
      ['Pastel de nata', 'Pastelaria', 'un', 30, 20, 1, PAD, 1],
      ['Croissant', 'Pastelaria', 'un', 20, 15, 1, PAD, 1],
      ['Bola de Berlim', 'Pastelaria', 'un', 10, 8, 1, PAD, 1],
      ['Bolo de arroz', 'Pastelaria', 'un', 15, 10, 2, PAD, 1],
    ];
    // Custo médio por unidade (EUR), valores de demonstração
    const COST = {
      'Açúcar': 1.1, 'Farinha de trigo': 0.9, 'Arroz': 1.4, 'Massa esparguete': 1.3, 'Atum em lata': 1.2, 'Azeite': 6.5, 'Sal': 0.5,
      'Leite': 0.85, 'Manteiga': 9.5, 'Queijo fatiado': 9, 'Fiambre': 8, 'Natas': 3.2, 'Ovos': 0.25, 'Café em grão': 14, 'Chocolate em pó': 7,
      'Sumo de laranja': 2.4, 'Tomate': 1.9, 'Alface': 0.8, 'Cebola': 1.1, 'Batata': 0.9, 'Frango': 5.2, 'Legumes para sopa': 1.8,
      'Pão de forma': 0.2, 'Pão': 0.18, 'Pastel de nata': 0.45, 'Croissant': 0.4, 'Bola de Berlim': 0.5, 'Bolo de arroz': 0.4,
    };
    const pid = {};
    const LEVEL_PRODUCTS = new Set(['Açúcar', 'Sal']); // controlados por nível (há / pouco / acabou)
    for (const [name, cat, unit, qty, min, expDays, sup, forSale] of products) {
      const exp = expDays === null ? null : addDays(today, expDays);
      const r = await q(
        'INSERT INTO products (name, category, unit, qty, min_qty, expiry_date, supplier_id, for_sale, track_mode, unit_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [name, cat, unit, LEVEL_PRODUCTS.has(name) ? 0 : qty, LEVEL_PRODUCTS.has(name) ? 0 : min, exp, sup, forSale, LEVEL_PRODUCTS.has(name) ? 'nivel' : 'quantidade', COST[name] ?? null],
      );
      pid[name] = r.insertId;
      if (LEVEL_PRODUCTS.has(name)) continue;
      await q(
        "INSERT INTO stock_movements (product_id, type, qty, qty_after, note, username) VALUES (?, 'entrada', ?, ?, 'Stock inicial (demonstração)', 'sistema')",
        [r.insertId, qty, qty],
      );
    }

    // Receitas: quantidades por dose
    const recipes = {
      'Tosta mista': [['Pão de forma', 2], ['Queijo fatiado', 0.03], ['Fiambre', 0.03], ['Manteiga', 0.01]],
      'Sandes de atum': [['Pão', 1], ['Atum em lata', 0.5], ['Alface', 0.1], ['Tomate', 0.04]],
      'Arroz de frango': [['Frango', 0.25], ['Arroz', 0.1], ['Cebola', 0.05], ['Azeite', 0.02]],
      'Sopa de legumes': [['Legumes para sopa', 0.2], ['Batata', 0.1], ['Azeite', 0.01]],
      'Esparguete com atum': [['Massa esparguete', 0.1], ['Atum em lata', 1], ['Tomate', 0.1], ['Azeite', 0.02], ['Cebola', 0.03]],
    };
    // preço de venda do prato (EUR) e estimativa de pratos por semana
    const DISH = { 'Tosta mista': [3.2, 60], 'Sandes de atum': [3.5, 40], 'Arroz de frango': [8.5, 55], 'Sopa de legumes': [2.2, 70], 'Esparguete com atum': [7.5, 35] };
    const rid = {};
    for (const [name, items] of Object.entries(recipes)) {
      const r = await q('INSERT INTO recipes (name, sale_price, weekly_portions) VALUES (?, ?, ?)', [name, DISH[name][0], DISH[name][1]]);
      rid[name] = r.insertId;
      for (const [prod, qty] of items) {
        await q('INSERT INTO recipe_items (recipe_id, product_id, qty) VALUES (?, ?, ?)', [r.insertId, pid[prod], qty]);
      }
    }

    // Plano da semana atual (segunda a sexta)
    const week = mondayOf(today);
    const plan = await q('INSERT INTO meal_plans (week_start) VALUES (?)', [week]);
    const entries = [
      [1, 'Arroz de frango', 30], [2, 'Esparguete com atum', 25], [3, 'Sopa de legumes', 40],
      [4, 'Arroz de frango', 30], [5, 'Esparguete com atum', 25],
      [1, 'Tosta mista', 40], [3, 'Sandes de atum', 30],
    ];
    for (const [day, rec, portions] of entries) {
      await q('INSERT INTO meal_plan_entries (plan_id, day_of_week, recipe_id, portions) VALUES (?, ?, ?, ?)', [plan.insertId, day, rid[rec], portions]);
    }

    // Vendas dos últimos 60 dias (reproduzíveis)
    const rand = mulberry32(2026);
    const salesConfig = [
      // produto, procura média/dia, fator de produção (1 = equilibrado, <1 esgota, >1 sobra)
      ['Pastel de nata', 60, 1.0],
      ['Croissant', 25, 0.8],
      ['Bola de Berlim', 15, 1.6],
      ['Bolo de arroz', 20, 1.15],
    ];
    const weekdayFactor = [0.9, 0.9, 0.95, 1.0, 1.1, 1.4, 1.3]; // seg..dom
    for (let d = 60; d >= 1; d--) {
      const date = addDays(today, -d);
      const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
      for (const [name, base, produceFactor] of salesConfig) {
        const produced = Math.round(base * produceFactor);
        const demand = Math.round(base * weekdayFactor[dow] * (0.7 + rand() * 0.6));
        const sold = Math.min(produced, demand);
        await q('INSERT INTO sales (product_id, sale_date, qty_sold, qty_leftover) VALUES (?, ?, ?, ?)', [pid[name], date, sold, produced - sold]);
      }
    }

    // Pratos vendidos nos últimos 30 dias (reproduzíveis)
    const dishRand = mulberry32(77);
    for (let d = 30; d >= 1; d--) {
      const date = addDays(today, -d);
      const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
      if (dow >= 6) continue; // domingo fechado
      for (const [name, [, weekly]] of Object.entries(DISH)) {
        const sold = Math.round((weekly / 6) * weekdayFactor[dow] * (0.7 + dishRand() * 0.6));
        await q('INSERT INTO dish_sales (recipe_id, sale_date, qty_sold) VALUES (?, ?, ?)', [rid[name], date, sold]);
      }
    }

    // Histórico sazonal (os valores de 2025 seguem o exemplo do documento do projeto)
    const seasonal = [
      ['Natal', 2023, 'Bolo-rei', 12, 10, 2], ['Natal', 2024, 'Bolo-rei', 11, 9, 2], ['Natal', 2025, 'Bolo-rei', 10, 8, 2],
      ['Natal', 2023, 'Bolo-rainha', 12, 12, 0], ['Natal', 2024, 'Bolo-rainha', 14, 13, 1], ['Natal', 2025, 'Bolo-rainha', 15, 15, 0],
      ['Natal', 2023, 'Pão de ló', 10, 7, 3], ['Natal', 2024, 'Pão de ló', 12, 10, 2], ['Natal', 2025, 'Pão de ló', 12, 9, 3],
      ['Natal', 2023, 'Sonhos', 80, 70, 10], ['Natal', 2024, 'Sonhos', 90, 80, 10], ['Natal', 2025, 'Sonhos', 100, 85, 15],
      ['Páscoa', 2024, 'Folar', 30, 26, 4], ['Páscoa', 2025, 'Folar', 28, 28, 0],
      ['Páscoa', 2024, 'Pão de ló', 8, 6, 2], ['Páscoa', 2025, 'Pão de ló', 8, 7, 1],
      ...NEW_YEAR,
    ];
    for (const row of seasonal) {
      await q('INSERT INTO seasonal_records (season, year, product_name, bought, sold, leftover) VALUES (?, ?, ?, ?, ?, ?)', row);
    }

    // Uma encomenda pendente de exemplo
    await q(
      "INSERT INTO orders (item_name, product_id, qty, unit, supplier_id, status, note, created_by_name) VALUES ('Fiambre', ?, 3, 'kg', ?, 'pendente', 'Stock abaixo do mínimo', 'gerente')",
      [pid['Fiambre'], LAT],
    );
  });
  logger.info('seed_demo_done', {});
}
