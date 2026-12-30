// Verificação de preços no telemóvel: as mesmas regras do servidor (backend/src/lib/pricing.js),
// para avisar logo na loja, mesmo sem rede. O servidor volta a verificar ao sincronizar.
export const PRICE_MAX_UNIT = 100;       // por kg/l/un: a partir daqui é recusado
export const PRICE_CONFIRM_TOTAL = 300;  // total da linha a partir do qual pede confirmação
export const PRICE_CONFIRM_RATIO = 1.3;  // +30% (ou -30%) do último preço: pede confirmação
export const PRICE_REFUSE_RATIO = 3;     // 3x (ou um terço) do último preço: recusado

const eur = (n) => `${(Math.round(n * 100) / 100).toFixed(2).replace('.', ',')} €`;

// lastPrice: último preço pago (ou custo médio) que veio com a lista de compras.
// -> { level: 'ok' | 'confirm' | 'refuse', reasons: [texto] }
export function checkPrice({ unitPrice, qty, lastPrice = null, unit = 'unidade', name = '' }) {
  const p = Number(unitPrice);
  const pre = name ? `${name}: ` : '';
  if (!(p > 0)) return { level: 'ok', reasons: [] };
  if (p >= PRICE_MAX_UNIT) return { level: 'refuse', reasons: [`${pre}${eur(p)} por ${unit} é demasiado alto. Corrija o valor que pagou.`] };
  const ref = Number(lastPrice) > 0 ? Number(lastPrice) : null;
  if (ref && p >= ref * PRICE_REFUSE_RATIO) return { level: 'refuse', reasons: [`${pre}${eur(p)} por ${unit} é mais do triplo do último preço (${eur(ref)}). Corrija o valor que pagou.`] };
  if (ref && p <= ref / PRICE_REFUSE_RATIO) return { level: 'refuse', reasons: [`${pre}${eur(p)} por ${unit} é menos de um terço do último preço (${eur(ref)}). Corrija o valor que pagou.`] };
  const reasons = [];
  if (ref && p > ref * PRICE_CONFIRM_RATIO) reasons.push(`${pre}${eur(p)} por ${unit} parece alto (último: ${eur(ref)}). Confirme o valor que pagou.`);
  else if (ref && p <= ref * 0.7) reasons.push(`${pre}${eur(p)} por ${unit} parece baixo (último: ${eur(ref)}). Confirme o valor que pagou.`);
  const total = p * Number(qty || 0);
  if (total >= PRICE_CONFIRM_TOTAL) reasons.push(`${pre}o total é ${eur(total)}. Confirme o valor que pagou.`);
  return reasons.length ? { level: 'confirm', reasons } : { level: 'ok', reasons: [] };
}
