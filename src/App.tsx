import { Suspense, lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { LogOut, Smartphone } from 'lucide-react';
import { useApp } from './lib/app';
import { isDemo } from './lib/db';
import { useInbox } from './lib/inbox';
import { rutaPermitida } from './lib/navigation';
import { esMantencion, rolLabel } from './lib/roles';
import { pendingFor } from './lib/compras';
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
import Compras from './pages/Compras';
import CompraNueva from './pages/CompraNueva';
import CompraDetalle from './pages/CompraDetalle';
import Reports from './pages/Reports';
import UsersPage from './pages/Users';
import Kanban from './pages/Kanban';
import { ABRIR_INSTALAR, instalada } from './components/InstallGuide';
import Labels from './pages/Labels';
import Inventory from './pages/Inventory';
import InventoryDetail from './pages/InventoryDetail';

// Proyecciones CAPEX (Fase 5): se carga solo al abrir /capex, en su propio chunk.
const Capex = lazy(() => import('./pages/Capex'));
const CapexDetail = lazy(() => import('./pages/CapexDetail'));

export function App() {
  const { me, loading, signOut, data } = useApp();
  const inbox = useInbox(me?.id);
  if (loading) return <div className="main muted">Cargando…</div>;
  if (!me) return <Login />;
  const navCtx = { rol: me.rol, inboxEnabled: inbox.enabled };
  const solo = (path: string, el: ReactNode) => (rutaPermitida(path, navCtx) ? el : <Navigate to="/" replace />);
  const porActuar = esMantencion(me.rol) ? pendingFor(data.solpeds, me).length : 0;
  // Debe recibir avisos: Mantención, gestores/administradores o quien tenga áreas o equipos asignados.
  const needsPush = !isDemo && (esMantencion(me.rol) || data.assignments.some((a) => a.profile_id === me.id));
  const abrirInstalar = () => window.dispatchEvent(new Event(ABRIR_INSTALAR));
  const rolTexto = rolLabel(me.rol);
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><b>GMM</b><i /><small>Glasstech Maintenance Manager</small><small className="sandbox-side">SANDBOX · entorno de pruebas</small></div>
        <SideNav ctx={navCtx} unread={inbox.unread} comprasPending={porActuar} />
        <div className="sp" />
        <div style={{ padding: 8, fontSize: 12 }}>
          <div>{me.nombre}</div><div style={{ opacity: .65 }}>{rolTexto}{isDemo && ' · demo'}</div>
          <button className="btn ghost sm" style={{ color: '#fff', marginTop: 6 }} onClick={signOut}><LogOut size={14} />Salir</button>
          {!instalada() && <button className="btn ghost sm" style={{ color: '#fff', marginTop: 6 }} onClick={abrirInstalar}><Smartphone size={14} />Instalar la App</button>}
          <div style={{ opacity: .5, marginTop: 6 }}>Versión {__BUILD__}</div>
        </div>
      </aside>
      <main className="main">
        <PushNudge needs={needsPush} />
        <Routes>
          <Route path="/avisos" element={inbox.enabled ? <Avisos inbox={inbox} /> : <Navigate to="/" replace />} />
          <Route path="/" element={<Dashboard />} />
          <Route path="/activos" element={<Assets />} />
          <Route path="/activos/:id" element={<AssetDetail />} />
          <Route path="/tablero" element={<Kanban />} />
          <Route path="/fallas" element={<Failures />} />
          <Route path="/fallas/nueva" element={<FailureNew />} />
          <Route path="/fallas/:id" element={<FailureDetail />} />
          <Route path="/ordenes" element={solo('/ordenes', <WorkOrders />)} />
          <Route path="/ordenes/:id" element={solo('/ordenes', <WorkOrderDetail />)} />
          <Route path="/planes" element={solo('/planes', <Plans />)} />
          <Route path="/compras" element={solo('/compras', <Compras />)} />
          <Route path="/compras/nueva" element={solo('/compras/nueva', <CompraNueva />)} />
          <Route path="/compras/:id" element={solo('/compras/1', <CompraDetalle />)} />
          <Route path="/capex" element={solo('/capex', <Suspense fallback={<div className="muted">Cargando…</div>}><Capex /></Suspense>)} />
          <Route path="/capex/:id" element={solo('/capex', <Suspense fallback={<div className="muted">Cargando…</div>}><CapexDetail /></Suspense>)} />
          <Route path="/costos" element={solo('/costos', <Costs />)} />
          <Route path="/reportes" element={solo('/reportes', <Reports />)} />
          <Route path="/inventario" element={solo('/inventario', <Inventory />)} />
          <Route path="/inventario/:id" element={solo('/inventario/1', <InventoryDetail />)} />
          <Route path="/etiquetas" element={solo('/etiquetas', <Labels />)} />
          <Route path="/usuarios" element={solo('/usuarios', <UsersPage />)} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <MobileNav ctx={navCtx} unread={inbox.unread} comprasPending={porActuar} nombre={me.nombre} rol={rolTexto} demo={isDemo} version={__BUILD__} instalada={instalada()} onInstalar={abrirInstalar} onSalir={signOut} />
    </div>
  );
}
