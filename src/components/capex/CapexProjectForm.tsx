import { useState } from 'react';
import { useApp } from '../../lib/app';
import { insert, update } from '../../lib/db';
import { CAPEX_ESTADO, CAPEX_PRIORIDAD, CAPEX_TIPO, ESTADOS, PRIORIDADES, TIPOS, aniosDisponibles } from '../../lib/capex';
import type { CapexEstado, CapexPrioridad, CapexProject, CapexTipo } from '../../lib/types';
import { esMantencion } from '../../lib/roles';
import { anioActualChile, parseMonto, CON_APROBACION } from '../../lib/capex';
import { areaLabel, areaOptions } from '../../lib/areas';

const n = parseMonto;

/** Formulario de un proyecto CAPEX (nuevo o edición de la cabecera). */
export default function CapexProjectForm({ p, onDone }: { p: CapexProject; onDone: (saved?: CapexProject) => void }) {
  const { data, reloadTables } = useApp();
  const nuevo = !data.capex_projects.some((x) => x.id === p.id);
  const [e, setE] = useState<CapexProject>(p);
  const [est, setEst] = useState(String(p.presupuesto_estimado || '')); const [apr, setApr] = useState(p.presupuesto_aprobado == null ? '' : String(p.presupuesto_aprobado));
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const set = <K extends keyof CapexProject>(k: K, v: CapexProject[K]) => setE((x) => ({ ...x, [k]: v }));
  const activos = data.assets.filter((a) => !e.area_id || a.area_id === e.area_id).sort((a, b) => a.tag.localeCompare(b.tag));
  const gestionables = data.profiles.filter((x) => esMantencion(x.rol));

  const save = async () => {
    setErr('');
    const pe = n(est); const pa = n(apr);
    if (!e.titulo.trim()) return setErr('Indica el nombre del proyecto.');
    if (pe == null || Number.isNaN(pe) || pe < 0) return setErr('Indica el presupuesto estimado (0 si aún no se cotiza).');
    if (pa != null && (Number.isNaN(pa) || pa < 0)) return setErr('El presupuesto aprobado no es válido.');
    if (e.fecha_inicio_plan && e.fecha_fin_plan && e.fecha_fin_plan < e.fecha_inicio_plan) return setErr('El término planificado no puede ser anterior al inicio.');
    if (e.fecha_inicio_real && e.fecha_fin_real && e.fecha_fin_real < e.fecha_inicio_real) return setErr('El término real no puede ser anterior al inicio real.');
    if (e.tipo === 'reemplazo' && !e.asset_id) return setErr('En un reemplazo, elige el activo que se reemplaza.');
    if (CON_APROBACION.includes(e.estado) && pa == null) return setErr('Para dejar el proyecto Aprobado, En ejecución o Completado indica el presupuesto aprobado.');
    const row: CapexProject = { ...e, titulo: e.titulo.trim(), presupuesto_estimado: pe, presupuesto_aprobado: pa };
    setBusy(true);
    try {
      if (nuevo) await insert('capex_projects', row);
      else { const { id: _i, creado: _c, actualizado: _a, creado_por: _p, ...patch } = row; await update('capex_projects', row.id, { ...patch, actualizado: new Date().toISOString() }); }
      await reloadTables(['capex_projects']); onDone(row);
    } catch (x) { setErr(x instanceof Error ? x.message : 'No se pudo guardar.'); setBusy(false); }
  };

  return (
    <div className="card form" style={{ marginBottom: 16 }}>
      <h2>{nuevo ? 'Nuevo proyecto CAPEX' : 'Editar proyecto'}</h2>
      <label className="f">Proyecto<input value={e.titulo} placeholder="Ej.: Overhaul horno de templado HT-01" onChange={(x) => set('titulo', x.target.value)} /></label>
      <div className="grid g4">
        <label className="f">Año<select value={e.anio} onChange={(x) => set('anio', Number(x.target.value))}>{aniosDisponibles(data.capex_projects, anioActualChile()).map((y) => <option key={y}>{y}</option>)}</select></label>
        <label className="f">Tipo<select value={e.tipo} onChange={(x) => set('tipo', x.target.value as CapexTipo)}>{TIPOS.map((t) => <option key={t} value={t}>{CAPEX_TIPO[t]}</option>)}</select></label>
        <label className="f">Estado<select value={e.estado} onChange={(x) => set('estado', x.target.value as CapexEstado)}>{ESTADOS.map((t) => <option key={t} value={t}>{CAPEX_ESTADO[t][0]}</option>)}</select></label>
        <label className="f">Prioridad<select value={e.prioridad} onChange={(x) => set('prioridad', x.target.value as CapexPrioridad)}>{PRIORIDADES.map((t) => <option key={t} value={t}>{CAPEX_PRIORIDAD[t][0]}</option>)}</select></label>
        <label className="f">Área<select value={e.area_id ?? ''} onChange={(x) => setE({ ...e, area_id: x.target.value || null, asset_id: x.target.value && data.assets.find((a) => a.id === e.asset_id)?.area_id !== x.target.value ? null : e.asset_id })}><option value="">—</option>{areaOptions(data.areas).map((o) => <option key={o.area.id} value={o.area.id}>{areaLabel(o)}</option>)}</select></label>
        <label className="f">{e.tipo === 'reemplazo' ? 'Activo que se reemplaza' : 'Activo'}<select value={e.asset_id ?? ''} onChange={(x) => { const a = data.assets.find((y) => y.id === x.target.value); setE({ ...e, asset_id: a?.id ?? null, area_id: e.area_id ?? a?.area_id ?? null }); }}><option value="">{e.tipo === 'activo_nuevo' || e.tipo === 'infraestructura' ? '— (no aplica)' : '—'}</option>{activos.map((a) => <option key={a.id} value={a.id}>{a.tag || 'S/TAG'} · {a.tipo}</option>)}</select></label>
        <label className="f">Responsable<select value={e.responsable_id ?? ''} onChange={(x) => set('responsable_id', x.target.value || null)}><option value="">—</option>{gestionables.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>
        <label className="f">Presupuesto estimado ($)<input inputMode="numeric" value={est} onChange={(x) => setEst(x.target.value)} /></label>
        <label className="f">Presupuesto aprobado ($)<input inputMode="numeric" value={apr} placeholder="Al aprobarse" onChange={(x) => setApr(x.target.value)} /></label>
        <label className="f">Inicio planificado<input type="date" value={e.fecha_inicio_plan ?? ''} onChange={(x) => set('fecha_inicio_plan', x.target.value || null)} /></label>
        <label className="f">Término planificado<input type="date" value={e.fecha_fin_plan ?? ''} onChange={(x) => set('fecha_fin_plan', x.target.value || null)} /></label>
        <label className="f">Inicio real<input type="date" value={e.fecha_inicio_real ?? ''} onChange={(x) => set('fecha_inicio_real', x.target.value || null)} /></label>
        <label className="f">Término real<input type="date" value={e.fecha_fin_real ?? ''} onChange={(x) => set('fecha_fin_real', x.target.value || null)} /></label>
      </div>
      <label className="f">Justificación<textarea value={e.justificacion} placeholder="Por qué se necesita: fallas repetidas, obsolescencia, costo de mantención vs. reposición, seguridad…" onChange={(x) => set('justificacion', x.target.value)} /></label>
      <label className="f">Alcance<textarea value={e.alcance} placeholder="Qué incluye la intervención" onChange={(x) => set('alcance', x.target.value)} /></label>
      {err && <div className="alert red">{err}</div>}
      <div className="row"><button className="btn" disabled={busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar'}</button><button className="btn ghost" disabled={busy} onClick={() => onDone()}>Cancelar</button></div>
    </div>
  );
}
