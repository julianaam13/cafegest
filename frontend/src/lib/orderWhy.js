import { fmtQty } from './units.js';
import { dayShort } from './recipeTools.jsx';

// Texto do ⓘ de uma sugestão de encomenda / compra: de onde vem a quantidade
export function whyText(l) {
  if (!l) return '';
  if (l.source === 'nivel' || l.level) return `Está "${l.level}" no stock.`;
  if (l.source === 'vendas') {
    const left = l.at_delivery != null ? ` · quando a encomenda chegar devem sobrar ~${fmtQty(l.at_delivery, l.unit)}` : '';
    return `Para a semana a seguir à entrega. Vende ~${l.per_week} por semana · em stock ${fmtQty(l.stock, l.unit)}${l.incoming ? ` · já encomendado ${fmtQty(l.incoming, l.unit)}` : ''}${left}.`;
  }
  const days = (l.days || []).map((d) => `${dayShort(d.date)}: ${fmtQty(d.qty, l.unit)} (${d.recipes.join(', ')})`);
  const tail = [`em stock ${fmtQty(l.stock ?? 0, l.unit)}`];
  if (l.incoming) tail.push(`já encomendado ${fmtQty(l.incoming, l.unit)}`);
  if (l.at_delivery != null) tail.push(`quando a encomenda chegar devem sobrar ~${fmtQty(l.at_delivery, l.unit)}`);
  return `${l.at_delivery != null ? 'Para a semana a seguir à entrega. ' : ''}Necessário para o plano — ${days.join('; ')}. ${tail.join(' · ')}.`;
}

// Nota curta (uma linha) para as listas
export function whyShort(l) {
  if (l.source === 'vendas') return `vende ~${l.per_week}/semana`;
  if (l.source === 'nivel' || l.level) return l.level;
  const d = l.days || [];
  if (!d.length) return '';
  return d.length === 1 ? `para ${dayShort(d[0].date)}` : `${dayShort(d[0].date)} a ${dayShort(d[d.length - 1].date)}`;
}
