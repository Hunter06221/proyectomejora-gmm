import { insert, list, remove, supabase, uid, update } from './db';
import type { FilaPlan } from './inventory';
import type { InventoryItem, InventoryMovement } from './types';

/**
 * Registra un movimiento del kardex. En Supabase el stock lo actualiza un trigger en la misma transacción (migración 0012);
 * en modo demo se actualiza aquí.
 */
export async function registrarMovimiento(m: Omit<InventoryMovement, 'id' | 'creado'>): Promise<void> {
  const row: InventoryMovement = { ...m, id: uid(), creado: new Date().toISOString() };
  await insert('inventory_movements', row);
  if (!supabase) await ajustarStockDemo(m.item_id, m.cantidad);
}
/** Quita un movimiento (p. ej. un repuesto registrado en una falla): el stock vuelve a como estaba. */
export async function quitarMovimiento(m: InventoryMovement): Promise<void> {
  await remove('inventory_movements', m.id);
  if (!supabase) await ajustarStockDemo(m.item_id, -m.cantidad);
}
async function ajustarStockDemo(itemId: string, delta: number) {
  const it = (await list('inventory_items')).find((x) => x.id === itemId);
  if (it) await update('inventory_items', itemId, { stock: it.stock + delta });
}

/** Crea o edita un ítem. El stock nunca se escribe aquí: cambia solo con movimientos. */
export async function guardarItem(item: InventoryItem, nuevo: boolean): Promise<void> {
  // Sin id, stock ni fechas: en Supabase solo se permite actualizar los campos descriptivos (migración 0012).
  const { id: _i, stock: _s, creado: _c, actualizado: _a, ...data } = item;
  if (nuevo) await insert('inventory_items', { ...item, stock: 0, creado: new Date().toISOString(), actualizado: new Date().toISOString() });
  else await update('inventory_items', item.id, supabase ? data : { ...data, actualizado: new Date().toISOString() });
}
/** Elimina un ítem y su kardex (solo administradores). */
export async function eliminarItem(item: InventoryItem): Promise<void> {
  if (!supabase) for (const m of (await list('inventory_movements')).filter((x) => x.item_id === item.id)) await remove('inventory_movements', m.id);
  await remove('inventory_items', item.id); // en Supabase los movimientos se borran en cascada
}

/** Importa las filas elegidas de la vista previa. En Supabase va en una sola transacción (función inventario_importar). */
export async function importarFilas(filas: FilaPlan[], autor: string): Promise<{ creados: number; actualizados: number }> {
  const ok = filas.filter((f) => f.item && f.accion !== 'error');
  if (supabase) {
    const p_items = ok.map((f) => ({ ...f.item, cantidad: f.cantidad }));
    const { data, error } = await supabase.rpc('inventario_importar', { p_items });
    if (error) throw new Error(error.message.includes('inventario_importar') ? 'Falta aplicar la migración 0012 del inventario en Supabase.' : error.message);
    return data as { creados: number; actualizados: number };
  }
  const ahora = new Date().toISOString();
  const items = await list('inventory_items');
  let creados = 0; let actualizados = 0;
  for (const f of ok) {
    const ex = items.find((x) => x.id === f.id);
    if (ex) { await update('inventory_items', f.id, { ...f.item!, actualizado: ahora }); actualizados++; }
    else { await insert('inventory_items', { ...f.item!, stock: 0, creado: ahora, actualizado: ahora }); creados++; }
    const actual = ex?.stock ?? 0;
    if (f.cantidad != null && f.cantidad - actual !== 0) {
      await registrarMovimiento({ item_id: f.id, tipo: 'importacion', cantidad: f.cantidad - actual, failure_id: null, valor_unitario: null, nota: `Conteo del levantamiento (Excel): ${f.cantidad}`, autor });
    }
  }
  return { creados, actualizados };
}
