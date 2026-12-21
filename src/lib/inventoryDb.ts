import { useEffect, useState } from 'react';
import { insert, list, remove, supabase, uid, update } from './db';
import { useApp } from './app';
import { anulados, valorPorFalla, valorPorOrden, type FilaPlan } from './inventory';
import type { InventoryItem, InventoryMovement } from './types';

/** Mensaje claro cuando falta aplicar una migración del inventario en Supabase. */
const errMsg = (e: { message: string }, fn: string, mig: string) => new Error(e.message.includes(fn) ? `Falta aplicar la migración ${mig} del inventario en Supabase.` : e.message);

/**
 * Registra un movimiento del kardex (entrada, consumo o uso en una falla). En Supabase el stock lo actualiza un trigger en la misma transacción (migración 0012);
 * en modo demo se actualiza aquí.
 */
export async function registrarMovimiento(m: Omit<InventoryMovement, 'id' | 'creado'>): Promise<void> {
  const row: InventoryMovement = { ...m, id: uid(), creado: new Date().toISOString() };
  await insert('inventory_movements', row);
  if (!supabase) await ajustarStockDemo(m.item_id, m.cantidad);
}
/**
 * Quita un repuesto o herramienta de una falla sin borrar el kardex: registra un movimiento inverso (el stock vuelve) que anula al original.
 * En Supabase lo hace la función inventario_devolver (migración 0014), que valida el estado de la falla.
 */
export async function quitarDeFalla(m: InventoryMovement, autor: string, numero: number): Promise<void> {
  if (supabase) {
    const { error } = await supabase.rpc('inventario_devolver', { p_mov: m.id });
    if (error) throw errMsg(error, 'inventario_devolver', '0014');
    return;
  }
  if (anulados(await list('inventory_movements')).has(m.id)) throw new Error('Ese ítem ya fue quitado de la falla.');
  await registrarMovimiento({ item_id: m.item_id, tipo: 'ajuste', cantidad: -m.cantidad, failure_id: m.failure_id, valor_unitario: m.valor_unitario, nota: `Quitado de la falla #${numero}`, autor, anula_id: m.id });
}
/** Quita un repuesto o herramienta de una orden de trabajo sin borrar el kardex (movimiento inverso). */
export async function quitarDeOrden(m: InventoryMovement, autor: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.rpc('inventario_devolver', { p_mov: m.id });
    if (error) throw errMsg(error, 'inventario_devolver', '0020');
    return;
  }
  if (anulados(await list('inventory_movements')).has(m.id)) throw new Error('Ese ítem ya fue quitado de la OT.');
  await registrarMovimiento({ item_id: m.item_id, tipo: 'ajuste', cantidad: -m.cantidad, failure_id: null, work_order_id: m.work_order_id ?? null, valor_unitario: m.valor_unitario, nota: 'Quitado de la OT', autor, anula_id: m.id });
}
/** Ajuste por conteo físico: la diferencia se calcula con el stock real del momento (en Supabase, dentro de la base de datos). Devuelve la diferencia registrada. */
export async function registrarConteo(itemId: string, contado: number, nota: string, autor: string): Promise<number> {
  if (supabase) {
    const { data, error } = await supabase.rpc('inventario_conteo', { p_item: itemId, p_contado: contado, p_nota: nota });
    if (error) throw errMsg(error, 'inventario_conteo', '0014');
    return Number(data);
  }
  const it = (await list('inventory_items')).find((x) => x.id === itemId);
  if (!it) throw new Error('Ítem no encontrado.');
  const delta = contado - it.stock;
  if (delta !== 0) await registrarMovimiento({ item_id: itemId, tipo: 'ajuste', cantidad: delta, failure_id: null, valor_unitario: null, nota: nota || `Conteo: ${contado}`, autor });
  return delta;
}
/** Modo demo: al eliminar una falla se borran sus movimientos y el stock vuelve (en Supabase lo hacen la cascada y el trigger). */
export async function borrarMovimientosDeFallaDemo(failureId: string) {
  for (const m of (await list('inventory_movements')).filter((x) => x.failure_id === failureId)) { await remove('inventory_movements', m.id); await ajustarStockDemo(m.item_id, -m.cantidad); }
}
async function ajustarStockDemo(itemId: string, delta: number) {
  const it = (await list('inventory_items')).find((x) => x.id === itemId);
  if (it) await update('inventory_items', itemId, { stock: it.stock + delta });
}

/** Crea un ítem con su cantidad inicial en un solo paso (en Supabase, una transacción: función inventario_crear). */
export async function crearItem(item: InventoryItem, cantidad: number | null, autor: string): Promise<void> {
  const { stock: _s, creado: _c, actualizado: _a, ...data } = item;
  if (supabase) {
    const { error } = await supabase.rpc('inventario_crear', { p_item: data, p_cantidad: cantidad });
    if (error) throw errMsg(error, 'inventario_crear', '0014');
    return;
  }
  const ahora = new Date().toISOString();
  await insert('inventory_items', { ...item, stock: 0, creado: ahora, actualizado: ahora });
  if (cantidad) await registrarMovimiento({ item_id: item.id, tipo: 'ajuste', cantidad, failure_id: null, valor_unitario: null, nota: 'Cantidad inicial', autor });
}
/** Edita un ítem. El stock nunca se escribe aquí: cambia solo con movimientos. */
export async function guardarItem(item: InventoryItem): Promise<void> {
  // Sin id, stock ni fechas: en Supabase solo se permite actualizar los campos descriptivos (migraciones 0012 y 0014).
  const { id: _i, stock: _s, creado: _c, actualizado: _a, ...data } = item;
  await update('inventory_items', item.id, supabase ? data : { ...data, actualizado: new Date().toISOString() });
}
/** Elimina un ítem y su kardex (solo administradores). */
export async function eliminarItem(item: InventoryItem): Promise<void> {
  if (!supabase) for (const m of (await list('inventory_movements')).filter((x) => x.item_id === item.id)) await remove('inventory_movements', m.id);
  await remove('inventory_items', item.id); // en Supabase los movimientos se borran en cascada
}
/** Sube la foto de un ítem (data URL ya comprimida) y devuelve su dirección. En modo demo queda guardada tal cual. */
export async function subirFotoItem(itemId: string, dataUrl: string): Promise<string> {
  if (!supabase) return dataUrl;
  const blob = await (await fetch(dataUrl)).blob();
  const path = `${itemId}/${Date.now()}.jpg`;
  const { error } = await supabase.storage.from('inventory-photos').upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw new Error(/bucket/i.test(error.message) ? 'Falta aplicar la migración 0014 (fotos del inventario) en Supabase.' : error.message);
  return supabase.storage.from('inventory-photos').getPublicUrl(path).data.publicUrl;
}

/** Máximo de movimientos que se muestran por ítem (los más recientes). */
export const MAX_KARDEX = 1000;
/** Movimientos de un ítem o de una falla, del más nuevo al más antiguo. */
export async function movimientos(f: { item_id: string } | { failure_id: string } | { work_order_id: string }): Promise<InventoryMovement[]> {
  const [col, val] = 'item_id' in f
    ? ['item_id', f.item_id] as const
    : 'failure_id' in f
      ? ['failure_id', f.failure_id] as const
      : ['work_order_id', f.work_order_id] as const;
  if (supabase) {
    const { data, error } = await supabase.from('inventory_movements').select('*').eq(col, val).order('creado', { ascending: false }).limit(MAX_KARDEX);
    if (error) throw error;
    return data as InventoryMovement[];
  }
  return (await list('inventory_movements')).filter((m) => m[col] === val).sort((a, b) => b.creado.localeCompare(a.creado));
}
/** Valor neto de repuestos consumidos por orden de trabajo (vista inventario_valor_ordenes). */
export async function valorOrdenes(): Promise<Map<string, { valor: number; sin_valor: boolean }>> {
  if (supabase) {
    const { data, error } = await supabase.from('inventario_valor_ordenes').select('*');
    if (error) return new Map();
    return new Map((data as { work_order_id: string; valor: number; sin_valor: boolean }[]).map((r) => [r.work_order_id, { valor: Number(r.valor), sin_valor: r.sin_valor }]));
  }
  return valorPorOrden(await list('inventory_movements'));
}
/** Valor neto de repuestos consumidos por falla (vista inventario_valor_fallas). Se muestra aparte de los costos de documentos. */
export async function valorFallas(): Promise<Map<string, { valor: number; sin_valor: boolean }>> {
  if (supabase) {
    const { data, error } = await supabase.from('inventario_valor_fallas').select('*');
    if (error) return new Map(); // sin la migración 0014 simplemente no se muestra
    return new Map((data as { failure_id: string; valor: number; sin_valor: boolean }[]).map((r) => [r.failure_id, { valor: Number(r.valor), sin_valor: r.sin_valor }]));
  }
  return valorPorFalla(await list('inventory_movements'));
}

/**
 * Movimientos de un ítem o una falla, leídos al abrir la pantalla. Se vuelven a leer cuando cambia el stock del inventario
 * (refresco automático o una acción propia que recarga inventory_items).
 */
export function useMovimientos(f: { item_id: string } | { failure_id: string } | { work_order_id: string }) {
  const { data } = useApp();
  const key = 'item_id' in f ? `i:${f.item_id}` : 'failure_id' in f ? `f:${f.failure_id}` : `w:${f.work_order_id}`;
  const [st, setSt] = useState<{ key: string; movs: InventoryMovement[] } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    movimientos(f).then((movs) => { if (alive) { setSt({ key, movs }); setErr(''); } }).catch((e) => { if (alive) setErr(e instanceof Error ? e.message : 'No se pudo leer el historial.'); });
    return () => { alive = false; };
  }, [key, data.inventory_items]);
  return { movs: st?.key === key ? st.movs : [], loading: st?.key !== key && !err, err };
}
/** Valor de repuestos consumidos por falla; se actualiza junto con las fallas y el inventario. */
export function useValorFallas() {
  const { data } = useApp();
  const [v, setV] = useState<Map<string, { valor: number; sin_valor: boolean }>>(new Map());
  useEffect(() => { let alive = true; void valorFallas().then((m) => { if (alive) setV(m); }); return () => { alive = false; }; }, [data.failures, data.inventory_items]);
  return v;
}
/** Valor de repuestos consumidos por orden de trabajo; se actualiza junto con las OT y el inventario. */
export function useValorOrdenes() {
  const { data } = useApp();
  const [v, setV] = useState<Map<string, { valor: number; sin_valor: boolean }>>(new Map());
  useEffect(() => { let alive = true; void valorOrdenes().then((m) => { if (alive) setV(m); }); return () => { alive = false; }; }, [data.work_orders, data.inventory_items]);
  return v;
}

/** Importa las filas elegidas de la vista previa. En Supabase va en una sola transacción (función inventario_importar). */
export async function importarFilas(filas: FilaPlan[], autor: string): Promise<{ creados: number; actualizados: number }> {
  const ok = filas.filter((f) => f.item && f.accion !== 'error');
  if (supabase) {
    const p_items = ok.map((f) => ({ ...f.item, cantidad: f.cantidad }));
    const { data, error } = await supabase.rpc('inventario_importar', { p_items });
    if (error) throw errMsg(error, 'inventario_importar', '0012');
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

/** Descarga un libro Excel (SheetJS se carga solo al exportar). */
export async function descargarExcel(nombre: string, hojas: { nombre: string; filas: unknown[][]; anchos?: number[] }[]) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  hojas.forEach((h) => {
    const ws = XLSX.utils.aoa_to_sheet(h.filas);
    if (h.anchos) ws['!cols'] = h.anchos.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, h.nombre);
  });
  XLSX.writeFile(wb, nombre);
}
