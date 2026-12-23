import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Loading, PageHead, fmtNum, mondayOf, todayLocal, useLoad, Notice } from '../ui.jsx';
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

function ShelfCard({ a, onLoss, canLoss }) {
  return (
    <section className="card">
      <h2>Prazo ultrapassado <span className="count">{a.shelf.length}</span></h2>
      <Rows list={a.shelf} empty="Nenhum produto com o prazo ultrapassado." render={(p) => (
        <li key={p.id} className="shelf-row">
          <Link to={stockLink(p.name)} className="shelf-text">
            <strong>{p.name}</strong> <span className="muted">· {p.shelf.status === 'passou' ? `há ${p.shelf.age} dias` : 'último dia'} · {fmtQty(p.qty, p.unit)}</span>
          </Link>
          {p.shelf.status === 'passou' && canLoss && <button className="btn small" onClick={() => onLoss(p)}>Perda</button>}
        </li>
      )} />
    </section>
  );
}

function LowCard({ a, title = 'Stock baixo', link }) {
  return (
    <section className="card">
      <h2>{title} <span className="count">{a.low.length}</span> {link}</h2>
      <Rows list={a.low} empty="Tudo acima do mínimo." render={(p) => (
        <GoRow key={p.id} to={stockLink(p.name)} side={
          <span className="muted">{p.level ? LEVEL_TXT[p.level] : `${fmtQty(p.qty, p.unit)} / mín. ${fmtQty(p.min_qty, p.unit)}`}</span>
        }>
          {p.name}
          {p.supplier_name && <small className="muted">{p.supplier_kind === 'compra' ? 'Compra' : 'Encomenda'} · {p.supplier_name}</small>}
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
  const plan = useLoad(() => get(`/plans/${week}${manager ? '' : '?with=items'}`), [week]);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('success');
  const a = alerts.data;

  async function loss(p) {
    if (!window.confirm(`Registar a perda de ${fmtQty(p.qty, p.unit)} de ${p.name}?`)) return;
    try {
      await post(`/products/${p.id}/movements`, { type: 'perda', qty: p.qty, note: 'Prazo ultrapassado' });
      setKind('success'); setMsg(`${p.name}: perda registada.`);
      alerts.reload();
    } catch (e) { setKind('error'); setMsg(e.message); }
  }

  return (
    <>
      <PageHead title={`Olá, ${user.name.split(' ')[0]}`} />
      <Notice kind={kind}>{msg}</Notice>
      {manager ? <ManagerHome a={a} alerts={alerts} plan={plan} onLoss={loss} /> : <StockHome a={a} alerts={alerts} plan={plan} onLoss={loss} week={week} />}
    </>
  );
}

function ManagerHome({ a, alerts, plan, onLoss }) {
  const { can } = useAuth();
  const doses = useLoad(() => get('/plans/dose-suggestions'));
  const orders = useLoad(() => get('/orders?status=encomendado'));
  const sugg = doses.data?.suggestions || [];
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
          <TodayCard plan={plan} />
          <div className="dash-stack">
            <section className="card">
              <h2>Por encomendar <span className="count">{a.to_order_count}</span> <Link to="/encomendas" className="go-all">Encomendas</Link></h2>
              <Rows list={a.to_order} empty="Nada por encomendar." render={(o) => (
                <GoRow key={o.id} to="/encomendas" side={<span className="muted">{fmtQty(o.qty, o.unit)}{o.supplier_name ? ` · ${o.supplier_name}` : ''}</span>}>
                  {o.item_name}
                </GoRow>
              )} />
              {a.to_order_count > a.to_order.length && <p className="muted small-text">… e mais {a.to_order_count - a.to_order.length} em Encomendas.</p>}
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
          <LowCard a={a} link={<Link to="/planeamento?tab=compras" className="go-all">Lista de compras</Link>} />
          <ShelfCard a={a} onLoss={onLoss} canLoss={can('stock:write')} />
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
        </div>
      )}
    </>
  );
}

// Início do gestor de stock: compras por fazer, por sincronizar, alertas dos produtos de compra e o plano de hoje
function StockHome({ a, alerts, plan, onLoss, week }) {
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
      <div className="dash">
        <section className="card">
          <h2>Compras por fazer <span className="count">{buy.length}</span> <Link to="/compras" className="go-all">Checklist</Link></h2>
          {pending > 0 && <p><strong>{pending} compra(s) por sincronizar.</strong> <Link to="/compras">Sincronizar</Link></p>}
          <Loading state={shopping} />
          {shopping.data && (
            <Rows list={buy} empty="Nada para comprar." render={(l) => (
              <GoRow key={l.product_id} to="/compras" side={<span className="muted">{fmtQty(l.to_buy, l.unit)}</span>}>{l.name}</GoRow>
            )} />
          )}
        </section>
        <TodayCard plan={plan} withItems />
        {a && <LowCard a={a} title="Stock baixo (compras)" />}
        {a && <ShelfCard a={a} onLoss={onLoss} canLoss />}
      </div>
    </>
  );
}
