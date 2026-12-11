import { Link } from 'react-router-dom';
import { get } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ExpiryBadge, Loading, PageHead, fmtDate, fmtNum, useLoad } from '../ui.jsx';

const LEVEL_TXT = { pouco: 'pouco', acabou: 'acabou' };

export default function Dashboard() {
  const { user, can } = useAuth();
  const alerts = useLoad(() => get('/alerts'));
  const a = alerts.data;

  return (
    <>
      <PageHead title={`Olá, ${user.name.split(' ')[0]}`} />
      <div className="shortcuts">
        <Link to="/stock" className="btn">Registar entrada/saída</Link>
        <Link to="/vendas" className="btn">Registar vendas</Link>
        {can('plan:write') && <Link to="/planeamento" className="btn">Planear a semana</Link>}
        <Link to="/assistente" className="btn">✨ Assistente</Link>
      </div>
      <Loading state={alerts} />
      {a && (
        <div className="grid">
          <section className="card">
            <h2>Por encomendar <span className="count">{a.to_order_count}</span></h2>
            {a.to_order.length === 0 ? <p className="muted">Nada por encomendar. 👍</p> : (
              <ul className="list">
                {a.to_order.map((o) => (
                  <li key={o.id}>
                    <span>{o.item_name}</span>
                    <span className="muted">{fmtNum(o.qty)} {o.unit}{o.supplier_name ? ` · ${o.supplier_name}` : ''}</span>
                  </li>
                ))}
              </ul>
            )}
            {a.to_order_count > a.to_order.length && <p className="muted small-text">… e mais {a.to_order_count - a.to_order.length}.</p>}
            <p className="muted small-text">{a.waiting_count} já encomendada(s), à espera de chegar.</p>
            <Link to="/encomendas" className="btn small">Ver encomendas</Link>
          </section>

          <section className="card">
            <h2>Stock baixo <span className="count">{a.low.length}</span></h2>
            {a.low.length === 0 ? <p className="muted">Tudo acima do mínimo. 👍</p> : (
              <ul className="list">
                {a.low.map((p) => (
                  <li key={p.id}>
                    <span>{p.name}</span>
                    <span className="muted">
                      {p.level ? LEVEL_TXT[p.level] : `${fmtNum(p.qty)} / mín. ${fmtNum(p.min_qty)} ${p.unit}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link to="/planeamento" className="btn small">Ver lista de compras</Link>
          </section>

          <section className="card">
            <h2>Validades <span className="count">{a.expiring.length}</span></h2>
            {a.expiring.length === 0 ? <p className="muted">Nenhum produto a expirar nos próximos 7 dias.</p> : (
              <ul className="list">
                {a.expiring.map((p) => (
                  <li key={p.id}>
                    <span>{p.name} <ExpiryBadge expiry={p.expiry} /></span>
                    <span className="muted">{fmtDate(p.expiry_date)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}
