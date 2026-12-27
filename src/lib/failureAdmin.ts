import { insert, remove, supabase, uid, update } from './db';
import { MSG_FALLA_CON_REPUESTOS, fallaTieneRepuestos, mensajeInventario } from './inventoryDb';
import type { Failure, Tables } from './types';

type Data = { [K in keyof Tables]: Tables[K][] };

/** Registra en el historial quién editó la falla y qué campos cambió. */
export async function logEdit(f: Failure, adminId: string, changed: string[]) {
  if (!changed.length) return;
  await insert('feedback', { id: uid(), failure_id: f.id, autor: adminId, comentario: `Datos editados por un administrador: ${changed.join(', ')}.`, estado: null, creado: new Date().toISOString() });
}

/** Qué se verá afectado al eliminar la falla (para avisar antes de confirmar). */
export const deletionImpact = (f: Failure, d: Data) => ({
  comentarios: d.feedback.filter((x) => x.failure_id === f.id).length,
  costos: d.cost_docs.filter((x) => x.failure_id === f.id).length,
  ordenes: d.work_orders.filter((x) => x.failure_id === f.id).length,
  archivos: f.fotos.length + (f.videos?.length ?? 0),
});

/** Elimina la falla. Costos y órdenes de trabajo se conservan sin vínculo; comentarios y archivos se borran.
 *  Si la falla tiene repuestos o herramientas registrados en el inventario, no se elimina (el kardex se conserva, migración 0017). */
export async function deleteFailure(f: Failure, d: Data) {
  if (await fallaTieneRepuestos(f.id)) throw new Error(MSG_FALLA_CON_REPUESTOS);
  if (supabase) {
    try {
      await deleteFailureDb(f);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err?.code === '23503' && /inventory_movements/i.test(err.message ?? '')) throw new Error(MSG_FALLA_CON_REPUESTOS);
      throw new Error(mensajeInventario(e, 'No se pudo eliminar.'));
    }
    return;
  }

  d.feedback.filter((x) => x.failure_id === f.id).forEach((x) => void remove('feedback', x.id));
  for (const c of d.cost_docs.filter((x) => x.failure_id === f.id)) await update('cost_docs', c.id, { failure_id: null });
  for (const w of d.work_orders.filter((x) => x.failure_id === f.id)) await update('work_orders', w.id, { failure_id: null });
  await remove('failures', f.id);
}

async function deleteFailureDb(f: Failure) {
  // Primero la falla: si la base la rechaza (p. ej. tiene repuestos registrados), sus fotos no se tocan.
  await remove('failures', f.id); // comentarios en cascada; costos y órdenes quedan sin falla (migración 0008)
  const bucket = supabase!.storage.from('failure-photos');
  const { data: files } = await bucket.list(f.id);
  if (files?.length) await bucket.remove(files.map((x) => `${f.id}/${x.name}`));
}
