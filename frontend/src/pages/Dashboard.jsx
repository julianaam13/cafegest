import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, InfoTip, Loading, PageHead, RowMenu, fmtNum, mondayOf, todayLocal, useLoad } from '../ui.jsx';
import { dayShort } from '../lib/recipeTools.jsx';
import { fmtPack, fmtQty } from '../lib/units.js';
import { whyText } from '../lib/orderWhy.js';
import { createQueue } from '../lib/offlineQueue.js';

const MAX_ROWS = 4;
const KIND_TITLE = { prato: 'Pratos', sopa: 'Sopas', diario: 'Todos os dias' };
const stockLink = (name) => `/stock?produto=${encodeURIComponent(name)}`;
const dowOf = (ymd) => ((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = segunda

// Mesma altura para os cartões de uma fila, medida com tudo fechado: ao abrir um prato no "Hoje",
// só esse cartão cresce (os outros não esticam atrás dele).
function useEqualHeights(deps) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const fit = () => {
      const cards = ref.current ? [...ref.current.children].filter((c) => c.classList.contains('card')) : [];
      cards.forEach((c) => { c.style.minHeight = ''; });
      // só quando estão lado a lado (no telemóvel ficam uns por baixo dos outros, cada um com a sua altura)
      if (new Set(cards.map((c) => c.offsetTop)).size !== 1) return;
      const h = Math.max(0, ...cards.map((c) => c.offsetHeight));
      cards.forEach((c) => { c.style.minHeight = `${h}px`; });
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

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

// Stock baixo = urgente: o que não chega para hoje e amanhã (plano), o que acaba antes da próxima entrega
// (balcão), ou por nível
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const wd = (ymd) => WD[new Date(`${ymd}T00:00:00Z`).getUTCDay()];
// À direita: o essencial e curto, para o nome caber numa linha; o resto fica por baixo do nome
function lowSide(p) {
  if (p.level) return p.level;
  if (p.reason === 'plano') return `${fmtQty(p.missing, p.unit)} · ${p.when}`;
  return p.runs_out === todayLocal() ? 'acaba hoje' : `acaba ~${wd(p.runs_out)}`;
}
// Linha pequena por baixo do nome: de onde vem e o estado (já pedido / já encomendado)
function lowNote(p, manager) {
  const parts = [];
  if (manager && p.supplier_kind === 'encomenda') parts.push('encomenda');
  if (p.reason === 'vendas' && p.next_delivery) parts.push(`entrega ${wd(p.next_delivery)}`);
  const state = [];
  if (p.requested) state.push(p.requested.qty != null ? `na lista · ${fmtQty(p.requested.qty, p.unit)}` : 'na lista de compras');
  if (p.incoming > 0) state.push(`encomendado · ${fmtQty(p.incoming, p.unit)}`);
  return { info: parts.join(' · '), state: state.join(' · ') };
}
function LowCard({ a, link, manager, onChanged, max }) {
  const navigate = useNavigate();
  const [msg, setMsg] = useState(null);
  async function buy(p) {
    try {
      await post('/shopping-requests', { product_id: p.id, qty: p.missing, note: `Até à entrega de ${wd(p.next_delivery)}` });
      setMsg({ kind: 'success', text: `${p.name}: ${fmtQty(p.missing, p.unit)} na lista de compras (Supermercado).` });
      onChanged?.();
    } catch (err) { setMsg({ kind: 'error', text: err.message }); }
  }
  return (
    <section className="card">
      <h2>Stock baixo <span className="count">{a.low.length}</span> {link}</h2>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Rows list={a.low} max={max} more="/stock?baixo=1" empty="Nada em falta para hoje e amanhã." render={(p) => {
        const n = lowNote(p, manager);
        const name = (
          <>
            <span className="ellipsis" title={p.name}>{p.name}</span>
            {/* uma só linha pequena: o estado (já pedido / encomendado) quando há; senão, de onde vem */}
            {n.state ? <small className="state-ok ellipsis" title={n.state}>{n.state}</small>
              : n.info && <small className="muted ellipsis">{n.info}</small>}
          </>
        );
        // balcão a acabar antes da entrega: a seta deixa escolher entre comprar no supermercado ou ir às encomendas.
        // Já pedido para a lista de compras: a seta leva só à lista (se o pedido for tirado, voltam as duas escolhas).
        if (manager && p.reason === 'vendas' && p.requested) {
          return <GoRow key={p.id} to="/lista-compras" side={<span className="muted nowrap">{lowSide(p)}</span>}>{name}</GoRow>;
        }
        if (manager && p.reason === 'vendas') {
          return (
            <li key={p.id}>
              <div className="go-link">
                <Link to={stockLink(p.name)} className="go-main plain-link">{name}</Link>
                <span className="go-side">
                  <span className="muted nowrap">{lowSide(p)}</span>
                  <RowMenu label={`O que fazer: ${p.name}`} icon="›" className="go-arrow menu-arrow" items={[
                    { label: `Comprar no supermercado (${fmtQty(p.missing, p.unit)})`, onClick: () => buy(p) },
                    { label: 'Ver encomenda', onClick: () => navigate('/encomendas') },
                  ]} />
                </span>
              </div>
            </li>
          );
        }
        return <GoRow key={p.id} to={stockLink(p.name)} side={<span className="muted nowrap">{lowSide(p)}</span>}>{name}</GoRow>;
      }} />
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

// Início do gerente: Hoje à esquerda (do tamanho do que tem: cresce ao abrir um prato);
// à direita, Ajustar doses e Stock baixo em cima e, por baixo, Encomendas com "Por encomendar" e "A chegar".
function ManagerHome({ a, alerts, plan }) {
  const doses = useLoad(() => get('/plans/dose-suggestions'));
  const sugg = doses.data?.suggestions || [];
  const top = useEqualHeights([a, doses.data]);
  // Por encomendar: as encomendas criadas à mão e as sugestões (plano / vendas), numa só lista
  const toOrder = a ? [
    ...a.pending.map((o) => ({ key: `o${o.id}`, name: o.item_name, side: fmtPack(o.qty, o.unit, o.pack_size, o.pack_name), supplier: o.supplier_name, note: o.note })),
    ...a.to_order.flatMap((g) => g.items.map((i) => ({ key: `s${i.product_id}`, name: i.name, side: i.qty == null ? i.level : fmtPack(i.qty, i.unit, i.pack_size, i.pack_name), supplier: g.supplier_name, suggestion: i }))),
  ] : [];
  // A chegar: uma linha por fornecedor (encomendas feitas e entregas diárias de hoje)
  const bySup = new Map();
  const add = (sup, name, daily) => {
    const k = `${daily ? 'd' : 'o'}${sup}`;
    if (!bySup.has(k)) bySup.set(k, { key: k, name: sup, daily, items: [] });
    bySup.get(k).items.push(name);
  };
  for (const o of a?.arriving || []) add(o.supplier_name || 'Sem fornecedor', o.item_name, false);
  for (const d of a?.daily || []) add(d.supplier_name || 'Sem fornecedor', d.name, true);
  const arriving = [...bySup.values()].sort((x, y) => x.name.localeCompare(y.name, 'pt'));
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
          <div className="dash-right">
            <div className="dash-top" ref={top}>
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
              <LowCard a={a} manager max={5} onChanged={alerts.reload} link={<Link to="/lista-compras" className="go-all">Lista de compras</Link>} />
            </div>
            <section className="card dash-orders">
              <div className="split">
                <div>
                  <h2>Por encomendar <span className="count">{toOrder.length}</span> <Link to="/encomendas" className="go-all">Encomendas</Link></h2>
                  <Rows list={toOrder} more="/encomendas" empty="Nada por encomendar." render={(o) => (
                    <GoRow key={o.key} to={`/encomendas?abrir=${encodeURIComponent(`encomendar:${o.supplier || 'Sem fornecedor'}`)}`} side={<span className="muted nowrap">{o.side}</span>}>
                      {o.name}
                      <small className="muted">
                        {o.supplier || 'Sem fornecedor'}{o.note ? ` · ${o.note}` : ''}
                        {o.suggestion && <> · Sugestão <InfoTip text={`${whyText(o.suggestion)}`} /></>}
                      </small>
                    </GoRow>
                  )} />
                </div>
                <div>
                  <h2>A chegar <span className="count">{arriving.length}</span></h2>
                  <Rows list={arriving} more="/encomendas" empty="Nada à espera." render={(o) => (
                    <GoRow key={o.key} to={`/encomendas?abrir=${encodeURIComponent(`chegar:${o.name}`)}`} side={<span className="muted nowrap">{o.items.length} produto{o.items.length === 1 ? '' : 's'}</span>}>
                      <span>{o.name}{o.daily ? <span className="muted"> (entrega diária)</span> : null}</span>
                      <small className="muted ellipsis">{o.items.join(', ')}</small>
                    </GoRow>
                  )} />
                </div>
              </div>
            </section>
          </div>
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
  const row = useEqualHeights([a, shopping.data, plan.data]);
  return (
    <>
      <div className="shortcuts">
        <Link to="/compras" className="btn primary">Checklist de compras</Link>
        <Link to="/stock" className="btn">Registar entrada/saída</Link>
        <Link to="/planeamento" className="btn">Plano da semana</Link>
        <Link to="/assistente" className="btn">Assistente</Link>
      </div>
      <Loading state={alerts} />
      <div className="dash" ref={row}>
        <TodayCard plan={plan} withItems />
        {a ? <LowCard a={a} max={8} /> : <section className="card" />}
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
