// Lista de compras e "por encomendar" calculados a partir do plano da semana (usado pela lista de compras,
// pela checklist, pelo Início e pelas Encomendas: todos veem a mesma conta).
//
//   comprar / encomendar = o que o plano da semana precisa + mínimo extra (reserva) - stock - o que já está encomendado
//
// Produtos por nível (sal, salsa...): entram quando estão "pouco" ou "acabou", sem quantidade (quem compra escreve).
// Pedidos do gerente (lista de compras): compram-se mesmo que haja stock; se o produto já estiver na lista,
// o pedido substitui a linha calculada (uma só linha, com a quantidade e a nota do gerente).
import { computeLevelRestock, computeShoppingPlan, mondayOf } from './logic.js';
import { addDays, entryDate, groupVersions, versionAt } from './recipeVersions.js';

const round3 = (n) => Math.round(n * 1000) / 1000;

export async function loadProducts(q) {
  return q(
    `SELECT p.id, p.name, p.unit, p.qty, p.min_qty, p.supplier_id, s.name AS supplier_name, s.kind AS supplier_kind,
            p.track_mode, p.stock_level, p.unit_cost
       FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.track_mode <> 'sem_stock'`,
  );
}

// Necessidade de cada produto (por id) para uma lista de entradas do plano, cada uma com a sua data
async function requiredFor(q, rawEntries, versions) {
  const need = new Map();
  for (const e of rawEntries) {
    const ver = versionAt(versions.get(e.recipe_id), e.date);
    for (const it of ver?.items || []) need.set(it.product_id, (need.get(it.product_id) || 0) + Number(it.qty) * Number(e.portions));
  }
  return need;
}

async function entriesOfWeek(q, week) {
  const rows = await q(
    `SELECT e.recipe_id, e.portions, e.day_of_week
       FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id WHERE p.week_start = ?`,
    [week],
  );
  return rows.map((e) => ({ ...e, date: entryDate(week, e.day_of_week || 1) }));
}

export async function buildShopping(q, week, { withRequests = true } = {}) {
  const rawEntries = await entriesOfWeek(q, week);
  // Cada dia usa a versão da receita em vigor nesse dia
  const versions = groupVersions(await q('SELECT recipe_id, valid_from, product_id, qty FROM recipe_items'));
  const entries = [];
  const recipeItems = [];
  const usedKeys = new Set();
  for (const e of rawEntries) {
    const ver = versionAt(versions.get(e.recipe_id), e.date);
    const key = `${e.recipe_id}@${ver?.valid_from || '-'}`;
    entries.push({ recipe_id: key, portions: e.portions });
    if (ver && !usedKeys.has(key)) {
      usedKeys.add(key);
      for (const it of ver.items) recipeItems.push({ recipe_id: key, product_id: it.product_id, qty: it.qty });
    }
  }
  const products = await loadProducts(q);
  // O que já está encomendado e ainda não chegou conta como stock a caminho
  const open = await q(
    `SELECT product_id, SUM(qty) AS qty FROM orders
      WHERE status IN ('pendente', 'encomendado') AND product_id IS NOT NULL GROUP BY product_id`,
  );
  const incoming = Object.fromEntries(open.map((o) => [o.product_id, Number(o.qty)]));
  const { items, covered } = computeShoppingPlan({ entries, recipeItems, products, incoming });
  const restock = computeLevelRestock({ products, incoming });

  let requests = [];
  if (withRequests) {
    requests = await q(
      `SELECT r.id, r.product_id, r.qty, r.note, r.created_by, r.created_at, p.name, p.unit, p.track_mode,
              s.id AS supplier_id, s.name AS supplier_name, s.kind AS supplier_kind
         FROM shopping_requests r JOIN products p ON p.id = r.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE r.done_at IS NULL ORDER BY r.id`,
    );
    for (const r of requests) {
      const req = { id: r.id, qty: r.qty == null ? null : Number(r.qty), note: r.note || null, by: r.created_by, at: r.created_at };
      const list = r.track_mode === 'nivel' ? restock : items;
      const line = list.find((x) => x.product_id === r.product_id) || (list === items ? restock : items).find((x) => x.product_id === r.product_id);
      if (line) {
        line.request = req;
        if (req.qty != null) line.to_buy = req.qty;
      } else {
        const p = products.find((x) => x.id === r.product_id);
        (r.track_mode === 'nivel' ? restock : items).push({
          product_id: r.product_id, name: r.name, unit: r.unit, level: p?.stock_level, stock: Number(p?.qty || 0),
          to_buy: req.qty, reason: 'pedido', request: req,
          supplier_id: r.supplier_id ?? null, supplier_name: r.supplier_name ?? null, supplier_kind: r.supplier_kind ?? 'compra',
        });
      }
    }
  }
  return { entries, items, covered, restock, requests, products, incoming };
}

// "Por encomendar" automático: linhas de fornecedores de encomenda que ainda faltam, agrupadas por fornecedor
export function toOrderGroups(items, restock) {
  const lines = [...items, ...restock].filter((l) => l.supplier_kind === 'encomenda' && (l.to_buy == null || l.to_buy > 0));
  const groups = new Map();
  for (const l of lines) {
    const k = l.supplier_id || 0;
    if (!groups.has(k)) groups.set(k, { supplier_id: l.supplier_id, supplier_name: l.supplier_name, items: [] });
    groups.get(k).items.push({ product_id: l.product_id, name: l.name, unit: l.unit, qty: l.to_buy, level: l.level || null, reason: l.reason });
  }
  return [...groups.values()].sort((a, b) => (a.supplier_name || '').localeCompare(b.supplier_name || '', 'pt'));
}

// Stock baixo (urgente): o que não chega para hoje e amanhã segundo o plano; produtos que não estão no plano
// destes dois dias contam se estão abaixo do mínimo; produtos por nível em "pouco" / "acabou".
export async function urgentLow(q, todayYmd, products) {
  const tomorrow = addDays(todayYmd, 1);
  const weeks = [...new Set([mondayOf(todayYmd), mondayOf(tomorrow)])];
  const rows = [];
  for (const w of weeks) rows.push(...(await entriesOfWeek(q, w)));
  const days = rows.filter((e) => e.date === todayYmd || e.date === tomorrow);
  const versions = groupVersions(await q('SELECT recipe_id, valid_from, product_id, qty FROM recipe_items'));
  const need = await requiredFor(q, days, versions);
  const out = [];
  for (const p of products) {
    if (p.track_mode === 'nivel') {
      if ((p.stock_level ?? 'ok') !== 'ok') out.push({ ...p, level: p.stock_level });
      continue;
    }
    const n = round3(need.get(p.id) || 0);
    const stock = Number(p.qty);
    if (n > 0 && stock < n) out.push({ ...p, level: null, need_2d: n, missing: round3(n - stock), reason: 'plano' });
    else if (n === 0 && stock < Number(p.min_qty)) out.push({ ...p, level: null, reason: 'minimo' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'pt'));
}
