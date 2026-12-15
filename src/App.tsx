import { useEffect, useRef } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AlertTriangle, BarChart3, BellRing, Boxes, CalendarClock, LayoutDashboard, LogOut, Users, Wallet, ClipboardList, Columns3, Smartphone, Package, TrendingUp } from 'lucide-react';
import { useApp } from './lib/app';
import { isDemo } from './lib/db';
import { useInbox } from './lib/inbox';
import Avisos from './pages/Avisos';
import PushNudge from './components/PushNudge';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Assets from './pages/Assets';
import AssetDetail from './pages/AssetDetail';
import Failures from './pages/Failures';
import FailureNew from './pages/FailureNew';
import FailureDetail from './pages/FailureDetail';
import Plans from './pages/Plans';
import WorkOrders from './pages/WorkOrders';
import Costs from './pages/Costs';
import Reports from './pages/Reports';
import UsersPage from './pages/Users';
import Kanban from './pages/Kanban';
import { ABRIR_INSTALAR, instalada } from './components/InstallGuide';
import Labels from './pages/Labels';
import Inventory from './pages/Inventory';
import InventoryDetail from './pages/InventoryDetail';
import Capex from './pages/Capex';
import CapexDetail from './pages/CapexDetail';

const links = [
  ['/', 'Dashboard', LayoutDashboard], ['/fallas', 'Fallas', AlertTriangle], ['/tablero', 'Tablero', Columns3], ['/activos', 'Activos', Boxes], ['/inventario', 'Repuestos y herramientas', Package],
  ['/capex', 'Proyecciones CAPEX', TrendingUp],
  ['/avisos', 'Avisos', BellRing], ['/ordenes', 'Órdenes', ClipboardList], ['/planes', 'Preventivo', CalendarClock], ['/costos', 'Costos', Wallet],
  ['/reportes', 'Reportes', BarChart3], ['/usuarios', 'Usuarios', Users],
] as const;

export function App() {
  const { me, loading, signOut, can, data } = useApp();
  const loc = useLocation();
  const bar = useRef<HTMLElement>(null);
  const inbox = useInbox(me?.id);
  // Al cambiar de sección, la barra se desliza para dejar visible la pestaña activa.
  useEffect(() => {
    // Centrar la pestaña activa moviendo solo la barra (scrollIntoView movía también la página y la barra "saltaba").
    const b = bar.current; const a = b?.querySelector<HTMLElement>('a.active');
    if (b && a) b.scrollLeft = a.offsetLeft - (b.clientWidth - a.offsetWidth) / 2;
  }, [loc.pathname, loading, me]);
  if (loading) return <div className="main muted">Cargando…</div>;
  if (!me) return <Login />;
  const visible = links.filter(([to]) => (to === '/avisos' ? inbox.enabled : to === '/usuarios' ? can() : to === '/costos' || to === '/reportes' || to === '/inventario' ? can('mantenimiento', 'consulta') : true));
  const items = visible.map(([to, label, Icon]) => (
    <NavLink key={to} to={to} end={to === '/'}><Icon size={18} />{label}{to === '/avisos' && inbox.unread > 0 && <span className="nbadge" aria-label={`${inbox.unread} sin leer`}>{inbox.unread > 9 ? '9+' : inbox.unread}</span>}</NavLink>
  ));
  // Debe recibir avisos: Mantención, administradores o quien tenga áreas o equipos asignados.
  const needsPush = !isDemo && (me.rol === 'admin' || me.rol === 'mantenimiento' || data.assignments.some((a) => a.profile_id === me.id));
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><b>GMM</b><i /><small>Glasstech Maintenance Manager</small></div>
        <nav className="nav">{items}</nav>
        <div className="sp" />
        <div style={{ padding: 8, fontSize: 12 }}>
          <div>{me.nombre}</div><div style={{ opacity: .65 }}>{me.rol}{isDemo && ' · demo'}</div>
          <button className="btn ghost sm" style={{ color: '#fff', marginTop: 6 }} onClick={signOut}><LogOut size={14} />Salir</button>
          {!instalada() && <button className="btn ghost sm" style={{ color: '#fff', marginTop: 6 }} onClick={() => window.dispatchEvent(new Event(ABRIR_INSTALAR))}><Smartphone size={14} />Instalar la App</button>}
          <div style={{ opacity: .5, marginTop: 6 }}>Versión {__BUILD__}</div>
        </div>
      </aside>
      <main className="main">
        <PushNudge needs={needsPush} />
        <Routes>
          <Route path="/avisos" element={inbox.enabled ? <Avisos inbox={inbox} /> : <Navigate to="/" />} />
          <Route path="/" element={<Dashboard />} />
          <Route path="/activos" element={<Assets />} />
          <Route path="/activos/:id" element={<AssetDetail />} />
          <Route path="/tablero" element={<Kanban />} />
          <Route path="/fallas" element={<Failures />} />
          <Route path="/fallas/nueva" element={<FailureNew />} />
          <Route path="/fallas/:id" element={<FailureDetail />} />
          <Route path="/inventario" element={<Inventory />} />
          <Route path="/inventario/:id" element={<InventoryDetail />} />
          <Route path="/capex" element={<Capex />} />
          <Route path="/capex/:id" element={<CapexDetail />} />
          <Route path="/ordenes" element={<WorkOrders />} />
          <Route path="/planes" element={<Plans />} />
          <Route path="/costos" element={<Costs />} />
          <Route path="/reportes" element={<Reports />} />
          <Route path="/etiquetas" element={can('mantenimiento') ? <Labels /> : <Navigate to="/" />} />
          <Route path="/usuarios" element={<UsersPage />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
      {/* Celular: barra inferior que se desliza hacia los lados con todas las secciones; "Salir" al final. */}
      <nav className="tabbar" ref={bar} aria-label="Secciones">
        {items}
        <button type="button" onClick={signOut}><LogOut size={18} />Salir</button>
        {!instalada() && <button type="button" onClick={() => window.dispatchEvent(new Event(ABRIR_INSTALAR))}><Smartphone size={18} />Instalar</button>}
        <span className="ver">Versión<br />{__BUILD__}</span>
      </nav>
    </div>
  );
}
