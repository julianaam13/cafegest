// Verificação de preços: apanha erros de escrita (ex.: alface a 2000 €) sem incomodar o uso normal.
// Os limites são constantes: mude-os aqui.
export const PRICE_MAX_UNIT = 500;      // preço por unidade (kg, l, un) a partir do qual é recusado
export const PRICE_CONFIRM_TOTAL = 500; // total da linha (preço x quantidade) a partir do qual pede confirmação
export const PRICE_DEVIATION = 3;       // mais de 3x acima ou abaixo da mediana dos últimos preços
export const PRICE_DEVIATION_NO_HISTORY = 10; // sem histórico: mais de 10x o custo médio
export const MIN_HISTORY = 3;

export function median(list) {
  const a = list.map(Number).filter((n) => Number.isFinite(n)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

const eur = (n) => `${(Math.round(n * 100) / 100).toFixed(2).replace('.', ',')} €`;

// -> { level: 'ok' | 'confirm' | 'refuse', reasons: [texto] }
export function checkPrice({ unitPrice, qty, history = [], unitCost = null }) {
  const p = Number(unitPrice);
  if (!(p > 0)) return { level: 'ok', reasons: [] };
  if (p >= PRICE_MAX_UNIT) {
    return { level: 'refuse', reasons: [`Preço por unidade de ${eur(p)} é demasiado alto (limite: ${eur(PRICE_MAX_UNIT)}). Confirme se não se enganou numa vírgula.`] };
  }
  const reasons = [];
  const total = p * Number(qty || 0);
  if (total >= PRICE_CONFIRM_TOTAL) reasons.push(`O total da linha é ${eur(total)}.`);

  const prices = history.map(Number).filter((n) => n > 0);
  const med = prices.length >= MIN_HISTORY ? median(prices) : null;
  if (med) {
    if (p > med * PRICE_DEVIATION) reasons.push(`Preço ${eur(p)} muito acima do habitual (mediana dos últimos preços: ${eur(med)}).`);
    else if (p < med / PRICE_DEVIATION) reasons.push(`Preço ${eur(p)} muito abaixo do habitual (mediana dos últimos preços: ${eur(med)}).`);
  } else if (unitCost && Number(unitCost) > 0) {
    const c = Number(unitCost);
    if (p > c * PRICE_DEVIATION_NO_HISTORY || p < c / PRICE_DEVIATION_NO_HISTORY) {
      reasons.push(`Preço ${eur(p)} muito diferente do custo médio atual (${eur(c)}).`);
    }
  }
  return reasons.length ? { level: 'confirm', reasons } : { level: 'ok', reasons: [] };
}

// Últimos preços pagos por um produto (do mais recente para o mais antigo)
export async function recentPrices(q, productId, limit = 10) {
  const rows = await q('SELECT unit_price FROM price_log WHERE product_id = ? ORDER BY id DESC LIMIT ?', [productId, limit]);
  return rows.map((r) => Number(r.unit_price));
}
