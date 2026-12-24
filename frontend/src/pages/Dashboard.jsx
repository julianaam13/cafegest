import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { get } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Loading, PageHead, fmtNum, mondayOf, todayLocal, useLoad } from '../ui.jsx';
import { dayShort } from '../lib/recipeTools.jsx';
import { fmtQty } from '../lib/units.js';
import { createQueue } from '../lib/offlineQueue.js';

const LEVEL_TXT = { pouco: 'pouco', acabou: 'acabou' };
const MAX_ROWS = 5;
const KIND_TITLE = { prato: 'Pratos', sopa: 'Sopas', diario: 'Todos os dias' };
const stockLink = (name) => `/stock?produto=${encodeURIComponent(name)}`;
const dowOf = (ymd) => ((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = segunda

// Linha clicável: o nome e a seta num círculo levam ao sítio certo
function GoRow({ to, children, side }) {
  return (
    <li>
      <Link to={to} className="go-link">
        <span className="go-main">{children}</span>
        <span className="go-side">{side}<span className="go-arrow" aria-hidden="true">›</span></span>
      </Link>
    </li>
  );
}

// Lista com no máximo 5 linhas; "Ver todos ›" mostra o resto
function Rows({ list, render, empty }) {
  const [all, setAll] = useState(false);
  if (!list.length) return <p className="muted">{empty}</p>;
  return (
    <>
      <ul className="list go">{(all ? list : list.slice(0, MAX_ROWS)).map(render)}</ul>
      {list.length > MAX_ROWS && (
        <button className="link see-all" onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver todos (${list.length}) ›`}</button>
      )}
    </>
  );
}

// Pratos de hoje, separados em pratos / sopas / todos os dias. withItems: quantidades de cada prato.
function TodayCard({ plan, withItems }) {
  const today = todayLocal();
  const entries = (plan.data?.entries || []).filter((e) => e.day_of_week === dowOf(today));
  const groups = ['prato', 'sopa', 'diario'].map((k) => [k, entries.filter((e) => (e.recipe_kind || 'prato') === k)]).filter(([, l]) => l.length);
  return (
    <section className="card">
      <h2>Hoje <small className="muted">{dayShort(today)}</small> <Link to="/planeamento" className="go-all">Plano da semana</Link></h2>
      <Loading state={plan} />
      {plan.data && !entries.length && <p className="muted">Nada planeado para hoje.</p>}
      {groups.map(([k, l]) => (
        <div key={k} className="today-group">
          <h3>{KIND_TITLE[k]}</h3>
          <ul className="list plain">
            {l.map((e) => (
              <li key={e.id}>
                {withItems && e.items?.length ? (
                  <details>
                    <summary><span>{e.recipe_name}</span> <strong>{e.portions} {k === 'diario' ? '' : 'doses'}</strong></summary>
                    <ul className="items-list">{e.items.map((i) => <li key={i.product_id}>{i.name} <span className="muted">{fmtQty(i.qty, i.unit)}</span></li>)}</ul>
                  </details>
                ) : (
                  <><span>{e.recipe_name}</span> <strong>{k === 'diario' ? '' : `${e.portions} doses`}</strong></>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

// Stock baixo = urgente: o que não chega para hoje e amanhã (segundo o plano), ou abaixo do mínimo se não está no plano
function LowCard({ a, title = 'Stock baixo', link }) {
  const why = (p) => (p.level ? LEVEL_TXT[p.level]
    : p.reason === 'plano' ? `falta ${fmtQty(p.missing, p.unit)} p/ hoje e amanhã` : `${fmtQty(p.qty, p.unit)} / mín. ${fmtQty(p.min_qty, p.unit)}`);
  return (
    <section className="card">
      <h2>{title} <span className="count">{a.low.length}</span> {link}</h2>
      <Rows list={a.low} empty="Nada em falta para hoje e amanhã." render={(p) => (
        <GoRow key={p.id} to={stockLink(p.name)} side={<span className="muted">{why(p)}</span>}>
          {p.name}
          <small className="muted">{p.incoming > 0 ? `já encomendado: ${fmtQty(p.incoming, p.unit)}` : p.supplier_name ? `${p.supplier_kind === 'compra' ? 'Compra' : 'Encomenda'} · ${p.supplier_name}` : 'Compra'}</small>
        </GoRow>
      )} />
    </section>
  );
}

export default function Dashboard() {
  const { user, can } = useAuth();
  const manager = can('orders:create');
  const week = mondayOf(todayLocal());
  const alerts = useLoad(() => get('/alerts'));
  const plan = useLoad(() => get(`/plans/${week}?with=items`), [week]);
  const a = alerts.data;

  return (
    <>
      <PageHead title={`Olá, ${user.name.split(' ')[0]}`} />
      {manager ? <ManagerHome a={a} alerts={alerts} plan={plan} /> : <StockHome a={a} alerts={alerts} plan={plan} week={week} />}
    </>
  );
}

function ManagerHome({ a, alerts, plan }) {
  const doses = useLoad(() => get('/plans/dose-suggestions'));
  const orders = useLoad(() => get('/orders?status=encomendado'));
  const sugg = doses.data?.suggestions || [];
  const missing = a ? a.to_order.flatMap((g) => g.items.map((i) => ({ ...i, supplier_name: g.supplier_name }))) : [];
  return (
    <>
      <div className="shortcuts">
        <Link to="/stock" className="btn">Registar entrada/saída</Link>
        <Link to="/vendas" className="btn">Registar vendas</Link>
        <Link to="/planeamento" className="btn">Planear a semana</Link>
        <Link to="/assistente" className="btn">Assistente</Link>
      </div>
      <Loading state={alerts} />
      {a && (
        <div className="dash">
          <TodayCard plan={plan} withItems />
          <section className="card">
            <h2>Ajustar doses <span className="count">{sugg.length}</span> <Link to="/assistente?fluxo=doses" className="go-all">Rever no assistente</Link></h2>
            <Loading state={doses} />
            {doses.data && (
              <Rows list={sugg} empty="As doses planeadas estão de acordo com as vendas." render={(x) => (
                <GoRow key={`${x.date}-${x.recipe_id}`} to={`/planeamento?semana=${x.date}`} side={<span className="muted">{x.planned} → <strong>{x.suggested}</strong></span>}>
                  {x.name}
                  <small className="muted">{dayShort(x.date)} · {x.reason === 'sobra' ? `vende ~${fmtNum(x.avg_sold)}` : x.reason === 'esgotou' ? `esgotou ${x.sold_out}x` : `vende tudo (~${fmtNum(x.avg_sold)})`}</small>
                </GoRow>
              )} />
            )}
          </section>
          <div className="dash-stack">
            <LowCard a={a} link={<Link to="/lista-compras" className="go-all">Lista de compras</Link>} />
            <section className="card">
              <h2>Por encomendar <span className="count">{a.to_order_count}</span> <Link to="/encomendas" className="go-all">Encomendas</Link></h2>
              {a.pending_count > 0 && <p className="small-text"><strong>{a.pending_count} encomenda(s) por fazer ao fornecedor.</strong></p>}
              <Rows list={missing} empty="Nada por encomendar." render={(o) => (
                <GoRow key={o.product_id} to="/encomendas" side={<span className="muted">{o.qty == null ? o.level : fmtQty(o.qty, o.unit)} · {o.supplier_name}</span>}>
                  {o.name}
                </GoRow>
              )} />
            </section>
            <section className="card">
              <h2>A chegar <span className="count">{orders.data?.length ?? 0}</span></h2>
              <Loading state={orders} />
              {orders.data && (
                <Rows list={orders.data} empty="Nenhuma encomenda à espera." render={(o) => (
                  <GoRow key={o.id} to="/encomendas" side={<span className="muted">{fmtQty(o.qty, o.unit)}</span>}>
                    {o.item_name}
                    <small className="muted">{o.supplier_name || 'Sem fornecedor'}{o.delivery_days ? ` · entrega ${o.delivery_days}` : ''}</small>
                  </GoRow>
                )} />
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}

// Início do gestor de stock: compras por fazer (com as por sincronizar), stock baixo e o plano de hoje,
// os três com a mesma altura
function StockHome({ a, alerts, plan, week }) {
  const shopping = useLoad(() => get(`/shopping-list?week=${week}`), [week]);
  const pending = useMemo(() => createQueue(window.localStorage).pending().length, []);
  const buy = shopping.data ? [...shopping.data.items, ...(shopping.data.restock || [])].filter((l) => l.supplier_kind !== 'encomenda') : [];
  return (
    <>
      <div className="shortcuts">
        <Link to="/compras" className="btn primary">Checklist de compras</Link>
        <Link to="/stock" className="btn">Registar entrada/saída</Link>
        <Link to="/planeamento" className="btn">Plano da semana</Link>
        <Link to="/assistente" className="btn">Assistente</Link>
      </div>
      <Loading state={alerts} />
      <div className="dash equal">
        <section className="card">
          <h2>Compras por fazer <span className="count">{buy.length}</span> <Link to="/compras" className="go-all">Checklist</Link></h2>
          {pending > 0 && <p><strong>{pending} compra(s) por sincronizar.</strong> <Link to="/compras" className="go-inline">Sincronizar ›</Link></p>}
          <Loading state={shopping} />
          {shopping.data && (
            <Rows list={buy} empty="Nada para comprar." render={(l) => (
              <GoRow key={l.product_id} to="/compras" side={<span className="muted">{l.to_buy == null ? (l.level === 'acabou' ? 'acabou' : 'pouco') : fmtQty(l.to_buy, l.unit)}</span>}>
                {l.name}
                {l.request && <small className="muted">Pedido pelo gerente{l.request.note ? `: ${l.request.note}` : ''}</small>}
              </GoRow>
            )} />
          )}
        </section>
        {a ? <LowCard a={a} title="Stock baixo (compras)" /> : <section className="card" />}
        <TodayCard plan={plan} withItems />
      </div>
    </>
  );
}
