import { Top } from '../components/Brand';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { QrCode } from 'lucide-react';
import { CAPEX_ESTADO, CAPEX_TIPO, clp, puedeMarcarEtiquetado } from '../lib/capex';
import { marcarEtiquetado } from '../lib/capexDb';
import { useApp } from '../lib/app';
import { update } from '../lib/db';
import { esGestor } from '../lib/roles';
import { QrLabel } from './Labels';
import { AssetBadge, FailBadge, SevBadge, fmt, hrs } from '../lib/ui';
import { formatCLP, sumNum } from '../lib/format';
import { mtbf, mttr } from '../lib/kpi';
import { avgResponse, makeSchedOf } from '../lib/schedule';
import type { AssetStatus } from '../lib/types';
import { SEMAFORO, semaforo, ubicacion } from '../lib/inventory';
import { Badge } from '../lib/ui';
import { toNum } from '../lib/format';

export default function AssetDetail() {
  const { id } = useParams();
  const { data, me, can, reload, reloadTables } = useApp();
  const loc = useLocation();
  const [qrErr, setQrErr] = useState('');
  // Desde la alerta «Tag/QR pendiente» (#qr) se baja directo a la etiqueta.
  useEffect(() => { if (loc.hash === '#qr') document.getElementById('qr')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [loc.hash, id]);
  const gestor = esGestor(me?.rol);
  const a = data.assets.find((x) => x.id === id);
  if (!a) return <div className="muted">Activo no encontrado. <Link to="/activos">Volver</Link></div>;
  const schedOf = makeSchedOf(data.assets, data.areas);
  const fs = data.failures.filter((f) => f.asset_id === a.id);
  const children = data.assets.filter((x) => x.parent_id === a.id);
  const parent = data.assets.find((x) => x.id === a.parent_id);
  const owners = data.assignments.filter((x) => x.asset_id === a.id || (x.area_id && x.area_id === a.area_id)).map((x) => data.profiles.find((p) => p.id === x.profile_id)?.nombre).filter(Boolean);
  const cost = sumNum(data.cost_docs.filter((c) => fs.some((f) => f.id === c.failure_id)), (c) => c.monto);
  const now = new Date(); const from = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const reemplaza = data.assets.find((x) => x.id === a.replaces_asset_id);
  const reemplazadoPor = data.assets.find((x) => x.id === a.replaced_by_asset_id);
  const capex = data.capex_projects.filter((p) => p.asset_id === a.id || p.replacement_asset_id === a.id).sort((x, y) => y.anio - x.anio || x.titulo.localeCompare(y.titulo));
  const etiquetado = async () => { setQrErr(''); try { await marcarEtiquetado(a.id); await reloadTables(['assets']); } catch (e) { setQrErr(e instanceof Error ? e.message : 'No se pudo guardar.'); } };
  const setStatus = async (estado: AssetStatus) => { if (!gestor) return; await update('assets', a.id, { estado }); await reload(); };

  return (
    <>
      <Top low><div><Link to="/activos">← Activos</Link><h1>{a.tag || 'S/TAG'} · {a.tipo}</h1></div>
        {gestor && <select style={{ maxWidth: 200 }} value={a.estado} onChange={(e) => void setStatus(e.target.value as AssetStatus)}><option value="operativo">Operativo</option><option value="fuera_servicio">Fuera de servicio</option><option value="en_mantencion">En mantención</option><option value="standby">Standby</option><option value="desincorporado">Desincorporado</option></select>}
      </Top>
      {a.qr_pendiente && <div className="alert red" style={{ marginBottom: 16 }}><div className="row"><QrCode size={16} /><b>Tag/QR pendiente para este activo nuevo</b>{reemplaza && <span>(reemplaza a <Link to={`/activos/${reemplaza.id}`}>{reemplaza.tag || 'S/TAG'}</Link>)</span>}<div className="sp" />
        {can('mantenimiento') && <a className="btn sec sm" href="#qr" onClick={(e) => { e.preventDefault(); document.getElementById('qr')?.scrollIntoView({ behavior: 'smooth' }); }}>Ver etiqueta</a>}
        {puedeMarcarEtiquetado(me?.rol) && <button className="btn sm" onClick={() => void etiquetado()}>Marcar como etiquetado</button>}</div>
        {qrErr && <div style={{ marginTop: 6 }}>{qrErr}</div>}</div>}
      {(reemplazadoPor || reemplaza) && <div className="alert" style={{ marginBottom: 16 }}>
        {reemplazadoPor && <div>Reemplazado por <Link to={`/activos/${reemplazadoPor.id}`}><b>{reemplazadoPor.tag || 'S/TAG'} · {reemplazadoPor.tipo}</b></Link></div>}
        {reemplaza && <div>Reemplaza a <Link to={`/activos/${reemplaza.id}`}><b>{reemplaza.tag || 'S/TAG'} · {reemplaza.tipo}</b></Link></div>}
      </div>}
      <div className="grid g2">
        <div className="card"><h2>Ficha</h2>
          <table><tbody>
            {([['Estado', <AssetBadge s={a.estado} />], ['Marca / modelo', `${a.marca} ${a.modelo}`], ['N° serie', a.serie || '—'], ['Fabricación', a.anio_fab ?? '—'], ['Criticidad', a.criticidad || '—'],
              ['Área', data.areas.find((x) => x.id === a.area_id)?.nombre ?? '—'], ['Padre', parent ? <Link to={`/activos/${parent.id}`}>{parent.tag}</Link> : '—'], ['Responsables', owners.join(', ') || '—'], ['Diagnóstico', a.diagnostico || '—']] as [string, React.ReactNode][]).map(([k, v]) => <tr key={k}><td className="muted">{k}</td><td>{v}</td></tr>)}
          </tbody></table>
          {can('supervisor', 'mantenimiento') && <Link className="btn accent" style={{ marginTop: 12 }} to={`/fallas/nueva?activo=${a.id}`}>Reportar falla/hallazgo</Link>}
        </div>
        <div className="card"><h2>Indicadores (12 meses)</h2>
          <div className="grid g4" style={{ marginTop: 12 }}>
            <div className="kpi"><div className="v">{fs.length}</div><div className="l">Fallas</div></div>
            <div className="kpi"><div className="v">{hrs(mttr(fs, schedOf))}</div><div className="l">MTTR (h hábiles)</div></div>
            <div className="kpi"><div className="v">{hrs(mtbf(fs, from, now, now, schedOf))}</div><div className="l">MTBF (h hábiles)</div></div>
            <div className="kpi"><div className="v">{hrs(avgResponse(fs, schedOf))}</div><div className="l">Respuesta (h hábiles)</div></div>
            <div className="kpi"><div className="v">{formatCLP(cost)}</div><div className="l">Costo fallas</div></div>
          </div>
        </div>
      </div>
      {can('mantenimiento') && <div id="qr" className="card" style={{ marginTop: 16 }}><h2>Etiqueta QR</h2>
        <div className="row" style={{ alignItems: 'flex-start', marginTop: 8 }}><QrLabel a={a} area={data.areas.find((x) => x.id === a.area_id)?.nombre} />
          <div className="muted" style={{ maxWidth: 320 }}>Imprímela y pégala en el equipo. Al escanearla en "Reportar", el equipo queda elegido. <Link to={`/etiquetas${a.area_id ? `?area=${a.area_id}` : ''}`}>Imprimir todas las etiquetas del área →</Link></div></div>
      </div>}
      {can('mantenimiento') && (() => { const repuestos = data.inventory_items.filter((i) => i.asset_id === a.id).sort((x, y) => x.codigo.localeCompare(y.codigo)); return (
        <div className="card" style={{ marginTop: 16 }}><h2>Repuestos y herramientas de este equipo ({repuestos.length})</h2>
          <table className="stack labeled"><tbody>{repuestos.map((i) => { const sm = semaforo(i.stock, i.umbral_rojo, i.umbral_amarillo); return <tr key={i.id}><td data-label="Código"><Link to={`/inventario/${i.id}`}><b>{i.codigo}</b></Link></td><td data-label="Descripción">{i.descripcion}</td><td data-label="Ubicación">{ubicacion(i)}</td><td data-label="Stock">{toNum(i.stock).toLocaleString('es-CL')} {i.unidad}</td><td data-label="Semáforo"><Badge t={SEMAFORO[sm][0]} c={SEMAFORO[sm][1]} /></td></tr>; })}
            {!repuestos.length && <tr><td className="muted">Sin repuestos ni herramientas vinculados a este equipo. El vínculo se hace desde el ítem («Activo relacionado») o por TAG en el Excel.</td></tr>}</tbody></table>
        </div>
      ); })()}
      <div className="card" style={{ marginTop: 16 }}><h2>Componentes ({children.length})</h2>
        {children.map((c) => <div key={c.id} className="node"><Link to={`/activos/${c.id}`}>{c.tag || 'S/TAG'}</Link> {c.tipo} <AssetBadge s={c.estado} /></div>)}
        {!children.length && <p className="muted">Sin componentes anidados. Crea uno desde Activos y anídalo bajo este equipo.</p>}
      </div>
      {capex.length > 0 && <div className="card" style={{ marginTop: 16 }}><h2>Intervenciones CAPEX ({capex.length})</h2>
        <table className="stack labeled"><tbody>{capex.map((p) => <tr key={p.id}><td data-label="Año">{p.anio}</td><td data-label="Proyecto"><Link to={`/capex/${p.id}`}><b>{p.titulo}</b></Link>{p.replacement_asset_id === a.id && <div className="muted">Este equipo entró como reemplazo</div>}</td>
          <td data-label="Tipo">{CAPEX_TIPO[p.tipo]}</td><td data-label="Estado"><Badge t={CAPEX_ESTADO[p.estado][0]} c={CAPEX_ESTADO[p.estado][1]} /></td><td data-label="Presupuesto">{clp(p.presupuesto_aprobado ?? p.presupuesto_estimado)}</td>
          <td data-label="Evidencia" className="muted">{data.capex_photos.filter((f) => f.project_id === p.id).length} foto(s) · {data.capex_notes.filter((n) => n.project_id === p.id).length} nota(s)</td></tr>)}</tbody></table>
      </div>}
      <div className="card" style={{ marginTop: 16 }}><h2>Historial de fallas</h2>
        <table className="stack"><tbody>{fs.map((f) => <tr key={f.id}><td><Link to={`/fallas/${f.id}`}>{fmt(f.creado)}</Link></td><td>{f.descripcion}</td><td><SevBadge s={f.severidad} /></td><td><FailBadge s={f.estado} /></td></tr>)}
          {!fs.length && <tr><td className="muted">Sin fallas registradas.</td></tr>}</tbody></table>
      </div>
    </>
  );
}
