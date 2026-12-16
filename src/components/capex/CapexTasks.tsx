import { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useApp } from '../../lib/app';
import { insert, remove, uid, update } from '../../lib/db';
import { TAREA_ESTADO, avanceTareas } from '../../lib/capex';
import { Badge, fmtDate } from '../../lib/ui';
import type { CapexProject, CapexTask, CapexTaskEstado } from '../../lib/types';
import { esMantencion } from '../../lib/roles';

const ESTADOS = Object.keys(TAREA_ESTADO) as CapexTaskEstado[];
const hoy = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/** Plan de tareas / hitos del proyecto con responsable, fechas planificada y real, estado y avance. */
export default function CapexTasks({ p, edit }: { p: CapexProject; edit: boolean }) {
  const { data, reloadTables } = useApp();
  const ts = data.capex_tasks.filter((t) => t.project_id === p.id).sort((a, b) => a.orden - b.orden || a.creado.localeCompare(b.creado));
  const [n, setN] = useState({ titulo: '', responsable_id: '', fecha_plan: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const av = avanceTareas(ts);
  const who = (id: string | null) => data.profiles.find((x) => x.id === id)?.nombre ?? '—';
  const gestionables = data.profiles.filter((x) => esMantencion(x.rol));
  const run = async (fn: () => Promise<unknown>) => {
    setErr(''); setBusy(true);
    try { await fn(); await reloadTables(['capex_tasks']); } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo guardar.'); } finally { setBusy(false); }
  };
  const add = () => {
    if (!n.titulo.trim()) return setErr('Escribe la tarea o hito.');
    void run(async () => {
      await insert('capex_tasks', { id: uid(), project_id: p.id, titulo: n.titulo.trim(), responsable_id: n.responsable_id || null, fecha_plan: n.fecha_plan || null, fecha_real: null,
        estado: 'pendiente', orden: (ts.at(-1)?.orden ?? 0) + 1, nota: '', creado: new Date().toISOString() });
      setN({ titulo: '', responsable_id: n.responsable_id, fecha_plan: '' });
    });
  };
  // Completar una tarea deja la fecha real de hoy si no tenía; volver a pendiente la limpia.
  const setEstado = (t: CapexTask, estado: CapexTaskEstado) => run(() => update('capex_tasks', t.id, { estado, fecha_real: estado === 'completada' ? t.fecha_real ?? hoy() : estado === 'pendiente' ? null : t.fecha_real }));
  const mover = (i: number, d: -1 | 1) => { const a = ts[i]; const b = ts[i + d]; if (b) void run(async () => { await update('capex_tasks', a.id, { orden: b.orden }); await update('capex_tasks', b.id, { orden: a.orden === b.orden ? a.orden + d : a.orden }); }); };

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="row"><h2>Plan de tareas ({ts.length})</h2><div className="sp" />{av != null && <span className="muted">Avance {av}%</span>}</div>
      {av != null && <div className="bar" style={{ margin: '8px 0 12px' }}><i style={{ width: `${av}%` }} /></div>}
      <table className="stack labeled"><thead><tr><th>Tarea / hito</th><th>Responsable</th><th>Fecha plan</th><th>Fecha real</th><th>Estado</th><th /></tr></thead><tbody>
        {ts.map((t, i) => <tr key={t.id}>
          <td data-label="Tarea"><b>{t.titulo}</b>{t.nota && <div className="muted">{t.nota}</div>}</td>
          <td data-label="Responsable">{edit ? <select style={{ maxWidth: 180 }} value={t.responsable_id ?? ''} disabled={busy} onChange={(e) => void run(() => update('capex_tasks', t.id, { responsable_id: e.target.value || null }))}><option value="">—</option>{gestionables.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select> : who(t.responsable_id)}</td>
          <td data-label="Fecha plan">{edit ? <input type="date" style={{ maxWidth: 160 }} value={t.fecha_plan ?? ''} disabled={busy} onChange={(e) => void run(() => update('capex_tasks', t.id, { fecha_plan: e.target.value || null }))} /> : fmtDate(t.fecha_plan)}</td>
          <td data-label="Fecha real">{edit ? <input type="date" style={{ maxWidth: 160 }} value={t.fecha_real ?? ''} disabled={busy} onChange={(e) => void run(() => update('capex_tasks', t.id, { fecha_real: e.target.value || null }))} /> : fmtDate(t.fecha_real)}
            {t.fecha_plan && t.estado !== 'completada' && t.fecha_plan < hoy() && <div><Badge t="Atrasada" c="bad" /></div>}</td>
          <td data-label="Estado">{edit ? <select style={{ maxWidth: 150 }} value={t.estado} disabled={busy} onChange={(e) => void setEstado(t, e.target.value as CapexTaskEstado)}>{ESTADOS.map((s) => <option key={s} value={s}>{TAREA_ESTADO[s][0]}</option>)}</select> : <Badge t={TAREA_ESTADO[t.estado][0]} c={TAREA_ESTADO[t.estado][1]} />}</td>
          <td>{edit && <div className="row" style={{ flexWrap: 'nowrap' }}>
            <button className="btn ghost sm" aria-label="Subir" disabled={busy || i === 0} onClick={() => mover(i, -1)}><ArrowUp size={14} /></button>
            <button className="btn ghost sm" aria-label="Bajar" disabled={busy || i === ts.length - 1} onClick={() => mover(i, 1)}><ArrowDown size={14} /></button>
            <button className="btn ghost sm" aria-label="Eliminar tarea" disabled={busy} onClick={() => window.confirm(`¿Eliminar la tarea «${t.titulo}»?`) && void run(() => remove('capex_tasks', t.id))}><Trash2 size={14} /></button></div>}</td>
        </tr>)}
        {!ts.length && <tr><td className="muted" colSpan={6}>Sin tareas. {edit && 'Agrega las actividades o hitos del proyecto (cotizar, aprobar, comprar, ejecutar, poner en marcha…).'}</td></tr>}
      </tbody></table>
      {edit && <div className="grid g4" style={{ marginTop: 12, alignItems: 'end' }}>
        <label className="f">Nueva tarea / hito<input value={n.titulo} placeholder="Ej.: Desmontaje y diagnóstico" onChange={(e) => setN({ ...n, titulo: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && add()} /></label>
        <label className="f">Responsable<select value={n.responsable_id} onChange={(e) => setN({ ...n, responsable_id: e.target.value })}><option value="">—</option>{gestionables.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>
        <label className="f">Fecha planificada<input type="date" value={n.fecha_plan} onChange={(e) => setN({ ...n, fecha_plan: e.target.value })} /></label>
        <button className="btn sec" disabled={busy} onClick={add}>Agregar tarea</button>
      </div>}
      {err && <div className="alert red" style={{ marginTop: 8 }}>{err}</div>}
    </div>
  );
}
