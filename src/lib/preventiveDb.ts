import { insert, list, supabase, uid, update } from './db';
import { calcularProximaFecha, hoyLocalIso, inferirFrecuencia, tieneOtAbierta } from './preventive';
import type { Plan, WorkOrder, WorkOrderComment } from './types';

/** Traduce errores de la base de datos del preventivo a mensajes claros. */
export function mensajePreventivo(e: unknown, porDefecto = 'No se pudo completar la operación.'): string {
  const err = e as { message?: string; code?: string } | null;
  const msg = err?.message ?? '';
  if (/preventivo_generar_ot|ot_completar|planes_importar/.test(msg) && /function|schema cache/i.test(msg)) return 'Falta aplicar la migración 0018_preventivo_y_ot_detalle.sql en Supabase.';
  if (err?.code === '23503' || /violates foreign key constraint/i.test(msg)) {
    if (/work_orders_plan_id|plans/i.test(msg) && /work_orders/i.test(msg)) return MSG_PLAN_CON_OT;
    if (/work_order_id/i.test(msg)) return MSG_OT_CON_REPUESTOS;
  }
  if (/plans_codigo_unique_idx/.test(msg)) return 'Ya existe un plan con ese código.';
  if (/work_orders_plan_abierta_idx/.test(msg)) return 'Este plan ya tiene una orden de trabajo abierta.';
  return msg || porDefecto;
}

export const MSG_PLAN_CON_OT = 'No se puede eliminar este plan porque tiene órdenes de trabajo asociadas. El historial del plan se conserva.';
export const MSG_OT_CON_REPUESTOS = 'No se puede eliminar esta orden de trabajo porque tiene repuestos o herramientas registrados en el inventario. El historial del kardex se conserva.';

const faltaRpc = (msg: string, fn: string) => msg.includes(fn) && /function|schema cache|could not find/i.test(msg);

/** Genera la OT preventiva de un plan sin adelantar la próxima fecha (función atómica preventivo_generar_ot). Devuelve el id de la OT. */
export async function generarOt(p: Plan): Promise<string> {
  if (supabase) {
    const { data, error } = await supabase.rpc('preventivo_generar_ot', { p_plan: p.id });
    if (error) throw new Error(mensajePreventivo(error));
    return String(data);
  }
  const wos = await list('work_orders');
  if (tieneOtAbierta(p.id, wos)) throw new Error('Este plan ya tiene una orden de trabajo abierta.');
  const id = uid();
  await insert('work_orders', {
    id, failure_id: null, plan_id: p.id, asset_id: p.asset_id, tipo: 'preventivo', asignado_a: p.responsable, estado: 'pendiente',
    descripcion: [p.nombre, ...p.tareas.map((t) => `☐ ${t}`)].join('\n'), creado: new Date().toISOString(), inicio: null, fin: null,
    completado_por: null, resultado: '', motivo_espera: '', espera_desde: null,
    fecha_programada: p.proxima_fecha ?? null,
  });
  return id;
}

/**
 * Completa una OT en curso (función atómica ot_completar): registra fin, quién realizó y el resultado, deja el comentario de cierre
 * y recalcula la próxima fecha del plan desde hoy (hora de Chile). En modo demo se hace lo mismo sobre localStorage.
 */
export async function completarOt(w: WorkOrder, por: string | null, resultado: string, autor: string | null): Promise<void> {
  const res = resultado.trim();
  if (supabase) {
    const { error } = await supabase.rpc('ot_completar', { p_ot: w.id, p_por: por, p_resultado: res });
    if (!error) return;
    if (!faltaRpc(error.message, 'ot_completar')) throw new Error(mensajePreventivo(error));
  }
  const actual = (await list('work_orders')).find((x) => x.id === w.id) ?? w;
  if (actual.estado === 'completada') throw new Error('La orden de trabajo ya está completada.');
  if (actual.estado !== 'en_curso') throw new Error('Solo se puede completar una orden de trabajo en curso.');
  if (!res) throw new Error('Describe lo realizado antes de completar la orden.');
  const quien = por || autor;
  if (!quien) throw new Error('Indica quién realizó el trabajo.');
  const nowIso = new Date().toISOString();
  await update('work_orders', w.id, { estado: 'completada', fin: nowIso, completado_por: quien, resultado: res });
  const nombre = (await list('profiles')).find((p) => p.id === quien)?.nombre ?? 'Mantención';
  const c: WorkOrderComment = { id: uid(), work_order_id: w.id, autor, comentario: `OT completada por ${nombre}.\n${res}`, estado: 'completada', fotos: [], videos: [], creado: nowIso };
  await insert('work_order_comments', c);
  if (w.plan_id) {
    const plan = (await list('plans')).find((p) => p.id === w.plan_id);
    if (plan) {
      const freq = inferirFrecuencia(plan);
      if (freq !== 'imprevistos') await update('plans', plan.id, { proxima_fecha: calcularProximaFecha(hoyLocalIso(), freq) });
    }
  }
}

/** Cambia el estado de una OT abierta (iniciar, poner en espera, retomar) y deja el comentario correspondiente. */
export async function cambiarEstadoOt(w: WorkOrder, estado: 'en_curso' | 'en_espera', comentario: string, autor: string | null, motivo?: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const patch: Partial<WorkOrder> = { estado };
  if (estado === 'en_curso' && !w.inicio) patch.inicio = nowIso;
  if (estado === 'en_espera') { patch.motivo_espera = (motivo ?? '').trim(); patch.espera_desde = nowIso; }
  if (estado === 'en_curso' && w.estado === 'en_espera') patch.espera_desde = null;
  try { await update('work_orders', w.id, patch); } catch (e) { throw new Error(mensajePreventivo(e)); }
  if (autor) {
    const c: WorkOrderComment = { id: uid(), work_order_id: w.id, autor, comentario, estado, fotos: [], videos: [], creado: nowIso };
    await insert('work_order_comments', c).catch(() => { /* el cambio de estado ya quedó registrado */ });
  }
}

export interface PlanImportPayload {
  fila: number; id: string; codigo: string | null; asset_id: string; nombre: string; tareas: string[];
  frecuencia: string; proxima_fecha: string | null; responsable: string | null; observaciones: string;
}

/** Importa planes (todo o nada en Supabase, función planes_importar). */
export async function importarPlanes(planes: PlanImportPayload[]): Promise<{ creados: number; actualizados: number }> {
  if (supabase) {
    const { data, error } = await supabase.rpc('planes_importar', { p_planes: planes });
    if (!error) return data as { creados: number; actualizados: number };
    if (!faltaRpc(error.message, 'planes_importar')) throw new Error(mensajePreventivo(error));
  }
  let creados = 0; let actualizados = 0;
  for (const p of planes) {
    const existentes = await list('plans');
    const cod = (p.codigo ?? '').trim().toLowerCase();
    const ex = cod ? existentes.find((x) => (x.codigo ?? '').trim().toLowerCase() === cod) : undefined;
    const datos = {
      codigo: p.codigo, asset_id: p.asset_id, nombre: p.nombre, tareas: p.tareas, frecuencia: p.frecuencia as Plan['frecuencia'],
      proxima_fecha: p.proxima_fecha, responsable: p.responsable, observaciones: p.observaciones,
    };
    if (ex) { await update('plans', ex.id, datos); actualizados++; }
    else { await insert('plans', { id: p.id, frecuencia_dias: 30, ...datos }); creados++; }
  }
  return { creados, actualizados };
}
