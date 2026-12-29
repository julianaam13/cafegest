import { useRef, useState } from 'react';
import { get } from '../api.js';
import { Bar, Badge, InfoTip, Loading, PageHead, Toolbar, WEEKDAYS, addDays, fmtDate, fmtEur, fmtNum, todayLocal, useLoad } from '../ui.jsx';
import { norm } from '../lib/recipeTools.jsx';
import { fmtQty } from '../lib/units.js';

const RANGES = [[7, '7 dias'], [30, '30 dias'], [60, '60 dias'], [0, 'Tudo']];
const EVOLUTION = [['week', 'Por semana'], ['weekday', 'Por dia da semana'], ['month', 'Por mês'], ['day', 'Por dia']];
const TABS = [['vendas', 'Vendas'], ['pratos', 'Pratos (vendas e lucro)'], ['custos', 'Custos']];
const FIRST_DAY = '2000-01-01'; // "Tudo"

export default function Stats() {
  const [tab, setTab] = useState('vendas');
  const [days, setDays] = useState(30);
  const to = todayLocal();
  const from = days ? addDays(to, -(days - 1)) : FIRST_DAY;

  return (
    <>
      <PageHead title="Estatísticas" />
      <Toolbar actions={tab !== 'custos' && (
        <div className="seg-buttons" role="group" aria-label="Intervalo">
          {RANGES.map(([k, t]) => (
            <button key={k} className={`btn small ${days === k ? 'active' : ''}`} aria-pressed={days === k} onClick={() => setDays(k)}>{t}</button>
          ))}
        </div>
      )}>
        <div className="tabs" role="tablist">
          {TABS.map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{t}</button>)}
        </div>
      </Toolbar>
      {tab === 'vendas' && <Sales from={from} to={to} />}
      {tab === 'pratos' && <Dishes from={from} to={to} />}
      {tab === 'custos' && <Costs />}
    </>
  );
}

// Lista de um cartão: no máximo 5 linhas e "Ver todos ›" (abre o detalhe por produto)
// Sempre no máximo 5 linhas (com empates fica só um deles) e "Ver todos": as caixas não crescem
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
          <div className="grid2 same">
            <section className="card">
              <h2>Mais vendidos</h2>
              <TopList list={d.top} onAll={all} empty="—" render={(p) => <div className="stat-row" key={p.product_id}><span className="ellipsis" title={p.name}>{p.name}</span><Bar value={p.sold} max={maxSold} /><strong>{p.sold}</strong></div>} />
            </section>
            <section className="card">
              <h2>Menos vendidos</h2>
              <TopList list={d.bottom} onAll={all} empty="—" render={(p) => <div className="stat-row" key={p.product_id}><span className="ellipsis" title={p.name}>{p.name}</span><Bar value={p.sold} max={maxSold} kind="gray" /><strong>{p.sold}</strong></div>} />
            </section>
            <section className="card">
              <h2>Esgotam com frequência</h2>
              <TopList list={d.frequent_sellouts} onAll={all} empty="Nenhum produto esgotou em mais de 30% dos dias."
                render={(p) => <div className="stat-row badge-row" key={p.product_id}><span className="ellipsis" title={p.name}>{p.name}</span><Badge kind="red">{fmtNum(p.sellout_rate)}% dos dias</Badge></div>} />
            </section>
            <section className="card">
              <h2>Dispensam-se muito <InfoTip text="Produtos de entrega diária em que sobrou (e se dispensou) alguma coisa em mais de metade dos dias. O número é a média do que sobra por dia: pode valer a pena pedir menos." /></h2>
              <TopList list={d.excess} onAll={all} empty="Nenhum produto sobra em mais de metade dos dias."
                render={(p) => <div className="stat-row badge-row" key={p.product_id}><span className="ellipsis" title={p.name}>{p.name}</span>
                  <Badge kind="orange">sobram ~{fmtNum(p.avg_leftover_per_day)} por dia</Badge></div>} />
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
              <div className="stat-row wide-num" key={x.key}>
                <span>{x.label}</span>
                <Bar value={x.sold} max={maxSeries} />
                <span><strong>{x.sold}</strong> vend.{x.leftover !== undefined && ` · ${x.leftover} dispensados`}</span>
              </div>
            ))}
          </section>

          <details className="card collapsible" ref={detailRef} open={detail} onToggle={(e) => setDetail(e.currentTarget.open)}>
            <summary><h2>Detalhe por produto</h2> <span className="muted">{d.products.length} produtos</span></summary>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Produto</th><th className="num">Vendidos</th><th className="num">Dispensados</th><th className="num">Média/dia</th><th className="num">% dispensados</th><th className="num">% dias esgotado</th></tr></thead>
                <tbody>
                  {d.products.map((p) => (
                    <tr key={p.product_id}>
                      <td data-label="Produto">{p.name}</td><td data-label="Vendidos" className="num">{p.sold}</td><td data-label="Dispensados" className="num">{p.leftover}</td>
                      <td data-label="Média/dia" className="num">{fmtNum(p.avg_sold_per_day)}</td><td data-label="% dispensados" className="num">{fmtNum(p.waste_rate)}%</td>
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

// Pratos: vendidos (média por dia servido) e lucro, com uma pesquisa para os dois blocos (abrem e fecham)
function Dishes({ from, to }) {
  const [q, setQ] = useState('');
  const match = (name) => !q.trim() || norm(name).includes(norm(q));
  return (
    <>
      <Toolbar><input type="search" className="search" placeholder="Pesquisar prato…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Pesquisar prato" /></Toolbar>
      <DishesSold from={from} to={to} match={match} />
      <Profit from={from} to={to} match={match} />
    </>
  );
}

// Lucro por prato: pratos vendidos x preço, menos o custo dos ingredientes gastos nesses pratos
function Profit({ from, to, match }) {
  const state = useLoad(() => get(`/stats/profit?from=${from}&to=${to}`), [from, to]);
  const d = state.data;
  const rows = d ? [...d.rows].filter((r) => match(r.name)).sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity)) : [];
  return (
    <details className="card collapsible" open>
      <summary><h2>Lucro por prato</h2> <span className="muted">{rows.length} pratos</span></summary>
      <Loading state={state} />
      {d && (rows.length === 0 ? <p className="muted">Sem pratos vendidos neste intervalo. Registe-os em Vendas, separador Pratos.</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Prato</th><th className="num">Vendidos</th><th className="num">Receita</th><th className="num">Custo ingredientes</th><th className="num">Lucro</th><th className="num">Margem</th></tr></thead>
            <tbody>
              {rows.map((r) => (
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
      ))}
    </details>
  );
}

// Custos, em três separadores (com pesquisa): consumo por semana (quanto se gasta de cada ingrediente e quanto
// custa), custo médio de cada ingrediente e gasto por fornecedor.
function Costs() {
  const [sub, setSub] = useState('consumo');
  const [q, setQ] = useState('');
  const state = useLoad(() => get('/stats/costs'), []);
  const weekly = useLoad(() => get('/recipes/weekly-needs'), []);
  const d = state.data;
  const match = (name) => !q.trim() || norm(name).includes(norm(q));
  const withCost = d ? d.products.filter((p) => p.unit_cost !== null && match(p.name)) : [];
  return (
    <>
      <div className="subtabs-row">
        <div className="seg-buttons" role="group" aria-label="Custos">
          <button className={`btn small ${sub === 'consumo' ? 'active' : ''}`} aria-pressed={sub === 'consumo'} onClick={() => setSub('consumo')}>Consumo por semana</button>
          <button className={`btn small ${sub === 'medio' ? 'active' : ''}`} aria-pressed={sub === 'medio'} onClick={() => setSub('medio')}>Custo médio</button>
          <button className={`btn small ${sub === 'fornecedor' ? 'active' : ''}`} aria-pressed={sub === 'fornecedor'} onClick={() => setSub('fornecedor')}>Gasto por fornecedor</button>
        </div>
        <input type="search" placeholder={sub === 'fornecedor' ? 'Pesquisar fornecedor…' : 'Pesquisar ingrediente…'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Pesquisar" />
      </div>
      {sub === 'consumo' && <WeeklyNeeds state={weekly} match={match} />}
      {sub === 'medio' && (
        <section className="card">
          <h2>Custo médio dos ingredientes</h2>
          <Loading state={state} />
          {d && (withCost.length === 0 ? <p className="muted">{q ? 'Nenhum ingrediente com esse nome.' : 'Ainda sem custos.'}</p> : (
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
      )}
      {sub === 'fornecedor' && (
        <section className="card">
          <h2>Gasto por fornecedor</h2>
          <Loading state={state} />
          {d && d.suppliers.filter((x) => match(x.supplier)).length === 0 && <p className="muted">Sem encomendas recebidas com preço.</p>}
          {d && <div className="table-wrap">
            <table>
              <thead><tr><th>Fornecedor</th><th className="num">Entregas <InfoTip text="Encomendas recebidas com preço e entregas diárias (com o preço combinado)." /></th><th className="num">Total gasto</th><th className="num">Média por entrega</th></tr></thead>
              <tbody>
                {d.suppliers.filter((x) => match(x.supplier)).map((x) => (
                  <tr key={x.supplier}><td data-label="Fornecedor">{x.supplier}</td><td data-label="Entregas" className="num">{x.n_orders}</td><td data-label="Total gasto" className="num">{fmtEur(x.spent)}</td><td data-label="Média por entrega" className="num">{fmtEur(x.avg_order)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>}
        </section>
      )}
    </>
  );
}

// Pratos vendidos: em média por dia em que o prato é servido e por semana (só contam as semanas em que teve vendas,
// por isso uma semana sem o prato no plano não baixa a média). Serve para acertar as doses do plano.
function DishesSold({ from, to, match }) {
  const state = useLoad(() => get(`/stats/dishes?from=${from}&to=${to}`), [from, to]);
  const rows = (state.data?.rows || []).filter((r) => match(r.name));
  return (
    <details className="card collapsible" open>
      <summary><h2>Pratos vendidos</h2> <span className="muted">{rows.length} pratos</span></summary>
      <p className="muted small-text">A média conta só os dias em que o prato teve vendas registadas: os dias em que não esteve no menu não baixam a média.</p>
      <Loading state={state} />
      {state.data && (rows.length === 0 ? <p className="muted">Sem pratos vendidos neste intervalo. Registe-os em Vendas, separador Pratos.</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr>
              <th>Prato</th><th className="num">Média por dia servido</th><th className="num">Por semana <InfoTip text="Média de doses vendidas numa semana. Um prato que só vai ao menu uma vez por semana tem a média por semana igual à de um dia." /></th><th className="num">Vendidos</th>
              <th className="num">Dias <InfoTip text="Número de dias em que o prato teve vendas registadas neste intervalo (são os dias que contam para a média)." /></th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.recipe_id}>
                  <td data-label="Prato">{r.name}{r.kind === 'sopa' && <span className="muted"> · sopa</span>}</td>
                  <td data-label="Média por dia servido" className="num"><strong>{fmtNum(r.per_day)}</strong></td>
                  <td data-label="Por semana" className="num">{fmtNum(r.per_week)}</td>
                  <td data-label="Vendidos" className="num">{r.sold}</td>
                  <td data-label="Dias" className="num">{r.days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </details>
  );
}

// Consumo por semana: ingredientes que os pratos costumam gastar (média das vendas reais das últimas 4 semanas;
// sem vendas registadas, a estimativa de pratos por semana da receita). Fechado por omissão.
function WeeklyNeeds({ state, match = () => true }) {
  const d = state.data;
  if (state.loading) return <Loading state={state} />;
  if (!d || d.totals.length === 0) return <p className="card muted">Ainda sem dados de consumo.</p>;
  const totals = d.totals.filter((t) => match(t.name));
  return (
    <section className="card">
      <h2>Consumo por semana <span className="count">{totals.length}</span></h2>
      <p className="muted small-text">Quanto se gasta de cada ingrediente numa semana normal (pelos pratos vendidos) e quanto custa.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Ingrediente</th><th className="num">Por semana</th><th className="num">Custo/semana</th></tr></thead>
          <tbody>
            {totals.map((t) => (
              <tr key={t.product_id}>
                <td data-label="Ingrediente">{t.name}</td>
                <td data-label="Por semana" className="num">{fmtQty(t.per_week, t.unit)}</td>
                <td data-label="Custo/semana" className="num">{fmtEur(t.week_cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
