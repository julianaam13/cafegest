// Custos, lucro e necessidades de ingredientes: funções puras (fáceis de testar).

const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;
const num = (x) => (x === null || x === undefined || x === '' ? null : Number(x));

// Custo médio por unidade depois de entrar mais produto: média ponderada pelas quantidades.
// Sem preço novo mantém o custo; sem custo anterior (ou sem stock) fica o preço novo.
export function weightedAvgCost(oldCost, oldQty, addQty, price) {
  const p = num(price);
  const c = num(oldCost);
  if (p === null || !(p >= 0)) return c;
  const q = Number(oldQty) || 0;
  if (c === null || q <= 0) return Math.round(p * 10000) / 10000;
  const total = q + Number(addQty);
  return Math.round(((c * q + p * Number(addQty)) / total) * 10000) / 10000;
}

// Custo de uma dose: soma(qtd por dose x custo unitário). `missing` = ingredientes sem custo conhecido.
export function recipeCost(items) {
  let cost = 0;
  let missing = 0;
  for (const it of items) {
    const c = num(it.unit_cost);
    if (c === null) { missing += 1; continue; }
    cost += Number(it.qty) * c;
  }
  return { cost: r2(cost), missing };
}

// Lucro por prato num intervalo. recipes: [{id, name, sale_price, items:[{qty, unit_cost}]}], sold: Map(id -> pratos)
export function profitRows(recipes, sold) {
  const rows = recipes.map((r) => {
    const qty = Number(sold.get(r.id) || 0);
    const { cost: perDish, missing } = recipeCost(r.items);
    const price = num(r.sale_price);
    const revenue = price === null ? null : r2(qty * price);
    const cost = r2(qty * perDish);
    const profit = revenue === null ? null : r2(revenue - cost);
    const margin = revenue && revenue > 0 ? r2((profit / revenue) * 100) : null;
    return { recipe_id: r.id, name: r.name, sold: qty, sale_price: price, cost_per_dish: perDish, missing_costs: missing, revenue, cost, profit, margin };
  }).filter((x) => x.sold > 0);
  const known = rows.filter((x) => x.revenue !== null);
  const totals = {
    sold: rows.reduce((a, x) => a + x.sold, 0),
    revenue: r2(known.reduce((a, x) => a + x.revenue, 0)),
    cost: r2(known.reduce((a, x) => a + x.cost, 0)),
  };
  totals.profit = r2(totals.revenue - totals.cost);
  totals.margin = totals.revenue > 0 ? r2((totals.profit / totals.revenue) * 100) : null;
  return { rows: rows.sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity)), totals };
}

// Pratos por semana de uma receita: média real das vendas (últimos `weeks` semanas) se existir,
// senão a estimativa do gerente.
export function weeklyPortions({ soldInPeriod, weeks, estimate }) {
  if (Number(soldInPeriod) > 0) return { portions: Math.round((Number(soldInPeriod) / weeks) * 10) / 10, source: 'vendas' };
  if (Number(estimate) > 0) return { portions: Number(estimate), source: 'estimativa' };
  return { portions: 0, source: 'sem dados' };
}

// Ingredientes por semana (por receita e total por produto), comparados com o stock.
// recipes: [{id, name, portions, source, items:[{product_id, name, unit, qty, unit_cost}]}]
export function weeklyNeeds(recipes, stockById) {
  const byProduct = new Map();
  const out = recipes.map((r) => {
    const items = r.items.map((it) => {
      const perWeek = r3(Number(it.qty) * r.portions);
      const cur = byProduct.get(it.product_id) || { product_id: it.product_id, name: it.name, unit: it.unit, per_week: 0, unit_cost: num(it.unit_cost) };
      cur.per_week = r3(cur.per_week + perWeek);
      byProduct.set(it.product_id, cur);
      return { product_id: it.product_id, name: it.name, unit: it.unit, per_dose: Number(it.qty), per_week: perWeek };
    });
    return { recipe_id: r.id, name: r.name, portions: r.portions, source: r.source, items };
  });
  const totals = [...byProduct.values()].map((p) => {
    const stock = stockById.get(p.product_id) ?? 0;
    const cost = p.unit_cost === null ? null : r2(p.per_week * p.unit_cost);
    return { ...p, stock: Number(stock), missing: r3(Math.max(0, p.per_week - Number(stock))), week_cost: cost };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  return { recipes: out, totals };
}

// "Vou fazer X para N pessoas": o que é preciso, o que há e o que falta comprar.
export function cookNeeds(items, portions, stockById) {
  return items.map((it) => {
    const need = r3(Number(it.qty) * portions);
    if (!it.product_id) return { ...it, need, stock: null, missing: need, status: 'sem_produto' };
    if (it.unit_mismatch) return { ...it, need, stock: Number(stockById.get(it.product_id) ?? 0), missing: null, status: 'rever_unidade' };
    const stock = Number(stockById.get(it.product_id) ?? 0);
    const missing = r3(Math.max(0, need - stock));
    return { ...it, need, stock, missing, status: missing > 0 ? 'falta' : 'ok' };
  });
}

// Extrai o prato e o número de doses de uma frase: "vou fazer carne alentejana para 12 pessoas".
export function parseCookText(text) {
  let t = String(text || '').trim().replace(/\s+/g, ' ');
  let portions = 1;
  const m = /\b(?:para|x|de)?\s*(\d{1,3})\s*(?:pessoas?|doses?|pratos?|por[cç][oõ]es|por[cç]ao|comensais|clientes)\b/i.exec(t);
  if (m) { portions = Math.min(500, Math.max(1, Number(m[1]))); t = t.replace(m[0], ' '); }
  const name = t.replace(/^\s*(?:hoje\s+)?(?:vou|vamos|quero|preciso de|preciso)\s+(?:fazer|cozinhar|preparar|confecionar)\s+/i, '')
    .replace(/^\s*(?:fazer|cozinhar|preparar)\s+/i, '')
    .replace(/\s+(?:para|pra)\s*$/i, '').replace(/\s+/g, ' ').trim();
  return { name, portions };
}
