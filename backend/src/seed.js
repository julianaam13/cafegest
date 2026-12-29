import bcrypt from 'bcryptjs';
import { todayStr } from './lib/http.js';
import { daysBetween, mondayOf } from './lib/logic.js';
import { DAILY, EVERY_DAY, PLAN, PRODUCTS, RECIPES, SEASONAL, SUPPLIERS, kindOf, needForDays } from './demoData.js';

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
const dowOf = (ymd) => ((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = segunda ... 7 = domingo

export async function seedAll(db, config, logger) {
  await seedUsers(db, config, logger);
  if (config.seedDemo) {
    const [{ n }] = await db.query('SELECT COUNT(*) AS n FROM products');
    if (Number(n) === 0) await seedDemoData(db, config, logger);
    else logger.info('seed_skipped', { reason: 'já existem produtos' });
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
  const week = mondayOf(today);
  const todayDow = dowOf(today);
  // Dias do plano que ainda faltam esta semana (incluindo hoje); ao domingo, a semana seguinte
  const rest = todayDow === 7 ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6].filter((d) => d >= todayDow);
  const restNeed = needForDays(rest);
  const thisWeekNeed = needForDays(todayDow === 7 ? [] : rest);

  await db.tx(async (q) => {
    // Fornecedores (fictícios): Supermercado é "compra" (vai-se à loja); os outros são "encomenda"
    const sup = {};
    for (const [name, phone, email, days, hours, kind, mode] of SUPPLIERS) {
      const r = await q('INSERT INTO suppliers (name, phone, email, delivery_days, delivery_hours, kind, delivery_mode) VALUES (?, ?, ?, ?, ?, ?, ?)', [name, phone, email, days, hours, kind, mode]);
      sup[name] = r.insertId;
    }

    const pid = {};
    const SUP_WEEKLY = new Set(SUPPLIERS.filter((x) => x[5] === 'encomenda' && x[6] === 'semanal').map((x) => x[0]));
    const SHORT = new Set(['Super Bock 33 cl', 'Coca-Cola lata 33 cl']);
    const daysToDelivery = daysBetween(today, addDays(week, 7));
    for (const [name, cat, unit, stock, supplier, cost, x = {}] of PRODUCTS) {
      const level = !!x.level;
      const track = x.made ? 'sem_stock' : level ? 'nivel' : 'quantidade';
      // stock { plan: f }: f vezes o que o plano ainda precisa até ao fim da semana
      let qty = typeof stock === 'object' ? ((stock.thisWeek ? thisWeekNeed : restNeed).get(name) || 0) * stock.plan : stock;
      // Balcão (bebidas, gelados...) com entrega semanal: dá até à próxima entrega (segunda), com folga;
      // a Super Bock e a Coca-Cola ficam curtas, para o Stock baixo ter exemplos.
      if (x.sale && !x.daily && !x.made && SUP_WEEKLY.has(supplier)) {
        qty = x.sale.perDay * (SHORT.has(name) ? 1.5 : daysToDelivery * 1.3 + 1);
      }
      qty = unit === 'un' ? Math.round(qty) : Math.round(qty * 10) / 10;
      if (level || x.made) qty = 0;
      const r = await q(
        `INSERT INTO products (name, category, unit, qty, supplier_id, for_sale, sale_price, track_mode, unit_cost, pack_size, pack_name, daily_qty, daily_price)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [name, cat, unit, qty, supplier ? sup[supplier] : null, x.sale ? 1 : 0, x.sale?.price ?? null, track, cost,
          x.pack?.[0] ?? null, x.pack?.[1] ?? null, x.daily ?? null, x.daily ? cost : null],
      );
      pid[name] = r.insertId;
      if (typeof x.level === 'string') await q('UPDATE products SET stock_level = ? WHERE id = ?', [x.level, r.insertId]);
      if (qty > 0) {
        await q("INSERT INTO stock_movements (product_id, type, qty, qty_after, note, username) VALUES (?, 'entrada', ?, ?, 'Stock inicial (demonstração)', 'sistema')",
          [r.insertId, qty, qty]);
      }
    }
    // Ingredientes dos artigos feitos no café (tosta mista...)
    for (const [name, , , , , , x = {}] of PRODUCTS) {
      for (const [comp, qty] of x.made || []) {
        await q('INSERT INTO product_components (product_id, component_id, qty) VALUES (?, ?, ?)', [pid[name], pid[comp], qty]);
      }
    }

    // Receitas (quantidades por dose; nos acompanhamentos, por dia). As de terça a sábado são estimativas.
    const rid = {};
    for (const [name, price, weekly, review, items] of RECIPES) {
      const r = await q('INSERT INTO recipes (name, instructions, sale_price, weekly_portions, kind) VALUES (?, ?, ?, ?, ?)',
        [name, review ? 'Quantidades estimadas: rever' : null, price, weekly, kindOf(name)]);
      rid[name] = r.insertId;
      for (const [prod, qty] of items) {
        await q('INSERT INTO recipe_items (recipe_id, product_id, qty) VALUES (?, ?, ?)', [r.insertId, pid[prod], qty]);
      }
    }

    // Plano desta semana, da seguinte e das 8 anteriores (o mesmo): histórico de doses, sugestões e "copiar semana"
    for (let w = 8; w >= -1; w--) {
      const plan = await q('INSERT INTO meal_plans (week_start) VALUES (?)', [addDays(week, -7 * w)]);
      for (const [day, list] of Object.entries(PLAN)) {
        for (const [rec, portions] of [...list, ...EVERY_DAY, ...DAILY.map((d) => [d, 1])]) {
          await q('INSERT INTO meal_plan_entries (plan_id, day_of_week, recipe_id, portions) VALUES (?, ?, ?, ?)', [plan.insertId, Number(day), rid[rec], portions]);
        }
      }
    }
    // O stock da demonstração já é o de depois dos dias que passaram: esses dias não voltam a sair do stock
    for (let d = addDays(week, -63); d < today; d = addDays(d, 1)) {
      await q('INSERT INTO plan_consumption (plan_date) VALUES (?)', [d]);
    }

    // Vendas ao balcão dos últimos 60 dias (reproduzíveis). O histórico não mexe no stock.
    // Entregas diárias: chega a quantidade combinada; a procura anda à volta de 75% dela (às vezes esgota,
    // às vezes sobra e parte dispensa-se). Alguns produtos esgotam quase sempre e outros sobram quase sempre,
    // para as estatísticas terem exemplos. qty_received = o que havia nesse dia (esgotou = vendeu tudo).
    const rand = mulberry32(2026);
    const weekdayFactor = [0.9, 0.9, 0.95, 1.0, 1.1, 1.4, 1.3]; // seg..dom
    const SELLS_OUT = new Set(['Broa de milho', 'Éclair', 'Pão de Deus', 'Rissol de camarão']);
    const LEFT_OVER = new Set(['Queque', 'Palmier', 'Lanche Salsicha', 'Croissant']);
    const forSale = PRODUCTS.filter((p) => p[6]?.sale);
    for (let d = 60; d >= 1; d--) {
      const date = addDays(today, -d);
      const dow = dowOf(date) - 1;
      for (const [name, , , , , , x] of forSale) {
        const per = x.sale.perDay;
        const fit = !x.daily ? 1 : SELLS_OUT.has(name) ? 1.3 : LEFT_OVER.has(name) ? 0.6 : 0.72;
        const demand = Math.max(0, Math.round(per * fit * weekdayFactor[dow] * (0.6 + rand() * 0.8)));
        if (x.daily) {
          const sold = Math.min(x.daily, demand);
          const left = x.daily - sold;
          const dispensed = left > 0 && rand() < (LEFT_OVER.has(name) ? 0.95 : 0.35) ? left : 0;
          await q('INSERT INTO sales (product_id, sale_date, qty_sold, qty_leftover, qty_received) VALUES (?, ?, ?, ?, ?)', [pid[name], date, sold, dispensed, x.daily]);
        } else {
          await q('INSERT INTO sales (product_id, sale_date, qty_sold, qty_leftover, qty_received) VALUES (?, ?, ?, 0, NULL)', [pid[name], date, demand]);
        }
      }
    }

    // Pratos vendidos nos últimos 60 dias: cada prato nos dias em que está no plano, perto das doses planeadas
    // (às vezes esgota, às vezes sobra). Os acompanhamentos de todos os dias não se vendem à parte.
    const dishRand = mulberry32(77);
    const demandOf = new Map();
    const planByDay = Object.fromEntries(Object.entries(PLAN).map(([d, l]) => [Number(d), [...l, ...EVERY_DAY]]));
    for (let d = 60; d >= 1; d--) {
      const date = addDays(today, -d);
      const dow = dowOf(date);
      if (dow === 7) continue; // domingo fechado
      for (const [name, planned] of planByDay[dow] || []) {
        if (!demandOf.has(name)) demandOf.set(name, 0.6 + dishRand() * 0.7);
        const sold = Math.min(planned, Math.round(planned * demandOf.get(name) * (0.85 + dishRand() * 0.3)));
        if (sold > 0) await q('INSERT INTO dish_sales (recipe_id, sale_date, qty_sold) VALUES (?, ?, ?)', [rid[name], date, sold]);
      }
    }

    // Épocas festivas: produtos de cada época (também no stock) e histórico dos anos anteriores
    for (const season of [...new Set(SEASONAL.map((x) => x[0]))]) {
      for (const name of [...new Set(SEASONAL.filter((x) => x[0] === season).map((x) => x[2]))]) {
        await q('INSERT INTO seasonal_products (season, product_id) VALUES (?, ?)', [season, pid[name]]);
      }
    }
    for (const [season, year, name, bought, sold] of SEASONAL) {
      await q('INSERT INTO seasonal_records (season, year, product_name, bought, sold, leftover) VALUES (?, ?, ?, ?, ?, ?)', [season, year, name, bought, sold, bought - sold]);
    }

    // Histórico de preços do Fiambre: serve para ver o aviso de preço fora do normal (ex.: receber a 30 €/kg)
    for (const price of [7.8, 8, 8.2]) {
      await q("INSERT INTO price_log (product_id, source, ref, qty, unit_price, qty_before, cost_before, username) VALUES (?, 'compra', ?, 2, ?, 1, 8, 'sistema')",
        [pid['Fiambre (bloco)'], `demo-${price}`, price]);
    }

    // Exemplos: uma encomenda criada à mão (por encomendar), uma já feita ao fornecedor (a chegar)
    // e um pedido do gerente para a lista de compras
    await q(
      "INSERT INTO orders (item_name, product_id, qty, unit, supplier_id, status, note, created_by_name) VALUES ('Fiambre (bloco)', ?, 3, 'kg', ?, 'pendente', 'Para as tostas', 'gerente')",
      [pid['Fiambre (bloco)'], sup.Talho],
    );
    await q(
      "INSERT INTO orders (item_name, product_id, qty, unit, supplier_id, status, note, created_by_name) VALUES ('Café em grão', ?, 5, 'kg', ?, 'encomendado', NULL, 'gerente')",
      [pid['Café em grão'], sup['Delta Cafés']],
    );
    await q("INSERT INTO shopping_requests (product_id, qty, note, created_by) VALUES (?, 12, 'Para os galões', 'gerente')", [pid.Leite]);
    // Ao fim de semana a encomenda do talho já foi feita (sexta) e chega na segunda
    if (todayDow >= 6) {
      const next = needForDays([1, 2, 3, 4, 5, 6]);
      for (const [name, , unit, stock, supplier] of PRODUCTS) {
        if (supplier !== 'Talho' || typeof stock !== 'object' || !next.get(name)) continue;
        const qty = Math.ceil(next.get(name) * 10) / 10;
        await q("INSERT INTO orders (item_name, product_id, qty, unit, supplier_id, status, note, created_by_name) VALUES (?, ?, ?, ?, ?, 'encomendado', 'Encomenda de sexta', 'gerente')",
          [name, pid[name], qty, unit, sup.Talho]);
      }
    }
  });
  logger.info('seed_demo_done', {});
}
