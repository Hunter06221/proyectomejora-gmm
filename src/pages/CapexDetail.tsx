import { Top } from '../components/Brand';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../lib/app';
import { capexMissing } from '../lib/db';
import { CAPEX_ESTADO, CAPEX_PRIORIDAD, CAPEX_TIPO, DOC_EJECUTADO, avanceTareas, clp, respaldoActivo, sumaDocs, usoPresupuesto, valorRecursoBodega } from '../lib/capex';
import { useValorFallas } from '../lib/inventoryDb';
import { AssetBadge, Badge, assetLabel, fmtDate, hrs } from '../lib/ui';
import CapexProjectForm from '../components/capex/CapexProjectForm';
import CapexTasks from '../components/capex/CapexTasks';
import CapexResources from '../components/capex/CapexResources';
import CapexDocs from '../components/capex/CapexDocs';
import { CapexNotes, CapexPhotos } from '../components/capex/CapexEvidence';
import CapexReplacement from '../components/capex/CapexReplacement';
import { permisosCapex } from '../lib/capex';
import { update } from '../lib/db';

/** Ficha de un proyecto CAPEX: cabecera, respaldo histórico del activo, presupuesto y documentos, tareas, recursos, fotos, bitácora y reemplazo. */
export default function CapexDetail() {
  const { id } = useParams();
  const { data, can, me, reloadTables } = useApp();
  const valor = useValorFallas();
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const p = data.capex_projects.find((x) => x.id === id);
  if (!p) return <div className="muted">{capexMissing ? 'Falta aplicar la migración 0019 (Proyecciones CAPEX) en Supabase.' : 'Proyecto no encontrado.'} <Link to="/capex">Volver</Link></div>;
  const perm = permisosCapex(me?.rol, p);
  const edit = perm.proyecto; // editar cabecera, estado y presupuesto: solo gestores
  const ejec = perm.ejecucion; // tareas, fotos, bitácora y recursos: gestores, y Mantenimiento en proyecto activo
  const asset = data.assets.find((a) => a.id === p.asset_id);
  const area = data.areas.find((a) => a.id === (p.area_id ?? asset?.area_id));
  const who = (pid: string | null) => data.profiles.find((x) => x.id === pid)?.nombre ?? '—';
  const docs = data.capex_docs.filter((d) => d.project_id === p.id);
  const res = data.capex_resources.filter((r) => r.project_id === p.id);
  const ejecutado = sumaDocs(docs, DOC_EJECUTADO); const comprometido = sumaDocs(docs, ['orden_compra']); const cotizado = sumaDocs(docs, ['cotizacion']);
  const bodega = res.reduce((s, r) => s + valorRecursoBodega(r), 0);
  const uso = usoPresupuesto(p, ejecutado);
  const av = p.estado === 'completado' ? 100 : avanceTareas(data.capex_tasks.filter((t) => t.project_id === p.id));
  const hist = asset ? respaldoActivo(asset.id, data.failures, data.cost_docs, valor) : null;
  const verInv = can('mantenimiento');

  const cancelar = async () => {
    if (!window.confirm(`¿Pasar el proyecto «${p.titulo}» a «Cancelado»?

Los proyectos CAPEX no se eliminan: queda en la cartera como cancelado para conservar el historial.`)) return;
    setErr(''); setBusy(true);
    try { await update('capex_projects', p.id, { estado: 'cancelado' }); await reloadTables(['capex_projects']); }
    catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo cancelar.'); } finally { setBusy(false); }
  };

  return (
    <>
      <Top low><div><Link to={`/capex?anio=${p.anio}`}>← Proyecciones CAPEX</Link><h1>{p.titulo}</h1></div>
        <div className="row"><Badge t={String(p.anio)} /><Badge t={CAPEX_TIPO[p.tipo]} c="info" /><Badge t={CAPEX_PRIORIDAD[p.prioridad][0]} c={CAPEX_PRIORIDAD[p.prioridad][1]} /><Badge t={CAPEX_ESTADO[p.estado][0]} c={CAPEX_ESTADO[p.estado][1]} /></div></Top>
      {edit && <div className="row" style={{ marginBottom: 12 }}><button className="btn sec sm" onClick={() => setEditing(!editing)}>{editing ? 'Cerrar edición' : 'Editar'}</button>{p.estado !== 'cancelado' && <button className="btn danger sm" disabled={busy} onClick={() => void cancelar()}>Cancelar proyecto</button>}</div>}
      {!perm.proyecto && <p className="muted" style={{ marginBottom: 12 }}>{ejec ? 'Puedes registrar la ejecución (tareas, fotos, bitácora y recursos de bodega). Proyecto, presupuesto y documentos los gestionan los gestores.' : 'Solo lectura.'}</p>}
      {err && <div className="alert red" style={{ marginBottom: 12 }}>{err}</div>}
      {editing && <CapexProjectForm key={p.actualizado} p={p} onDone={() => setEditing(false)} />}

      <div className="grid g2">
        <div className="card"><h2>Proyecto</h2>
          <table><tbody>
            {([['Área', area?.nombre ?? '—'], [p.tipo === 'reemplazo' ? 'Activo que se reemplaza' : 'Activo', asset ? <><Link to={`/activos/${asset.id}`}>{assetLabel(asset)}</Link> <AssetBadge s={asset.estado} /></> : '—'],
              ['Responsable', who(p.responsable_id)], ['Plan', `${fmtDate(p.fecha_inicio_plan)} → ${fmtDate(p.fecha_fin_plan)}`], ['Real', `${fmtDate(p.fecha_inicio_real)} → ${fmtDate(p.fecha_fin_real)}`],
              ['Justificación', p.justificacion || '—'], ['Alcance', p.alcance || '—'], ['Creado por', who(p.creado_por)]] as [string, React.ReactNode][]).map(([k, v]) => <tr key={k}><td className="muted">{k}</td><td style={{ whiteSpace: 'pre-wrap' }}>{v}</td></tr>)}
          </tbody></table>
        </div>
        <div className="card"><h2>Respaldo histórico del activo</h2>
          {hist ? <>
            <div className="grid g4" style={{ marginTop: 12 }}>
              <div className="kpi"><div className="v">{hist.fallas}</div><div className="l">Fallas registradas</div></div>
              <div className="kpi"><div className="v">{hist.detenciones}</div><div className="l">Con detención</div></div>
              <div className="kpi"><div className="v">{hrs(hist.horasDetencion)}</div><div className="l">Horas detenido</div></div>
              <div className="kpi"><div className="v">{clp(hist.opex)}</div><div className="l">OPEX documentos</div></div>
              {verInv && <div className="kpi"><div className="v">{clp(hist.repuestos)}</div><div className="l">Repuestos en fallas</div></div>}
            </div>
            <p className="muted" style={{ marginTop: 8 }}>Datos de GMM para sustentar la inversión: OPEX acumulado {clp(verInv ? hist.total : hist.opex)} frente a {clp(p.presupuesto_aprobado ?? p.presupuesto_estimado)} de este proyecto. <Link to={`/activos/${asset!.id}`}>Ver historial →</Link></p>
          </> : <p className="muted">{p.tipo === 'activo_nuevo' || p.tipo === 'infraestructura' ? 'Proyecto sin activo previo asociado.' : 'Asocia un activo (Editar) para ver sus fallas, detenciones y OPEX acumulado.'}</p>}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}><h2>Presupuesto</h2>
        <div className="grid g4" style={{ marginTop: 12 }}>
          <div className="kpi"><div className="v">{clp(p.presupuesto_estimado)}</div><div className="l">Estimado</div>{cotizado > 0 && <div className="muted">Cotizado {clp(cotizado)}</div>}</div>
          <div className="kpi"><div className="v">{p.presupuesto_aprobado == null ? '—' : clp(p.presupuesto_aprobado)}</div><div className="l">Aprobado</div></div>
          <div className="kpi"><div className="v">{clp(ejecutado)}</div><div className="l">Ejecutado real</div>{comprometido > 0 && <div className="muted">+ {clp(comprometido)} comprometido en OC</div>}</div>
          <div className="kpi"><div className="v">{clp(bodega)}</div><div className="l">Repuestos de bodega</div><div className="muted">Aparte, no se suma</div></div>
        </div>
        {uso != null && <div style={{ marginTop: 12 }}><div className="row"><span className="muted">Ejecutado vs. {p.presupuesto_aprobado != null ? 'aprobado' : 'estimado'}</span><div className="sp" /><b>{uso}%</b></div>
          <div className="bar"><i style={{ width: `${Math.min(100, uso)}%`, background: uso > 100 ? 'var(--danger)' : undefined }} /></div>
          {uso > 100 && <div className="alert red" style={{ marginTop: 8 }}>El ejecutado supera el presupuesto {p.presupuesto_aprobado != null ? 'aprobado' : 'estimado'} en {clp(ejecutado - (p.presupuesto_aprobado ?? p.presupuesto_estimado))}.</div>}</div>}
        {av != null && <div style={{ marginTop: 12 }}><div className="row"><span className="muted">Avance de tareas</span><div className="sp" /><b>{av}%</b></div><div className="bar"><i style={{ width: `${av}%` }} /></div></div>}
      </div>

      {p.tipo === 'reemplazo' && <CapexReplacement key={p.asset_id ?? ''} p={p} edit={perm.reemplazo && p.estado !== 'cancelado'} />}
      <CapexDocs p={p} edit={perm.documentos} />
      <CapexTasks p={p} edit={ejec} />
      <CapexResources p={p} edit={ejec} puedeDevolverCerrado={perm.devolverCerrado} />
      <CapexPhotos p={p} edit={ejec} />
      <CapexNotes p={p} edit={ejec} />
    </>
  );
}
