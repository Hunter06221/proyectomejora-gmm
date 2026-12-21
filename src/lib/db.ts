import { createClient } from '@supabase/supabase-js';
import type { TableName, Tables } from './types';
import { buildSeed } from './seed';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase = url && key ? createClient(url, key) : null;
/** Sin credenciales Supabase la app corre en modo demo con datos locales (localStorage). */
export const isDemo = !supabase;

export const uid = () => crypto.randomUUID();

const LS = 'gmm-demo-v1';
type Store = { [K in TableName]: Tables[K][] };

/** Tablas nuevas que un almacenamiento demo antiguo puede no tener todavía. */
const NEW_TABLES = { work_order_comments: [], preventive_interventions: [], inventory_items: [], inventory_movements: [], capex_projects: [], capex_tasks: [], capex_resources: [], capex_docs: [], capex_photos: [], capex_notes: [] };

function loadStore(): Store {
  try {
    const raw = localStorage.getItem(LS);
    if (raw) return { ...NEW_TABLES, ...JSON.parse(raw) };
  } catch { /* storage no disponible */ }
  const s = buildSeed();
  const st: Store = { ...s, failures: [], feedback: [], plans: [], work_orders: [], cost_docs: [], ...NEW_TABLES };
  saveStore(st);
  return st;
}
function saveStore(st: Store) {
  try { localStorage.setItem(LS, JSON.stringify(st)); } catch { /* ignorar */ }
}

/** Tablas del inventario (migración 0012): si aún no existen en Supabase, la App sigue funcionando sin ellas. */
export const INVENTORY_TABLES: TableName[] = ['inventory_items', 'inventory_movements'];
/** Tablas de Proyecciones CAPEX (migración 0015): igual, opcionales. */
export const CAPEX_TABLES: TableName[] = ['capex_projects', 'capex_tasks', 'capex_resources', 'capex_docs', 'capex_photos', 'capex_notes'];
export const OPTIONAL_TABLES: TableName[] = ['work_order_comments', 'preventive_interventions', ...INVENTORY_TABLES, ...CAPEX_TABLES];
/** true si la base de datos todavía no tiene las tablas del inventario (falta aplicar la migración 0012). */
export let inventoryMissing = false;
/** true si la base de datos todavía no tiene las tablas de CAPEX (falta aplicar la migración 0015). */
export let capexMissing = false;
const marcarFaltante = (t: TableName, falta: boolean) => { if (CAPEX_TABLES.includes(t)) capexMissing = falta; else if (INVENTORY_TABLES.includes(t)) inventoryMissing = falta; };

/** ¿El error dice que la tabla no existe? (solo eso cuenta como «falta la migración»; un corte de red no). */
export const esTablaFaltante = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST205' || e.code === '42P01' || /could not find the table|does not exist/i.test(e.message ?? ''));
/** Supabase entrega como máximo 1.000 filas por consulta: se lee por páginas para no perder filas en silencio. */
const PAGE = 1000;

export async function list<T extends TableName>(t: T): Promise<Tables[T][]> {
  if (supabase) {
    const out: Tables[T][] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from(t).select('*').order('id').range(from, from + PAGE - 1);
      if (error) {
        if (OPTIONAL_TABLES.includes(t) && esTablaFaltante(error)) { marcarFaltante(t, true); return []; }
        throw error; // sin red u otro problema: quien llama conserva los datos que ya tenía
      }
      out.push(...(data as Tables[T][]));
      if (data.length < PAGE) break;
    }
    if (OPTIONAL_TABLES.includes(t)) marcarFaltante(t, false);
    return out;
  }
  return loadStore()[t] as Tables[T][];
}
export async function insert<T extends TableName>(t: T, row: Tables[T]): Promise<Tables[T]> {
  if (supabase) {
    const { data, error } = await supabase.from(t).insert(row).select().single();
    if (error) throw error;
    return data as Tables[T];
  }
  const st = loadStore();
  (st[t] as Tables[T][]).push(row);
  saveStore(st);
  return row;
}
export async function update<T extends TableName>(t: T, id: string, patch: Partial<Tables[T]>): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from(t).update(patch as never).eq('id', id);
    if (error) throw error;
    return;
  }
  const st = loadStore();
  const arr = st[t] as { id: string }[];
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
  (st[t] as { id: string }[]) = (st[t] as { id: string }[]).filter((r) => r.id !== id);
  saveStore(st);
}
