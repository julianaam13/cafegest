// Sugestão de doses a partir das vendas reais: para cada prato planeado (de hoje em diante), olha para
// as vendas desse prato no mesmo dia da semana nas últimas 4 semanas. Precisa de pelo menos 2 registos.
//  - vende tanto ou mais do que está planeado, ou esgotou (vendido >= planeado) 2+ vezes -> aumentar
//  - vende em média 80% ou menos do planeado (e a diferença é de 2+ doses) -> diminuir
import { addDays } from './recipeVersions.js';

export const WEEKS_BACK = 4;
export const MIN_RECORDS = 2;

// entries: [{ date, recipe_id, name, portions }]
// sold: Map('recipeId:AAAA-MM-DD' -> vendidos); planned: Map('recipeId:AAAA-MM-DD' -> doses planeadas nesse dia)
export function suggestDoses({ entries, sold, planned, today }) {
  const out = [];
  for (const e of entries) {
    const P = Number(e.portions);
    const hist = [];
    for (let w = 1; w <= WEEKS_BACK; w += 1) {
      const d = addDays(e.date, -7 * w);
      if (d >= today) continue;
      const k = `${e.recipe_id}:${d}`;
      if (!sold.has(k)) continue; // sem registo de vendas nesse dia: não conta
      hist.push({ date: d, sold: sold.get(k), planned: planned.get(k) });
    }
    if (hist.length < MIN_RECORDS) continue;
    const avg = Math.round((hist.reduce((n, h) => n + h.sold, 0) / hist.length) * 10) / 10;
    const soldOut = hist.filter((h) => h.planned && h.sold >= h.planned).length;
    let suggested = null;
    let reason = null;
    if (soldOut >= 2 || avg >= P) {
      suggested = Math.max(P + 1, Math.ceil(Math.max(avg, P) * 1.15));
      reason = soldOut >= 2 ? 'esgotou' : 'vende_mais';
    } else if (avg <= P * 0.8 && P - avg >= 2) {
      suggested = Math.max(1, Math.ceil(avg * 1.1));
      reason = 'sobra';
    }
    if (suggested === null || suggested === P) continue;
    out.push({ date: e.date, recipe_id: e.recipe_id, name: e.name, planned: P, avg_sold: avg, records: hist.length, sold_out: soldOut, suggested, reason });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name, 'pt')));
}
