import { useState } from 'react';
import { get } from '../api.js';
import { Bar, Badge, Loading, PageHead, WEEKDAYS, addDays, downloadCsv, fmtDate, fmtNum, todayLocal, useLoad } from '../ui.jsx';

const RANGES = { 7: 'Últimos 7 dias', 30: 'Últimos 30 dias', 60: 'Últimos 60 dias' };
const PERIODS = { day: 'Por dia', week: 'Por semana', month: 'Por mês' };

export default function Stats() {
  const [days, setDays] = useState(30);
  const [period, setPeriod] = useState('week');
  const to = todayLocal();
  const from = addDays(to, -(days - 1));
  const s = useLoad(() => get(`/sales/stats?from=${from}&to=${to}&period=${period}`), [days, period]);
  const d = s.data;

  const maxSold = d ? Math.max(1, ...d.products.map((p) => p.sold)) : 1;
  const maxSeries = d ? Math.max(1, ...d.series.map((x) => x.sold + x.leftover)) : 1;
  const maxWd = d ? Math.max(1, ...d.by_weekday.map((x) => x.sold)) : 1;

  function exportCsv() {
    downloadCsv(`estatisticas-${from}_${to}.csv`, [
      ['Produto', 'Vendidos', 'Sobras', 'Média/dia', '% sobras', '% dias esgotado'],
      ...d.products.map((p) => [p.name, p.sold, p.leftover, fmtNum(p.avg_sold_per_day), fmtNum(p.waste_rate), fmtNum(p.sellout_rate)]),
    ]);
  }

  return (
    <>
      <PageHead title="Estatísticas de vendas">
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Intervalo">
          {Object.entries(RANGES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
        <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Agrupar">
          {Object.entries(PERIODS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
        <button className="btn" onClick={exportCsv} disabled={!d?.products.length}>Exportar (Excel)</button>
      </PageHead>
      <Loading state={s} />
      {d && d.products.length === 0 && <p className="card">Sem vendas registadas neste intervalo.</p>}
      {d && d.products.length > 0 && (
        <>
          <div className="grid">
            <section className="card">
              <h2>Mais vendidos</h2>
              {d.top.map((p) => <div className="stat-row" key={p.product_id}><span>{p.name}</span><Bar value={p.sold} max={maxSold} /><strong>{p.sold}</strong></div>)}
            </section>
            <section className="card">
              <h2>Menos vendidos</h2>
              {d.bottom.map((p) => <div className="stat-row" key={p.product_id}><span>{p.name}</span><Bar value={p.sold} max={maxSold} kind="gray" /><strong>{p.sold}</strong></div>)}
            </section>
            <section className="card">
              <h2>Esgotam com frequência</h2>
              {d.frequent_sellouts.length === 0 ? <p className="muted">Nenhum produto esgotou em mais de 30% dos dias.</p> :
                d.frequent_sellouts.map((p) => <div className="stat-row" key={p.product_id}><span>{p.name}</span><Badge kind="red">{fmtNum(p.sellout_rate)}% dos dias</Badge></div>)}
            </section>
            <section className="card">
              <h2>Sobram em excesso</h2>
              {d.excess.length === 0 ? <p className="muted">Nenhum produto com mais de 20% de sobras.</p> :
                d.excess.map((p) => <div className="stat-row" key={p.product_id}><span>{p.name}</span><Badge kind="orange">{fmtNum(p.waste_rate)}% sobras</Badge></div>)}
            </section>
          </div>

          <section className="card">
            <h2>Tendência ({PERIODS[period].toLowerCase()})</h2>
            {d.series.map((x) => (
              <div className="stat-row" key={x.bucket}>
                <span>{x.bucket.length === 10 ? fmtDate(x.bucket) : x.bucket}</span>
                <Bar value={x.sold} max={maxSeries} />
                <span><strong>{x.sold}</strong> vend. · {x.leftover} sobras</span>
              </div>
            ))}
          </section>

          <section className="card">
            <h2>Por dia da semana</h2>
            {d.by_weekday.map((x) => <div className="stat-row" key={x.weekday}><span>{WEEKDAYS[x.weekday - 1]}</span><Bar value={x.sold} max={maxWd} /><strong>{x.sold}</strong></div>)}
          </section>

          <section className="card">
            <h2>Detalhe por produto</h2>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Produto</th><th className="num">Vendidos</th><th className="num">Sobras</th><th className="num">Média/dia</th><th className="num">% sobras</th></tr></thead>
                <tbody>
                  {d.products.map((p) => (
                    <tr key={p.product_id}>
                      <td data-label="Produto">{p.name}</td><td data-label="Vendidos" className="num">{p.sold}</td><td data-label="Sobras" className="num">{p.leftover}</td>
                      <td data-label="Média/dia" className="num">{fmtNum(p.avg_sold_per_day)}</td><td data-label="% sobras" className="num">{fmtNum(p.waste_rate)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
