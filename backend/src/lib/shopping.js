// Contas do plano para a lista de compras, as encomendas e o stock baixo (usadas pela lista de compras,
// pela checklist, pelo Início e pelas Encomendas: todos veem a mesma conta).
//
//   lista de compras (supermercado) = o que o plano gasta de hoje até ao fim da semana - stock - já encomendado
//   sugestão de encomenda (entrega à segunda) = da entrega até ao domingo seguinte, descontando o que vai haver
//   nesse dia; nos produtos de balcão, pelas vendas
//
// Às 9h de cada dia sai do stock o que o plano desse dia usa (ver planConsumption.js). Por isso, depois das 9h,
// o dia de hoje já não conta: o stock já o descontou.
// Pedidos do gerente: compram-se mesmo que haja stock; substituem a linha calculada. Um pedido de um produto
// de encomenda (faltou a meio da semana) também vai para a lista de compras, sempre no "Supermercado".
import { computeChecklist, computeLevelRestock, computeOrderSuggestions, computeUrgentLow, daysBetween, groupBySupplier, mondayOf, nextMonday, round3, sundayOf } from './logic.js';
import { addDays, entryDate, groupVersions, versionAt } from './recipeVersions.js';

export async function loadProducts(q) {
  return q(
    `SELECT p.id, p.name, p.unit, p.qty, p.category, p.for_sale, p.supplier_id, s.name AS supplier_name, s.kind AS supplier_kind,
            s.delivery_mode, p.track_mode, p.stock_level, p.unit_cost, p.pack_size, p.pack_name, p.daily_qty, p.daily_price
       FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.track_mode <> 'sem_stock'`,
  );
}

// Entradas do plano entre duas datas (inclusive), cada uma com a sua data e o nome da receita
async function entriesBetween(q, from, to) {
  const weeks = [];
  for (let w = mondayOf(from); w <= to; w = addDays(w, 7)) weeks.push(w);
  if (!weeks.length) return [];
  const rows = await q(
    `SELECT p.week_start, e.recipe_id, e.portions, e.day_of_week, r.name AS recipe_name
       FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id JOIN recipes r ON r.id = e.recipe_id
      WHERE p.week_start IN (${weeks.map(() => '?').join(', ')})`,
    weeks,
  );
  return rows
    .map((e) => ({ ...e, date: entryDate(String(e.week_start).slice(0, 10), e.day_of_week || 1) }))
    .filter((e) => e.date >= from && e.date <= to);
}

// Necessidade de cada produto num intervalo: Map(product_id -> { qty, days: [{ date, qty, recipes }] })
export async function needBetween(q, from, to) {
  const need = new Map();
  if (from > to) return need;
  const entries = await entriesBetween(q, from, to);
  if (!entries.length) return need;
  // Cada dia usa a versão da receita em vigor nesse dia
  const versions = groupVersions(await q('SELECT recipe_id, valid_from, product_id, qty FROM recipe_items'));
  for (const e of entries) {
    for (const it of versionAt(versions.get(e.recipe_id), e.date)?.items || []) {
      const qty = Number(it.qty) * Number(e.portions);
      if (!need.has(it.product_id)) need.set(it.product_id, { qty: 0, days: new Map() });
      const n = need.get(it.product_id);
      n.qty += qty;
      if (!n.days.has(e.date)) n.days.set(e.date, { date: e.date, qty: 0, recipes: [] });
      const d = n.days.get(e.date);
      d.qty += qty;
      if (!d.recipes.includes(e.recipe_name)) d.recipes.push(e.recipe_name);
    }
  }
  for (const n of need.values()) {
    n.qty = round3(n.qty);
    n.days = [...n.days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).map((d) => ({ ...d, qty: round3(d.qty) }));
  }
  return need;
}

export async function isConsumed(q, day) {
  return (await q('SELECT 1 AS x FROM plan_consumption WHERE plan_date = ?', [day])).length > 0;
}

// Primeiro dia que ainda conta: hoje, ou amanhã se o plano de hoje já saiu do stock (depois das 9h)
export async function firstOpenDay(q, today) {
  return (await isConsumed(q, today)) ? addDays(today, 1) : today;
}

// Fim do intervalo da lista de compras: domingo desta semana; se já não houver plano até lá (sábado à tarde,
// domingo), vai até ao próximo dia com plano, para dar tempo de comprar.
async function checklistEnd(q, start) {
  const end = sundayOf(start);
  if ((await entriesBetween(q, start, end)).length) return end;
  const next = await entriesBetween(q, start, addDays(start, 14));
  if (!next.length) return end;
  return next.map((e) => e.date).sort()[0];
}

// O que já está encomendado e ainda não chegou conta como stock a caminho
export async function incomingOrders(q) {
  const open = await q(
    `SELECT product_id, SUM(qty) AS qty FROM orders
      WHERE status IN ('pendente', 'encomendado') AND product_id IS NOT NULL GROUP BY product_id`,
  );
  return Object.fromEntries(open.map((o) => [o.product_id, Number(o.qty)]));
}

// Vendas médias por dia nas últimas 4 semanas (produtos de balcão)
export async function avgSalesPerDay(q, today) {
  const rows = await q(
    'SELECT product_id, SUM(qty_sold) AS sold FROM sales WHERE sale_date BETWEEN ? AND ? GROUP BY product_id',
    [addDays(today, -28), addDays(today, -1)],
  );
  return new Map(rows.map((r) => [r.product_id, Number(r.sold) / 28]));
}

export async function openRequests(q) {
  return q(
    `SELECT r.id, r.product_id, r.qty, r.note, r.created_by, r.created_at, p.name, p.unit, p.qty AS stock, p.track_mode, p.stock_level,
            s.id AS supplier_id, s.name AS supplier_name, s.kind AS supplier_kind
       FROM shopping_requests r JOIN products p ON p.id = r.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE r.done_at IS NULL ORDER BY r.id`,
  );
}

const SUPERMARKET = { supplier_id: null, supplier_name: 'Supermercado', supplier_kind: 'compra' };

// Lista de compras (supermercado) a partir de hoje
export async function buildShopping(q, today, { withRequests = true } = {}) {
  const start = await firstOpenDay(q, today);
  const end = await checklistEnd(q, start);
  const need = await needBetween(q, start, end);
  const products = await loadProducts(q);
  const incoming = await incomingOrders(q);
  const { items, covered } = computeChecklist({ products, need, incoming });
  const restock = computeLevelRestock({ products, incoming });

  let requests = [];
  if (withRequests) {
    requests = await openRequests(q);
    for (const r of requests) {
      const req = { id: r.id, qty: r.qty == null ? null : Number(r.qty), note: r.note || null, by: r.created_by, at: r.created_at };
      const line = [...items, ...restock].find((x) => x.product_id === r.product_id);
      if (line) {
        line.request = req;
        if (req.qty != null) line.to_buy = req.qty;
        Object.assign(line, SUPERMARKET);
      } else {
        (r.track_mode === 'nivel' ? restock : items).push({
          product_id: r.product_id, name: r.name, unit: r.unit, level: r.track_mode === 'nivel' ? r.stock_level : undefined,
          stock: Number(r.stock || 0), to_buy: req.qty, reason: 'pedido', request: req,
          // Um pedido do gerente compra-se sempre no supermercado (o fornecedor habitual não vem a tempo)
          ...SUPERMARKET,
        });
      }
    }
  }
  return { start, end, need, items, covered, restock, requests, products, incoming, has_plan: need.size > 0 };
}

// Sugestões de encomenda: a encomenda de sexta chega na segunda (delivery) e tem de durar até ao domingo
// seguinte (end). O que o plano / as vendas gastam até lá sai do stock que há agora.
export async function buildOrderSuggestions(q, today, { products, incoming } = {}) {
  const start = await firstOpenDay(q, today);
  const delivery = nextMonday(today);
  const end = addDays(delivery, 6);
  const need = await needBetween(q, delivery, end);
  const needBefore = await needBetween(q, start, addDays(delivery, -1));
  products = products || (await loadProducts(q));
  incoming = incoming || (await incomingOrders(q));
  const avgPerDay = await avgSalesPerDay(q, today);
  const daysBefore = daysBetween(today, delivery);
  const lines = computeOrderSuggestions({ products, need, needBefore, incoming, avgPerDay, daysBefore, rangeDays: 7 });
  return { start, delivery, end, lines, groups: groupBySupplier(lines) };
}

// Stock baixo urgente (hoje e amanhã)
export async function urgentLow(q, today, { products, incoming } = {}) {
  const todayOpen = !(await isConsumed(q, today));
  const tomorrow = addDays(today, 1);
  const needToday = todayOpen ? await needBetween(q, today, today) : new Map();
  const needTomorrow = await needBetween(q, tomorrow, tomorrow);
  const need2d = new Map();
  for (const [id, n] of needToday) need2d.set(id, { qty: n.qty, today: true });
  for (const [id, n] of needTomorrow) {
    const cur = need2d.get(id);
    need2d.set(id, { qty: round3((cur?.qty || 0) + n.qty), today: !!cur });
  }
  products = products || (await loadProducts(q));
  const avgPerDay = await avgSalesPerDay(q, today);
  return computeUrgentLow({ products, need2d, avgPerDay, incoming: incoming || {}, today, nextDelivery: nextMonday(today) });
}

// Entregas diárias combinadas (pão, bolos...) e o que já se tratou hoje (received: quantidade; 0 = não chegou)
export async function dailyDeliveries(q, today) {
  const rows = await q(
    `SELECT p.id AS product_id, p.name, p.unit, p.daily_qty, p.daily_price, s.id AS supplier_id, s.name AS supplier_name, d.qty AS received
       FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
       LEFT JOIN daily_receipts d ON d.product_id = p.id AND d.receipt_date = ?
      WHERE p.daily_qty > 0 AND p.track_mode = 'quantidade'
      ORDER BY s.name, p.name`,
    [today],
  );
  return rows.map((r) => ({
    ...r, daily_qty: Number(r.daily_qty), daily_price: r.daily_price == null ? null : Number(r.daily_price),
    received: r.received == null ? null : Number(r.received),
  }));
}
