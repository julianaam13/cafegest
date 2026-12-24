// Regras de negócio puras (sem acesso à base de dados) -> fáceis de testar.

import { HttpError } from './errors.js';

export const MOVEMENT_TYPES = ['entrada', 'saida', 'perda', 'ajuste'];

export const round3 = (n) => Math.round(n * 1000) / 1000;
const fmt = (n) => String(round3(n)).replace('.', ',');

// ---------- Stock ----------

// Devolve a nova quantidade em stock após um movimento. Nunca fica negativa.
//  entrada: soma | saida / perda: subtrai | ajuste: define a contagem real
export function applyMovement(current, type, qty) {
  if (!MOVEMENT_TYPES.includes(type)) throw new HttpError(400, 'Tipo de movimento inválido');
  const cur = Number(current);
  let next;
  if (type === 'entrada') next = cur + qty;
  else if (type === 'ajuste') next = qty;
  else next = cur - qty;
  next = round3(next);
  if (next < 0) {
    throw new HttpError(400, `Stock insuficiente: existem ${fmt(cur)} e tentou retirar ${fmt(qty)}`);
  }
  return next;
}

// Stock baixo: por quantidade, abaixo do mínimo; por nível (sal, açúcar...), "pouco" ou "acabou"
export const LEVELS = ['ok', 'pouco', 'acabou'];
export const isLevelProduct = (p) => p.track_mode === 'nivel';
export const isLowStock = (p) => (isLevelProduct(p) ? (p.stock_level ?? 'ok') !== 'ok' : Number(p.qty) < Number(p.min_qty));

// ---------- Datas ----------

const parseYmd = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

export function daysBetween(fromYmd, toYmd) {
  return Math.round((parseYmd(toYmd) - parseYmd(fromYmd)) / 86400000);
}

// Estado da validade: expirado | a_expirar (<= warnDays) | ok | null (sem validade)
export function expiryStatus(expiryYmd, todayYmd, warnDays = 7) {
  if (!expiryYmd) return null;
  const days = daysBetween(todayYmd, expiryYmd);
  if (days < 0) return { status: 'expirado', days };
  if (days <= warnDays) return { status: 'a_expirar', days };
  return { status: 'ok', days };
}

// Prazo "dura N dias" (bolos, pão...): conta a partir da última entrega.
// -> null (sem prazo, sem entrega registada ou sem stock) | { status: 'ok' | 'ultimo_dia' | 'passou', age, days }
export function shelfStatus(lastDeliveryYmd, shelfDays, todayYmd, qty = 1) {
  if (!shelfDays || !lastDeliveryYmd || !(Number(qty) > 0)) return null;
  const age = daysBetween(String(lastDeliveryYmd).slice(0, 10), todayYmd);
  const days = Number(shelfDays);
  if (age > days) return { status: 'passou', age, days };
  if (age === days) return { status: 'ultimo_dia', age, days };
  return { status: 'ok', age, days };
}

// Segunda-feira da semana a que a data pertence
export function mondayOf(ymd) {
  const t = parseYmd(ymd);
  const dow = new Date(t).getUTCDay(); // 0 = domingo
  const back = (dow + 6) % 7;
  return new Date(t - back * 86400000).toISOString().slice(0, 10);
}

// ---------- Planeamento e lista de compras ----------

// entries:     [{ recipe_id, portions }]
// recipeItems: [{ recipe_id, product_id, qty }]   (qty por dose)
// products:    [{ id, name, unit, qty, min_qty, supplier_id, supplier_name, track_mode, stock_level, order_qty }]
// incoming:    { [product_id]: quantidade já encomendada e ainda não recebida }
//
// Necessário = o que o plano gasta + o mínimo que tem de ficar - o que há em stock.
// O que já está encomendado (por encomendar ou encomendado) conta como stock a chegar:
//  - se cobre tudo, o produto sai da lista ("covered");
//  - se cobre só parte, fica o que ainda falta.
// Produtos controlados por nível (sal, açúcar...) não entram aqui: ver computeLevelRestock.
export function computeShoppingPlan({ entries, recipeItems, products, incoming = {} }) {
  const itemsByRecipe = new Map();
  for (const ri of recipeItems) {
    if (!itemsByRecipe.has(ri.recipe_id)) itemsByRecipe.set(ri.recipe_id, []);
    itemsByRecipe.get(ri.recipe_id).push(ri);
  }

  const required = new Map();
  for (const e of entries) {
    for (const ri of itemsByRecipe.get(e.recipe_id) || []) {
      required.set(ri.product_id, (required.get(ri.product_id) || 0) + Number(ri.qty) * Number(e.portions));
    }
  }

  const items = [];
  const covered = [];
  for (const p of products) {
    if (isLevelProduct(p) || p.track_mode === 'sem_stock') continue;
    const req = round3(required.get(p.id) || 0);
    const stock = Number(p.qty);
    const min = Number(p.min_qty);
    const need = round3(Math.max(0, req + min - stock));
    if (need <= 0) continue;

    const inc = round3(Number(incoming[p.id] || 0));
    const net = round3(Math.max(0, need - inc));
    if (net <= 0) {
      covered.push({ product_id: p.id, name: p.name, unit: p.unit, incoming: inc });
      continue;
    }

    let reason;
    if (req > stock) reason = 'falta_plano'; // não chega para o plano
    else if (req > 0 && stock - req < min) reason = 'abaixo_minimo_apos_plano';
    else reason = 'stock_baixo';

    // Compra-se o que falta para o plano da semana + o mínimo extra (sem "quantidade habitual")
    const toBuy = net;

    items.push({
      product_id: p.id,
      name: p.name,
      unit: p.unit,
      stock,
      min_qty: min,
      required: req,
      missing_for_plan: round3(Math.max(0, req - stock)),
      needed: need,
      incoming: inc,
      to_buy: toBuy,
      reason,
      supplier_id: p.supplier_id ?? null,
      supplier_name: p.supplier_name ?? null,
      supplier_kind: p.supplier_kind ?? 'compra', // sem fornecedor = compra (vai-se à loja)
    });
  }

  const bySupplier = (a, b) =>
    (a.supplier_name || '￿').localeCompare(b.supplier_name || '￿', 'pt') || a.name.localeCompare(b.name, 'pt');
  items.sort(bySupplier);
  return { items, covered };
}

// Compatível com o uso anterior: só devolve a lista de itens a comprar
export function computeShoppingList(args) {
  return computeShoppingPlan(args).items;
}

// Produtos controlados por nível: aparecem para repor quando estão "pouco" ou "acabou",
// a menos que já exista uma encomenda em curso.
export function computeLevelRestock({ products, incoming = {} }) {
  return products
    .filter((p) => isLevelProduct(p) && (p.stock_level ?? 'ok') !== 'ok' && !Number(incoming[p.id] || 0))
    .map((p) => ({
      product_id: p.id,
      name: p.name,
      unit: p.unit,
      level: p.stock_level,
      to_buy: null, // sem número: quem compra escreve quanto comprou (ou o gerente faz um pedido com quantidade)
      supplier_id: p.supplier_id ?? null,
      supplier_name: p.supplier_name ?? null,
      supplier_kind: p.supplier_kind ?? 'compra',
    }))
    .sort((a, b) => (a.supplier_name || '￿').localeCompare(b.supplier_name || '￿', 'pt') || a.name.localeCompare(b.name, 'pt'));
}

// ---------- Estatísticas de vendas ----------

// rows: [{ product_id, name, sold, leftover, days, sellout_days }]
export function summarizeProductStats(rows) {
  const products = rows.map((r) => {
    const sold = Number(r.sold);
    const leftover = Number(r.leftover);
    const produced = sold + leftover;
    const days = Number(r.days);
    const selloutDays = Number(r.sellout_days);
    return {
      product_id: r.product_id,
      name: r.name,
      sold,
      leftover,
      days,
      avg_sold_per_day: days ? Math.round((sold / days) * 10) / 10 : 0,
      waste_rate: produced ? Math.round((leftover / produced) * 1000) / 10 : 0, // %
      sellout_days: selloutDays,
      sellout_rate: days ? Math.round((selloutDays / days) * 1000) / 10 : 0, // %
    };
  });

  const bySold = [...products].sort((a, b) => b.sold - a.sold);
  return {
    products: bySold,
    top: bySold.slice(0, 5),
    bottom: [...bySold].reverse().slice(0, 5),
    // esgotam com frequência: esgotou em >= 30% dos dias (mín. 5 dias de registo)
    frequent_sellouts: products.filter((p) => p.days >= 5 && p.sellout_rate >= 30).sort((a, b) => b.sellout_rate - a.sellout_rate),
    // sobram em excesso: >= 20% do produzido/comprado ficou por vender
    excess: products.filter((p) => p.waste_rate >= 20).sort((a, b) => b.waste_rate - a.waste_rate),
  };
}

// ---------- Produtos sazonais ----------

// history: [{ year, bought, sold, leftover }]  (um produto, uma época)
// Sugere a quantidade a encomendar no ano targetYear:
//  - média ponderada das VENDAS dos últimos 3 anos (pesos 3, 2, 1: o mais recente conta mais)
//  - margem de segurança de 5%; sobe para 15% se no último ano esgotou (procura pode ter sido maior)
const fmt2 = (n) => (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');

export function suggestSeasonalOrder(history, targetYear, { maxYears = 3 } = {}) {
  const past = history
    .filter((h) => h.year < targetYear)
    .sort((a, b) => b.year - a.year)
    .slice(0, maxYears);

  if (past.length === 0) {
    return { suggested: null, explanation: 'Sem histórico de anos anteriores para sugerir uma quantidade.' };
  }

  const weights = [3, 2, 1];
  let num = 0;
  let den = 0;
  past.forEach((h, i) => { num += weights[i] * Number(h.sold); den += weights[i]; });
  const avgSold = num / den;

  const last = past[0];
  const soldOutLastYear = Number(last.leftover) === 0 && Number(last.sold) > 0;
  const margin = soldOutLastYear ? 0.15 : 0.05;
  const suggested = Math.max(0, Math.ceil(avgSold * (1 + margin) - 1e-9));

  const explanation =
    `Média ponderada de vendas (${past.map((p) => p.year).join(', ')}): ${Math.round(avgSold * 10) / 10}. ` +
    (soldOutLastYear
      ? `Esgotou em ${last.year}, por isso foi somada uma margem de 15%`
      : `Margem de segurança de 5%`) +
    ` (${fmt2(avgSold * (1 + margin))} → ${suggested}).`;

  return {
    suggested,
    based_on_years: past.map((p) => p.year),
    avg_sold: Math.round(avgSold * 10) / 10,
    margin_pct: margin * 100,
    sold_out_last_year: soldOutLastYear,
    last_year: last.year,
    last_bought: Number(last.bought),
    change_vs_last: suggested - Number(last.bought),
    explanation,
  };
}
