import { esGestor, esMantencion, rolLabel } from './roles';
import type { CostDoc, Failure, Plan, PlanFrequency, PreventiveIntervention, Profile, Role, WOStatus, WorkOrder } from './types';

export const FRECUENCIAS: PlanFrequency[] = ['semanal', 'mensual', 'bimensual', 'trimestral', 'semestral', 'anual', 'imprevistos'];

export const FRECUENCIA_LABEL: Record<PlanFrequency, string> = {
  semanal: 'Semanal',
  mensual: 'Mensual',
  bimensual: 'Bimensual',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
  imprevistos: 'Imprevistos',
};

/** Días aproximados (compatibilidad con la columna frecuencia_dias). */
export const FRECUENCIA_DIAS: Record<PlanFrequency, number> = {
  semanal: 7,
  mensual: 30,
  bimensual: 60,
  trimestral: 90,
  semestral: 180,
  anual: 365,
  imprevistos: 0,
};

export const frecuenciaLabel = (f?: PlanFrequency | string | null): string =>
  (f && (FRECUENCIA_LABEL as Record<string, string>)[f]) || 'Mensual';

/** Infiere frecuencia nominal si un plan antiguo solo trajera frecuencia_dias. */
export function inferirFrecuencia(plan: Partial<Pick<Plan, 'frecuencia' | 'frecuencia_dias'>>): PlanFrequency {
  if (plan.frecuencia && FRECUENCIAS.includes(plan.frecuencia)) return plan.frecuencia;
  const d = Number(plan.frecuencia_dias ?? 30);
  if (d <= 0) return 'imprevistos';
  if (d <= 10) return 'semanal';
  if (d <= 45) return 'mensual';
  if (d <= 120) return 'trimestral';
  if (d <= 240) return 'semestral';
  return 'anual';
}

const stripAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function normalizarFrecuencia(raw: string): PlanFrequency | null {
  const k = stripAccents(raw);
  if (!k) return null;
  if (k === 'semanal' || k === 'semana') return 'semanal';
  if (k === 'mensual' || k === 'mes') return 'mensual';
  if (k === 'bimensual' || k === 'bimestral' || k === 'bimestre') return 'bimensual';
  if (k === 'trimestral' || k === 'trimestre') return 'trimestral';
  if (k === 'semestral' || k === 'semestre') return 'semestral';
  if (k === 'anual' || k === 'ano' || k === 'anio') return 'anual';
  if (k === 'imprevistos' || k === 'imprevisto') return 'imprevistos';
  return null;
}

/** Fecha actual AAAA-MM-DD en zona horaria America/Santiago (o fecha dada). */
export function hoyLocalIso(now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Santiago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch { /* fallback local */ }
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseIsoParts(iso: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) throw new Error(`Fecha ISO inválida: ${iso}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = parseIsoParts(iso);
  const totalMonths = (m - 1) + months;
  const ny = y + Math.floor(totalMonths / 12);
  const nm = ((totalMonths % 12) + 12) % 12 + 1;
  const nd = Math.min(d, daysInMonth(ny, nm));
  return `${ny}-${pad2(nm)}-${pad2(nd)}`;
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = parseIsoParts(iso);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/** Calcula la próxima fecha por calendario a partir de una fecha base AAAA-MM-DD. */
export function calcularProximaFecha(fechaBaseIso: string, freq: PlanFrequency): string | null {
  if (freq === 'imprevistos') return null;
  if (freq === 'semanal') return addDaysIso(fechaBaseIso, 7);
  if (freq === 'mensual') return addMonthsIso(fechaBaseIso, 1);
  if (freq === 'bimensual') return addMonthsIso(fechaBaseIso, 2);
  if (freq === 'trimestral') return addMonthsIso(fechaBaseIso, 3);
  if (freq === 'semestral') return addMonthsIso(fechaBaseIso, 6);
  return addMonthsIso(fechaBaseIso, 12);
}

/** Diferencia en días calendario entre desdeIso y hastaIso (positivo si hastaIso es futuro). */
export function diffDiasIso(desdeIso: string, hastaIso: string): number {
  const [y1, m1, d1] = parseIsoParts(desdeIso);
  const [y2, m2, d2] = parseIsoParts(hastaIso);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86_400_000);
}

export type SemaforoEstado = 'verde' | 'amarillo' | 'rojo' | 'espera' | 'sin_semaforo';

export interface SemaforoInfo {
  estado: SemaforoEstado;
  etiqueta: string;
  badge: 'ok' | 'warn' | 'bad' | 'info' | '';
  dias: number | null;
}

/**
 * Semáforo preventivo:
 * - Si la OT abierta del plan está 'en_espera': azul ('espera'), no se marca vencido en rojo.
 * - Imprevistos o sin próxima fecha: sin semáforo.
 * - Verde: falta más de 15 días.
 * - Amarillo: desde 15 días antes hasta el día de la fecha (0..15).
 * - Rojo: fecha pasada (< 0 días).
 */
export function calcularSemaforo(
  plan: Pick<Plan, 'proxima_fecha'> & Partial<Pick<Plan, 'frecuencia' | 'frecuencia_dias'>>,
  hoyIso: string,
  otAbierta?: Pick<WorkOrder, 'estado'> | null,
): SemaforoInfo {
  if (otAbierta?.estado === 'en_espera') {
    const dias = plan.proxima_fecha ? diffDiasIso(hoyIso, plan.proxima_fecha) : null;
    return { estado: 'espera', etiqueta: 'En espera', badge: 'info', dias };
  }
  const freq = inferirFrecuencia(plan);
  if (freq === 'imprevistos' || !plan.proxima_fecha) {
    return { estado: 'sin_semaforo', etiqueta: 'Sin semáforo', badge: '', dias: null };
  }
  const dias = diffDiasIso(hoyIso, plan.proxima_fecha);
  if (dias > 15) return { estado: 'verde', etiqueta: `En ${dias} d`, badge: 'ok', dias };
  if (dias >= 0) return { estado: 'amarillo', etiqueta: dias === 0 ? 'Vence hoy' : `En ${dias} d`, badge: 'warn', dias };
  return { estado: 'rojo', etiqueta: `Vencido (${-dias} d)`, badge: 'bad', dias };
}

export interface AvisoPreventivoPendiente {
  tipo: string;
  tag: string;
  nivel: 'amarillo' | 'rojo';
}

/**
 * Calcula qué avisos corresponden hoy para un plan (espejo exacto de sync_preventive_notifications en SQL).
 * - Verde (> 15 d): sin avisos.
 * - Amarillo (0..15 d): 'amarillo_15' al entrar en la quincena y 'amarillo_7' a mitad de quincena (<= 7 d).
 * - Rojo (< 0 d): un aviso por cada quincena de atraso ('rojo_1', 'rojo_2', ...).
 */
export function avisosPreventivosPendientes(
  plan: Pick<Plan, 'id' | 'proxima_fecha'> & Partial<Pick<Plan, 'frecuencia' | 'frecuencia_dias'>>,
  hoyIso: string,
  otAbierta?: Pick<WorkOrder, 'estado'> | null,
): AvisoPreventivoPendiente[] {
  if (otAbierta?.estado === 'en_espera') return [];
  const freq = inferirFrecuencia(plan);
  if (freq === 'imprevistos' || !plan.proxima_fecha) return [];
  const dias = diffDiasIso(hoyIso, plan.proxima_fecha);
  const fecha = plan.proxima_fecha.slice(0, 10);
  const out: AvisoPreventivoPendiente[] = [];
  if (dias <= 15 && dias >= 0) {
    out.push({ tipo: 'amarillo_15', tag: `prev:${plan.id}:${fecha}:amarillo_15`, nivel: 'amarillo' });
    if (dias <= 7) {
      out.push({ tipo: 'amarillo_7', tag: `prev:${plan.id}:${fecha}:amarillo_7`, nivel: 'amarillo' });
    }
  } else if (dias < 0) {
    const ciclo = Math.floor(((-dias) - 1) / 15) + 1;
    out.push({ tipo: `rojo_${ciclo}`, tag: `prev:${plan.id}:${fecha}:rojo_${ciclo}`, nivel: 'rojo' });
  }
  return out;
}

/** Devuelve la orden de trabajo abierta (pendiente, en_curso o en_espera) del plan, si existe. */
export function tieneOtAbierta(planId: string, workOrders: WorkOrder[]): WorkOrder | undefined {
  return workOrders.find((w) => w.plan_id === planId && w.estado !== 'completada');
}

/** ¿Puede este rol registrar/modificar comentarios, repuestos o costos en la OT? En completada solo gestores. */
export function otEditable(estado: WOStatus, rol?: Role | string | null): boolean {
  return estado === 'completada' ? esGestor(rol) : esMantencion(rol);
}

/** Activo asociado a un documento de costo (por falla o por orden de trabajo, sin duplicar). */
export function costoAssetId(
  c: Pick<CostDoc, 'failure_id' | 'work_order_id'>,
  failures: Pick<Failure, 'id' | 'asset_id'>[],
  workOrders: Pick<WorkOrder, 'id' | 'asset_id'>[],
): string | null {
  if (c.failure_id) return failures.find((f) => f.id === c.failure_id)?.asset_id ?? null;
  if (c.work_order_id) return workOrders.find((w) => w.id === c.work_order_id)?.asset_id ?? null;
  return null;
}

/** Costos de documentos por activo para un rango de fechas [fromIso, toIso], sumando fallas del periodo y OT preventivas del periodo sin duplicar. */
export function costosPeriodoPorActivo(
  costDocs: Pick<CostDoc, 'failure_id' | 'work_order_id' | 'monto' | 'fecha'>[],
  periodFailureIds: Set<string>,
  failures: Pick<Failure, 'id' | 'asset_id'>[],
  workOrders: Pick<WorkOrder, 'id' | 'asset_id'>[],
  fromIso: string,
  toIso: string,
): Map<string, number> {
  const byAsset = new Map<string, number>();
  for (const c of costDocs) {
    if (c.failure_id) {
      if (!periodFailureIds.has(c.failure_id)) continue;
      const aid = failures.find((f) => f.id === c.failure_id)?.asset_id;
      if (aid) byAsset.set(aid, (byAsset.get(aid) ?? 0) + c.monto);
    } else if (c.work_order_id) {
      const fecha = c.fecha.slice(0, 10);
      if (fecha < fromIso || fecha > toIso) continue;
      const aid = workOrders.find((w) => w.id === c.work_order_id)?.asset_id;
      if (aid) byAsset.set(aid, (byAsset.get(aid) ?? 0) + c.monto);
    }
  }
  return byAsset;
}

export interface IntervencionHistorial {
  id: string;
  origen: 'ot' | 'imprevisto';
  fecha: string;
  responsableId: string | null;
  actividad: string;
  descripcion: string;
}

/**
 * Historial preventivo combinado de un plan:
 * - Órdenes de trabajo completadas del plan.
 * - Intervenciones imprevistas registradas sobre el mismo activo.
 * Ordenado de más reciente a más antigua.
 */
export function historialPreventivo(
  plan: Pick<Plan, 'id' | 'asset_id' | 'nombre'>,
  workOrders: WorkOrder[],
  interventions: PreventiveIntervention[],
): IntervencionHistorial[] {
  const ots: IntervencionHistorial[] = workOrders
    .filter((w) => w.plan_id === plan.id && w.estado === 'completada')
    .map((w) => ({
      id: w.id,
      origen: 'ot',
      fecha: w.fin || w.creado,
      responsableId: w.completado_por ?? w.asignado_a ?? null,
      actividad: plan.nombre,
      descripcion: (w.resultado || '').trim() || w.descripcion,
    }));

  const imp: IntervencionHistorial[] = interventions
    .filter((i) => i.asset_id === plan.asset_id || i.plan_id === plan.id)
    .map((i) => ({
      id: i.id,
      origen: 'imprevisto',
      fecha: i.realizado_en || i.creado,
      responsableId: i.responsable ?? i.creado_por ?? null,
      actividad: i.actividad,
      descripcion: i.descripcion,
    }));

  return [...ots, ...imp].sort((a, b) => b.fecha.localeCompare(a.fecha));
}

/** Etiqueta visible de un perfil; agrega «(Rol)» si el nombre se repite en la lista (ej. Francisco Cáceres). */
export function etiquetaPerfil(p: Profile, profiles: Profile[]): string {
  const norm = p.nombre.trim().toLowerCase();
  const repetido = profiles.filter((x) => x.nombre.trim().toLowerCase() === norm).length > 1;
  return repetido ? `${p.nombre} (${rolLabel(p.rol)})` : p.nombre;
}

export function nombreResponsable(profileId: string | null | undefined, profiles: Profile[]): string {
  if (!profileId) return 'Sin asignar';
  const p = profiles.find((x) => x.id === profileId);
  return p ? etiquetaPerfil(p, profiles) : 'Sin asignar';
}

/** Número visible de una OT (OT- + primeros 8 caracteres del id). */
export const numeroCortoOt = (id: string) => 'OT-' + id.replace(/-/g, '').slice(0, 8).toUpperCase();
