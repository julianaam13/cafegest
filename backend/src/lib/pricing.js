import { HttpError } from './errors.js';
// Verificação de preços: apanha erros de escrita (ex.: alface a 200 €) sem incomodar o uso normal.
// Compara com o ÚLTIMO preço pago pelo mesmo produto (ou o custo médio, se ainda não houver preços).
// Os limites são constantes: mude-os aqui (o telemóvel usa os mesmos, em frontend/src/lib/priceCheck.js).
export const PRICE_MAX_UNIT = 100;       // preço por unidade (kg, l, un...) a partir do qual é recusado
export const PRICE_CONFIRM_TOTAL = 300;  // total da linha (preço x quantidade) a partir do qual pede confirmação
export const PRICE_CONFIRM_RATIO = 1.3;  // mais de 30% acima (ou 30% ou mais abaixo) do último preço: pede confirmação
export const PRICE_REFUSE_RATIO = 3;     // 3 vezes acima (ou um terço ou menos) do último preço: recusado
export const SALE_MAX = 100;             // preço de venda (produto, artigo ou prato) a partir do qual é recusado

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
  else if (ref && p <= ref * 0.7) reasons.push(`${eur(p)} por ${unit} parece baixo (${refTxt}: ${eur(ref)}). Confirme o valor que pagou.`);
  const total = p * Number(qty || 0);
  if (total >= PRICE_CONFIRM_TOTAL) reasons.push(`O total é ${eur(total)}. Confirme o valor que pagou.`);
  return reasons.length ? { level: 'confirm', reasons, ref } : { level: 'ok', reasons: [], ref };
}

// Custo e preço de venda de um produto, artigo feito no café ou prato (formulários do gerente):
//  - custo por unidade >= PRICE_MAX_UNIT ou preço de venda >= SALE_MAX: recusado (erro de escrita)
//  - custo 3 vezes ou mais acima do preço de venda: recusado (um dos dois está errado)
//  - vende abaixo do custo: pede confirmação
// -> { level, reasons }
export function checkSalePrice({ salePrice = null, unitCost = null, unit = 'unidade', costLabel = 'custo' }) {
  const price = Number(salePrice) > 0 ? Number(salePrice) : null;
  const cost = Number(unitCost) > 0 ? Number(unitCost) : null;
  if (cost && cost >= PRICE_MAX_UNIT) return { level: 'refuse', reasons: [`${eur(cost)} por ${unit} de ${costLabel} é demasiado alto. Corrija o valor.`] };
  if (price && price >= SALE_MAX) return { level: 'refuse', reasons: [`${eur(price)} de preço de venda é demasiado alto. Corrija o valor.`] };
  if (price && cost && cost >= price * PRICE_REFUSE_RATIO) {
    return { level: 'refuse', reasons: [`O ${costLabel} (${eur(cost)}) é mais do triplo do preço de venda (${eur(price)}). Um dos valores está errado.`] };
  }
  if (price && cost && price < cost) return { level: 'confirm', reasons: [`Vende abaixo do ${costLabel}: custa ${eur(cost)} e vende a ${eur(price)}. Confirme os valores.`] };
  return { level: 'ok', reasons: [] };
}

// Aplica o resultado de uma verificação: recusa (400) ou pede confirmação (409, nada é gravado até confirmar)
export function enforcePrice(check, confirmed) {
  if (check.level === 'refuse') throw new HttpError(400, check.reasons[0]);
  if (check.level === 'confirm' && !confirmed) throw new HttpError(409, check.reasons.join(' '), { code: 'PRICE_CONFIRM', reasons: check.reasons });
}

// Últimos preços pagos por um produto (do mais recente para o mais antigo)
export async function recentPrices(q, productId, limit = 10) {
  const rows = await q('SELECT unit_price FROM price_log WHERE product_id = ? ORDER BY id DESC LIMIT ?', [productId, limit]);
  return rows.map((r) => Number(r.unit_price));
}
