// Às 9h de cada dia sai do stock o que o plano desse dia usa (as doses planeadas, vendam-se ou não).
// Se o servidor estiver desligado às 9h, a saída é feita quando voltar a ligar (também a dos dias em falta,
// até 14 dias para trás). Cada dia sai uma só vez (tabela plan_consumption).
import { applyStockMovement } from './stock.js';
import { needBetween } from './shopping.js';
import { addDays } from './recipeVersions.js';
import { round3 } from './logic.js';

export const CONSUME_HOUR = 9;

// Data (AAAA-MM-DD) e hora no fuso do café
export function localNow(tz, now = new Date()) {
  const date = now.toLocaleDateString('sv-SE', { timeZone: tz });
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(now)) % 24;
  return { date, hour };
}

const SYSTEM = { id: null, username: 'sistema' };
const label = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

// Tira do stock o que o plano de um dia usa. Se não houver o suficiente, tira o que há (o stock nunca fica negativo).
export async function consumeDay(db, day) {
  return db.tx(async (q) => {
    const done = await q('SELECT 1 AS x FROM plan_consumption WHERE plan_date = ? FOR UPDATE', [day]);
    if (done.length) return 0;
    const need = await needBetween(q, day, day);
    let n = 0;
    for (const [productId, x] of need) {
      const rows = await q("SELECT qty FROM products WHERE id = ? AND track_mode = 'quantidade'", [productId]);
      if (!rows.length) continue;
      const qty = round3(Math.min(x.qty, Number(rows[0].qty)));
      if (qty <= 0) continue;
      await applyStockMovement(q, { productId, type: 'saida', qty, note: `Plano de ${label(day)}`, user: SYSTEM });
      n++;
    }
    await q('INSERT INTO plan_consumption (plan_date) VALUES (?)', [day]);
    return n;
  });
}

export async function runPlanConsumption(db, config, logger, now = new Date()) {
  const { date, hour } = localNow(config.timezone, now);
  const target = hour >= CONSUME_HOUR ? date : addDays(date, -1);
  const last = (await db.query('SELECT MAX(plan_date) AS d FROM plan_consumption'))[0]?.d;
  let day = last ? addDays(String(last).slice(0, 10), 1) : target;
  if (day < addDays(target, -14)) day = addDays(target, -14);
  for (; day <= target; day = addDays(day, 1)) {
    const n = await consumeDay(db, day);
    logger?.info('plan_consumed', { day, products: n });
  }
}
