import { createClient } from '@supabase/supabase-js';
import type { TableName, Tables } from './types';
import { buildSeed } from './seed';
import { toNum } from './format';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase = url && key ? createClient(url, key) : null;
/** Sin credenciales Supabase la app corre en modo demo con datos locales (localStorage). */
export const isDemo = !supabase;

export const uid = () => crypto.randomUUID();

const LS = 'gmm-demo-v1';
type Store = { [K in TableName]: Tables[K][] };

/** Supabase entrega como máximo 1.000 filas por consulta: se lee por páginas para no perder filas en silencio. */
const PAGE = 1000;

/** PostgREST devuelve columnas numeric como texto; se normalizan a number una sola vez al leer. */
function normalizeRow<T extends TableName>(t: T, row: Tables[T]): Tables[T] {
  if (t === 'cost_docs') {
    const r = row as Tables['cost_docs'];
    return { ...r, monto: toNum(r.monto) } as Tables[T];
  }
  if (t === 'solpeds') {
    const r = row as Tables['solpeds'];
    return {
      ...r,
      oc_monto: r.oc_monto == null ? null : toNum(r.oc_monto),
      factura_monto: r.factura_monto == null ? null : toNum(r.factura_monto),
    } as Tables[T];
  }
  if (t === 'inventory_items') {
    const r = row as Tables['inventory_items'];
    const n = (v: number | null | undefined) => (v == null ? null : toNum(v));
    return { ...r, stock: toNum(r.stock), valor_unitario: n(r.valor_unitario), umbral_rojo: n(r.umbral_rojo), umbral_amarillo: n(r.umbral_amarillo) } as Tables[T];
  }
  if (t === 'inventory_movements') {
    const r = row as Tables['inventory_movements'];
    return { ...r, cantidad: toNum(r.cantidad), valor_unitario: r.valor_unitario == null ? null : toNum(r.valor_unitario) } as Tables[T];
  }
  if (t === 'capex_projects') {
    const r = row as Tables['capex_projects'];
    return { ...r, anio: toNum(r.anio), presupuesto_estimado: toNum(r.presupuesto_estimado), presupuesto_aprobado: r.presupuesto_aprobado == null ? null : toNum(r.presupuesto_aprobado) } as Tables[T];
  }
  if (t === 'capex_resources') {
    const r = row as Tables['capex_resources'];
    const n = (v: number | null | undefined) => (v == null ? null : toNum(v));
    return { ...r, cantidad_planificada: toNum(r.cantidad_planificada), cantidad_consumida: toNum(r.cantidad_consumida), costo_unitario_est: n(r.costo_unitario_est), costo_unitario_real: n(r.costo_unitario_real) } as Tables[T];
  }
  if (t === 'capex_docs') {
    const r = row as Tables['capex_docs'];
    return { ...r, monto: toNum(r.monto) } as Tables[T];
  }
  if (t === 'capex_tasks') {
    const r = row as Tables['capex_tasks'];
    return { ...r, orden: toNum(r.orden) } as Tables[T];
  }
  return row;
}

/** Tablas del inventario (migración 0017): si aún no existen en Supabase, la App sigue funcionando sin ellas. */
export const INVENTORY_TABLES: TableName[] = ['inventory_items', 'inventory_movements'];
/** Tablas de la Fase 4 (migración 0018): si aún no existen, la App sigue funcionando sin ellas. */
export const PREVENTIVE_TABLES: TableName[] = ['work_order_comments', 'preventive_interventions'];
/** Tablas de la Fase 5 (migración 0019, Proyecciones CAPEX): si aún no existen, la App sigue funcionando sin ellas. */
export const CAPEX_TABLES: TableName[] = ['capex_projects', 'capex_tasks', 'capex_resources', 'capex_docs', 'capex_photos', 'capex_notes'];
/** true si la base de datos todavía no tiene las tablas CAPEX (falta aplicar la migración 0019). */
export let capexMissing = false;
/** true si la base de datos todavía no tiene las tablas del inventario (falta aplicar la migración 0017). */
export let inventoryMissing = false;
/** ¿El error dice que la tabla no existe? (solo eso cuenta como «falta la migración»; un corte de red no). */
export const esTablaFaltante = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST205' || e.code === '42P01' || /could not find the table|does not exist/i.test(e.message ?? ''));

function loadStore(): Store {
  try {
    const raw = localStorage.getItem(LS);
    if (raw) {
      const st = JSON.parse(raw) as Store;
      // Datos demo guardados antes de la Fase 3: se agregan las tablas nuevas vacías.
      st.inventory_items ??= []; st.inventory_movements ??= [];
      st.work_order_comments ??= []; st.preventive_interventions ??= [];
      for (const t of CAPEX_TABLES) (st as Record<string, unknown>)[t] ??= [];
      return st;
    }
  } catch { /* storage no disponible */ }
  const s = buildSeed();
  const st: Store = { ...s, failures: [], feedback: [], plans: [], work_orders: [], cost_docs: [], solpeds: [], inventory_items: [], inventory_movements: [], work_order_comments: [], preventive_interventions: [], capex_projects: [], capex_tasks: [], capex_resources: [], capex_docs: [], capex_photos: [], capex_notes: [] };
  saveStore(st);
  return st;
}
function saveStore(st: Store) {
  try { localStorage.setItem(LS, JSON.stringify(st)); } catch { /* ignorar */ }
}

export async function list<T extends TableName>(t: T): Promise<Tables[T][]> {
  if (supabase) {
    const out: Tables[T][] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from(t).select('*').order('id').range(from, from + PAGE - 1);
      if (error) {
        if (INVENTORY_TABLES.includes(t) && esTablaFaltante(error)) { inventoryMissing = true; return []; }
        if (PREVENTIVE_TABLES.includes(t) && esTablaFaltante(error)) return [];
        if (CAPEX_TABLES.includes(t) && esTablaFaltante(error)) { capexMissing = true; return []; }
        throw error;
      }
      const rows = (data ?? []) as Tables[T][];
      out.push(...rows.map((r) => normalizeRow(t, r)));
      if (rows.length < PAGE) break;
    }
    if (INVENTORY_TABLES.includes(t)) inventoryMissing = false;
    if (CAPEX_TABLES.includes(t)) capexMissing = false;
    return out;
  }
  return ((loadStore()[t] ?? []) as Tables[T][]).map((r) => normalizeRow(t, r));
}
export async function insert<T extends TableName>(t: T, row: Tables[T]): Promise<Tables[T]> {
  if (supabase) {
    const { data, error } = await supabase.from(t).insert(row).select().single();
    if (error) throw error;
    return normalizeRow(t, data as Tables[T]);
  }
  const st = loadStore();
  st[t] = [...((st[t] ?? []) as Tables[T][]), row] as Store[T];
  saveStore(st);
  return normalizeRow(t, row);
}
export async function update<T extends TableName>(t: T, id: string, patch: Partial<Tables[T]>): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from(t).update(patch as never).eq('id', id);
    if (error) throw error;
    return;
  }
  const st = loadStore();
  const arr = (st[t] ?? []) as { id: string }[];
  const i = arr.findIndex((r) => r.id === id);
  if (i >= 0) arr[i] = { ...arr[i], ...patch };
  saveStore(st);
}
export async function remove(t: TableName, id: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from(t).delete().eq('id', id);
    if (error) throw error;
    return;
  }
  const st = loadStore();
  (st[t] as { id: string }[]) = ((st[t] ?? []) as { id: string }[]).filter((r) => r.id !== id);
  saveStore(st);
}
