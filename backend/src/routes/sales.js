import { Router } from 'express';
import { ah, todayStr } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';
import { summarizeProductStats } from '../lib/logic.js';
import { applyStockMovement } from '../lib/stock.js';

// Expressões fixas (lista branca) para agrupar por período -> nunca vêm do utilizador
const BUCKETS = {
  day: 's.sale_date',
  week: 'DATE_SUB(s.sale_date, INTERVAL WEEKDAY(s.sale_date) DAY)',
  month: "DATE_FORMAT(s.sale_date, '%Y-%m')",
};

export default function salesRoutes({ db, config, audit, requirePerm }) {
  const r = Router();

  // Produtos de venda de um dia: disponível (o que há em stock), recebido (o que chegou nesse dia: encomendas,
  // entregas diárias, compras; as correções de vendas não contam),
  // vendidos e dispensados já registados. Os dispensados só existem nos produtos de entrega diária (bolos, pão...).
  r.get('/sales', requirePerm('sales:read'), ah(async (req, res) => {
    const date = v.date(req.query.date || todayStr(config.timezone), 'data');
    const rows = await db.query(
      `SELECT p.id AS product_id, p.name, p.unit, p.category, p.track_mode, p.qty AS stock, p.sale_price,
              (sp.delivery_mode = 'diario' OR p.daily_qty > 0) AS can_dispense, s.qty_sold, s.qty_leftover
         FROM products p
         LEFT JOIN suppliers sp ON sp.id = p.supplier_id
         LEFT JOIN sales s ON s.product_id = p.id AND s.sale_date = ?
        WHERE p.for_sale = 1 ORDER BY p.name`,
      [date],
    );
    const received = await db.query(
      `SELECT product_id, SUM(qty) AS qty FROM stock_movements
        WHERE type = 'entrada' AND DATE(created_at) = ? AND (note IS NULL OR (note NOT LIKE 'Stock inicial%' AND note NOT LIKE 'Correção%'))
        GROUP BY product_id`,
      [date],
    );
    const recBy = new Map(received.map((x) => [x.product_id, Number(x.qty)]));
    res.json({
      date,
      rows: rows.map((x) => ({
        product_id: x.product_id, name: x.name, unit: x.unit, category: x.category,
        made: x.track_mode === 'sem_stock',
        available: x.track_mode === 'sem_stock' ? null : Number(x.stock),
        received: x.track_mode === 'sem_stock' ? null : (recBy.get(x.product_id) ?? 0),
        sale_price: x.sale_price == null ? null : Number(x.sale_price),
        can_dispense: Number(x.can_dispense) === 1,
        qty_sold: x.qty_sold == null ? null : Number(x.qty_sold),
        qty_leftover: x.qty_leftover == null ? null : Number(x.qty_leftover),
      })),
    });
  }));

  // Regista (ou corrige) os vendidos e os dispensados de um ou mais produtos num dia.
  // Só a diferença para o que já estava registado sai do stock (ou volta, se diminuir).
  // Nos artigos feitos no café (tosta mista...) saem os ingredientes de cada unidade vendida.
  r.post('/sales/bulk', requirePerm('sales:write'), ah(async (req, res) => {
    const date = v.date(req.body?.sale_date, 'data');
    if (date > todayStr(config.timezone)) throw new HttpError(400, 'Não é possível registar vendas de uma data futura');
    const raw = req.body?.rows;
    if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Indique pelo menos um produto');
    if (raw.length > 200) throw new HttpError(400, 'Demasiados produtos de uma só vez');

    const rows = raw.map((x, i) => ({
      product_id: v.id(x?.product_id, `linha ${i + 1}: produto`),
      qty_sold: v.integer(x?.qty_sold ?? 0, `linha ${i + 1}: vendidos`, { min: 0, max: 100000 }),
      qty_leftover: v.integer(x?.qty_leftover ?? 0, `linha ${i + 1}: dispensados`, { min: 0, max: 100000 }),
    }));
    const label = `${date.slice(8, 10)}/${date.slice(5, 7)}`;

    await db.tx(async (q) => {
      for (const x of rows) {
        const prod = await q(
          `SELECT p.name, p.unit, p.track_mode, p.for_sale, IF(p.daily_qty > 0, 'diario', sp.delivery_mode) AS delivery_mode FROM products p LEFT JOIN suppliers sp ON sp.id = p.supplier_id WHERE p.id = ?`,
          [x.product_id],
        );
        if (!prod.length || Number(prod[0].for_sale) !== 1) throw new HttpError(400, 'Produto de venda não encontrado');
        const p = prod[0];
        if (x.qty_leftover > 0 && p.delivery_mode !== 'diario') throw new HttpError(400, `${p.name}: só os produtos de entrega diária têm dispensados`);
        const old = await q('SELECT qty_sold, qty_leftover FROM sales WHERE product_id = ? AND sale_date = ? FOR UPDATE', [x.product_id, date]);
        const dSold = x.qty_sold - Number(old[0]?.qty_sold || 0);
        const dLeft = x.qty_leftover - Number(old[0]?.qty_leftover || 0);
        const num = (n) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');
        const move = async (productId, type, qty, note, comp = null) => {
          if (qty === 0) return;
          try {
            await applyStockMovement(q, { productId, type: qty > 0 ? type : 'entrada', qty: Math.abs(qty), note, user: req.user });
          } catch (err) {
            if (err.status === 400 && comp) {
              // artigo feito no café: diz qual é o ingrediente que falta, com a unidade
              const cur = await q('SELECT qty FROM products WHERE id = ?', [productId]);
              throw new HttpError(400, `${p.name}: falta ${comp.name} (há ${num(cur[0]?.qty ?? 0)} ${comp.unit}, são precisos ${num(qty)} ${comp.unit}). Registe primeiro o que entrou.`);
            }
            if (err.status === 400) throw new HttpError(400, `${p.name}: ${err.message.replace('Stock insuficiente', 'não há stock suficiente')}. Registe primeiro o que entrou.`);
            throw err;
          }
        };
        if (p.track_mode === 'sem_stock') {
          const comps = await q('SELECT c.component_id, c.qty, cp.name, cp.unit FROM product_components c JOIN products cp ON cp.id = c.component_id WHERE c.product_id = ?', [x.product_id]);
          for (const c of comps) {
            await move(c.component_id, 'saida', Math.round(Number(c.qty) * dSold * 1000) / 1000, `${dSold > 0 ? 'Venda' : 'Correção de venda'}: ${p.name} (${label})`, c);
          }
        } else {
          await move(x.product_id, 'saida', dSold, `${dSold > 0 ? 'Vendas' : 'Correção de vendas'} de ${label}`);
          await move(x.product_id, 'perda', dLeft, `${dLeft > 0 ? 'Dispensados' : 'Correção de dispensados'} de ${label}`);
        }
        // O que havia nesse dia (vendidos + dispensados + o que ficou): "esgotou" = vendeu tudo o que havia.
        // Só se sabe ao registar o próprio dia (o stock de agora é o desse dia).
        let had = null;
        if (p.track_mode === 'quantidade' && date === todayStr(config.timezone)) {
          const st = await q('SELECT qty FROM products WHERE id = ?', [x.product_id]);
          had = Math.round(x.qty_sold + x.qty_leftover + Number(st[0]?.qty || 0));
        }
        await q(
          `INSERT INTO sales (product_id, sale_date, qty_sold, qty_leftover, qty_received) VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE qty_sold = VALUES(qty_sold), qty_leftover = VALUES(qty_leftover), qty_received = COALESCE(VALUES(qty_received), qty_received)`,
          [x.product_id, date, x.qty_sold, x.qty_leftover, had],
        );
      }
    });
    await audit(req, 'registar_vendas', 'sales', date, rows.length === 1 ? `produto ${rows[0].product_id}: ${rows[0].qty_sold} vendidos, ${rows[0].qty_leftover} dispensados` : `${rows.length} produtos`);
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
              COUNT(*) AS days, SUM(IF(s.qty_received IS NULL, s.qty_leftover = 0, s.qty_sold > 0 AND s.qty_sold >= s.qty_received)) AS sellout_days, SUM(s.qty_leftover > 0) AS leftover_days,
              MAX(sp.delivery_mode = 'diario' OR p.daily_qty > 0) AS daily
         FROM sales s JOIN products p ON p.id = s.product_id LEFT JOIN suppliers sp ON sp.id = p.supplier_id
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
