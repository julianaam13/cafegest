import { Router } from 'express';
import { ah, todayStr } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';
import { summarizeProductStats } from '../lib/logic.js';

// Expressões fixas (lista branca) para agrupar por período -> nunca vêm do utilizador
const BUCKETS = {
  day: 's.sale_date',
  week: 'DATE_SUB(s.sale_date, INTERVAL WEEKDAY(s.sale_date) DAY)',
  month: "DATE_FORMAT(s.sale_date, '%Y-%m')",
};

export default function salesRoutes({ db, config, audit, requirePerm }) {
  const r = Router();

  // Produtos de venda com os valores já registados num dia, as sobras do dia anterior
  // e o que chegou nesse dia segundo as encomendas ("Chegou"), para pré-preencher o "Recebido".
  r.get('/sales', requirePerm('sales:read'), ah(async (req, res) => {
    const date = v.date(req.query.date || todayStr(config.timezone), 'data');
    const rows = await db.query(
      `SELECT p.id AS product_id, p.name, p.unit, p.category, p.track_mode, s.qty_sold, s.qty_leftover, s.qty_received,
              prev.qty_leftover AS prev_leftover
         FROM products p
         LEFT JOIN sales s ON s.product_id = p.id AND s.sale_date = ?
         LEFT JOIN sales prev ON prev.product_id = p.id AND prev.sale_date = DATE_SUB(?, INTERVAL 1 DAY)
        WHERE p.for_sale = 1 ORDER BY p.name`,
      [date, date],
    );
    const arrived = await db.query(
      `SELECT product_id, SUM(qty) AS qty FROM orders
        WHERE status = 'recebido' AND product_id IS NOT NULL AND DATE(updated_at) = ? GROUP BY product_id`,
      [date],
    );
    const arrivedBy = new Map(arrived.map((a) => [a.product_id, Math.round(Number(a.qty))]));
    res.json({ date, rows: rows.map((x) => ({ ...x, arrived_qty: arrivedBy.get(x.product_id) ?? null })) });
  }));

  // Regista (ou atualiza) as vendas e sobras de vários produtos num dia
  r.post('/sales/bulk', requirePerm('sales:write'), ah(async (req, res) => {
    const date = v.date(req.body?.sale_date, 'data');
    if (date > todayStr(config.timezone)) throw new HttpError(400, 'Não é possível registar vendas de uma data futura');
    const raw = req.body?.rows;
    if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Indique pelo menos um produto');
    if (raw.length > 200) throw new HttpError(400, 'Demasiados produtos de uma só vez');

    const rows = raw.map((x, i) => ({
      product_id: v.id(x?.product_id, `linha ${i + 1}: produto`),
      qty_sold: v.integer(x?.qty_sold, `linha ${i + 1}: vendidos`, { min: 0, max: 100000 }),
      qty_leftover: v.integer(x?.qty_leftover ?? 0, `linha ${i + 1}: sobras`, { min: 0, max: 100000 }),
      qty_received: x?.qty_received === undefined || x?.qty_received === null || x?.qty_received === ''
        ? null : v.integer(x.qty_received, `linha ${i + 1}: recebido`, { min: 0, max: 100000 }),
    }));

    await db.tx(async (q) => {
      for (const x of rows) {
        await q(
          `INSERT INTO sales (product_id, sale_date, qty_sold, qty_leftover, qty_received) VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE qty_sold = VALUES(qty_sold), qty_leftover = VALUES(qty_leftover), qty_received = VALUES(qty_received)`,
          [x.product_id, date, x.qty_sold, x.qty_leftover, x.qty_received],
        );
      }
    });
    await audit(req, 'registar_vendas', 'sales', date, `${rows.length} produtos`);
    res.status(201).json({ ok: true, saved: rows.length });
  }));

  // Estatísticas (só o gerente): mais/menos vendidos, desperdício, esgotados, tendência
  r.get('/sales/stats', requirePerm('stats:read'), ah(async (req, res) => {
    const to = v.date(req.query.to || todayStr(config.timezone), 'até');
    const fromDefault = new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
    const from = v.date(req.query.from || fromDefault, 'de');
    const period = v.oneOf(req.query.period || 'week', Object.keys(BUCKETS), 'período');

    const perProduct = await db.query(
      `SELECT p.id AS product_id, p.name, SUM(s.qty_sold) AS sold, SUM(s.qty_leftover) AS leftover,
              COUNT(*) AS days, SUM(s.qty_leftover = 0) AS sellout_days
         FROM sales s JOIN products p ON p.id = s.product_id
        WHERE s.sale_date BETWEEN ? AND ?
        GROUP BY p.id, p.name`,
      [from, to],
    );
    const series = await db.query(
      `SELECT ${BUCKETS[period]} AS bucket, SUM(s.qty_sold) AS sold, SUM(s.qty_leftover) AS leftover
         FROM sales s
        WHERE s.sale_date BETWEEN ? AND ?
        GROUP BY bucket ORDER BY bucket`,
      [from, to],
    );
    const byWeekday = await db.query(
      `SELECT WEEKDAY(s.sale_date) + 1 AS weekday, SUM(s.qty_sold) AS sold
         FROM sales s WHERE s.sale_date BETWEEN ? AND ?
        GROUP BY weekday ORDER BY weekday`,
      [from, to],
    );

    res.json({
      from, to, period,
      ...summarizeProductStats(perProduct),
      series: series.map((x) => ({ bucket: x.bucket, sold: Number(x.sold), leftover: Number(x.leftover) })),
      by_weekday: byWeekday.map((x) => ({ weekday: Number(x.weekday), sold: Number(x.sold) })),
    });
  }));

  return r;
}
