import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Download, FileSpreadsheet, Plus, Wrench, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';
import { Top } from '../components/Brand';
import PlansImport from '../components/PlansImport';
import VoiceField from '../components/VoiceField';
import { useApp } from '../lib/app';
import { insert, remove, uid } from '../lib/db';
import { MSG_PLAN_CON_OT, completarOt, generarOt, mensajePreventivo } from '../lib/preventiveDb';
import { archivarInformeOt } from '../lib/workOrderPdf';
import { areaAndDescendants, areaLabel, areaOptions } from '../lib/areas';
import { syncPreventiveAlerts } from '../lib/inbox';
import { descargarPlantillaPlanes } from '../lib/plansExcel';
import {
  FRECUENCIAS,
  FRECUENCIA_DIAS,
  FRECUENCIA_LABEL,
  calcularSemaforo,
  etiquetaPerfil,
  frecuenciaLabel,
  historialPreventivo,
  hoyLocalIso,
  inferirFrecuencia,
  nombreResponsable,
  tieneOtAbierta,
} from '../lib/preventive';
import { Badge, WO_STATUS, WoBadge, assetLabel, fmt, fmtDate } from '../lib/ui';
import type { Plan, PlanFrequency, WorkOrder } from '../lib/types';

type Panel = 'none' | 'nuevo' | 'imprevisto' | 'importar';

function toLocalDateTimeInput(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Plans() {
  const { data, can, me, reloadTables } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const hoy = hoyLocalIso();

  // Filtros acordados: solo Frecuencia y Responsable (filtro de tareas queda pendiente).
  const [filtroFrecuencia, setFiltroFrecuencia] = useState<PlanFrequency | ''>('');
  const [filtroResponsable, setFiltroResponsable] = useState('');
  const [filtroArea, setFiltroArea] = useState('');

  const [panel, setPanel] = useState<Panel>('none');
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('plan'));
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Formulario nuevo plan
  const [f, setF] = useState<{
    codigo: string; asset_id: string; nombre: string; tareas: string;
    frecuencia: PlanFrequency; proxima_fecha: string; responsable: string; observaciones: string;
  }>({
    codigo: '', asset_id: '', nombre: '', tareas: '',
    frecuencia: 'mensual', proxima_fecha: hoy, responsable: '', observaciones: '',
  });

  // Formulario registrar imprevisto
  const [imp, setImp] = useState({
    asset_id: '',
    realizado_en: toLocalDateTimeInput(),
    responsable: '',
    actividad: '',
    descripcion: '',
  });

  // Completar OT abierta desde el detalle del plan
  const [closingOt, setClosingOt] = useState<WorkOrder | null>(null);
  const [otPor, setOtPor] = useState('');
  const [otResultado, setOtResultado] = useState('');

  useEffect(() => {
    const qp = searchParams.get('plan');
    if (qp) setSelectedId(qp);
  }, [searchParams]);

  useEffect(() => {
    void syncPreventiveAlerts();
  }, []);

  const A = (id: string) => data.assets.find((a) => a.id === id);
  const sortedAssets = useMemo(
    () => [...data.assets].sort((a, b) => (a.tag || '').localeCompare(b.tag || '')),
    [data.assets],
  );
  const sortedProfiles = useMemo(
    () => [...data.profiles].sort((a, b) => a.nombre.localeCompare(b.nombre)),
    [data.profiles],
  );

  const selectPlan = (id: string | null) => {
    setSelectedId(id);
    setClosingOt(null);
    if (id) setSearchParams({ plan: id }, { replace: true });
    else setSearchParams({}, { replace: true });
  };

  // Resumen de semáforo sobre todos los planes
  const resumen = useMemo(() => {
    let verde = 0; let amarillo = 0; let rojo = 0; let espera = 0; let impPlanes = 0;
    for (const p of data.plans) {
      const ot = tieneOtAbierta(p.id, data.work_orders);
      const s = calcularSemaforo(p, hoy, ot);
      if (s.estado === 'espera') espera++;
      else if (s.estado === 'verde') verde++;
      else if (s.estado === 'amarillo') amarillo++;
      else if (s.estado === 'rojo') rojo++;
      else impPlanes++;
    }
    return {
      total: data.plans.length,
      verde,
      amarillo,
      rojo,
      espera,
      imprevistos: impPlanes + data.preventive_interventions.length,
    };
  }, [data.plans, data.work_orders, data.preventive_interventions.length, hoy]);

  // Planes filtrados y ordenados (rojos/amarillos/verdes por próxima fecha; imprevistos al final)
  const rows = useMemo(() => {
    return data.plans
      .filter((p) => {
        const freq = inferirFrecuencia(p);
        if (filtroFrecuencia && freq !== filtroFrecuencia) return false;
        if (filtroResponsable && (p.responsable ?? '') !== filtroResponsable) return false;
        if (filtroArea) {
          const area = data.assets.find((a) => a.id === p.asset_id)?.area_id;
          if (!area || !areaAndDescendants(filtroArea, data.areas).has(area)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (!a.proxima_fecha && !b.proxima_fecha) return a.nombre.localeCompare(b.nombre);
        if (!a.proxima_fecha) return 1;
        if (!b.proxima_fecha) return -1;
        return a.proxima_fecha.localeCompare(b.proxima_fecha);
      });
  }, [data.plans, data.assets, data.areas, filtroFrecuencia, filtroResponsable, filtroArea]);

  // Intervenciones imprevistas filtradas por responsable (visibles cuando frecuencia = Todas o Imprevistos)
  const imprevistosVisibles = useMemo(() => {
    if (filtroFrecuencia && filtroFrecuencia !== 'imprevistos') return [];
    return [...data.preventive_interventions]
      .filter((i) => !filtroResponsable || (i.responsable ?? '') === filtroResponsable)
      .filter((i) => {
        if (!filtroArea) return true;
        const area = data.assets.find((a) => a.id === i.asset_id)?.area_id;
        return !!area && areaAndDescendants(filtroArea, data.areas).has(area);
      })
      .sort((a, b) => b.realizado_en.localeCompare(a.realizado_en));
  }, [data.preventive_interventions, data.assets, data.areas, filtroFrecuencia, filtroResponsable, filtroArea]);

  const selectedPlan: Plan | undefined = selectedId ? data.plans.find((p) => p.id === selectedId) : undefined;
  const selectedOtAbierta = selectedPlan ? tieneOtAbierta(selectedPlan.id, data.work_orders) : undefined;
  const selectedSemaforo = selectedPlan ? calcularSemaforo(selectedPlan, hoy, selectedOtAbierta) : null;
  const selectedHistorial = useMemo(
    () => (selectedPlan ? historialPreventivo(selectedPlan, data.work_orders, data.preventive_interventions) : []),
    [selectedPlan, data.work_orders, data.preventive_interventions],
  );
  const ultimaIntervencion = selectedHistorial[0] ?? null;

  const crearPlan = async () => {
    setErr(''); setMsg('');
    if (!f.asset_id || !f.nombre.trim()) {
      setErr('Selecciona un activo (TAG) e indica el nombre del plan.');
      return;
    }
    const tareas = f.tareas.split(/[\r\n]+/).map((t) => t.trim()).filter(Boolean);
    if (!tareas.length) {
      setErr('Agrega al menos una tarea para el plan.');
      return;
    }
    if (f.frecuencia !== 'imprevistos' && !f.proxima_fecha) {
      setErr('Indica la próxima fecha programada.');
      return;
    }
    setBusy(true);
    try {
      const nuevo: Plan = {
        id: uid(),
        codigo: f.codigo.trim() || null,
        asset_id: f.asset_id,
        nombre: f.nombre.trim(),
        tareas,
        frecuencia: f.frecuencia,
        frecuencia_dias: FRECUENCIA_DIAS[f.frecuencia],
        proxima_fecha: f.frecuencia === 'imprevistos' ? null : f.proxima_fecha,
        responsable: f.responsable || null,
        observaciones: f.observaciones.trim(),
      };
      await insert('plans', nuevo);
      await reloadTables(['plans']);
      void syncPreventiveAlerts();
      setF({ ...f, codigo: '', nombre: '', tareas: '', observaciones: '' });
      setPanel('none');
      setMsg(`Plan «${nuevo.nombre}» creado.`);
      selectPlan(nuevo.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo crear el plan.');
    } finally {
      setBusy(false);
    }
  };

  /** Genera una OT preventiva SIN adelantar la próxima fecha (la fecha avanza al completarse la OT). Función atómica en BD. */
  const generar = async (p: Plan) => {
    setErr(''); setMsg('');
    if (tieneOtAbierta(p.id, data.work_orders)) {
      setErr(`El plan «${p.nombre}» ya tiene una orden de trabajo abierta.`);
      return;
    }
    setBusy(true);
    try {
      await generarOt(p);
      await reloadTables(['work_orders']);
      setMsg(`Orden de trabajo generada para «${p.nombre}». La próxima fecha se actualizará cuando la orden se complete.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo generar la orden.');
    } finally {
      setBusy(false);
    }
  };

  const completarOtDesdeDetalle = async () => {
    if (!closingOt || !selectedPlan) return;
    if (closingOt.estado !== 'en_curso') {
      setErr('Solo se puede completar una orden de trabajo en curso. Iníciala primero desde Órdenes.');
      return;
    }
    if (!otResultado.trim()) {
      setErr('Describe lo realizado antes de completar la orden.');
      return;
    }
    setBusy(true); setErr(''); setMsg('');
    try {
      await completarOt(closingOt, otPor || me?.id || closingOt.asignado_a || null, otResultado, me?.id ?? null);
      await reloadTables(['work_orders', 'plans', 'work_order_comments']);
      void syncPreventiveAlerts();
      const id = closingOt.id;
      setClosingOt(null);
      setOtResultado('');
      setMsg('Orden completada y próxima fecha recalculada desde hoy.');
      if (closingOt.tipo === 'preventivo') {
        const pdf = await archivarInformeOt(id);
        setMsg(pdf.ok ? 'Orden completada, próxima fecha recalculada desde hoy e informe PDF archivado.' : `Orden completada. El informe PDF no se pudo archivar (${pdf.error}); puedes generarlo desde el detalle de la OT.`);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo completar la orden.');
    } finally {
      setBusy(false);
    }
  };

  const registrarImprevisto = async () => {
    setErr(''); setMsg('');
    if (!imp.asset_id || !imp.actividad.trim() || !imp.descripcion.trim()) {
      setErr('Completa activo (TAG), actividad/tareas y descripción de lo realizado.');
      return;
    }
    setBusy(true);
    try {
      const fechaIso = imp.realizado_en ? new Date(imp.realizado_en).toISOString() : new Date().toISOString();
      await insert('preventive_interventions', {
        id: uid(),
        asset_id: imp.asset_id,
        plan_id: selectedPlan && selectedPlan.asset_id === imp.asset_id ? selectedPlan.id : null,
        tipo: 'imprevisto',
        actividad: imp.actividad.trim(),
        descripcion: imp.descripcion.trim(),
        responsable: imp.responsable || me?.id || null,
        realizado_en: fechaIso,
        creado_por: me?.id ?? null,
        creado: new Date().toISOString(),
      });
      await reloadTables(['preventive_interventions']);
      setImp({ asset_id: '', realizado_en: toLocalDateTimeInput(), responsable: me?.id ?? '', actividad: '', descripcion: '' });
      setPanel('none');
      setMsg('Intervención imprevista registrada en el historial preventivo del activo.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo registrar el imprevisto.');
    } finally {
      setBusy(false);
    }
  };

  const eliminarPlan = async (p: Plan) => {
    if (!confirm(`¿Eliminar el plan preventivo «${p.nombre}»?`)) return;
    await remove('plans', p.id);
    if (selectedId === p.id) selectPlan(null);
    await reloadTables(['plans']);
  };

  const eliminarImprevisto = async (id: string) => {
    if (!confirm('¿Eliminar esta intervención imprevista?')) return;
    await remove('preventive_interventions', id);
    await reloadTables(['preventive_interventions']);
  };

  const abrirPanel = (target: Panel) => {
    setErr(''); setMsg('');
    if (target === 'imprevisto' && !imp.responsable && me?.id) {
      setImp((cur) => ({ ...cur, responsable: me.id, realizado_en: toLocalDateTimeInput() }));
    }
    setPanel((cur) => (cur === target ? 'none' : target));
  };

  return (
    <>
      <Top>
        <h1>Mantenimiento preventivo</h1>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {can('mantenimiento') && (
            <>
              <button type="button" className="btn sm" onClick={() => abrirPanel('nuevo')}>
                <Plus size={15} />Nuevo plan
              </button>
              <button type="button" className="btn sec sm" onClick={() => abrirPanel('imprevisto')}>
                <Wrench size={15} />Registrar imprevisto
              </button>
              <button type="button" className="btn sec sm" onClick={() => abrirPanel('importar')}>
                <FileSpreadsheet size={15} />Importar Excel
              </button>
            </>
          )}
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => void descargarPlantillaPlanes(data.assets, data.profiles, data.areas)}
          >
            <Download size={15} />Plantilla Excel
          </button>
        </div>
      </Top>

      {err && <div className="alert red" style={{ marginBottom: 12 }}>{err}</div>}
      {msg && <div className="alert ok" style={{ marginBottom: 12 }}>{msg}</div>}

      {/* Paneles colapsables: Nuevo plan / Registrar imprevisto / Importar Excel */}
      {panel === 'nuevo' && can('mantenimiento') && (
        <div className="card form" style={{ marginBottom: 16 }}>
          <div className="row">
            <h2>Nuevo plan preventivo</h2>
            <div className="sp" />
            <button type="button" className="btn ghost sm" onClick={() => setPanel('none')}>Cerrar</button>
          </div>
          <div className="grid g4">
            <label className="f">
              Activo (TAG) *
              <select value={f.asset_id} onChange={(e) => setF({ ...f, asset_id: e.target.value })}>
                <option value="">— Selecciona activo —</option>
                {sortedAssets.map((a) => <option key={a.id} value={a.id}>{assetLabel(a)}</option>)}
              </select>
            </label>
            <label className="f">
              Nombre del plan *
              <input value={f.nombre} placeholder="Ej.: Lubricación mensual" onChange={(e) => setF({ ...f, nombre: e.target.value })} />
            </label>
            <label className="f">
              Frecuencia *
              <select
                value={f.frecuencia}
                onChange={(e) => setF({ ...f, frecuencia: e.target.value as PlanFrequency })}
              >
                {FRECUENCIAS.map((fr) => <option key={fr} value={fr}>{FRECUENCIA_LABEL[fr]}</option>)}
              </select>
            </label>
            <label className="f">
              Próxima fecha {f.frecuencia === 'imprevistos' ? '(no aplica)' : '*'}
              <input
                type="date"
                disabled={f.frecuencia === 'imprevistos'}
                value={f.frecuencia === 'imprevistos' ? '' : f.proxima_fecha}
                onChange={(e) => setF({ ...f, proxima_fecha: e.target.value })}
              />
            </label>
            <label className="f">
              Responsable
              <select value={f.responsable} onChange={(e) => setF({ ...f, responsable: e.target.value })}>
                <option value="">— Sin asignar —</option>
                {sortedProfiles.map((p) => (
                  <option key={p.id} value={p.id}>{etiquetaPerfil(p, data.profiles)}</option>
                ))}
              </select>
            </label>
            <label className="f">
              Código plan (opcional)
              <input value={f.codigo} placeholder="Ej.: PREV-001" onChange={(e) => setF({ ...f, codigo: e.target.value })} />
            </label>
            <label className="f" style={{ gridColumn: 'span 2' }}>
              Observaciones (opcional)
              <input value={f.observaciones} onChange={(e) => setF({ ...f, observaciones: e.target.value })} />
            </label>
          </div>
          <label className="f">
            Tareas a realizar (una por línea) *
            <textarea rows={3} value={f.tareas} placeholder="Revisar nivel de aceite&#10;Limpiar filtros&#10;Verificar tensión de correas" onChange={(e) => setF({ ...f, tareas: e.target.value })} />
          </label>
          <div className="row">
            <button type="button" className="btn accent" disabled={busy} onClick={() => void crearPlan()}>
              {busy ? 'Guardando…' : 'Crear plan'}
            </button>
            <button type="button" className="btn ghost" onClick={() => setPanel('none')}>Cancelar</button>
          </div>
        </div>
      )}

      {panel === 'imprevisto' && can('mantenimiento') && (
        <div className="card form" style={{ marginBottom: 16 }}>
          <div className="row">
            <h2>Registrar intervención preventiva imprevista</h2>
            <div className="sp" />
            <button type="button" className="btn ghost sm" onClick={() => setPanel('none')}>Cerrar</button>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Acción preventiva no planificada (ajuste, lubricación extra, revisión por condición). No genera próxima fecha, semáforo ni avisos; queda registrada en el historial preventivo del activo.
          </p>
          <div className="grid g3">
            <label className="f">
              Activo (TAG) *
              <select value={imp.asset_id} onChange={(e) => setImp({ ...imp, asset_id: e.target.value })}>
                <option value="">— Selecciona activo —</option>
                {sortedAssets.map((a) => <option key={a.id} value={a.id}>{assetLabel(a)}</option>)}
              </select>
            </label>
            <label className="f">
              Fecha y hora *
              <input type="datetime-local" value={imp.realizado_en} onChange={(e) => setImp({ ...imp, realizado_en: e.target.value })} />
            </label>
            <label className="f">
              Responsable *
              <select value={imp.responsable} onChange={(e) => setImp({ ...imp, responsable: e.target.value })}>
                <option value="">— Selecciona responsable —</option>
                {sortedProfiles.map((p) => (
                  <option key={p.id} value={p.id}>{etiquetaPerfil(p, data.profiles)}</option>
                ))}
              </select>
            </label>
          </div>
          <VoiceField label="Actividad / tarea preventiva" required multiline={false} value={imp.actividad} placeholder="Ej.: Lubricación preventiva de cadena / Ajuste de tensión" onChange={(v) => setImp((cur) => ({ ...cur, actividad: v }))} />
          <VoiceField label="Descripción de lo realizado" required rows={3} value={imp.descripcion} placeholder="Detalla qué se inspeccionó, ajustó o lubricó y cómo quedó el equipo…" onChange={(v) => setImp((cur) => ({ ...cur, descripcion: v }))} />
          <div className="row">
            <button type="button" className="btn accent" disabled={busy} onClick={() => void registrarImprevisto()}>
              {busy ? 'Guardando…' : 'Guardar imprevisto'}
            </button>
            <button type="button" className="btn ghost" onClick={() => setPanel('none')}>Cancelar</button>
          </div>
        </div>
      )}

      {panel === 'importar' && can('mantenimiento') && <PlansImport onClose={() => setPanel('none')} />}

      {/* Resumen de semáforo + Filtros (Frecuencia y Responsable) */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <Badge t={`${resumen.total} planes`} />
          <Badge t={`${resumen.rojo} vencidos (rojo)`} c={resumen.rojo ? 'bad' : ''} />
          <Badge t={`${resumen.amarillo} próximos ≤15 d (amarillo)`} c={resumen.amarillo ? 'warn' : ''} />
          <Badge t={`${resumen.verde} al día (verde)`} c={resumen.verde ? 'ok' : ''} />
          <Badge t={`${resumen.espera} en espera (azul)`} c={resumen.espera ? 'info' : ''} />
          <Badge t={`${resumen.imprevistos} imprevistos`} />
        </div>
        <div className="grid g2" style={{ alignItems: 'end' }}>
          <label className="f">
            Filtrar por frecuencia
            <select
              value={filtroFrecuencia}
              onChange={(e) => setFiltroFrecuencia(e.target.value as PlanFrequency | '')}
            >
              <option value="">Todas las frecuencias</option>
              {FRECUENCIAS.map((fr) => (
                <option key={fr} value={fr}>{FRECUENCIA_LABEL[fr]}</option>
              ))}
            </select>
          </label>
          <label className="f">
            Filtrar por responsable
            <select value={filtroResponsable} onChange={(e) => setFiltroResponsable(e.target.value)}>
              <option value="">Todos los responsables</option>
              {sortedProfiles.map((p) => (
                <option key={p.id} value={p.id}>{etiquetaPerfil(p, data.profiles)}</option>
              ))}
            </select>
          </label>
          <label className="f">
            Filtrar por área
            <select value={filtroArea} onChange={(e) => setFiltroArea(e.target.value)}>
              <option value="">Todas las áreas</option>
              {areaOptions(data.areas).map((o) => (
                <option key={o.area.id} value={o.area.id}>{areaLabel(o)}</option>
              ))}
            </select>
          </label>
          {(filtroFrecuencia || filtroResponsable || filtroArea) && (
            <div>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => { setFiltroFrecuencia(''); setFiltroResponsable(''); setFiltroArea(''); }}
              >
                Limpiar filtros
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Detalle del plan seleccionado */}
      {selectedPlan && selectedSemaforo && (
        <div className="card" style={{ marginBottom: 16, borderLeft: '4px solid var(--brand, #1f3864)' }}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0 }}>{selectedPlan.nombre}</h2>
                {selectedPlan.codigo && <Badge t={selectedPlan.codigo} />}
                <Badge t={frecuenciaLabel(inferirFrecuencia(selectedPlan))} c="info" />
                <Badge t={selectedSemaforo.etiqueta} c={selectedSemaforo.badge} />
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                Activo: <b>{assetLabel(A(selectedPlan.asset_id))}</b> · Responsable: <b>{nombreResponsable(selectedPlan.responsable, data.profiles)}</b>
              </div>
              {selectedPlan.observaciones && (
                <div className="muted" style={{ marginTop: 4 }}>Observaciones: {selectedPlan.observaciones}</div>
              )}
            </div>
            <div className="sp" />
            {can('mantenimiento') && <Link className="btn ghost sm" to={`/compras/nueva?plan=${selectedPlan.id}`}>Solicitar compra</Link>}
            <button type="button" className="btn ghost sm" onClick={() => selectPlan(null)}>Cerrar detalle</button>
          </div>

          <div className="grid g2" style={{ marginTop: 14, gap: 16 }}>
            {/* Última intervención realizada */}
            <div className="card" style={{ margin: 0, background: 'var(--bg-soft, #f8fafc)' }}>
              <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={16} />Última intervención realizada
              </h3>
              {ultimaIntervencion ? (
                <div style={{ fontSize: 14, display: 'grid', gap: 6 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <Badge
                      t={ultimaIntervencion.origen === 'ot' ? 'OT completada' : 'Imprevisto'}
                      c={ultimaIntervencion.origen === 'ot' ? 'ok' : 'info'}
                    />
                    <span><b>{fmt(ultimaIntervencion.fecha)}</b></span>
                  </div>
                  <div><b>Responsable:</b> {nombreResponsable(ultimaIntervencion.responsableId, data.profiles)}</div>
                  <div><b>Actividad:</b> {ultimaIntervencion.actividad}</div>
                  <div style={{ whiteSpace: 'pre-line' }}><b>Realizado:</b> {ultimaIntervencion.descripcion || '—'}</div>
                </div>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  Aún no hay intervenciones registradas para este plan ni imprevistos en este activo.
                </p>
              )}
            </div>

            {/* Próxima actividad */}
            <div className="card" style={{ margin: 0, background: 'var(--bg-soft, #f8fafc)' }}>
              <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={16} />Próxima actividad a realizar
              </h3>
              <div style={{ fontSize: 14, display: 'grid', gap: 6 }}>
                <div>
                  <b>Fecha programada:</b>{' '}
                  {selectedPlan.proxima_fecha ? (
                    <Badge t={`${fmtDate(selectedPlan.proxima_fecha)} · ${selectedSemaforo.etiqueta}`} c={selectedSemaforo.badge} />
                  ) : (
                    <span className="muted">Sin fecha programada (Imprevistos)</span>
                  )}
                </div>
                <div><b>Responsable:</b> {nombreResponsable(selectedPlan.responsable, data.profiles)}</div>
                <div>
                  <b>Tareas a ejecutar ({selectedPlan.tareas.length}):</b>
                  <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                    {selectedPlan.tareas.map((t, idx) => <li key={idx}>{t}</li>)}
                  </ul>
                </div>
                {can('mantenimiento') && (
                  <div className="row" style={{ marginTop: 8, gap: 8, flexWrap: 'wrap' }}>
                    {selectedOtAbierta ? (
                      <>
                        <WoBadge s={selectedOtAbierta.estado} />
                        {selectedOtAbierta.estado === 'pendiente' && <span className="muted">Iníciala desde Órdenes para poder completarla.</span>}
                        {selectedOtAbierta.estado === 'en_espera' && selectedOtAbierta.motivo_espera && (
                          <span className="muted">Motivo: {selectedOtAbierta.motivo_espera}</span>
                        )}
                        {selectedOtAbierta.estado === 'en_curso' && (
                          <button
                            type="button"
                            className="btn sm accent"
                            onClick={() => {
                              setClosingOt(selectedOtAbierta);
                              setOtPor(me?.id ?? selectedOtAbierta.asignado_a ?? '');
                              setOtResultado('');
                            }}
                          >
                            Completar OT
                          </button>
                        )}
                        <Link className="btn ghost sm" to={`/ordenes/${selectedOtAbierta.id}`}>Ver detalle OT</Link>
                      </>
                    ) : (
                      <button type="button" className="btn sm" disabled={busy} onClick={() => void generar(selectedPlan)}>
                        Generar OT
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Formulario inline para completar la OT abierta del plan */}
          {closingOt && (
            <div className="card form" style={{ marginTop: 14 }}>
              <h3 style={{ marginTop: 0 }}>Completar orden de trabajo del plan</h3>
              <p className="muted" style={{ margin: 0 }}>
                Al confirmar, la intervención quedará en el historial y la próxima fecha se calculará desde hoy.
              </p>
              <div className="grid g2">
                <label className="f">
                  Realizado por
                  <select value={otPor} onChange={(e) => setOtPor(e.target.value)}>
                    <option value="">—</option>
                    {sortedProfiles.map((p) => (
                      <option key={p.id} value={p.id}>{etiquetaPerfil(p, data.profiles)}</option>
                    ))}
                  </select>
                </label>
              </div>
              <VoiceField label="Descripción de lo realizado" required rows={3} value={otResultado} placeholder="Detalla el trabajo ejecutado en el activo…" onChange={setOtResultado} />
              <div className="row">
                <button type="button" className="btn accent sm" disabled={busy} onClick={() => void completarOtDesdeDetalle()}>
                  {busy ? 'Guardando…' : 'Confirmar cierre de OT'}
                </button>
                <button type="button" className="btn ghost sm" onClick={() => setClosingOt(null)}>Cancelar</button>
              </div>
            </div>
          )}

          {/* Historial combinado: OT completadas + imprevistos del activo */}
          {selectedHistorial.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <h3 style={{ marginBottom: 8 }}>Historial preventivo combinado ({selectedHistorial.length})</h3>
              <table className="stack labeled">
                <thead>
                  <tr>
                    <th>Fecha y hora</th>
                    <th>Origen</th>
                    <th>Responsable</th>
                    <th>Actividad</th>
                    <th>Descripción de lo realizado</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedHistorial.map((h) => (
                    <tr key={`${h.origen}-${h.id}`}>
                      <td data-label="Fecha y hora">{fmt(h.fecha)}</td>
                      <td data-label="Origen">
                        <Badge t={h.origen === 'ot' ? 'OT completada' : 'Imprevisto'} c={h.origen === 'ot' ? 'ok' : 'info'} />
                      </td>
                      <td data-label="Responsable">{nombreResponsable(h.responsableId, data.profiles)}</td>
                      <td data-label="Actividad">{h.actividad}</td>
                      <td data-label="Descripción" style={{ whiteSpace: 'pre-line' }}>{h.descripcion || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Lista de planes preventivos */}
      <div className="card" style={{ marginBottom: 16 }}>
        <table className="stack labeled">
          <thead>
            <tr>
              <th>Semáforo</th>
              <th>Plan</th>
              <th>Activo (TAG)</th>
              <th>Frecuencia</th>
              <th>Responsable</th>
              <th>Próxima fecha</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const otAbierta = tieneOtAbierta(p.id, data.work_orders);
              const sem = calcularSemaforo(p, hoy, otAbierta);
              const freq = inferirFrecuencia(p);
              const isSelected = selectedId === p.id;
              return (
                <tr
                  key={p.id}
                  onClick={() => selectPlan(p.id)}
                  style={{ cursor: 'pointer', background: isSelected ? 'var(--bg-soft, #eef2ff)' : undefined }}
                >
                  <td data-label="Semáforo">
                    <Badge t={sem.etiqueta} c={sem.badge} />
                  </td>
                  <td data-label="Plan">
                    <b>{p.nombre}</b>
                    <div className="muted">
                      {p.codigo ? `${p.codigo} · ` : ''}{p.tareas.length} tarea{p.tareas.length === 1 ? '' : 's'}
                    </div>
                  </td>
                  <td data-label="Activo (TAG)">{assetLabel(A(p.asset_id))}</td>
                  <td data-label="Frecuencia"><Badge t={frecuenciaLabel(freq)} c="info" /></td>
                  <td data-label="Responsable">{nombreResponsable(p.responsable, data.profiles)}</td>
                  <td data-label="Próxima fecha">
                    {p.proxima_fecha ? fmtDate(p.proxima_fecha) : <span className="muted">Sin fecha</span>}
                  </td>
                  <td data-label="Acciones" onClick={(e) => e.stopPropagation()}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="btn ghost sm" onClick={() => selectPlan(p.id)}>Detalle</button>
                      {can('mantenimiento') && (
                        otAbierta ? (
                          <Link className="btn ghost sm" to={`/ordenes/${otAbierta.id}`}>
                            OT · {WO_STATUS[otAbierta.estado][0]}
                          </Link>
                        ) : (
                          <button type="button" className="btn sm" disabled={busy} onClick={() => void generar(p)}>
                            Generar OT
                          </button>
                        )
                      )}
                      {can('mantenimiento') && (
                        <Link className="btn ghost sm" to={`/compras/nueva?plan=${p.id}`}>Solicitar compra</Link>
                      )}
                      {can('mantenimiento') && (
                        <button type="button" className="btn ghost sm" onClick={() => void eliminarPlan(p)}>
                          Eliminar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="muted">
                  {data.plans.length
                    ? 'Ningún plan coincide con los filtros seleccionados.'
                    : 'Sin planes preventivos. Crea uno nuevo o importa desde Excel.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Intervenciones preventivas imprevistas registradas */}
      {(!filtroFrecuencia || filtroFrecuencia === 'imprevistos') && (
        <div className="card">
          <div className="row" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={16} />Intervenciones imprevistas registradas ({imprevistosVisibles.length})
            </h2>
          </div>
          <table className="stack labeled">
            <thead>
              <tr>
                <th>Fecha y hora</th>
                <th>Activo (TAG)</th>
                <th>Actividad</th>
                <th>Responsable</th>
                <th>Descripción de lo realizado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {imprevistosVisibles.map((i) => (
                <tr key={i.id}>
                  <td data-label="Fecha y hora">{fmt(i.realizado_en)}</td>
                  <td data-label="Activo (TAG)">{assetLabel(A(i.asset_id))}</td>
                  <td data-label="Actividad"><b>{i.actividad}</b></td>
                  <td data-label="Responsable">{nombreResponsable(i.responsable, data.profiles)}</td>
                  <td data-label="Descripción" style={{ whiteSpace: 'pre-line' }}>{i.descripcion}</td>
                  <td data-label="Acciones">
                    {can('mantenimiento') && (
                      <button type="button" className="btn ghost sm" onClick={() => void eliminarImprevisto(i.id)}>
                        Eliminar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!imprevistosVisibles.length && (
                <tr>
                  <td colSpan={6} className="muted">
                    Sin imprevistos registrados. Usa «Registrar imprevisto» para dejar constancia de acciones preventivas no planificadas.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
