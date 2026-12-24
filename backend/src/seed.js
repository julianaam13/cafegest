import bcrypt from 'bcryptjs';
import { todayStr } from './lib/http.js';
import { mondayOf } from './lib/logic.js';
import { DAILY, EVERY_DAY, PLAN, PRODUCTS, RECIPES, SUPPLIERS, kindOf } from './demoData.js';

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
    // Fornecedores (fictícios): Supermercado é "compra" (vai-se à loja); os outros são "encomenda"
    const sup = {};
    for (const [name, phone, email, days, hours, kind] of SUPPLIERS) {
      const r = await q('INSERT INTO suppliers (name, phone, email, delivery_days, delivery_hours, kind) VALUES (?, ?, ?, ?, ?, ?)', [name, phone, email, days, hours, kind]);
      sup[name] = r.insertId;
    }

    const pid = {};
    for (const [name, cat, unit, qty, min, supplier, cost, x = {}] of PRODUCTS) {
      const level = !!x.level;
      const track = x.made ? 'sem_stock' : level ? 'nivel' : 'quantidade';
      const lastDelivery = x.ago === undefined ? null : addDays(today, -x.ago);
      const r = await q(
        `INSERT INTO products (name, category, unit, qty, min_qty, supplier_id, for_sale, track_mode, unit_cost, order_qty, shelf_days, last_delivery)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [name, cat, unit, level ? 0 : qty, level ? 0 : min, supplier ? sup[supplier] : null, x.sale ? 1 : 0, track, cost, null, x.shelf ?? null, lastDelivery],
      );
      pid[name] = r.insertId;
      if (typeof x.level === 'string') await q('UPDATE products SET stock_level = ? WHERE id = ?', [x.level, r.insertId]);
      if (level || x.made) continue;
      await q(
        "INSERT INTO stock_movements (product_id, type, qty, qty_after, note, username) VALUES (?, 'entrada', ?, ?, 'Stock inicial (demonstração)', 'sistema')",
        [r.insertId, qty, qty],
      );
    }

    // Receitas (quantidades por dose). As de terça a sábado são estimativas: ficam marcadas "rever".
    const rid = {};
    for (const [name, price, weekly, review, items] of RECIPES) {
      const r = await q('INSERT INTO recipes (name, instructions, sale_price, weekly_portions, kind) VALUES (?, ?, ?, ?, ?)',
        [name, review ? 'Quantidades estimadas: rever' : null, price, weekly, kindOf(name)]);
      rid[name] = r.insertId;
      for (const [prod, qty] of items) {
        await q('INSERT INTO recipe_items (recipe_id, product_id, qty) VALUES (?, ?, ?)', [r.insertId, pid[prod], qty]);
      }
    }

    // Plano da semana atual (segunda a sábado) + acompanhamentos diários
    // Plano desta semana e das 8 anteriores (o mesmo): serve para o histórico de doses, as sugestões e o "copiar semana"
    const week = mondayOf(today);
    for (let w = 8; w >= 0; w--) {
      const plan = await q('INSERT INTO meal_plans (week_start) VALUES (?)', [addDays(week, -7 * w)]);
      for (const [day, list] of Object.entries(PLAN)) {
        for (const [rec, portions] of [...list, ...EVERY_DAY, ...DAILY.map((d) => [d, 1])]) {
          await q('INSERT INTO meal_plan_entries (plan_id, day_of_week, recipe_id, portions) VALUES (?, ?, ?, ?)', [plan.insertId, Number(day), rid[rec], portions]);
        }
      }
    }

    // Vendas ao balcão dos últimos 60 dias (reproduzíveis), com o recebido de cada dia:
    // disponível = sobras de ontem + recebido; vendido = min(disponível, procura); sobras = o resto.
    // Os feitos no café (tosta mista...) não têm stock: só o vendido.
    const rand = mulberry32(2026);
    const weekdayFactor = [0.9, 0.9, 0.95, 1.0, 1.1, 1.4, 1.3]; // seg..dom
    const forSale = PRODUCTS.filter((p) => p[7]?.sale);
    const carry = new Map();
    for (let d = 60; d >= 1; d--) {
      const date = addDays(today, -d);
      const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
      for (const [name, , , , , , , x] of forSale) {
        const per = x.sale.perDay;
        const demand = Math.max(0, Math.round(per * weekdayFactor[dow] * (0.6 + rand() * 0.8)));
        if (x.made) {
          await q('INSERT INTO sales (product_id, sale_date, qty_sold, qty_leftover, qty_received) VALUES (?, ?, ?, 0, NULL)', [pid[name], date, demand]);
          continue;
        }
        const perishable = (x.shelf ?? 99) <= 2;
        const prev = carry.get(name) || 0;
        // frescos: chegam todos os dias e as sobras de ontem já não contam; o resto: repõe-se quando baixa
        const left = perishable ? 0 : prev;
        const target = Math.round(per * (perishable ? (0.9 + rand() * 0.4) : 3));
        const received = perishable ? target : (left < per ? target - left : 0);
        const available = left + received;
        const sold = Math.min(available, demand);
        carry.set(name, available - sold);
        await q('INSERT INTO sales (product_id, sale_date, qty_sold, qty_leftover, qty_received) VALUES (?, ?, ?, ?, ?)',
          [pid[name], date, sold, perishable ? available - sold : available - sold, received || null]);
      }
    }

    // Pratos vendidos nos últimos 60 dias: cada prato nos dias em que está no plano, perto das doses planeadas
    // (às vezes esgota, às vezes sobra). Os acompanhamentos de todos os dias não se vendem à parte.
    const dishRand = mulberry32(77);
    // cada prato tem a sua procura (uns esgotam quase sempre, outros sobram)
    const demandOf = new Map();
    const planByDay = Object.fromEntries(Object.entries(PLAN).map(([d, l]) => [Number(d), [...l, ...EVERY_DAY]]));
    for (let d = 60; d >= 1; d--) {
      const date = addDays(today, -d);
      const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = segunda
      if (dow >= 6) continue; // domingo fechado
      for (const [name, planned] of planByDay[dow + 1] || []) {
        if (!demandOf.has(name)) demandOf.set(name, 0.6 + dishRand() * 0.7);
        const sold = Math.min(planned, Math.round(planned * demandOf.get(name) * (0.85 + dishRand() * 0.3)));
        if (sold > 0) await q('INSERT INTO dish_sales (recipe_id, sale_date, qty_sold) VALUES (?, ?, ?)', [rid[name], date, sold]);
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

    // Histórico de preços do Fiambre: serve para ver o aviso de preço fora do normal (ex.: receber a 30 €/kg)
    for (const price of [7.8, 8, 8.2]) {
      await q("INSERT INTO price_log (product_id, source, ref, qty, unit_price, qty_before, cost_before, username) VALUES (?, 'compra', ?, 2, ?, 1, 8, 'sistema')",
        [pid['Fiambre (bloco)'], `demo-${price}`, price]);
    }

    // Uma encomenda pendente de exemplo
    await q(
      "INSERT INTO orders (item_name, product_id, qty, unit, supplier_id, status, note, created_by_name) VALUES ('Fiambre (bloco)', ?, 3, 'kg', ?, 'pendente', 'Stock abaixo do mínimo', 'gerente')",
      [pid['Fiambre (bloco)'], sup.Talho],
    );
  });
  logger.info('seed_demo_done', {});
}
