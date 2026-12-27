/** Libro Excel del plan CAPEX (Resumen, Proyectos, Tareas, Recursos y Documentos). SheetJS se carga solo al exportar. */
import { CAPEX_ESTADO, CAPEX_PRIORIDAD, CAPEX_TIPO, DOC_EJECUTADO, DOC_TIPO, RECURSO_ESTADO, TAREA_ESTADO, TIPOS, avanceTareas, resumenCapex, sumaDocs } from './capex';
import { toNum } from './format';
import type { Area, Asset, CapexDoc, CapexProject, CapexResource, CapexTask, InventoryItem, Profile } from './types';

type Hoja = { nombre: string; filas: unknown[][]; anchos?: number[] };
interface Lookup { areas: Pick<Area, 'id' | 'nombre'>[]; assets: Pick<Asset, 'id' | 'tag' | 'tipo'>[]; profiles: Pick<Profile, 'id' | 'nombre'>[]; items: Pick<InventoryItem, 'id' | 'codigo'>[] }
/** Libro Excel del plan CAPEX: Resumen, Proyectos, Tareas, Recursos y Documentos (solo de los proyectos indicados). */
export function hojasCapex(titulo: string, ps: CapexProject[], tasks: CapexTask[], res: CapexResource[], docs: CapexDoc[], lk: Lookup, hoy: string): Hoja[] {
  const ids = new Set(ps.map((p) => p.id));
  const P = new Map(ps.map((p) => [p.id, p]));
  const area = (id: string | null) => lk.areas.find((a) => a.id === id)?.nombre ?? '';
  const tag = (id: string | null) => lk.assets.find((a) => a.id === id)?.tag ?? '';
  const who = (id: string | null) => lk.profiles.find((p) => p.id === id)?.nombre ?? '';
  const proy = (id: string) => P.get(id)?.titulo ?? '';
  const ts = tasks.filter((t) => ids.has(t.project_id)); const rs = res.filter((r) => ids.has(r.project_id)); const ds = docs.filter((d) => ids.has(d.project_id));
  const k = resumenCapex(ps, ts, rs, ds);
  const ejec = (pid: string) => sumaDocs(ds.filter((d) => d.project_id === pid), DOC_EJECUTADO);
  return [
    { nombre: 'Resumen', anchos: [34, 18], filas: [[titulo], [`Exportado desde GMM el ${hoy}`], [],
      ['Proyectos', k.proyectos], ['Proyectos vigentes (sin cancelados)', k.activos], ['Completados', k.completados], ['Avance promedio (%)', k.avance ?? ''],
      ['Presupuesto proyectado', k.proyectado], ['Presupuesto aprobado', k.aprobado], ['Ejecutado real (facturas y gastos)', k.ejecutado],
      ['Comprometido (órdenes de compra)', k.comprometido], ['Valor repuestos de bodega (aparte)', k.bodega], [],
      ['Por tipo', 'Proyectado'], ...TIPOS.map((t) => [CAPEX_TIPO[t], ps.filter((p) => p.tipo === t && p.estado !== 'cancelado').reduce((s, p) => s + toNum(p.presupuesto_estimado), 0)])] },
    { nombre: 'Proyectos', anchos: [6, 36, 20, 14, 8, 18, 16, 20, 14, 14, 14, 10, 12, 12, 12, 12, 40, 40],
      filas: [['Año', 'Proyecto', 'Tipo', 'Estado', 'Prioridad', 'Área', 'Activo', 'Responsable', 'Estimado', 'Aprobado', 'Ejecutado real', 'Avance %',
        'Inicio plan', 'Fin plan', 'Inicio real', 'Fin real', 'Justificación', 'Alcance'],
      ...ps.map((p) => [p.anio, p.titulo, CAPEX_TIPO[p.tipo], CAPEX_ESTADO[p.estado][0], CAPEX_PRIORIDAD[p.prioridad][0], area(p.area_id), tag(p.asset_id), who(p.responsable_id),
        p.presupuesto_estimado, p.presupuesto_aprobado ?? '', ejec(p.id), p.estado === 'completado' ? 100 : avanceTareas(ts.filter((t) => t.project_id === p.id)) ?? '',
        p.fecha_inicio_plan ?? '', p.fecha_fin_plan ?? '', p.fecha_inicio_real ?? '', p.fecha_fin_real ?? '', p.justificacion, p.alcance])] },
    { nombre: 'Tareas', anchos: [32, 36, 20, 12, 12, 12, 30],
      filas: [['Proyecto', 'Tarea', 'Responsable', 'Fecha plan', 'Fecha real', 'Estado', 'Nota'],
        ...ts.sort((a, b) => a.orden - b.orden).map((t) => [proy(t.project_id), t.titulo, who(t.responsable_id), t.fecha_plan ?? '', t.fecha_real ?? '', TAREA_ESTADO[t.estado][0], t.nota])] },
    { nombre: 'Recursos', anchos: [32, 14, 16, 36, 8, 10, 10, 12, 12, 18, 20, 30],
      filas: [['Proyecto', 'Origen', 'Código bodega', 'Descripción', 'Unidad', 'Cant. plan', 'Cant. usada', 'Costo u. est.', 'Costo u. real', 'Estado', 'Proveedor', 'Nota'],
        ...rs.map((r) => [proy(r.project_id), r.origen === 'bodega' ? 'Bodega' : 'Compra directa', lk.items.find((i) => i.id === r.item_id)?.codigo ?? '', r.descripcion, r.unidad,
          r.cantidad_planificada, r.cantidad_consumida, r.costo_unitario_est ?? '', r.costo_unitario_real ?? '', RECURSO_ESTADO[r.estado][0], r.proveedor, r.nota])] },
    { nombre: 'Documentos', anchos: [32, 16, 14, 22, 30, 12, 14],
      filas: [['Proyecto', 'Tipo', 'N° documento', 'Proveedor', 'Descripción', 'Fecha', 'Monto'],
        ...ds.sort((a, b) => a.fecha.localeCompare(b.fecha)).map((d) => [proy(d.project_id), DOC_TIPO[d.tipo], d.numero, d.proveedor, d.descripcion, d.fecha, d.monto])] },
  ];
}

