import type { ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { LogOut, Smartphone } from 'lucide-react';
import { useApp } from './lib/app';
import { isDemo } from './lib/db';
import { useInbox } from './lib/inbox';
import { MobileNav, SideNav } from './components/AppNav';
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
import WorkOrderDetail from './pages/WorkOrderDetail';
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
import { esMantencion, rolLabel } from './lib/roles';
import { rutaPermitida } from './lib/navigation';

export function App() {
  const { me, loading, signOut, can, data } = useApp();
  const inbox = useInbox(me?.id);
  if (loading) return <div className="main muted">Cargando…</div>;
  if (!me) return <Login />;
  // Menú agrupado: la visibilidad por rol y por bandeja de avisos se define en lib/navigation.ts.
  const navCtx = { rol: me.rol, inboxEnabled: inbox.enabled };
  // Las rutas ocultas en el menú para el rol tampoco se pueden abrir escribiendo la dirección.
  const solo = (path: string, el: ReactElement) => (rutaPermitida(path, navCtx) ? el : <Navigate to="/" replace />);
  const instalar = () => window.dispatchEvent(new Event(ABRIR_INSTALAR));
  // Debe recibir avisos: Mantención, administradores o quien tenga áreas o equipos asignados.
  const needsPush = !isDemo && (esMantencion(me.rol) || data.assignments.some((a) => a.profile_id === me.id));
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><b>GMM</b><i /><small>Glasstech Maintenance Manager</small></div>
        <SideNav ctx={navCtx} unread={inbox.unread} />
        <div className="sp" />
        <div style={{ padding: 8, fontSize: 12 }}>
          <div>{me.nombre}</div><div style={{ opacity: .65 }}>{rolLabel(me.rol)}{isDemo && ' · demo'}</div>
          <button className="btn ghost sm" style={{ color: '#fff', marginTop: 6 }} onClick={signOut}><LogOut size={14} />Salir</button>
          {!instalada() && <button className="btn ghost sm" style={{ color: '#fff', marginTop: 6 }} onClick={instalar}><Smartphone size={14} />Instalar la App</button>}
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
          <Route path="/inventario" element={solo('/inventario', <Inventory />)} />
          <Route path="/inventario/:id" element={solo('/inventario', <InventoryDetail />)} />
          <Route path="/capex" element={solo('/capex', <Capex />)} />
          <Route path="/capex/:id" element={solo('/capex', <CapexDetail />)} />
          <Route path="/ordenes" element={solo('/ordenes', <WorkOrders />)} />
          <Route path="/ordenes/:id" element={solo('/ordenes', <WorkOrderDetail />)} />
          <Route path="/planes" element={solo('/planes', <Plans />)} />
          <Route path="/costos" element={solo('/costos', <Costs />)} />
          <Route path="/reportes" element={solo('/reportes', <Reports />)} />
          <Route path="/etiquetas" element={solo('/etiquetas', <Labels />)} />
          <Route path="/usuarios" element={solo('/usuarios', <UsersPage />)} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
      {/* Celular: barra inferior fija con Dashboard, Fallas, Avisos, Tablero y "Más" (panel con el resto, además de Salir, Instalar y versión). */}
      <MobileNav ctx={navCtx} unread={inbox.unread} nombre={me.nombre} rol={rolLabel(me.rol)} demo={isDemo} version={__BUILD__} instalada={instalada()} onInstalar={instalar} onSalir={signOut} />
    </div>
  );
}
