import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { get } from '../api.js';
import { useAuth } from '../auth.jsx';
import { InfoTip, Loading, PageHead, fmtNum, mondayOf, todayLocal, useLoad } from '../ui.jsx';
import { dayShort } from '../lib/recipeTools.jsx';
import { fmtPack, fmtQty } from '../lib/units.js';
import { whyShort, whyText } from '../lib/orderWhy.js';
import { createQueue } from '../lib/offlineQueue.js';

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

// Lista com as primeiras linhas que cabem no bloco; "Ver todos (N) ›" leva à página com a lista toda
function Rows({ list, render, empty, more, max = MAX_ROWS }) {
  if (!list.length) return <p className="muted">{empty}</p>;
  return (
    <>
      <ul className="list go">{list.slice(0, max).map(render)}</ul>
      {list.length > max && more && <Link to={more} className="see-all go-inline">Ver todos ({list.length}) ›</Link>}
    </>
  );
}

// Pratos de hoje, separados em pratos / sopas / todos os dias. withItems: quantidades de cada prato.
function TodayCard({ plan, withItems, className = '' }) {
  const today = todayLocal();
  const entries = (plan.data?.entries || []).filter((e) => e.day_of_week === dowOf(today));
  const groups = ['prato', 'sopa', 'diario'].map((k) => [k, entries.filter((e) => (e.recipe_kind || 'prato') === k)]).filter(([, l]) => l.length);
  return (
    <section className={`card ${className}`}>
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
                    <summary><span>{e.recipe_name}</span> <strong>{k === 'diario' ? '' : `${e.portions} doses`}</strong></summary>
                    <ul className="items-list">{e.items.map((i) => <li key={i.product_id}><span className="ellipsis" title={i.name}>{i.name}</span> <span className="muted">{fmtQty(i.qty, i.unit)}</span></li>)}</ul>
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

// Stock baixo = urgente: o que não chega para hoje e amanhã (plano), menos de 2 dias de vendas, ou por nível
function lowSide(p) {
  if (p.level) return p.level;
  if (p.reason === 'plano') return `${fmtQty(p.missing, p.unit)} · ${p.when}`;
  return `≈${fmtNum(p.days_left)} dias de vendas`;
}
function LowCard({ a, link, manager }) {
  return (
    <section className="card">
      <h2>Stock baixo <span className="count">{a.low.length}</span> {link}</h2>
      <Rows list={a.low} more="/stock?baixo=1" empty="Nada em falta para hoje e amanhã." render={(p) => (
        <GoRow key={p.id} to={stockLink(p.name)} side={<span className="muted nowrap">{lowSide(p)}</span>}>
          {p.name}
          {(p.incoming > 0 || (manager && p.supplier_kind === 'encomenda')) && (
            <small className="muted">{p.incoming > 0 ? `já encomendado: ${fmtQty(p.incoming, p.unit)}` : 'encomenda'}</small>
          )}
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
      {manager ? <ManagerHome a={a} alerts={alerts} plan={plan} /> : <StockHome a={a} alerts={alerts} plan={plan} />}
    </>
  );
}

// Início do gerente: Hoje (à esquerda, a toda a altura) | Ajustar doses | Stock baixo;
// por baixo, um bloco de Encomendas com "Por encomendar" e "A chegar" lado a lado.
function ManagerHome({ a, alerts, plan }) {
  const doses = useLoad(() => get('/plans/dose-suggestions'));
  const sugg = doses.data?.suggestions || [];
  // Por encomendar: as encomendas criadas à mão e as sugestões (plano / vendas), numa só lista
  const toOrder = a ? [
    ...a.pending.map((o) => ({ key: `o${o.id}`, name: o.item_name, side: fmtPack(o.qty, o.unit, o.pack_size, o.pack_name), supplier: o.supplier_name, note: o.note ? `criada à mão · ${o.note}` : 'criada à mão' })),
    ...a.to_order.flatMap((g) => g.items.map((i) => ({ key: `s${i.product_id}`, name: i.name, side: i.qty == null ? i.level : fmtPack(i.qty, i.unit, i.pack_size, i.pack_name), supplier: g.supplier_name, suggestion: i }))),
  ] : [];
  // A chegar: encomendas feitas ao fornecedor + entregas diárias de hoje (uma linha por fornecedor)
  const dailyBy = new Map();
  for (const d of a?.daily || []) dailyBy.set(d.supplier_name, (dailyBy.get(d.supplier_name) || 0) + 1);
  const arriving = a ? [
    ...[...dailyBy.entries()].map(([sup, n]) => ({ key: `d${sup}`, name: sup, side: `${n} produto${n === 1 ? '' : 's'}`, note: 'entrega diária de hoje' })),
    ...a.arriving.map((o) => ({ key: `o${o.id}`, name: o.item_name, side: fmtPack(o.qty, o.unit, o.pack_size, o.pack_name), note: o.supplier_name || 'Sem fornecedor' })),
  ] : [];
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
        <div className="dash mgr">
          <TodayCard plan={plan} withItems className="dash-today" />
          <section className="card">
            <h2>Ajustar doses <span className="count">{sugg.length}</span> <Link to="/assistente?fluxo=doses" className="go-all">Rever no assistente</Link></h2>
            <Loading state={doses} />
            {doses.data && (
              <Rows list={sugg} more="/assistente?fluxo=doses" empty="As doses planeadas estão de acordo com as vendas." render={(x) => (
                <GoRow key={`${x.date}-${x.recipe_id}`} to={`/planeamento?semana=${x.date}`} side={<span className="muted">{x.planned} → <strong>{x.suggested}</strong></span>}>
                  {x.name}
                  <small className="muted">{dayShort(x.date)} · {x.reason === 'sobra' ? `vende ~${fmtNum(x.avg_sold)}` : x.reason === 'esgotou' ? `esgotou ${x.sold_out}x` : `vende tudo (~${fmtNum(x.avg_sold)})`}</small>
                </GoRow>
              )} />
            )}
          </section>
          <LowCard a={a} manager link={<Link to="/lista-compras" className="go-all">Lista de compras</Link>} />
          <section className="card dash-orders">
            <div className="split">
              <div>
                <h2>Por encomendar <span className="count">{toOrder.length}</span> <Link to="/encomendas" className="go-all">Encomendas</Link></h2>
                <Rows list={toOrder} more="/encomendas" empty="Nada por encomendar." render={(o) => (
                  <GoRow key={o.key} to="/encomendas" side={<span className="muted nowrap">{o.side}</span>}>
                    {o.name}
                    {o.suggestion
                      ? <small className="muted">{o.supplier} · (Sugestão) {whyShort(o.suggestion)} <InfoTip text={whyText(o.suggestion)} /></small>
                      : <small className="muted">{o.supplier || '—'} · {o.note}</small>}
                  </GoRow>
                )} />
              </div>
              <div>
                <h2>A chegar <span className="count">{arriving.length}</span></h2>
                <Rows list={arriving} more="/encomendas" empty="Nada à espera." render={(o) => (
                  <GoRow key={o.key} to="/encomendas" side={<span className="muted nowrap">{o.side}</span>}>
                    {o.name}
                    <small className="muted">{o.note}</small>
                  </GoRow>
                )} />
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

// Início do gestor de stock: Planeamento | Stock baixo | Compras por fazer, os três com a mesma altura
function StockHome({ a, alerts, plan }) {
  const shopping = useLoad(() => get('/shopping-list'));
  const pending = useMemo(() => createQueue(window.localStorage).pending().length, []);
  const buy = shopping.data ? [...shopping.data.items, ...(shopping.data.restock || [])] : [];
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
        <TodayCard plan={plan} withItems />
        {a ? <LowCard a={a} /> : <section className="card" />}
        <section className="card">
          <h2>Compras por fazer <span className="count">{buy.length}</span> <Link to="/compras" className="go-all">Checklist</Link></h2>
          {pending > 0 && <p><strong>{pending} compra(s) por sincronizar.</strong> <Link to="/compras" className="go-inline">Sincronizar ›</Link></p>}
          <Loading state={shopping} />
          {shopping.data && (
            <Rows list={buy} max={8} more="/compras" empty="Nada para comprar." render={(l) => (
              <GoRow key={l.product_id} to="/compras" side={<span className="muted nowrap">{l.to_buy == null ? l.level : fmtQty(l.to_buy, l.unit)}</span>}>
                {l.name}
                {l.request && <small className="muted">Pedido pelo gerente{l.request.note ? `: ${l.request.note}` : ''}</small>}
              </GoRow>
            )} />
          )}
        </section>
      </div>
    </>
  );
}
