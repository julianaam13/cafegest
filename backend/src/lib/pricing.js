// Verificação de preços: apanha erros de escrita (ex.: alface a 200 €) sem incomodar o uso normal.
// Compara com o ÚLTIMO preço pago pelo mesmo produto (ou o custo médio, se ainda não houver preços).
// Os limites são constantes: mude-os aqui (o telemóvel usa os mesmos, em frontend/src/lib/priceCheck.js).
export const PRICE_MAX_UNIT = 100;       // preço por unidade (kg, l, un...) a partir do qual é recusado
export const PRICE_CONFIRM_TOTAL = 500;  // total da linha (preço x quantidade) a partir do qual pede confirmação
export const PRICE_CONFIRM_RATIO = 1.5;  // mais de 50% acima (ou metade ou menos) do último preço: pede confirmação
export const PRICE_REFUSE_RATIO = 3;     // 3 vezes acima (ou um terço ou menos) do último preço: recusado

export function median(list) {
  const a = list.map(Number).filter((n) => Number.isFinite(n)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

const eur = (n) => `${(Math.round(n * 100) / 100).toFixed(2).replace('.', ',')} €`;

// history: últimos preços pagos, do mais recente para o mais antigo.
// -> { level: 'ok' | 'confirm' | 'refuse', reasons: [texto], ref }
export function checkPrice({ unitPrice, qty, history = [], unitCost = null, unit = 'unidade' }) {
  const p = Number(unitPrice);
  if (!(p > 0)) return { level: 'ok', reasons: [] };
  if (p >= PRICE_MAX_UNIT) {
    return { level: 'refuse', reasons: [`${eur(p)} por ${unit} é demasiado alto. Corrija o valor que pagou.`] };
  }
  const last = history.map(Number).find((n) => n > 0);
  const ref = last || (Number(unitCost) > 0 ? Number(unitCost) : null);
  const refTxt = last ? 'o último preço' : 'o custo médio';
  if (ref) {
    if (p >= ref * PRICE_REFUSE_RATIO) return { level: 'refuse', ref, reasons: [`${eur(p)} por ${unit} é mais do triplo d${refTxt.slice(1)} (${eur(ref)}). Corrija o valor que pagou.`] };
    if (p <= ref / PRICE_REFUSE_RATIO) return { level: 'refuse', ref, reasons: [`${eur(p)} por ${unit} é menos de um terço d${refTxt.slice(1)} (${eur(ref)}). Corrija o valor que pagou.`] };
  }
  const reasons = [];
  if (ref && p > ref * PRICE_CONFIRM_RATIO) reasons.push(`${eur(p)} por ${unit} parece alto (${refTxt}: ${eur(ref)}). Confirme o valor que pagou.`);
  else if (ref && p <= ref / 2) reasons.push(`${eur(p)} por ${unit} parece baixo (${refTxt}: ${eur(ref)}). Confirme o valor que pagou.`);
  const total = p * Number(qty || 0);
  if (total >= PRICE_CONFIRM_TOTAL) reasons.push(`O total é ${eur(total)}. Confirme o valor que pagou.`);
  return reasons.length ? { level: 'confirm', reasons, ref } : { level: 'ok', reasons: [], ref };
}

// Últimos preços pagos por um produto (do mais recente para o mais antigo)
export async function recentPrices(q, productId, limit = 10) {
  const rows = await q('SELECT unit_price FROM price_log WHERE product_id = ? ORDER BY id DESC LIMIT ?', [productId, limit]);
  return rows.map((r) => Number(r.unit_price));
}
