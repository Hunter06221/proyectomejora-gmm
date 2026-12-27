import { BrandStrip } from '../components/Brand';
import PushBell from '../components/PushBell';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useApp } from '../lib/app';
import { ASSET_STATUS, assetLabel, fmt, SevBadge, FailBadge } from '../lib/ui';
import type { AssetStatus } from '../lib/types';
import { semaforo } from '../lib/inventory';
import { calcularSemaforo, hoyLocalIso, tieneOtAbierta } from '../lib/preventive';
import { fmtDate } from '../lib/ui';
import { anioActualChile, clp, qrPendientes, resumenCapex } from '../lib/capex';

export default function Dashboard() {
  const { data, can } = useApp();
  const { assets, failures, plans } = data;
  const open = failures.filter((f) => f.estado !== 'cerrado' && f.estado !== 'resuelto');
  const hoy = hoyLocalIso();
  const overduePlans = plans.filter((p) => calcularSemaforo(p, hoy, tieneOtAbierta(p.id, data.work_orders)).estado === 'rojo');
  const ORDER: AssetStatus[] = ['operativo', 'en_mantencion', 'fuera_servicio', 'standby', 'desincorporado'];
  const count = (st: AssetStatus) => assets.filter((a) => a.estado === st).length;
  const byArea = data.areas.map((a) => ({ a, n: open.filter((f) => assets.find((x) => x.id === f.asset_id)?.area_id === a.id).length })).sort((x, y) => y.n - x.n);
  const max = Math.max(1, ...byArea.map((x) => x.n));
  const A = (id: string) => assets.find((a) => a.id === id);
  // Repuestos y herramientas: lo que está en rojo (cantidad insuficiente) o amarillo, solo para el equipo de Mantención (Supervisor no ve inventario).
  const verInv = can('mantenimiento');
  const sem = (x: 'rojo' | 'amarillo') => data.inventory_items.filter((i) => semaforo(i.stock, i.umbral_rojo, i.umbral_amarillo) === x);
  const rojos = verInv ? sem('rojo').sort((a, b) => a.codigo.localeCompare(b.codigo)) : [];
  const amarillos = verInv ? sem('amarillo') : [];
  // CAPEX: todos los roles ven Proyecciones CAPEX (Supervisor en solo lectura).
  const anio = anioActualChile();
  const capexAnio = data.capex_projects.filter((p) => p.anio === anio);
  const kc = resumenCapex(capexAnio, data.capex_tasks, data.capex_resources, data.capex_docs);
  const qr = qrPendientes(assets);

  return (
    <>
      <BrandStrip />
      <div className="top"><h1>Dashboard</h1><div className="row"><PushBell />{can('supervisor', 'mantenimiento') && <Link className="btn accent" to="/fallas/nueva"><Plus size={16} />Reportar falla/hallazgo</Link>}</div></div>
      <div className="grid" style={{ marginBottom: 16 }}>
        {rojos.length > 0 && <div className="alert red">Stock insuficiente en <b>{rojos.length}</b> ítem(s): {rojos.slice(0, 4).map((i) => i.codigo).join(', ')}{rojos.length > 4 && '…'} · <Link to="/inventario?semaforo=rojo">Ver repuestos →</Link></div>}
        {qr.length > 0 && <div className="alert red">Tag/QR pendiente en <b>{qr.length}</b> activo(s) nuevo(s): {qr.slice(0, 4).map((a, i) => <span key={a.id}>{i > 0 && ', '}<Link to={`/activos/${a.id}#qr`}>{a.tag || 'S/TAG'}</Link></span>)}{qr.length > 4 && '…'} · genera e imprime su etiqueta.</div>}
        {overduePlans.map((p) => <div key={p.id} className="alert">Preventivo vencido: <Link to={`/planes?plan=${p.id}`}><b>{p.nombre}</b></Link> en {assetLabel(A(p.asset_id))} (vencía {fmtDate(p.proxima_fecha)})</div>)}
      </div>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Link to="/activos" className="card kpi" style={{ color: 'inherit' }}><div className="v">{assets.length}</div><div className="l">Activos en total</div></Link>
        {ORDER.map((st) => <Link key={st} to={`/activos?estado=${st}`} className="card kpi" style={{ color: 'inherit' }}><div className="v">{count(st)}</div><div className="l">{ASSET_STATUS[st][0]}</div></Link>)}
      </div>
      {verInv && data.inventory_items.length > 0 && <div className="grid g4" style={{ marginBottom: 16 }}>
        <Link to="/inventario" className="card kpi" style={{ color: 'inherit' }}><div className="v">{data.inventory_items.length}</div><div className="l">Repuestos y herramientas</div></Link>
        <Link to="/inventario?semaforo=rojo" className="card kpi" style={{ color: 'inherit' }}><div className="v">{rojos.length}</div><div className="l">Stock en rojo</div></Link>
        <Link to="/inventario?semaforo=amarillo" className="card kpi" style={{ color: 'inherit' }}><div className="v">{amarillos.length}</div><div className="l">Stock en atención</div></Link>
      </div>}
      {capexAnio.length > 0 && <div className="grid g4" style={{ marginBottom: 16 }}>
        <Link to={`/capex?anio=${anio}`} className="card kpi" style={{ color: 'inherit' }}><div className="v">{kc.completados} / {kc.activos}</div><div className="l">CAPEX {anio} completados</div>{kc.avance != null && <div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${kc.avance}%` }} /></div>}</Link>
        <Link to={`/capex?anio=${anio}`} className="card kpi" style={{ color: 'inherit' }}><div className="v">{clp(kc.proyectado)}</div><div className="l">CAPEX {anio} proyectado</div></Link>
        <Link to={`/capex?anio=${anio}`} className="card kpi" style={{ color: 'inherit' }}><div className="v">{clp(kc.aprobado)}</div><div className="l">CAPEX {anio} aprobado</div></Link>
        <Link to={`/capex?anio=${anio}`} className="card kpi" style={{ color: 'inherit' }}><div className="v">{clp(kc.ejecutado)}</div><div className="l">CAPEX {anio} ejecutado</div></Link>
      </div>}
      <div className="grid g2">
        <div className="card"><h2>Fallas abiertas recientes</h2>
          <table className="stack"><tbody>
            {[...open].sort((a, b) => b.creado.localeCompare(a.creado)).slice(0, 6).map((f) => (
              <tr key={f.id} className="click"><td><Link to={`/fallas/${f.id}`}>{assetLabel(A(f.asset_id))}</Link><div className="muted">{fmt(f.creado)}</div></td><td><SevBadge s={f.severidad} /></td><td><FailBadge s={f.estado} /></td></tr>
            ))}
            {!open.length && <tr><td className="muted">Sin fallas abiertas.</td></tr>}
          </tbody></table>
        </div>
        <div className="card"><h2>Fallas abiertas por área</h2>
          <div className="form" style={{ marginTop: 12 }}>{byArea.map(({ a, n }) => (
            <div key={a.id}><div className="row"><span>{a.nombre}</span><span className="sp" /><b>{n}</b></div><div className="bar"><i style={{ width: `${(n / max) * 100}%` }} /></div></div>
          ))}</div>
        </div>
      </div>
    </>
  );
}
