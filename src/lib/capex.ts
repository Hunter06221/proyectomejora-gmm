import { esConsumible } from './inventory';
import { downtimeHours } from './kpi';
import type {
  Area, Asset, AssetStatus, CapexDoc, CapexDocTipo, CapexEstado, CapexEtapa, CapexPrioridad, CapexProject, CapexResEstado, CapexResource,
  CapexTask, CapexTaskEstado, CapexTipo, CostDoc, Failure, InventoryItem, Profile,
} from './types';

/** Etiqueta y color de insignia de cada valor (mismo formato que ASSET_STATUS en ui.tsx). */
export const CAPEX_TIPO: Record<CapexTipo, string> = {
  overhaul: 'Overhaul', reemplazo: 'Reemplazo de activo', mejora: 'Mejora / Upgrade', activo_nuevo: 'Activo nuevo', infraestructura: 'Infraestructura',
};
export const CAPEX_ESTADO: Record<CapexEstado, [string, string]> = {
  propuesto: ['Propuesto', 'info'], aprobado: ['Aprobado', 'ok'], en_ejecucion: ['En ejecución', 'warn'],
  completado: ['Completado', 'ok'], postergado: ['Postergado', ''], cancelado: ['Cancelado', 'bad'],
};
export const CAPEX_PRIORIDAD: Record<CapexPrioridad, [string, string]> = { alta: ['Alta', 'bad'], media: ['Media', 'warn'], baja: ['Baja', 'info'] };
export const TAREA_ESTADO: Record<CapexTaskEstado, [string, string]> = { pendiente: ['Pendiente', ''], en_curso: ['En curso', 'warn'], completada: ['Completada', 'ok'] };
export const RECURSO_ESTADO: Record<CapexResEstado, [string, string]> = { planificado: ['Planificado', 'info'], retirado: ['Retirado de bodega', 'warn'], usado: ['Uso registrado', 'ok'] };
export const DOC_TIPO: Record<CapexDocTipo, string> = { cotizacion: 'Cotización', orden_compra: 'Orden de compra', factura: 'Factura', gasto: 'Gasto' };
export const ETAPAS: [CapexEtapa, string][] = [['antes', 'Antes'], ['durante', 'Durante'], ['despues', 'Después']];
export const TIPOS = Object.keys(CAPEX_TIPO) as CapexTipo[];
export const ESTADOS = Object.keys(CAPEX_ESTADO) as CapexEstado[];
export const PRIORIDADES = Object.keys(CAPEX_PRIORIDAD) as CapexPrioridad[];
/** Estados en que el presupuesto ya fue aprobado (cuentan para «Presupuesto aprobado»). */
export const CON_APROBACION: CapexEstado[] = ['aprobado', 'en_ejecucion', 'completado'];
/** Documentos que cuentan como gasto ejecutado real. Cotizaciones son referencia; órdenes de compra son comprometido. */
export const DOC_EJECUTADO: CapexDocTipo[] = ['factura', 'gasto'];
/** Estados en que puede quedar el equipo antiguo tras un reemplazo. */
export const ESTADO_ANTIGUO: AssetStatus[] = ['desincorporado', 'fuera_servicio'];

export const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
export const PRIMER_ANIO = 2026;
export const ULTIMO_ANIO = 2030;

/** Años del selector: 2026–2030, el año en curso y cualquier año que ya tenga proyectos (ordenados). */
export function aniosDisponibles(projects: Pick<CapexProject, 'anio'>[], actual = new Date().getFullYear()): number[] {
  const s = new Set<number>([actual, ...projects.map((p) => p.anio)]);
  for (let y = PRIMER_ANIO; y <= ULTIMO_ANIO; y++) s.add(y);
  return [...s].sort((a, b) => a - b);
}

/**
 * Avance de un plan de tareas en %: completada = 1, en curso = 0,5, pendiente = 0. Sin tareas → null.
 * (Así un proyecto con trabajos en curso no se ve detenido en 0%.)
 */
export function avanceTareas(tasks: Pick<CapexTask, 'estado'>[]): number | null {
  if (!tasks.length) return null;
  const pts = tasks.reduce((s, t) => s + (t.estado === 'completada' ? 1 : t.estado === 'en_curso' ? 0.5 : 0), 0);
  return Math.round((pts / tasks.length) * 100);
}

/** Valor de lo retirado de bodega por el recurso (cantidad consumida × costo unitario real). */
export const valorRecursoBodega = (r: Pick<CapexResource, 'origen' | 'estado' | 'cantidad_consumida' | 'costo_unitario_real'>) =>
  r.origen === 'bodega' && r.estado === 'retirado' ? r.cantidad_consumida * (r.costo_unitario_real ?? 0) : 0;

/** Costo estimado de un recurso (cantidad planificada × costo unitario estimado). */
export const costoEstimadoRecurso = (r: Pick<CapexResource, 'cantidad_planificada' | 'costo_unitario_est'>) => r.cantidad_planificada * (r.costo_unitario_est ?? 0);

/** Monto de documentos de un tipo (o lista de tipos). */
export const sumaDocs = (docs: Pick<CapexDoc, 'tipo' | 'monto'>[], tipos: CapexDocTipo[]) => docs.filter((d) => tipos.includes(d.tipo)).reduce((s, d) => s + Number(d.monto || 0), 0);

export interface ResumenCapex {
  proyectos: number; activos: number; proyectado: number; aprobado: number; ejecutado: number; comprometido: number; bodega: number;
  completados: number; avance: number | null; sinValorBodega: boolean;
}
/**
 * KPIs de una cartera (normalmente un año). Los cancelados no suman a proyectado ni al avance.
 * «Ejecutado real» sale solo de documentos CAPEX (facturas y gastos); el valor de bodega va aparte y no se suma.
 */
export function resumenCapex(projects: CapexProject[], tasks: CapexTask[], resources: CapexResource[], docs: CapexDoc[]): ResumenCapex {
  const ids = new Set(projects.map((p) => p.id));
  const vivos = projects.filter((p) => p.estado !== 'cancelado');
  const ds = docs.filter((d) => ids.has(d.project_id));
  const rs = resources.filter((r) => ids.has(r.project_id));
  const avances = vivos.map((p) => (p.estado === 'completado' ? 100 : avanceTareas(tasks.filter((t) => t.project_id === p.id)) ?? 0));
  return {
    proyectos: projects.length, activos: vivos.length,
    proyectado: vivos.reduce((s, p) => s + Number(p.presupuesto_estimado || 0), 0),
    aprobado: projects.filter((p) => CON_APROBACION.includes(p.estado)).reduce((s, p) => s + Number(p.presupuesto_aprobado ?? 0), 0),
    ejecutado: sumaDocs(ds, DOC_EJECUTADO), comprometido: sumaDocs(ds, ['orden_compra']),
    bodega: rs.reduce((s, r) => s + valorRecursoBodega(r), 0),
    sinValorBodega: rs.some((r) => r.origen === 'bodega' && r.estado === 'retirado' && r.costo_unitario_real == null),
    completados: projects.filter((p) => p.estado === 'completado').length,
    avance: avances.length ? Math.round(avances.reduce((a, b) => a + b, 0) / avances.length) : null,
  };
}

/** Ejecutado vs. aprobado (o estimado si aún no hay aprobado), en %. */
export function usoPresupuesto(p: Pick<CapexProject, 'presupuesto_estimado' | 'presupuesto_aprobado'>, ejecutado: number): number | null {
  const base = p.presupuesto_aprobado ?? p.presupuesto_estimado;
  return base > 0 ? Math.round((ejecutado / base) * 100) : null;
}

/** Faltante de bodega de un recurso planificado: lo que falta comprar para cubrir la cantidad planificada (0 si alcanza o no aplica). */
export function faltante(r: Pick<CapexResource, 'origen' | 'estado' | 'cantidad_planificada'>, item?: Pick<InventoryItem, 'stock' | 'tipo'>): number {
  if (r.origen !== 'bodega' || r.estado !== 'planificado' || !item || !esConsumible(item.tipo)) return 0;
  return Math.max(0, r.cantidad_planificada - item.stock);
}

/** Respaldo histórico del activo en GMM: fallas, detenciones, horas detenidas, OPEX de documentos y repuestos consumidos en sus fallas. */
export function respaldoActivo(assetId: string, failures: Failure[], costDocs: Pick<CostDoc, 'failure_id' | 'monto'>[], valor: Map<string, { valor: number }>, now = new Date()) {
  const fs = failures.filter((f) => f.asset_id === assetId);
  const ids = new Set(fs.map((f) => f.id));
  const opex = costDocs.filter((c) => c.failure_id && ids.has(c.failure_id)).reduce((s, c) => s + Number(c.monto || 0), 0);
  const repuestos = fs.reduce((s, f) => s + (valor.get(f.id)?.valor ?? 0), 0);
  const det = fs.filter((f) => f.detiene_produccion);
  return { fallas: fs.length, detenciones: det.length, horasDetencion: det.reduce((s, f) => s + downtimeHours(f, now), 0), opex, repuestos, total: opex + repuestos };
}

/** Activos nuevos con la etiqueta Tag/QR pendiente (alerta de Dashboard, CAPEX y ficha). */
export const qrPendientes = (assets: Asset[]) => assets.filter((a) => a.qr_pendiente);

/** ¿Se puede ejecutar el reemplazo? Devuelve el motivo si no. */
export function validarReemplazo(p: Pick<CapexProject, 'tipo' | 'asset_id'>, estadoAntiguo: string, nuevoId: string | null): string | null {
  if (p.tipo !== 'reemplazo') return 'Solo los proyectos de tipo «Reemplazo de activo» reemplazan equipos.';
  if (!p.asset_id) return 'Primero indica en el proyecto el activo que se reemplaza.';
  if (!(ESTADO_ANTIGUO as string[]).includes(estadoAntiguo)) return 'Elige si el equipo antiguo queda Desincorporado o Fuera de servicio.';
  if (!nuevoId) return 'Elige o crea el activo nuevo.';
  if (nuevoId === p.asset_id) return 'El activo nuevo debe ser distinto del antiguo.';
  return null;
}

/** Ficha inicial del activo nuevo: misma área, tipo, padre y criticidad que el antiguo; historial desde cero y Tag/QR pendiente. */
export function nuevoActivoDesde(old: Asset | undefined, id: string, areaId: string | null): Asset {
  return {
    id, parent_id: old?.parent_id ?? null, area_id: old?.area_id ?? areaId, tag: '', tipo: old?.tipo ?? '', marca: '', modelo: '', serie: '',
    anio_fab: new Date().getFullYear(), estado: 'operativo', criticidad: old?.criticidad ?? '', diagnostico: '', es_componente: old?.es_componente ?? false,
    replaced_by_asset_id: null, replaces_asset_id: null, qr_pendiente: true,
  };
}

/** Filtros de la cartera (van en la dirección, como en Repuestos y herramientas). */
export interface FiltroCapex { anio: number | 'todos'; area: string; tipo: string; prioridad: string; estado: string; q: string }
export function filtrarCapex(ps: CapexProject[], f: FiltroCapex, assets: Pick<Asset, 'id' | 'tag'>[] = []): CapexProject[] {
  const q = f.q.trim().toLowerCase();
  const tag = (id: string | null) => assets.find((a) => a.id === id)?.tag ?? '';
  const ord: Record<CapexPrioridad, number> = { alta: 0, media: 1, baja: 2 };
  return ps.filter((p) => (f.anio === 'todos' || p.anio === f.anio) && (!f.area || p.area_id === f.area) && (!f.tipo || p.tipo === f.tipo)
    && (!f.prioridad || p.prioridad === f.prioridad) && (!f.estado || p.estado === f.estado)
    && (!q || `${p.titulo} ${p.justificacion} ${p.alcance} ${tag(p.asset_id)}`.toLowerCase().includes(q)))
    .sort((a, b) => a.anio - b.anio || ord[a.prioridad] - ord[b.prioridad] || a.titulo.localeCompare(b.titulo));
}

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
      ['Por tipo', 'Proyectado'], ...TIPOS.map((t) => [CAPEX_TIPO[t], ps.filter((p) => p.tipo === t && p.estado !== 'cancelado').reduce((s, p) => s + p.presupuesto_estimado, 0)])] },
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

/** Proyecto en blanco para el formulario «Nuevo proyecto CAPEX». */
export function proyectoEnBlanco(id: string, anio: number, creadoPor: string | null): CapexProject {
  const ahora = new Date().toISOString();
  return {
    id, anio, titulo: '', tipo: 'overhaul', estado: 'propuesto', prioridad: 'media', area_id: null, asset_id: null, replacement_asset_id: null, responsable_id: null,
    justificacion: '', alcance: '', presupuesto_estimado: 0, presupuesto_aprobado: null, fecha_inicio_plan: null, fecha_fin_plan: null,
    fecha_inicio_real: null, fecha_fin_real: null, creado_por: creadoPor, creado: ahora, actualizado: ahora,
  };
}
