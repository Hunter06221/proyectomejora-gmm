import { useEffect, useState } from 'react';
import { insert, list, remove, supabase, uid, update } from './db';
import { useApp } from './app';
import { anulados, valorPorFalla, valorPorOrden, type FilaPlan } from './inventory';
import { toNum } from './format';
import type { InventoryItem, InventoryMovement } from './types';

export { descargarExcel } from './inventoryExcel';

/** Mensaje claro cuando falta aplicar la migración del inventario en Supabase. */
const errMsg = (e: { message: string }, fn: string) => new Error(e.message.includes(fn) ? 'Falta aplicar la migración 0017_inventario.sql en Supabase.' : e.message);

export const MSG_OT_CON_REPUESTOS = 'No se puede eliminar esta orden de trabajo porque tiene repuestos o herramientas registrados en el inventario. El historial del kardex se conserva.';
export const MSG_FALLA_CON_REPUESTOS = 'No se puede eliminar esta falla porque tiene repuestos o herramientas registrados en el inventario. El historial del kardex se conserva.';

/** Traduce errores de la base de datos a mensajes claros. */
export function mensajeInventario(e: unknown, porDefecto = 'No se pudo completar la operación.'): string {
  const err = e as { message?: string; code?: string } | null;
  const msg = err?.message ?? '';
  if (err?.code === '23503' || /violates foreign key constraint/i.test(msg)) {
    if (/failure_id/i.test(msg)) return MSG_FALLA_CON_REPUESTOS;
    if (/work_order_id/i.test(msg)) return MSG_OT_CON_REPUESTOS;
    if (/item_id|inventory_items/i.test(msg)) return 'No se puede eliminar: el ítem tiene movimientos en el kardex. El historial se conserva.';
  }
  if (/inventory_items_stock_no_negativo/.test(msg)) return 'Stock insuficiente: la operación dejaría el stock en negativo.';
  if (/inventory_items_codigo_(key|upper_idx)|duplicate key.*inventory_items/i.test(msg)) return 'Ya existe un ítem con ese código.';
  return msg || porDefecto;
}

/**
 * Registra un movimiento del kardex (entrada, consumo o uso en una falla). En Supabase el stock lo actualiza un trigger en la misma transacción (migración 0017);
 * en modo demo se actualiza aquí.
 */
export async function registrarMovimiento(m: Omit<InventoryMovement, 'id' | 'creado'>): Promise<void> {
  const row: InventoryMovement = { ...m, id: uid(), creado: new Date().toISOString() };
  if (!supabase) {
    const it = (await list('inventory_items')).find((x) => x.id === m.item_id);
    if (!it) throw new Error('Ítem de inventario no encontrado.');
    if (toNum(it.stock) + m.cantidad < 0) throw new Error(`Stock insuficiente de ${it.codigo}: hay ${toNum(it.stock)} ${it.unidad} y se intentan sacar ${-m.cantidad}.`);
  }
  try { await insert('inventory_movements', row); } catch (e) { throw new Error(mensajeInventario(e)); }
  if (!supabase) await ajustarStockDemo(m.item_id, m.cantidad);
}
/**
 * Quita un repuesto o herramienta de una falla sin borrar el kardex: registra un movimiento inverso (el stock vuelve) que anula al original.
 * En Supabase lo hace la función inventario_devolver (migración 0017), que valida el estado de la falla y los permisos.
 */
export async function quitarDeFalla(m: InventoryMovement, autor: string, numero: number): Promise<void> {
  if (supabase) {
    const { error } = await supabase.rpc('inventario_devolver', { p_mov: m.id });
    if (error) throw new Error(mensajeInventario(errMsg(error, 'inventario_devolver')));
    return;
  }
  if (anulados(await list('inventory_movements')).has(m.id)) throw new Error('Ese ítem ya fue quitado de la falla.');
  await registrarMovimiento({ item_id: m.item_id, tipo: 'ajuste', cantidad: -toNum(m.cantidad), failure_id: m.failure_id, valor_unitario: m.valor_unitario, nota: `Quitado de la falla #${numero}`, autor, anula_id: m.id });
}
/**
 * Quita un repuesto o herramienta de una orden de trabajo sin borrar el kardex (movimiento inverso).
 * En Supabase lo hace inventario_devolver (migración 0018), que valida el estado de la OT y los permisos.
 */
export async function quitarDeOrden(m: InventoryMovement, autor: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.rpc('inventario_devolver', { p_mov: m.id });
    if (error) throw new Error(mensajeInventario(errMsg(error, 'inventario_devolver')));
    return;
  }
  if (!m.work_order_id) throw new Error('Movimiento no válido.');
  if (anulados(await list('inventory_movements')).has(m.id)) throw new Error('Ese ítem ya fue quitado.');
  await registrarMovimiento({ item_id: m.item_id, tipo: 'ajuste', cantidad: -toNum(m.cantidad), failure_id: null, work_order_id: m.work_order_id, valor_unitario: m.valor_unitario, nota: 'Quitado de la OT', autor, anula_id: m.id });
}

/** Ajuste por conteo físico: la diferencia se calcula con el stock real del momento (en Supabase, dentro de la base de datos). Devuelve la diferencia registrada. */
export async function registrarConteo(itemId: string, contado: number, nota: string, autor: string): Promise<number> {
  if (contado < 0 || !Number.isFinite(contado)) throw new Error('Cantidad contada no válida.');
  if (supabase) {
    const { data, error } = await supabase.rpc('inventario_conteo', { p_item: itemId, p_contado: contado, p_nota: nota });
    if (error) throw new Error(mensajeInventario(errMsg(error, 'inventario_conteo')));
    return toNum(data);
  }
  const it = (await list('inventory_items')).find((x) => x.id === itemId);
  if (!it) throw new Error('Ítem no encontrado.');
  const delta = contado - toNum(it.stock);
  if (delta !== 0) await registrarMovimiento({ item_id: itemId, tipo: 'ajuste', cantidad: delta, failure_id: null, valor_unitario: null, nota: nota || `Conteo: ${contado}`, autor });
  return delta;
}
async function ajustarStockDemo(itemId: string, delta: number) {
  const it = (await list('inventory_items')).find((x) => x.id === itemId);
  if (!it) return;
  const stock = toNum(it.stock) + delta;
  if (stock < 0) throw new Error(`Stock insuficiente de ${it.codigo}.`);
  await update('inventory_items', itemId, { stock });
}

/** ¿La falla tiene repuestos o herramientas registrados (aunque se hayan quitado después)? Entonces no se puede eliminar. */
export async function fallaTieneRepuestos(failureId: string): Promise<boolean> {
  if (supabase) {
    const { count, error } = await supabase.from('inventory_movements').select('id', { count: 'exact', head: true }).eq('failure_id', failureId);
    if (error) return false; // sin la migración 0017 no hay movimientos
    return (count ?? 0) > 0;
  }
  return (await list('inventory_movements')).some((m) => m.failure_id === failureId);
}

/** Crea un ítem con su cantidad inicial en un solo paso (en Supabase, una transacción: función inventario_crear). */
export async function crearItem(item: InventoryItem, cantidad: number | null, autor: string): Promise<void> {
  const { stock: _s, creado: _c, actualizado: _a, ...data } = item;
  const codigo = item.codigo.trim().toUpperCase();
  if (supabase) {
    const { error } = await supabase.rpc('inventario_crear', { p_item: { ...data, codigo }, p_cantidad: cantidad });
    if (error) throw new Error(mensajeInventario(errMsg(error, 'inventario_crear')));
    return;
  }
  if ((await list('inventory_items')).some((x) => x.codigo.toUpperCase() === codigo)) throw new Error(`Ya existe un ítem con el código ${codigo}.`);
  const ahora = new Date().toISOString();
  await insert('inventory_items', { ...item, codigo, stock: 0, creado: ahora, actualizado: ahora });
  if (cantidad) await registrarMovimiento({ item_id: item.id, tipo: 'ajuste', cantidad, failure_id: null, valor_unitario: null, nota: 'Cantidad inicial', autor });
}
/** Edita un ítem. El stock nunca se escribe aquí: cambia solo con movimientos. */
export async function guardarItem(item: InventoryItem): Promise<void> {
  // Sin id, stock ni fechas: en Supabase solo se permite actualizar los campos descriptivos (migración 0017).
  const { id: _i, stock: _s, creado: _c, actualizado: _a, ...data } = item;
  const patch = { ...data, codigo: item.codigo.trim().toUpperCase() };
  try { await update('inventory_items', item.id, supabase ? patch : { ...patch, actualizado: new Date().toISOString() }); }
  catch (e) { throw new Error(mensajeInventario(e)); }
}
/** ¿El ítem tiene movimientos en el kardex? Si los tiene no se puede eliminar. */
export async function itemTieneMovimientos(itemId: string): Promise<boolean> {
  if (supabase) {
    const { count, error } = await supabase.from('inventory_movements').select('id', { count: 'exact', head: true }).eq('item_id', itemId);
    if (error) throw new Error(mensajeInventario(error));
    return (count ?? 0) > 0;
  }
  return (await list('inventory_movements')).some((m) => m.item_id === itemId);
}
/** Elimina un ítem (solo gestores y solo si no tiene movimientos: ON DELETE RESTRICT protege el kardex). */
export async function eliminarItem(item: InventoryItem): Promise<void> {
  if (await itemTieneMovimientos(item.id)) throw new Error(`No se puede eliminar ${item.codigo}: tiene movimientos en el kardex. El historial se conserva.`);
  try { await remove('inventory_items', item.id); } catch (e) { throw new Error(mensajeInventario(e)); }
}
/** Sube la foto de un ítem (data URL ya comprimida) y devuelve su dirección. En modo demo queda guardada tal cual. */
export async function subirFotoItem(itemId: string, dataUrl: string): Promise<string> {
  if (!supabase) return dataUrl;
  const blob = await (await fetch(dataUrl)).blob();
  const path = `${itemId}/${Date.now()}.jpg`;
  const { error } = await supabase.storage.from('inventory-photos').upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw new Error(/bucket/i.test(error.message) ? 'Falta aplicar la migración 0017 (fotos del inventario) en Supabase.' : error.message);
  return supabase.storage.from('inventory-photos').getPublicUrl(path).data.publicUrl;
}

/** Máximo de movimientos que se muestran por ítem (los más recientes). */
export const MAX_KARDEX = 1000;
const normalizarMov = (m: InventoryMovement): InventoryMovement => ({ ...m, cantidad: toNum(m.cantidad), valor_unitario: m.valor_unitario == null ? null : toNum(m.valor_unitario) });
/** Movimientos de un ítem o de una falla, del más nuevo al más antiguo (orden estable por creado, id). */
export type FiltroMovimientos = { item_id: string } | { failure_id: string } | { work_order_id: string };
export async function movimientos(f: FiltroMovimientos): Promise<InventoryMovement[]> {
  const [col, val] = 'item_id' in f ? ['item_id', f.item_id] as const : 'failure_id' in f ? ['failure_id', f.failure_id] as const : ['work_order_id', f.work_order_id] as const;
  if (supabase) {
    const { data, error } = await supabase.from('inventory_movements').select('*').eq(col, val).order('creado', { ascending: false }).order('id', { ascending: false }).limit(MAX_KARDEX);
    if (error) throw error;
    return (data as InventoryMovement[]).map(normalizarMov);
  }
  return (await list('inventory_movements')).filter((m) => m[col] === val).sort((a, b) => b.creado.localeCompare(a.creado) || b.id.localeCompare(a.id)).map(normalizarMov);
}
/** Valor neto de repuestos consumidos por falla (vista inventario_valor_fallas). Se muestra aparte de los costos de documentos. */
export async function valorFallas(): Promise<Map<string, { valor: number; sin_valor: boolean }>> {
  if (supabase) {
    const { data, error } = await supabase.from('inventario_valor_fallas').select('*');
    if (error) return new Map(); // sin la migración 0017 simplemente no se muestra
    return new Map((data as { failure_id: string; valor: unknown; sin_valor: boolean }[]).map((r) => [r.failure_id, { valor: toNum(r.valor), sin_valor: r.sin_valor }]));
  }
  return valorPorFalla(await list('inventory_movements'));
}

/**
 * Movimientos de un ítem o una falla, leídos al abrir la pantalla. Se vuelven a leer cuando cambia el stock del inventario
 * (refresco automático o una acción propia que recarga inventory_items).
 */
export function useMovimientos(f: FiltroMovimientos) {
  const { data } = useApp();
  const key = 'item_id' in f ? 'i:' + f.item_id : 'failure_id' in f ? 'f:' + f.failure_id : 'w:' + f.work_order_id;
  const [st, setSt] = useState<{ key: string; movs: InventoryMovement[] } | null>(null);
  const [tick, setTick] = useState(0);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    movimientos(f).then((movs) => { if (alive) { setSt({ key, movs }); setErr(''); } }).catch((e) => { if (alive) setErr(e instanceof Error ? e.message : 'No se pudo leer el historial.'); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, data.inventory_items, tick]);
  const recargar = () => setTick((t) => t + 1);
  return { movs: st?.key === key ? st.movs : [], loading: st?.key !== key && !err, err, recargar };
}
/** Valor de repuestos consumidos por falla; se actualiza junto con las fallas y el inventario. */
export function useValorFallas() {
  const { data } = useApp();
  const [v, setV] = useState<Map<string, { valor: number; sin_valor: boolean }>>(new Map());
  useEffect(() => { let alive = true; void valorFallas().then((m) => { if (alive) setV(m); }); return () => { alive = false; }; }, [data.failures, data.inventory_items]);
  return v;
}

/** Importa las filas elegidas de la vista previa. En Supabase va en una sola transacción (función inventario_importar). */
export async function importarFilas(filas: FilaPlan[], autor: string): Promise<{ creados: number; actualizados: number }> {
  const ok = filas.filter((f) => f.item && f.accion !== 'error');
  const neg = ok.find((f) => f.cantidad != null && f.cantidad < 0);
  if (neg) throw new Error(`Fila ${neg.fila}: la cantidad contada no puede ser negativa.`);
  if (supabase) {
    const p_items = ok.map((f) => ({ ...f.item, sugerido: f.sugerido, cantidad: f.cantidad }));
    const { data, error } = await supabase.rpc('inventario_importar', { p_items });
    if (error) throw new Error(mensajeInventario(errMsg(error, 'inventario_importar')));
    return data as { creados: number; actualizados: number };
  }
  const ahora = new Date().toISOString();
  let creados = 0; let actualizados = 0;
  for (const f of ok) {
    const items = await list('inventory_items');
    const cod = f.item!.codigo.trim().toUpperCase();
    let ex = items.find((x) => x.codigo.toUpperCase() === cod);
    if (!ex && !f.provisional && f.sugerido && f.sugerido !== cod) ex = items.find((x) => x.codigo.toUpperCase() === f.sugerido && x.codigo_provisional);
    if (ex) { await update('inventory_items', ex.id, { ...f.item!, id: ex.id, codigo: cod, actualizado: ahora }); actualizados++; }
    else { await insert('inventory_items', { ...f.item!, codigo: cod, stock: 0, creado: ahora, actualizado: ahora }); creados++; }
    const id = ex?.id ?? f.item!.id;
    const actual = toNum(ex?.stock ?? 0);
    if (f.cantidad != null && f.cantidad - actual !== 0) {
      await registrarMovimiento({ item_id: id, tipo: 'importacion', cantidad: f.cantidad - actual, failure_id: null, valor_unitario: null, nota: `Conteo del levantamiento (Excel): ${f.cantidad}`, autor });
    }
  }
  return { creados, actualizados };
}

/** Valor neto de repuestos consumidos por OT (vista inventario_valor_ordenes). */
export async function valorOrdenes(): Promise<Map<string, { valor: number; sin_valor: boolean }>> {
  if (supabase) {
    const { data, error } = await supabase.from('inventario_valor_ordenes').select('*');
    if (error) return new Map();
    return new Map((data as { work_order_id: string; valor: unknown; sin_valor: boolean }[]).map((r) => [r.work_order_id, { valor: toNum(r.valor), sin_valor: r.sin_valor }]));
  }
  return valorPorOrden(await list('inventory_movements'));
}

/** Valor de repuestos consumidos por OT; se actualiza junto con las órdenes y el inventario. */
export function useValorOrdenes() {
  const { data } = useApp();
  const [v, setV] = useState<Map<string, { valor: number; sin_valor: boolean }>>(new Map());
  useEffect(() => { let alive = true; void valorOrdenes().then((m) => { if (alive) setV(m); }); return () => { alive = false; }; }, [data.work_orders, data.inventory_items]);
  return v;
}
