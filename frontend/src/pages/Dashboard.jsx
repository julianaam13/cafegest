import { useState } from 'react';
import { Link } from 'react-router-dom';
import { get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Loading, PageHead, fmtNum, useLoad } from '../ui.jsx';
import { dayShort } from '../lib/recipeTools.jsx';
import { fmtQty } from '../lib/units.js';

const LEVEL_TXT = { pouco: 'pouco', acabou: 'acabou' };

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

const stockLink = (name) => `/stock?produto=${encodeURIComponent(name)}`;

export default function Dashboard() {
  const { user, can } = useAuth();
  const alerts = useLoad(() => get('/alerts'));
  // Doses a rever pelas vendas reais (só o gerente planeia)
  const doses = useLoad(() => (can('plan:write') ? get('/plans/dose-suggestions') : Promise.resolve(null)));
  const sugg = doses.data?.suggestions || [];
  const [msg, setMsg] = useState('');
  const a = alerts.data;

  async function discard(p) {
    if (!window.confirm(`Registar a perda de ${fmtQty(p.qty, p.unit)} de ${p.name}?`)) return;
    try {
      await post(`/products/${p.id}/movements`, { type: 'perda', qty: p.qty, note: 'Prazo ultrapassado' });
      setMsg(`${p.name}: perda registada.`);
      alerts.reload();
    } catch (e) { setMsg(e.message); }
  }

  return (
    <>
      <PageHead title={`Olá, ${user.name.split(' ')[0]}`} />
      <div className="shortcuts">
        <Link to="/stock" className="btn">Registar entrada/saída</Link>
        <Link to="/vendas" className="btn">Registar vendas</Link>
        {can('plan:write') && <Link to="/planeamento" className="btn">Planear a semana</Link>}
        <Link to="/assistente" className="btn">Assistente</Link>
      </div>
      <Alert kind="info">{msg}</Alert>
      <Loading state={alerts} />
      {a && (
        <div className="grid">
          <section className="card">
            <h2>Por encomendar <span className="count">{a.to_order_count}</span> <Link to="/encomendas" className="go-all">Encomendas</Link></h2>
            {a.to_order.length === 0 ? <p className="muted">Nada por encomendar.</p> : (
              <ul className="list go">
                {a.to_order.map((o) => (
                  <GoRow key={o.id} to="/encomendas" side={<span className="muted">{fmtQty(o.qty, o.unit)}{o.supplier_name ? ` · ${o.supplier_name}` : ''}</span>}>
                    {o.item_name}
                  </GoRow>
                ))}
              </ul>
            )}
            {a.to_order_count > a.to_order.length && <p className="muted small-text">… e mais {a.to_order_count - a.to_order.length}.</p>}
            <p className="muted small-text">{a.waiting_count} já encomendada(s), à espera de chegar.</p>
          </section>

          <section className="card">
            <h2>Stock baixo <span className="count">{a.low.length}</span> <Link to="/planeamento" className="go-all">Lista de compras</Link></h2>
            {a.low.length === 0 ? <p className="muted">Tudo acima do mínimo.</p> : (
              <ul className="list go">
                {a.low.map((p) => (
                  <GoRow key={p.id} to={stockLink(p.name)} side={
                    <span className="muted">{p.level ? LEVEL_TXT[p.level] : `${fmtQty(p.qty, p.unit)} / mín. ${fmtQty(p.min_qty, p.unit)}`}</span>
                  }>
                    {p.name}
                    {p.supplier_name && <small className="muted">{p.supplier_kind === 'compra' ? 'Compra' : 'Encomenda'} · {p.supplier_name}</small>}
                  </GoRow>
                ))}
              </ul>
            )}
          </section>

          <section className="card">
            <h2>Prazo ultrapassado <span className="count">{a.shelf.length}</span></h2>
            {a.shelf.length === 0 ? <p className="muted">Nenhum produto com o prazo ultrapassado.</p> : (
              <ul className="list go">
                {a.shelf.map((p) => (
                  <li key={p.id}>
                    <Link to={stockLink(p.name)} className="go-link">
                      <span className="go-main">
                        {p.name} {p.shelf.status === 'passou' ? <Badge kind="red">Dispensar</Badge> : <Badge kind="orange">Último dia</Badge>}
                        <small className="muted">entregue há {p.shelf.age} dia(s), dura {p.shelf_days} · {fmtQty(p.qty, p.unit)}</small>
                      </span>
                      <span className="go-arrow" aria-hidden="true">›</span>
                    </Link>
                    {p.shelf.status === 'passou' && can('stock:write') && (
                      <button className="btn small" onClick={() => discard(p)}>Registar perda</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {can('plan:write') && (
            <section className="card">
              <h2>Ajustar doses <span className="count">{sugg.length}</span> <Link to="/assistente?fluxo=doses" className="go-all">Rever no assistente</Link></h2>
              {sugg.length === 0 ? <p className="muted">As doses planeadas estão de acordo com as vendas.</p> : (
                <ul className="list go">
                  {sugg.slice(0, 6).map((x) => (
                    <GoRow key={`${x.date}-${x.recipe_id}`} to={`/planeamento?semana=${x.date}`} side={<span className="muted">{x.planned} → <strong>{x.suggested}</strong></span>}>
                      {x.name}
                      <small className="muted">{dayShort(x.date)} · {x.reason === 'sobra' ? `vende ~${fmtNum(x.avg_sold)}` : x.reason === 'esgotou' ? `esgotou ${x.sold_out}x` : `vende tudo (~${fmtNum(x.avg_sold)})`}</small>
                    </GoRow>
                  ))}
                </ul>
              )}
              {sugg.length > 6 && <p className="muted small-text">… e mais {sugg.length - 6}.</p>}
              <p className="muted small-text">Compara com as vendas do mesmo dia da semana nas últimas 4 semanas.</p>
            </section>
          )}
        </div>
      )}
    </>
  );
}
