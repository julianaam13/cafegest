import { useRef, useState } from 'react';
import { get } from '../api.js';
import { Bar, Badge, Loading, PageHead, WEEKDAYS, addDays, fmtDate, fmtEur, fmtNum, todayLocal, useLoad } from '../ui.jsx';

const RANGES = [[7, '7 dias'], [30, '30 dias'], [60, '60 dias'], [0, 'Tudo']];
const EVOLUTION = [['week', 'Por semana'], ['weekday', 'Por dia da semana'], ['month', 'Por mês'], ['day', 'Por dia']];
const TABS = [['vendas', 'Vendas'], ['pratos', 'Pratos e lucro'], ['custos', 'Custos']];
const FIRST_DAY = '2000-01-01'; // "Tudo"

export default function Stats() {
  const [tab, setTab] = useState('vendas');
  const [days, setDays] = useState(30);
  const to = todayLocal();
  const from = days ? addDays(to, -(days - 1)) : FIRST_DAY;

  return (
    <>
      <PageHead title="Estatísticas">
        <div className="seg-buttons" role="group" aria-label="Intervalo">
          {RANGES.map(([k, t]) => (
            <button key={k} className={`btn small ${days === k ? 'active' : ''}`} aria-pressed={days === k} onClick={() => setDays(k)}>{t}</button>
          ))}
        </div>
      </PageHead>
      <div className="tabs" role="tablist">
        {TABS.map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{t}</button>)}
      </div>
      {tab === 'vendas' && <Sales from={from} to={to} />}
      {tab === 'pratos' && <Profit from={from} to={to} />}
      {tab === 'custos' && <Costs />}
    </>
  );
}

// Lista de um cartão: no máximo 5 linhas e "Ver todos ›" (abre o detalhe por produto)
function TopList({ list, render, empty, onAll }) {
  if (!list.length) return <p className="muted">{empty}</p>;
  return (
    <>
      {list.slice(0, 5).map(render)}
      {onAll && <button className="link see-all" onClick={onAll}>Ver todos ›</button>}
    </>
  );
}

function Sales({ from, to }) {
  const [evo, setEvo] = useState('week');
  const [detail, setDetail] = useState(false);
  const detailRef = useRef(null);
  const period = evo === 'weekday' ? 'week' : evo;
  const s = useLoad(() => get(`/sales/stats?from=${from}&to=${to}&period=${period}`), [from, to, period]);
  const d = s.data;
  const maxSold = d ? Math.max(1, ...d.products.map((p) => p.sold)) : 1;
  const series = d ? (evo === 'weekday'
    ? d.by_weekday.map((x) => ({ key: x.weekday, label: WEEKDAYS[x.weekday - 1], sold: x.sold }))
    : d.series.map((x) => ({ key: x.bucket, label: x.bucket.length === 10 ? fmtDate(x.bucket) : x.bucket, sold: x.sold, leftover: x.leftover }))) : [];
  const maxSeries = Math.max(1, ...series.map((x) => x.sold + (x.leftover || 0)));
  const all = () => { setDetail(true); setTimeout(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); };

  return (
    <>
      <Loading state={s} />
      {d && d.products.length === 0 && <p className="card">Sem vendas de produtos registadas neste intervalo.</p>}
      {d && d.products.length > 0 && (
        <>
          <div className="grid2">
            <section className="card">
              <h2>Mais vendidos</h2>
              <TopList list={d.top} onAll={all} empty="—" render={(p) => <div className="stat-row" key={p.product_id}><span>{p.name}</span><Bar value={p.sold} max={maxSold} /><strong>{p.sold}</strong></div>} />
            </section>
            <section className="card">
              <h2>Menos vendidos</h2>
              <TopList list={d.bottom} onAll={all} empty="—" render={(p) => <div className="stat-row" key={p.product_id}><span>{p.name}</span><Bar value={p.sold} max={maxSold} kind="gray" /><strong>{p.sold}</strong></div>} />
            </section>
            <section className="card">
              <h2>Esgotam com frequência</h2>
              <TopList list={d.frequent_sellouts} onAll={all} empty="Nenhum produto esgotou em mais de 30% dos dias."
                render={(p) => <div className="stat-row" key={p.product_id}><span>{p.name}</span><span /><Badge kind="red">{fmtNum(p.sellout_rate)}% dos dias</Badge></div>} />
            </section>
            <section className="card">
              <h2>Sobram em excesso</h2>
              <TopList list={d.excess} onAll={all} empty="Nenhum produto com mais de 20% de sobras."
                render={(p) => <div className="stat-row" key={p.product_id}><span>{p.name}</span><span /><Badge kind="orange">{fmtNum(p.waste_rate)}% sobras</Badge></div>} />
            </section>
          </div>

          <section className="card">
            <div className="card-head">
              <h2>Evolução das vendas</h2>
              <div className="seg-buttons" role="group" aria-label="Agrupar">
                {EVOLUTION.map(([k, t]) => <button key={k} className={`btn small ${evo === k ? 'active' : ''}`} aria-pressed={evo === k} onClick={() => setEvo(k)}>{t}</button>)}
              </div>
            </div>
            {series.map((x) => (
              <div className="stat-row" key={x.key}>
                <span>{x.label}</span>
                <Bar value={x.sold} max={maxSeries} />
                <span><strong>{x.sold}</strong> vend.{x.leftover !== undefined && ` · ${x.leftover} sobras`}</span>
              </div>
            ))}
          </section>

          <details className="card collapsible" ref={detailRef} open={detail} onToggle={(e) => setDetail(e.currentTarget.open)}>
            <summary><h2>Detalhe por produto</h2> <span className="muted">{d.products.length} produtos</span></summary>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Produto</th><th className="num">Vendidos</th><th className="num">Sobras</th><th className="num">Média/dia</th><th className="num">% sobras</th><th className="num">% dias esgotado</th></tr></thead>
                <tbody>
                  {d.products.map((p) => (
                    <tr key={p.product_id}>
                      <td data-label="Produto">{p.name}</td><td data-label="Vendidos" className="num">{p.sold}</td><td data-label="Sobras" className="num">{p.leftover}</td>
                      <td data-label="Média/dia" className="num">{fmtNum(p.avg_sold_per_day)}</td><td data-label="% sobras" className="num">{fmtNum(p.waste_rate)}%</td>
                      <td data-label="% dias esgotado" className="num">{fmtNum(p.sellout_rate)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </>
  );
}

// Lucro por prato: pratos vendidos x preço, menos o custo dos ingredientes gastos nesses pratos (top 5 + ver todos)
function Profit({ from, to }) {
  const state = useLoad(() => get(`/stats/profit?from=${from}&to=${to}`), [from, to]);
  const [all, setAll] = useState(false);
  const d = state.data;
  const rows = d ? [...d.rows].sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity)) : [];
  return (
    <section className="card">
      <h2>Lucro por prato</h2>
      <Loading state={state} />
      {d && (rows.length === 0 ? <p className="muted">Sem pratos vendidos neste intervalo. Registe-os em Vendas, separador Pratos.</p> : (
        <>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Prato</th><th className="num">Vendidos</th><th className="num">Receita</th><th className="num">Custo ingredientes</th><th className="num">Lucro</th><th className="num">Margem</th></tr></thead>
              <tbody>
                {(all ? rows : rows.slice(0, 5)).map((r) => (
                  <tr key={r.recipe_id}>
                    <td data-label="Prato">{r.name}{r.sale_price === null && <span className="muted"> (sem preço de venda)</span>}{r.missing_costs > 0 && <span className="muted" title="Faltam custos de alguns ingredientes"> *</span>}</td>
                    <td data-label="Vendidos" className="num">{r.sold}</td>
                    <td data-label="Receita" className="num">{fmtEur(r.revenue)}</td>
                    <td data-label="Custo ingredientes" className="num">{fmtEur(r.cost)}</td>
                    <td data-label="Lucro" className="num"><strong>{fmtEur(r.profit)}</strong></td>
                    <td data-label="Margem" className="num">{r.margin === null ? '—' : <Badge kind={r.margin >= 60 ? 'green' : r.margin >= 40 ? 'orange' : 'red'}>{fmtNum(r.margin)}%</Badge>}</td>
                  </tr>
                ))}
                <tr className="total-row">
                  <td><strong>Total</strong></td><td className="num"><strong>{d.totals.sold}</strong></td>
                  <td className="num"><strong>{fmtEur(d.totals.revenue)}</strong></td><td className="num"><strong>{fmtEur(d.totals.cost)}</strong></td>
                  <td className="num"><strong>{fmtEur(d.totals.profit)}</strong></td><td className="num">{d.totals.margin === null ? '—' : `${fmtNum(d.totals.margin)}%`}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {rows.length > 5 && <button className="link see-all" onClick={() => setAll(!all)}>{all ? 'Ver só os 5 com mais lucro' : `Ver todos (${rows.length}) ›`}</button>}
        </>
      ))}
    </section>
  );
}

// Custo médio de cada ingrediente, gasto por fornecedor e consumo por semana (antes na página de receitas)
function Costs() {
  const state = useLoad(() => get('/stats/costs'), []);
  const weekly = useLoad(() => get('/recipes/weekly-needs'), []);
  const d = state.data;
  const withCost = d ? d.products.filter((p) => p.unit_cost !== null) : [];
  return (
    <>
      <section className="card">
        <h2>Custo médio dos ingredientes</h2>
        <Loading state={state} />
        {d && (withCost.length === 0 ? <p className="muted">Ainda sem custos. Indique o custo no produto (Stock, Editar) ou o preço ao receber uma encomenda.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Ingrediente</th><th>Fornecedor</th><th className="num">Custo médio</th><th className="num">Último preço</th></tr></thead>
              <tbody>
                {withCost.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Ingrediente">{p.name}</td><td data-label="Fornecedor">{p.supplier_name || '—'}</td>
                    <td data-label="Custo médio" className="num">{fmtEur(p.unit_cost)} / {p.unit}</td>
                    <td data-label="Último preço" className="num">{p.last_price === null ? '—' : `${fmtEur(p.last_price)} / ${p.unit}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>
      {d?.suppliers.length > 0 && (
        <section className="card">
          <h2>Gasto por fornecedor</h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Fornecedor</th><th className="num">Encomendas</th><th className="num">Total gasto</th><th className="num">Média por encomenda</th></tr></thead>
              <tbody>
                {d.suppliers.map((x) => (
                  <tr key={x.supplier}><td data-label="Fornecedor">{x.supplier}</td><td data-label="Encomendas" className="num">{x.n_orders}</td><td data-label="Total gasto" className="num">{fmtEur(x.spent)}</td><td data-label="Média por encomenda" className="num">{fmtEur(x.avg_order)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <WeeklyNeeds state={weekly} />
    </>
  );
}

// Consumo por semana: ingredientes que os pratos costumam gastar (média das vendas reais das últimas 4 semanas;
// sem vendas registadas, a estimativa de pratos por semana da receita). Fechado por omissão.
function WeeklyNeeds({ state }) {
  const d = state.data;
  if (!d || d.totals.length === 0) return null;
  return (
    <details className="card collapsible">
      <summary><h2>Consumo por semana</h2> <span className="muted">{d.totals.length} ingredientes</span></summary>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Ingrediente</th><th className="num">Por semana</th><th className="num">Em stock</th><th className="num">Falta</th><th className="num">Custo/semana</th></tr></thead>
          <tbody>
            {d.totals.map((t) => (
              <tr key={t.product_id}>
                <td data-label="Ingrediente">{t.name}</td>
                <td data-label="Por semana" className="num">{fmtNum(t.per_week)} {t.unit}</td>
                <td data-label="Em stock" className="num">{fmtNum(t.stock)} {t.unit}</td>
                <td data-label="Falta" className="num">{t.missing > 0 ? <Badge kind="red">{fmtNum(t.missing)} {t.unit}</Badge> : <span className="muted">—</span>}</td>
                <td data-label="Custo/semana" className="num">{fmtEur(t.week_cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Por prato</h3>
      {d.recipes.map((r) => (
        <details key={r.recipe_id} className="weekly-recipe">
          <summary><strong>{r.name}</strong> <span className="muted">{fmtNum(r.portions)} pratos/semana ({r.source === 'vendas' ? `média das vendas, ${d.weeks} semanas` : 'estimativa'})</span></summary>
          <ul className="list">
            {r.items.map((i) => <li key={i.product_id}><span>{i.name}</span><span className="muted">{fmtNum(i.per_dose)} {i.unit} por dose, {fmtNum(i.per_week)} {i.unit} por semana</span></li>)}
          </ul>
        </details>
      ))}
    </details>
  );
}
