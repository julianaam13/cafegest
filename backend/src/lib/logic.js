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

// Produtos por nível (sal, açúcar...): há / pouco / acabou
export const LEVELS = ['ok', 'pouco', 'acabou'];
export const isLevelProduct = (p) => p.track_mode === 'nivel';

// ---------- Datas ----------

const parseYmd = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

export function daysBetween(fromYmd, toYmd) {
  return Math.round((parseYmd(toYmd) - parseYmd(fromYmd)) / 86400000);
}

// Segunda-feira da semana a que a data pertence
export function mondayOf(ymd) {
  const t = parseYmd(ymd);
  const dow = new Date(t).getUTCDay(); // 0 = domingo
  const back = (dow + 6) % 7;
  return new Date(t - back * 86400000).toISOString().slice(0, 10);
}

// Domingo da semana a que a data pertence
export const sundayOf = (ymd) => new Date(parseYmd(mondayOf(ymd)) + 6 * 86400000).toISOString().slice(0, 10);

// ---------- Planeamento, lista de compras e encomendas ----------
//
// "need" = Map(product_id -> { qty, days: [{ date, qty, recipes: [nome, ...] }] }): o que o plano gasta
// num intervalo de dias (de hoje até ao fim da semana, na lista de compras; até ao fim da semana seguinte,
// nas encomendas). incoming = { product_id: quantidade já encomendada e ainda não recebida }.

// Arredonda para cima: unidades inteiras; kg / l à décima. Com embalagem (grade de 24...), embalagens inteiras.
export function roundUp(qty, unit, packSize = null) {
  if (!(qty > 0)) return 0;
  const pack = Number(packSize) || 0;
  if (pack > 0) return round3(Math.ceil(qty / pack - 1e-9) * pack);
  if (unit === 'un') return Math.ceil(qty - 1e-9);
  return round3(Math.ceil(qty * 10 - 1e-9) / 10);
}

const kindOf = (p) => p.supplier_kind ?? 'compra'; // sem fornecedor = compra (vai-se à loja)
const bySupplierThenName = (a, b) =>
  (a.supplier_name || '\uffff').localeCompare(b.supplier_name || '\uffff', 'pt') || a.name.localeCompare(b.name, 'pt');
const supplierOf = (p) => ({ supplier_id: p.supplier_id ?? null, supplier_name: p.supplier_name ?? null, supplier_kind: kindOf(p) });

// Lista de compras (supermercado): o que o plano ainda gasta até ao fim da semana - stock - já encomendado.
// Os produtos de encomenda não entram (só se o gerente os pedir: ver os pedidos).
export function computeChecklist({ products, need, incoming = {} }) {
  const items = [];
  const covered = [];
  for (const p of products) {
    if (p.track_mode !== 'quantidade' || kindOf(p) !== 'compra') continue;
    const n = need.get(p.id);
    const req = round3(n?.qty || 0);
    const stock = Number(p.qty);
    if (req <= stock) continue;
    const inc = round3(Number(incoming[p.id] || 0));
    const net = round3(req - stock - inc);
    if (net <= 0) { covered.push({ product_id: p.id, name: p.name, unit: p.unit, incoming: inc }); continue; }
    items.push({
      product_id: p.id, name: p.name, unit: p.unit, stock, required: req, incoming: inc,
      to_buy: roundUp(net, p.unit), reason: 'plano', days: n?.days || [], ...supplierOf(p),
    });
  }
  items.sort(bySupplierThenName);
  return { items, covered };
}

// Produtos por nível que estão "pouco" ou "acabou" (sem quantidade: pergunta-se ao gerente)
export function computeLevelRestock({ products, incoming = {}, kind = 'compra' }) {
  return products
    .filter((p) => isLevelProduct(p) && kindOf(p) === kind && (p.stock_level ?? 'ok') !== 'ok' && !Number(incoming[p.id] || 0))
    .map((p) => ({ product_id: p.id, name: p.name, unit: p.unit, level: p.stock_level, to_buy: null, reason: 'nivel', ...supplierOf(p) }))
    .sort(bySupplierThenName);
}

// Sugestões de encomenda (fornecedores que entregam à segunda, com a encomenda feita à sexta).
// A encomenda só chega no dia da entrega: o que falta até lá não se resolve com ela (vê-se no Stock baixo).
// Por isso conta-se o que vai haver nesse dia e pede-se o que falta para os dias seguintes (até à entrega seguinte):
//  - produtos do plano: plano da entrega até ao domingo seguinte - (stock que sobra até à entrega + já encomendado);
//  - produtos de balcão (bebidas, gelados...): vendas médias por dia x 7 - (stock que sobra até à entrega + já encomendado);
//  - por nível: "pouco" / "acabou", sem quantidade.
// needBefore = o que o plano gasta até à véspera da entrega | daysBefore = dias até à entrega
// Os fornecedores de todos os dias (pão, bolos) e as entregas diárias combinadas não entram.
export const isDaily = (p) => (p.delivery_mode ?? 'semanal') === 'diario' || Number(p.daily_qty) > 0;
export function computeOrderSuggestions({ products, need, needBefore = new Map(), incoming = {}, avgPerDay = new Map(), daysBefore = 0, rangeDays = 7 }) {
  const out = [];
  for (const p of products) {
    if (kindOf(p) !== 'encomenda' || isDaily(p)) continue;
    if (isLevelProduct(p)) {
      if ((p.stock_level ?? 'ok') !== 'ok' && !Number(incoming[p.id] || 0)) out.push({ product_id: p.id, name: p.name, unit: p.unit, qty: null, level: p.stock_level, source: 'nivel', ...supplierOf(p) });
      continue;
    }
    if (p.track_mode !== 'quantidade') continue;
    const stock = Number(p.qty);
    const inc = round3(Number(incoming[p.id] || 0));
    const pack = { pack_size: p.pack_size == null ? null : Number(p.pack_size), pack_name: p.pack_name ?? null };
    const n = need.get(p.id);
    const before = needBefore.get(p.id);
    if ((n && n.qty > 0) || (before && before.qty > 0)) {
      if (!n || !(n.qty > 0)) continue;
      const atDelivery = round3(Math.max(0, stock - (before?.qty || 0)) + inc);
      const net = round3(n.qty - atDelivery);
      if (net > 0) out.push({ product_id: p.id, name: p.name, unit: p.unit, qty: roundUp(net, p.unit, p.pack_size), source: 'plano', required: round3(n.qty), stock, incoming: inc, at_delivery: atDelivery, days: n.days, ...pack, ...supplierOf(p) });
      continue;
    }
    const avg = Number(avgPerDay.get(p.id) || 0);
    if (Number(p.for_sale) === 1 && avg > 0) {
      const atDelivery = round3(Math.max(0, stock - avg * daysBefore) + inc);
      const net = avg * rangeDays - atDelivery;
      if (net > 0) out.push({ product_id: p.id, name: p.name, unit: p.unit, qty: roundUp(net, p.unit, p.pack_size), source: 'vendas', per_week: Math.round(avg * 7), stock, incoming: inc, at_delivery: Math.floor(atDelivery), ...pack, ...supplierOf(p) });
    }
  }
  return out.sort(bySupplierThenName);
}

// Agrupa linhas por fornecedor
export function groupBySupplier(lines) {
  const groups = new Map();
  for (const l of lines) {
    const k = l.supplier_id || 0;
    if (!groups.has(k)) groups.set(k, { supplier_id: l.supplier_id ?? null, supplier_name: l.supplier_name ?? null, items: [] });
    groups.get(k).items.push(l);
  }
  return [...groups.values()].sort((a, b) => (a.supplier_name || '').localeCompare(b.supplier_name || '', 'pt'));
}

// Stock baixo (urgente):
//  - o plano de hoje (se ainda não saiu do stock) e de amanhã precisa de mais do que há;
//  - produtos de balcão de entrega semanal: o stock não chega até à próxima entrega (segunda).
//    À segunda, o que está a chegar (encomenda de sexta) conta; nos outros dias só chega na entrega.
//  - por nível: "pouco" / "acabou".
// need2d: Map(product_id -> { qty, today: bool }) | avgPerDay: Map(product_id -> vendas médias por dia)
// today / nextDelivery: datas (AAAA-MM-DD); nextDelivery = a próxima segunda (daqui a 1 a 7 dias)
export function computeUrgentLow({ products, need2d, avgPerDay = new Map(), incoming = {}, today = null, nextDelivery = null }) {
  const out = [];
  const daysToDelivery = today && nextDelivery ? daysBetween(today, nextDelivery) : 2;
  const deliveryToday = daysToDelivery === 7; // hoje é segunda: o que foi encomendado chega hoje
  for (const p of products) {
    if (isLevelProduct(p)) {
      if ((p.stock_level ?? 'ok') !== 'ok') out.push({ ...p, level: p.stock_level, reason: 'nivel' });
      continue;
    }
    if (p.track_mode !== 'quantidade' || isDaily(p)) continue;
    const stock = Number(p.qty);
    const n = need2d.get(p.id);
    if (n && n.qty > 0) {
      const inc = Number(incoming[p.id] || 0);
      // já encomendado e chega a tempo (ex.: talho à segunda): não é urgente
      if (stock < n.qty && stock + inc < n.qty) out.push({ ...p, level: null, reason: 'plano', need_2d: round3(n.qty), missing: round3(n.qty - stock - inc), when: n.today ? 'hoje e amanhã' : 'amanhã', incoming: inc });
      continue;
    }
    const avg = Number(avgPerDay.get(p.id) || 0);
    if (Number(p.for_sale) !== 1 || !(avg > 0)) continue;
    const inc = Number(incoming[p.id] || 0);
    const available = stock + (deliveryToday ? inc : 0);
    const needed = avg * daysToDelivery;
    if (available < needed) {
      const daysLeft = Math.floor(available / avg);
      out.push({
        ...p, level: null, reason: 'vendas', incoming: inc,
        days_left: Math.round((available / avg) * 10) / 10,
        runs_out: today ? addDaysYmd(today, daysLeft) : null,
        next_delivery: nextDelivery,
        // para comprar no supermercado até à entrega (à unidade)
        missing: roundUp(needed - available, p.unit),
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'pt'));
}

const addDaysYmd = (ymd, n) => new Date(parseYmd(ymd) + n * 86400000).toISOString().slice(0, 10);
// Próxima entrega dos fornecedores semanais: a próxima segunda (à segunda, a da semana seguinte)
export const nextMonday = (ymd) => addDaysYmd(mondayOf(ymd), 7);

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
      leftover_days: Number(r.leftover_days ?? 0),
      leftover_rate: days ? Math.round((Number(r.leftover_days ?? 0) / days) * 1000) / 10 : 0, // % dos dias em que sobrou
      avg_leftover_per_day: days ? Math.round((leftover / days) * 10) / 10 : 0,
      // "esgotou" e "dispensado" só fazem sentido nos produtos que chegam todos os dias (bolos, pão...)
      daily: r.daily === undefined ? true : Number(r.daily) === 1,
    };
  });

  const bySold = [...products].sort((a, b) => b.sold - a.sold);
  const maxDays = products.reduce((m, p) => Math.max(m, p.days), 0);
  const minDaysBottom = Math.min(7, Math.ceil(maxDays / 2));
  return {
    products: bySold,
    top: bySold.slice(0, 5),
    // menos vendidos: sem os artigos novos. Conta quem tem vendas em pelo menos metade dos dias do período
    // (no máximo 7 dias): nos "7 dias" chegam 4, nos 30 dias ou mais são precisos 7.
    bottom: [...bySold].reverse().filter((p) => p.days >= minDaysBottom).slice(0, 5),
    // esgotam com frequência: esgotou em >= 30% dos dias (mín. 5 dias de registo)
    frequent_sellouts: products.filter((p) => p.daily && p.days >= 5 && p.sellout_rate >= 30).sort((a, b) => b.sellout_rate - a.sellout_rate),
    // sobram muitas vezes: dispensou-se alguma coisa em mais de metade dos dias (mín. 5 dias de registo)
    excess: products.filter((p) => p.daily && p.days >= 5 && p.leftover_rate > 50).sort((a, b) => b.avg_leftover_per_day - a.avg_leftover_per_day),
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
