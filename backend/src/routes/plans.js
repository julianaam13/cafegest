import crypto from 'node:crypto';
import { Router } from 'express';
import { ah, todayStr } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';
import { computeLevelRestock, computeShoppingPlan, mondayOf } from '../lib/logic.js';
import { addDays, entryDate, groupVersions, versionAt } from '../lib/recipeVersions.js';
import { WEEKS_BACK, suggestDoses } from '../lib/doseSuggestions.js';
import { can } from '../permissions.js';

const fmtDay = (d) => d.split('-').reverse().slice(0, 2).join('/');

// "Revisão" do plano de uma semana: muda sempre que as refeições mudam. Serve para não gravar por cima
// de uma alteração feita entretanto noutro sítio (outro separador, o assistente).
export function planRev(entries) {
  const key = entries.map((e) => `${e.day_of_week}:${e.recipe_id}:${e.portions}`).sort().join('|');
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
}

// Refeições de um dia, para comparar (a ordem não interessa)
const dayKey = (list, day) => list.filter((e) => Number(e.day_of_week) === day)
  .map((e) => `${e.recipe_id}:${e.portions}`).sort().join('|');

// Planeamento semanal de refeições + lista de compras gerada a partir do plano.
// Os dias que já passaram não se alteram.
export default function planRoutes({ db, config, audit, requirePerm }) {
  const r = Router();
  const today = () => todayStr(config?.timezone);

  const weekParam = (raw) => mondayOf(v.date(raw, 'semana'));

  async function weekEntries(q, week) {
    return q(
      `SELECT e.id, e.day_of_week, e.recipe_id, r.name AS recipe_name, r.kind AS recipe_kind, e.portions
         FROM meal_plans p
         JOIN meal_plan_entries e ON e.plan_id = p.id
         JOIN recipes r ON r.id = e.recipe_id
        WHERE p.week_start = ? ORDER BY e.day_of_week, e.id`,
      [week],
    );
  }

  // Sugestões de doses para os pratos planeados de hoje até daqui a 2 semanas (ou só numa semana, com ?week=),
  // comparando com as vendas do mesmo dia da semana nas últimas 4 semanas.
  r.get('/plans/dose-suggestions', requirePerm('plan:write'), ah(async (req, res) => {
    const t = today();
    let from = t;
    let to = addDays(mondayOf(t), 13);
    if (req.query.week) {
      const w = weekParam(req.query.week);
      from = w < t ? t : w;
      to = addDays(w, 6);
    }
    const since = addDays(from, -7 * WEEKS_BACK);
    const rows = await db.query(
      `SELECT DATE_FORMAT(DATE_ADD(p.week_start, INTERVAL e.day_of_week - 1 DAY), '%Y-%m-%d') AS date, e.recipe_id, r.name, e.portions
         FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id JOIN recipes r ON r.id = e.recipe_id
        WHERE DATE_ADD(p.week_start, INTERVAL e.day_of_week - 1 DAY) BETWEEN ? AND ?`,
      [since, to],
    );
    const sales = await db.query("SELECT recipe_id, DATE_FORMAT(sale_date, '%Y-%m-%d') AS d, qty_sold FROM dish_sales WHERE sale_date BETWEEN ? AND ?", [since, t]);
    const sold = new Map(sales.map((x) => [`${x.recipe_id}:${String(x.d).slice(0, 10)}`, Number(x.qty_sold)]));
    const planned = new Map();
    const entries = [];
    for (const x of rows) {
      const d = String(x.date).slice(0, 10);
      if (d < t) planned.set(`${x.recipe_id}:${d}`, (planned.get(`${x.recipe_id}:${d}`) || 0) + Number(x.portions));
      else if (d >= from) entries.push({ date: d, recipe_id: x.recipe_id, name: x.name, portions: Number(x.portions) });
    }
    res.json({ from, to, suggestions: suggestDoses({ entries, sold, planned, today: t }) });
  }));

  r.get('/plans/:week', requirePerm('plan:read'), ah(async (req, res) => {
    const week = weekParam(req.params.week);
    const entries = await weekEntries((sql, p) => db.query(sql, p), week);
    const out = { week_start: week, today: today(), rev: planRev(entries), entries };
    // ?with=items: quantidades de cada prato já multiplicadas pelas doses (para quem cozinha);
    // cada dia usa a versão da receita em vigor nesse dia
    if (req.query.with === 'items' && entries.length) {
      const versions = groupVersions(await db.query(
        `SELECT ri.recipe_id, ri.valid_from, ri.product_id, ri.qty, p.name, p.unit
           FROM recipe_items ri JOIN products p ON p.id = ri.product_id ORDER BY p.name`,
      ));
      out.entries = entries.map((e) => {
        const ver = versionAt(versions.get(e.recipe_id), entryDate(week, e.day_of_week));
        return { ...e, items: (ver?.items || []).map((i) => ({ product_id: i.product_id, name: i.name, unit: i.unit, qty: Math.round(Number(i.qty) * e.portions * 1000) / 1000 })) };
      });
    }
    res.json(out);
  }));

  // Substitui todas as refeições da semana
  r.put('/plans/:week', requirePerm('plan:write'), ah(async (req, res) => {
    const week = weekParam(req.params.week);
    const raw = req.body?.entries;
    if (!Array.isArray(raw)) throw new HttpError(400, 'Indique a lista de refeições (entries)');
    if (raw.length > 100) throw new HttpError(400, 'Demasiadas refeições na semana (máximo 100)');
    const entries = raw.map((e, i) => ({
      day_of_week: v.integer(e?.day_of_week, `refeição ${i + 1}: dia da semana`, { min: 1, max: 7 }),
      recipe_id: v.id(e?.recipe_id, `refeição ${i + 1}: receita`),
      portions: v.integer(e?.portions, `refeição ${i + 1}: doses`, { min: 1, max: 1000 }),
    }));

    const t = today();
    await db.tx(async (q) => {
      const current = await weekEntries(q, week);
      if (req.body?.rev && req.body.rev !== planRev(current)) {
        throw new HttpError(409, 'O plano desta semana foi alterado entretanto. Recarregue para ver a versão atual.', { code: 'PLAN_CHANGED' });
      }
      for (let day = 1; day <= 7; day += 1) {
        const date = entryDate(week, day);
        if (date < t && dayKey(entries, day) !== dayKey(current, day)) {
          throw new HttpError(400, `Não é possível alterar dias que já passaram (${fmtDay(date)}).`);
        }
      }
      await q('INSERT INTO meal_plans (week_start) VALUES (?) ON DUPLICATE KEY UPDATE week_start = week_start', [week]);
      const plan = await q('SELECT id FROM meal_plans WHERE week_start = ?', [week]);
      const planId = plan[0].id;
      await q('DELETE FROM meal_plan_entries WHERE plan_id = ?', [planId]);
      for (const e of entries) {
        await q('INSERT INTO meal_plan_entries (plan_id, day_of_week, recipe_id, portions) VALUES (?, ?, ?, ?)',
          [planId, e.day_of_week, e.recipe_id, e.portions]);
      }
    });
    await audit(req, 'guardar_plano', 'meal_plan', week, `${entries.length} refeições`);
    res.json({ ok: true, week_start: week });
  }));

  // Acrescenta um prato a um ou mais dias (de semanas diferentes, se for preciso).
  // Se o mesmo prato já estiver nesse dia, responde 409 com os conflitos; o pedido repete-se
  // com on_conflict em cada um: 'sum' (soma as doses) ou 'replace' (fica com as doses novas).
  r.post('/plans/entries', requirePerm('plan:write'), ah(async (req, res) => {
    const raw = req.body?.entries;
    if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Indique pelo menos um dia');
    if (raw.length > 60) throw new HttpError(400, 'Demasiados dias de uma só vez (máximo 60)');
    const t = today();
    const list = raw.map((e, i) => {
      const date = v.date(e?.date, `dia ${i + 1}`);
      if (date < t) throw new HttpError(400, `Não é possível acrescentar pratos a dias que já passaram (${fmtDay(date)}).`);
      const onConflict = e?.on_conflict === undefined || e?.on_conflict === null ? null : v.oneOf(e.on_conflict, ['sum', 'replace'], `dia ${i + 1}: o que fazer`);
      return {
        date,
        week: mondayOf(date),
        day_of_week: ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1,
        recipe_id: v.id(e?.recipe_id, `dia ${i + 1}: receita`),
        portions: v.integer(e?.portions, `dia ${i + 1}: doses`, { min: 1, max: 1000 }),
        on_conflict: onConflict,
      };
    });
    const seen = new Set();
    for (const e of list) {
      const k = `${e.date}:${e.recipe_id}`;
      if (seen.has(k)) throw new HttpError(400, `O mesmo prato aparece duas vezes no dia ${fmtDay(e.date)}.`);
      seen.add(k);
    }
    const result = await db.tx(async (q) => {
      const ids = [...new Set(list.map((e) => e.recipe_id))];
      const recs = await q(`SELECT id, name FROM recipes WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
      const names = new Map(recs.map((x) => [x.id, x.name]));
      for (const id of ids) if (!names.has(id)) throw new HttpError(404, 'Receita não encontrada');
      const conflicts = [];
      const found = [];
      for (const e of list) {
        const same = await q(
          `SELECT e.id, e.portions FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id
            WHERE p.week_start = ? AND e.day_of_week = ? AND e.recipe_id = ? ORDER BY e.id`,
          [e.week, e.day_of_week, e.recipe_id],
        );
        found.push(same);
        if (same.length && !e.on_conflict) {
          conflicts.push({ date: e.date, recipe_id: e.recipe_id, recipe_name: names.get(e.recipe_id),
            existing_portions: same.reduce((n, x) => n + Number(x.portions), 0), new_portions: e.portions });
        }
      }
      if (conflicts.length) {
        throw new HttpError(409, 'Este prato já está planeado em algum dos dias escolhidos.', { code: 'PLAN_CONFLICT', conflicts });
      }
      let added = 0; let updated = 0;
      for (const [i, e] of list.entries()) {
        const same = found[i];
        if (same.length) {
          const total = e.on_conflict === 'sum' ? same.reduce((n, x) => n + Number(x.portions), 0) + e.portions : e.portions;
          await q('UPDATE meal_plan_entries SET portions = ? WHERE id = ?', [Math.min(total, 1000), same[0].id]);
          for (const extra of same.slice(1)) await q('DELETE FROM meal_plan_entries WHERE id = ?', [extra.id]);
          updated += 1;
          continue;
        }
        await q('INSERT INTO meal_plans (week_start) VALUES (?) ON DUPLICATE KEY UPDATE week_start = week_start', [e.week]);
        const plan = await q('SELECT id FROM meal_plans WHERE week_start = ?', [e.week]);
        await q('INSERT INTO meal_plan_entries (plan_id, day_of_week, recipe_id, portions) VALUES (?, ?, ?, ?)',
          [plan[0].id, e.day_of_week, e.recipe_id, e.portions]);
        added += 1;
      }
      return { added, updated };
    });
    await audit(req, 'acrescentar_ao_plano', 'meal_plan', list[0].week, list.map((e) => `${e.date} x${e.portions}`).join(', '));
    res.status(201).json({ ok: true, ...result });
  }));

  // Compara o necessário para o plano com o stock e devolve o que falta comprar.
  r.get('/shopping-list', requirePerm('shopping:read'), ah(async (req, res) => {
    const week = weekParam(req.query.week);
    const rawEntries = await db.query(
      `SELECT e.recipe_id, e.portions, e.day_of_week
         FROM meal_plans p JOIN meal_plan_entries e ON e.plan_id = p.id
        WHERE p.week_start = ?`,
      [week],
    );
    // Cada dia usa a versão da receita em vigor nesse dia
    const versions = groupVersions(await db.query('SELECT recipe_id, valid_from, product_id, qty FROM recipe_items'));
    const entries = [];
    const recipeItems = [];
    const usedKeys = new Set();
    for (const e of rawEntries) {
      const ver = versionAt(versions.get(e.recipe_id), entryDate(week, e.day_of_week || 1));
      const key = `${e.recipe_id}@${ver?.valid_from || '-'}`;
      entries.push({ recipe_id: key, portions: e.portions });
      if (ver && !usedKeys.has(key)) {
        usedKeys.add(key);
        for (const it of ver.items) recipeItems.push({ recipe_id: key, product_id: it.product_id, qty: it.qty });
      }
    }
    const products = await db.query(
      `SELECT p.id, p.name, p.unit, p.qty, p.min_qty, p.supplier_id, s.name AS supplier_name, s.kind AS supplier_kind,
              p.track_mode, p.stock_level, p.order_qty, p.unit_cost
         FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id`,
    );
    // O que já está encomendado e ainda não chegou conta como stock a caminho
    const open = await db.query(
      `SELECT product_id, SUM(qty) AS qty FROM orders
        WHERE status IN ('pendente', 'encomendado') AND product_id IS NOT NULL GROUP BY product_id`,
    );
    const incoming = Object.fromEntries(open.map((o) => [o.product_id, Number(o.qty)]));
    const { items, covered } = computeShoppingPlan({ entries, recipeItems, products, incoming });
    const restock = computeLevelRestock({ products, incoming });
    // Último preço pago (ou custo médio) de cada produto: a checklist usa-o para avisar de preços fora do normal,
    // mesmo sem rede. Só para quem pode ver custos.
    if (can(req.user.role, 'costs:read')) {
      const last = await db.query(
        `SELECT pl.product_id, pl.unit_price FROM price_log pl
           JOIN (SELECT product_id, MAX(id) AS id FROM price_log GROUP BY product_id) m ON m.id = pl.id`,
      );
      const lastBy = new Map(last.map((x) => [x.product_id, Number(x.unit_price)]));
      const costBy = new Map(products.map((x) => [x.id, x.unit_cost == null ? null : Number(x.unit_cost)]));
      for (const list of [items, covered, restock]) {
        for (const it of list) it.last_price = lastBy.get(it.product_id) ?? costBy.get(it.product_id) ?? null;
      }
    }
    res.json({ week_start: week, has_plan: entries.length > 0, items, covered, restock });
  }));

  return r;
}
