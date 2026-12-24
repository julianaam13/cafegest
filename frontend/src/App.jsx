import { useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { roleLabel } from './ui.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Stock from './pages/Stock.jsx';
import Plan from './pages/Plan.jsx';
import Purchases from './pages/Purchases.jsx';
import Suppliers from './pages/Suppliers.jsx';
import Sales from './pages/Sales.jsx';
import Stats from './pages/Stats.jsx';
import Seasonal from './pages/Seasonal.jsx';
import Admin from './pages/Admin.jsx';
import Account from './pages/Account.jsx';
import Assistant from './pages/Assistant.jsx';
import Checklist from './pages/Checklist.jsx';

// [rota, texto, permissão necessária]
const NAV = [
  ['/', 'Início', null],
  ['/stock', 'Stock', 'stock:read'],
  ['/planeamento', 'Planeamento e Receitas', 'plan:read'],
  ['/lista-compras', 'Compras e Encomendas', 'shopping:read'],
  ['/compras', 'Checklist de compras', 'shopping:read'],
  ['/fornecedores', 'Fornecedores', 'suppliers:write'],
  ['/vendas', 'Vendas', 'sales:read'],
  ['/estatisticas', 'Estatísticas', 'stats:read'],
  ['/sazonais', 'Épocas festivas', 'seasonal:read'],
  ['/assistente', 'Assistente', null],
];
const ADMIN = ['/administracao', 'Administração', 'users:manage']; // fica sozinho, no fundo da coluna

export default function App() {
  const { user, can, loading, logout, checklistOnly } = useAuth();
  const [open, setOpen] = useState(false);
  const [wantLogin, setWantLogin] = useState(false);
  const loc = useLocation();

  if (loading) return <p className="center muted">A carregar…</p>;
  if (!user) return <Login />;

  // Telemóvel com a checklist sem login: abre direto na checklist; "Entrar" leva ao login para o resto
  if (checklistOnly) {
    if (wantLogin) return <Login onBack={() => setWantLogin(false)} />;
    return (
      <div className="shell checklist-only">
        <header className="topbar">
          <strong className="brand">CafeGest</strong>
          <span className="spacer" />
          <span className="who">{user.name} <small>(só checklist)</small></span>
          <button className="btn small" onClick={() => setWantLogin(true)}>Entrar</button>
        </header>
        <main className="content"><div className="content-inner"><Checklist /></div></main>
      </div>
    );
  }

  const links = NAV.filter(([, , perm]) => !perm || can(perm))
    .map(([to, label, perm]) => [to, to === '/planeamento' && !can('recipes:write') ? 'Plano da semana' : to === '/lista-compras' && !can('orders:read') ? 'Lista de compras' : label, perm]);
  const showAdmin = can(ADMIN[2]);
  return (
    <div className="shell">
      <header className="topbar">
        <button className="icon menu-btn" onClick={() => setOpen(!open)} aria-label="Menu">☰</button>
        <strong className="brand">CafeGest</strong>
        <span className="spacer" />
        <NavLink to="/conta" className="who" onClick={() => setOpen(false)}>
          {user.name} <small>({roleLabel(user.role)})</small>
        </NavLink>
        <button className="btn small" onClick={logout}>Terminar sessão</button>
      </header>
      <nav className={`sidebar ${open ? 'open' : ''}`}>
        {links.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)}
            className={({ isActive }) => (isActive || (to === '/lista-compras' && loc.pathname.startsWith('/encomendas')) ? 'active' : '')}>{label}</NavLink>
        ))}
        {showAdmin && (
          <NavLink to={ADMIN[0]} className="nav-admin" onClick={() => setOpen(false)}>{ADMIN[1]}</NavLink>
        )}
      </nav>
      <main className="content">
        <div className="content-inner">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/stock" element={<Stock />} />
          <Route path="/planeamento" element={<Plan />} />
          <Route path="/compras" element={<Checklist />} />
          <Route path="/encomendas" element={can('orders:read') ? <Purchases tab="encomendas" /> : <Navigate to="/" replace />} />
          <Route path="/lista-compras" element={<Purchases tab="compras" />} />
          <Route path="/fornecedores" element={can('suppliers:write') ? <Suppliers /> : <Navigate to="/" replace />} />
          <Route path="/vendas" element={can('sales:read') ? <Sales /> : <Navigate to="/" replace />} />
          <Route path="/estatisticas" element={can('stats:read') ? <Stats /> : <Navigate to="/" replace />} />
          <Route path="/sazonais" element={can('seasonal:read') ? <Seasonal /> : <Navigate to="/" replace />} />
          <Route path="/administracao" element={can('users:manage') ? <Admin /> : <Navigate to="/" replace />} />
          <Route path="/assistente" element={<Assistant />} />
          <Route path="/conta" element={<Account />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </div>
      </main>
    </div>
  );
}
