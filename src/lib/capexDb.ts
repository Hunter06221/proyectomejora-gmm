import { insert, list, remove, supabase, uid, update } from './db';
import { esConsumible } from './inventory';
import { registrarMovimiento } from './inventoryDb';
import type { Asset, AssetStatus, CapexPhoto, CapexProject, CapexResource } from './types';
import { useEffect, useState } from 'react';

/** Mensaje claro cuando falta aplicar la migración 0019 (CAPEX) en Supabase. */
const errMsg = (e: { message: string }, fn: string) => new Error(e.message.includes(fn) || /bucket/i.test(e.message) ? 'Falta aplicar la migración 0019 (Proyecciones CAPEX) en Supabase.' : e.message);

/**
 * Retira un recurso de bodega para el proyecto: repuestos e insumos descuentan stock (consumo en el kardex);
 * herramientas, instrumentos, EPP y equipos solo registran el uso (sin descuento). En Supabase: función capex_retirar_recurso (una transacción).
 */
export async function retirarRecurso(r: CapexResource, cantidad: number, nota: string, autor: string, p: Pick<CapexProject, 'anio' | 'titulo'>): Promise<void> {
  if (supabase) {
    const { error } = await supabase.rpc('capex_retirar_recurso', { p_resource_id: r.id, p_cantidad: cantidad, p_nota: nota });
    if (error) throw errMsg(error, 'capex_retirar_recurso');
    return;
  }
  const it = (await list('inventory_items')).find((x) => x.id === r.item_id);
  if (!it) throw new Error('El ítem de bodega ya no existe.');
  if (r.estado !== 'planificado') throw new Error('Este recurso ya fue retirado o usado.');
  const cons = esConsumible(it.tipo);
  const id = uid();
  await insert('inventory_movements', { id, item_id: it.id, tipo: cons ? 'consumo' : 'uso', cantidad: cons ? -cantidad : 0, failure_id: null, capex_project_id: r.project_id,
    valor_unitario: cons ? it.valor_unitario : null, nota: nota || `CAPEX ${p.anio} · ${p.titulo}`, autor, creado: new Date().toISOString() });
  if (cons) await update('inventory_items', it.id, { stock: it.stock - cantidad });
  await update('capex_resources', r.id, { estado: cons ? 'retirado' : 'usado', cantidad_consumida: cons ? cantidad : 0, movement_id: id, costo_unitario_real: cons ? r.costo_unitario_real ?? it.valor_unitario : r.costo_unitario_real });
}

/** Devuelve a bodega lo retirado: movimiento inverso en el kardex (nada se borra) y el recurso vuelve a «Planificado». */
export async function devolverRecurso(r: CapexResource, nota: string, autor: string, p: Pick<CapexProject, 'anio' | 'titulo'>): Promise<void> {
  if (supabase) {
    const { error } = await supabase.rpc('capex_devolver_recurso', { p_resource_id: r.id, p_nota: nota });
    if (error) throw errMsg(error, 'capex_devolver_recurso');
    return;
  }
  const m = (await list('inventory_movements')).find((x) => x.id === r.movement_id);
  if (m) await registrarMovimiento({ item_id: m.item_id, tipo: 'ajuste', cantidad: -m.cantidad, failure_id: null, capex_project_id: r.project_id, valor_unitario: m.valor_unitario,
    nota: nota || `Devuelto desde CAPEX ${p.anio} · ${p.titulo}`, autor, anula_id: m.id });
  await update('capex_resources', r.id, { estado: 'planificado', cantidad_consumida: 0, movement_id: null });
}

/** Ejecuta el reemplazo: el equipo antiguo queda desincorporado o fuera de servicio, ambos quedan enlazados y el nuevo con Tag/QR pendiente. */
export async function ejecutarReemplazo(p: CapexProject, estadoAntiguo: AssetStatus, nuevoId: string, nuevoActivo?: Asset | null): Promise<string> {
  if (supabase) {
    // Atómico: si viene `nuevoActivo`, la base de datos lo crea dentro de la misma transacción del reemplazo (sin activos huérfanos).
    const { replaced_by_asset_id: _a, replaces_asset_id: _b, qr_pendiente: _q, ...datos } = nuevoActivo ?? ({} as Asset);
    const { data, error } = await supabase.rpc('capex_ejecutar_reemplazo', {
      p_project_id: p.id, p_old_status: estadoAntiguo, p_new_asset_id: nuevoId, p_new_asset: nuevoActivo ? { ...datos, id: nuevoId } : null,
    });
    if (error) throw errMsg(error, 'capex_ejecutar_reemplazo');
    return (data as string) ?? nuevoId;
  }
  if (nuevoActivo) {
    if ((await list('areas')).some((a) => a.parent_id === nuevoActivo.area_id)) throw new Error('Esa área agrupa subáreas; elige una subárea para el activo nuevo.');
    await insert('assets', { ...nuevoActivo, id: nuevoId, estado: 'operativo' });
  }
  await update('assets', p.asset_id!, { estado: estadoAntiguo, replaced_by_asset_id: nuevoId });
  await update('assets', nuevoId, { replaces_asset_id: p.asset_id, qr_pendiente: true });
  await update('capex_projects', p.id, { replacement_asset_id: nuevoId });
  return nuevoId;
}

/** Sube una foto (data URL ya comprimida) al bucket privado capex-photos y devuelve su ruta. En modo demo queda tal cual. */
export async function subirFotoCapex(projectId: string, dataUrl: string): Promise<string> {
  if (!supabase) return dataUrl;
  const blob = await (await fetch(dataUrl)).blob();
  const path = `${projectId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
  const { error } = await supabase.storage.from('capex-photos').upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw errMsg(error, 'capex-photos');
  return path; // bucket privado: se muestra con enlace firmado (useFotosCapex)
}

/** Máximo por archivo de documento (cotización, OC, factura). */
export const MAX_DOC_BYTES = 10 * 1024 * 1024;
/** Sube el archivo de un documento CAPEX al bucket privado capex-docs y devuelve su ruta (se abre con enlace firmado). */
export async function subirDocCapex(projectId: string, file: File): Promise<string> {
  if (file.size > MAX_DOC_BYTES) throw new Error('El archivo supera 10 MB.');
  if (!supabase) return await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
  const ext = (file.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'pdf';
  const path = `${projectId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await supabase.storage.from('capex-docs').upload(path, file, { contentType: file.type || 'application/octet-stream' });
  if (error) throw errMsg(error, 'capex-docs');
  return path;
}
/** Enlace temporal (10 min) para abrir el archivo de un documento CAPEX. */
export async function enlaceDocCapex(archivo: string): Promise<string> {
  if (!supabase || /^(data:|https?:)/.test(archivo)) return archivo;
  const { data, error } = await supabase.storage.from('capex-docs').createSignedUrl(archivo, 600);
  if (error || !data) throw new Error('No se pudo abrir el archivo.');
  return data.signedUrl;
}
/** Borra el archivo de un documento (si falla, el documento igual se elimina). */
export async function borrarArchivoDoc(archivo: string | null) {
  if (supabase && archivo && !/^(data:|https?:)/.test(archivo)) await supabase.storage.from('capex-docs').remove([archivo]).catch(() => undefined);
}

/** Campos de un recurso que se pueden editar a mano (estado, cantidad consumida y movimiento cambian solo con retirar/devolver). */
export async function guardarRecurso(r: CapexResource): Promise<void> {
  const { descripcion, categoria, unidad, cantidad_planificada, costo_unitario_est, costo_unitario_real, proveedor, nota } = r;
  await update('capex_resources', r.id, { descripcion, categoria, unidad, cantidad_planificada, costo_unitario_est, costo_unitario_real, proveedor, nota });
}

/** Marca un activo nuevo como etiquetado (quita la alerta Tag/QR pendiente). Solo gestores (la BD lo exige). */
export async function marcarEtiquetado(assetId: string): Promise<void> {
  await update('assets', assetId, { qr_pendiente: false });
}

const esRutaStorage = (u: string) => !/^(data:|blob:|https?:)/.test(u);

/**
 * Fotos CAPEX en bucket privado: devuelve las mismas fotos con `url` reemplazada por un enlace firmado (1 h).
 * En modo demo o con data URL se devuelven tal cual.
 */
export function useFotosCapex(fotos: CapexPhoto[]): CapexPhoto[] {
  const [firmas, setFirmas] = useState<Record<string, string>>({});
  const rutas = fotos.map((f) => f.url).filter(esRutaStorage).sort().join('|');
  useEffect(() => {
    if (!supabase || !rutas) return;
    let vivo = true;
    const lista = rutas.split('|');
    void supabase.storage.from('capex-photos').createSignedUrls(lista, 3600).then(({ data }) => {
      if (!vivo || !data) return;
      const m: Record<string, string> = {};
      data.forEach((d, i) => { if (d.signedUrl) m[d.path ?? lista[i]] = d.signedUrl; });
      setFirmas(m);
    });
    return () => { vivo = false; };
  }, [rutas]);
  return fotos.map((f) => (esRutaStorage(f.url) && supabase ? { ...f, url: firmas[f.url] ?? '' } : f));
}

/** Borra el archivo de una foto CAPEX (mejor esfuerzo). */
export async function borrarFotoCapex(url: string) {
  if (supabase && esRutaStorage(url)) await supabase.storage.from('capex-photos').remove([url]).catch(() => undefined);
}
