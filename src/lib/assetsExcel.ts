import type { Area, Asset, AssetStatus } from './types';
import { areaOptions, childrenOf, esAreaMadre } from './areas';
import { assetQrUrl } from './qr';

/**
 * Listado de activos en Excel: exportación con el formato acordado
 * (Área / TAG / Tipo / Marca / Modelo / N° Serial / Año Fabricación / Estado / Diagnóstico / Criticidad / Enlace QR (abre la app) / QR)
 * e importación con vista previa. La importación nunca borra activos.
 */

export const PROD_ORIGIN = 'https://gmm-v2.vercel.app';
export const ENCABEZADOS_ACTIVOS = ['Área', 'TAG', 'Tipo', 'Marca', 'Modelo', 'N° Serial', 'Año Fabricación', 'Estado', 'Diagnóstico', 'Criticidad', 'Enlace QR\n(abre la app)', 'QR'];
export const ANCHOS_ACTIVOS = [15, 18, 17, 15, 24, 20, 13, 17, 34, 11, 34, 16];
export const HOJA_ACTIVOS = 'Activos';

export const ESTADO_TEXTO: Record<AssetStatus, string> = {
  operativo: 'Operativo', fuera_servicio: 'Fuera de servicio', en_mantencion: 'En mantención', standby: 'Standby', desincorporado: 'Desincorporado',
};

/** Fija el dominio productivo en los enlaces QR exportados para no filtrar URLs de preview o localhost. */
export const resolveQrOrigin = (origin?: string): string => (origin && origin === PROD_ORIGIN ? origin : PROD_ORIGIN);

/** Texto sin tildes, espacios repetidos ni mayúsculas, para comparar. */
export const norm = (v: unknown): string => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Celda a texto: los números enteros (series, años) quedan sin decimales. */
export function texto(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

const col = (i: number) => String.fromCharCode(65 + i);

/** Fórmula universal OOXML de la columna QR: Excel la muestra como IMAGEN (ES) o IMAGE (EN). */
export const formulaQr = (fila: number) => '_xlfn.IMAGE("https://quickchart.io/qr?text="&ENCODEURL(' + col(10) + fila + '))';

type Celda = string | number | null | { f: string };

/** Filas de la hoja Activos (encabezado incluido), ordenadas por árbol de áreas (subáreas de Cristales juntas) y TAG. */
export function filasActivos(assets: Asset[], areas: Area[], origin: string = PROD_ORIGIN): Celda[][] {
  const areaName = (id: string | null) => areas.find((a) => a.id === id)?.nombre ?? '';
  const areaOrder = new Map(areaOptions(areas).map((o, idx) => [o.area.id, idx]));
  const rank = (id: string | null) => (id && areaOrder.has(id) ? areaOrder.get(id)! : Number.MAX_SAFE_INTEGER);
  const orden = [...assets].sort((a, b) =>
    (rank(a.area_id) - rank(b.area_id))
    || (areaName(a.area_id) || 'zzz').localeCompare(areaName(b.area_id) || 'zzz', 'es')
    || (a.tag || '').localeCompare(b.tag || '', 'es', { numeric: true })
    || (a.tipo || '').localeCompare(b.tipo || '', 'es')
    || a.id.localeCompare(b.id),
  );
  const filas: Celda[][] = [ENCABEZADOS_ACTIVOS];
  orden.forEach((a, i) => {
    filas.push([
      areaName(a.area_id), a.tag ?? '', a.tipo ?? '', a.marca ?? '', a.modelo ?? '', a.serie ?? '', a.anio_fab ?? null,
      ESTADO_TEXTO[a.estado] ?? a.estado, a.diagnostico ?? '', a.criticidad ?? '', assetQrUrl(a.id, origin), { f: formulaQr(i + 2) },
    ]);
  });
  return filas;
}

export function filasInstrucciones(total: number): string[][] {
  return [
    ['LISTADO DE ACTIVOS  ·  GLASSTECH S.A.'],
    ['Exportado desde la app GMM v2'],
    [],
    ['Contenido', 'La hoja «Activos» tiene los ' + total + ' activos de la app, ordenados por árbol de áreas (subáreas de Cristales juntas) y TAG. Todas las columnas tienen filtro, incluida Área.'],
    ['Columnas', 'Área / TAG / Tipo / Marca / Modelo / N° Serial / Año Fabricación / Estado / Diagnóstico / Criticidad / Enlace QR (abre la app) / QR.'],
    ['QR', 'La columna QR usa =_xlfn.IMAGE("https://quickchart.io/qr?text=" & ENCODEURL(celda del Enlace QR)), fórmula universal que Excel muestra como IMAGEN en español o IMAGE en inglés. El enlace apunta a ' + PROD_ORIGIN + ' y abre el reporte de falla con ese equipo ya elegido. Necesita Excel 365 o Excel 2021 o posterior con conexión a internet.'],
    ['Permisos', 'Crear, editar e importar activos está habilitado para Administrador, Gerencia Operaciones, Jefe de Mantención y Planificador de Mantención. Exportar el listado también está disponible para Mantenimiento.'],
    ['Importar', 'Al importar, la app muestra una vista previa (nuevos, modificados, sin cambios y errores) antes de confirmar. La importación nunca borra activos: los que no aparecen en el Excel quedan como están. Las celdas vacías no borran datos existentes.'],
    ['Identificación', 'Si el Enlace QR trae ?activo=<id> de un activo existente, se usa ese activo. Si no, se busca por TAG; si el TAG está repetido, se desempata por Tipo y/o N° Serial. Si sigue ambiguo, la fila queda con error.'],
    ['Activos nuevos', 'Un activo nuevo agregado en el Excel todavía no tiene identificador interno, así que su Enlace QR queda vacío. Pasos: 1) agregue la fila con sus datos indicando una subárea concreta (no el área madre Cristales); 2) impórtela en la app; 3) vuelva a exportar el listado: la app ya le asignó el identificador y el enlace y el QR aparecen solos.'],
    ['Valores', 'Estado: Operativo, En mantención, Fuera de servicio, Standby o Desincorporado. Criticidad: A1…A3, B1…B3 o C1…C3. El área debe existir en la app y no ser un área madre con subáreas.'],
  ];
}

/** Genera el libro .xlsx del listado de activos, con la fórmula _xlfn.IMAGE en la columna QR. */
export async function libroActivos(assets: Asset[], areas: Area[], origin: string = PROD_ORIGIN): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const filas = filasActivos(assets, areas, origin);
  const ws = XLSX.utils.aoa_to_sheet(filas);
  ws['!cols'] = ANCHOS_ACTIVOS.map((wch) => ({ wch }));
  ws['!autofilter'] = { ref: 'A1:L' + Math.max(filas.length, 1) };
  ws['!rows'] = filas.map((_, i) => (i === 0 ? { hpt: 32 } : { hpt: 60 }));
  const wi = XLSX.utils.aoa_to_sheet(filasInstrucciones(assets.length));
  wi['!cols'] = [{ wch: 20 }, { wch: 110 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wi, 'Instrucciones');
  XLSX.utils.book_append_sheet(wb, ws, HOJA_ACTIVOS);
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return corregirFormulas(new Uint8Array(buf));
}

/**
 * SheetJS escribe las fórmulas _xlfn.IMAGE como celda de error (t="e") y agrega metadatos de matriz dinámica.
 * Se quita el tipo de error para que Excel calcule la fórmula al abrir.
 */
export async function corregirFormulas(bytes: Uint8Array): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const cfb = XLSX.CFB.read(bytes, { type: 'buffer' });
  const dec = new TextDecoder(); const enc = new TextEncoder();
  cfb.FullPaths.forEach((p: string, i: number) => {
    if (!/xl\/worksheets\/sheet\d+\.xml$/.test(p)) return;
    const e = cfb.FileIndex[i];
    const s = dec.decode(e.content as Uint8Array)
      .replace(/ t="e"( cm="\d+")?><f>_xlfn\.IMAGE/g, '><f>_xlfn.IMAGE')
      .replace(/(<f>_xlfn\.IMAGE[^<]*<\/f>)<v>[^<]*<\/v>/g, '$1');
    const c = enc.encode(s);
    e.content = c; e.size = c.length;
  });
  return new Uint8Array(XLSX.CFB.write(cfb, { type: 'buffer', fileType: 'zip' }) as Uint8Array);
}

export async function descargarActivosExcel(assets: Asset[], areas: Area[], origin?: string, hoy = new Date().toISOString().slice(0, 10)): Promise<void> {
  const bytes = await libroActivos(assets, areas, resolveQrOrigin(origin));
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'Listado_Activos_GMM_' + hoy + '.xlsx';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ───────────────────────── Importación ─────────────────────────

export type CampoExcel = 'area' | 'tag' | 'tipo' | 'marca' | 'modelo' | 'serie' | 'anio_fab' | 'estado' | 'diagnostico' | 'criticidad' | 'enlace';
const ALIAS: Record<CampoExcel, string[]> = {
  area: ['area'], tag: ['tag'], tipo: ['tipo'], marca: ['marca'], modelo: ['modelo'], serie: ['n serial', 'n° serial', 'no serial', 'serial', 'n serie', 'n° serie', 'serie', 'nº serial'],
  anio_fab: ['ano fabricacion', 'ano de fabricacion', 'ano'], estado: ['estado'], diagnostico: ['diagnostico'], criticidad: ['criticidad'],
  enlace: ['enlace qr (abre la app)', 'enlace qr', 'enlace'],
};

export interface FilaExcel { fila: number; v: Record<CampoExcel, string> }

/** Lee la hoja (matriz de celdas) y ubica las columnas por su encabezado. */
export function leerHojaActivos(aoa: unknown[][]): { filas: FilaExcel[]; error?: string } {
  const hi = aoa.findIndex((r) => r.some((c) => norm(c) === 'tag') && r.some((c) => norm(c) === 'area'));
  if (hi < 0) return { filas: [], error: 'No se encontró el encabezado con las columnas Área y TAG. Usa el listado exportado desde la app.' };
  const head = aoa[hi].map(norm);
  const idx = {} as Record<CampoExcel, number>;
  (Object.keys(ALIAS) as CampoExcel[]).forEach((k) => { idx[k] = head.findIndex((h) => ALIAS[k].includes(h)); });
  const faltan = (['tag', 'tipo'] as CampoExcel[]).filter((k) => idx[k] < 0);
  if (faltan.length) return { filas: [], error: 'Faltan columnas obligatorias: ' + faltan.map((k) => k.toUpperCase()).join(', ') + '.' };
  const filas: FilaExcel[] = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i] ?? [];
    const v = {} as Record<CampoExcel, string>;
    (Object.keys(ALIAS) as CampoExcel[]).forEach((k) => { v[k] = idx[k] < 0 ? '' : texto(r[idx[k]]); });
    if (Object.values(v).every((x) => !x)) continue; // fila vacía
    filas.push({ fila: i + 1, v });
  }
  return { filas };
}

export function leerEstado(s: string): AssetStatus | null {
  const n = norm(s).replace(/_/g, ' ');
  const m: Record<string, AssetStatus> = {
    operativo: 'operativo', 'fuera de servicio': 'fuera_servicio', 'en mantencion': 'en_mantencion', 'en mantenimiento': 'en_mantencion', standby: 'standby',
    'stand by': 'standby', desincorporado: 'desincorporado',
  };
  return m[n] ?? null;
}

export type AccionImport = 'nuevo' | 'modificado' | 'sin_cambios' | 'error';
export interface Cambio { campo: string; antes: string; despues: string }
export interface FilaImport {
  fila: number; accion: AccionImport; tag: string; tipo: string; area: string;
  asset?: Asset; id?: string; row?: Asset; patch?: Partial<Asset>; cambios: Cambio[]; avisos: string[]; error?: string; via?: 'enlace' | 'tag';
}

const CAMPOS_TEXTO: [CampoExcel & ('tag' | 'tipo' | 'marca' | 'modelo' | 'serie' | 'diagnostico'), string][] = [
  ['tag', 'TAG'], ['tipo', 'Tipo'], ['marca', 'Marca'], ['modelo', 'Modelo'], ['serie', 'N° Serial'], ['diagnostico', 'Diagnóstico'],
];

function idDesdeEnlace(s: string): string | null {
  const m = /[?&]activo=([^&#\s]+)/.exec(s);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

/**
 * Planifica la importación sin escribir nada.
 * Identificación: 1) Enlace QR con ?activo=<id> existente; 2) TAG; 3) TAG repetido: desempate por Tipo y/o N° Serial; 4) si sigue ambiguo, error.
 * Rechaza áreas padre con subáreas (p. ej. Cristales). Celdas vacías no cambian datos existentes. Nunca se borran activos.
 */
export function planificarActivos(filas: FilaExcel[], assets: Asset[], areas: Area[], nuevoId: () => string): FilaImport[] {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const usados = new Map<string, number>();
  const out: FilaImport[] = [];
  for (const f of filas) {
    const v = f.v;
    const base: FilaImport = { fila: f.fila, accion: 'error', tag: v.tag, tipo: v.tipo, area: v.area, cambios: [], avisos: [] };
    const err = (error: string) => out.push({ ...base, error });

    // Validaciones
    let area_id: string | null | undefined; // undefined = celda vacía
    if (v.area) {
      const ar = areas.find((a) => norm(a.nombre) === norm(v.area));
      if (!ar) { err('El área «' + v.area + '» no existe en la app.'); continue; }
      if (esAreaMadre(ar.id, areas)) {
        const subs = childrenOf(ar.id, areas).map((c) => c.nombre).join(', ');
        err('«' + ar.nombre + '» es un área que agrupa subáreas; indica la subárea (' + subs + ').');
        continue;
      }
      area_id = ar.id;
    }
    let estado: AssetStatus | undefined;
    if (v.estado) {
      const e = leerEstado(v.estado);
      if (!e) { err('Estado «' + v.estado + '» no válido (Operativo, En mantención, Fuera de servicio, Standby o Desincorporado).'); continue; }
      estado = e;
    }
    let criticidad: string | undefined;
    if (v.criticidad) {
      const c = v.criticidad.trim().toUpperCase();
      if (!/^[ABC][123]$/.test(c)) { err('Criticidad «' + v.criticidad + '» no válida (A1…A3, B1…B3 o C1…C3).'); continue; }
      criticidad = c;
    }
    let anio: number | undefined;
    if (v.anio_fab) {
      const n = Number(v.anio_fab);
      if (!Number.isInteger(n) || n < 1900 || n > 2100) { err('Año de fabricación «' + v.anio_fab + '» no válido.'); continue; }
      anio = n;
    }

    // Identificación
    let actual: Asset | undefined; let via: 'enlace' | 'tag' | undefined;
    const idEnlace = v.enlace ? idDesdeEnlace(v.enlace) : null;
    if (idEnlace) {
      actual = byId.get(idEnlace);
      if (!actual) { err('El Enlace QR apunta a un activo que no existe (' + idEnlace + '). Si es un activo nuevo, deja el Enlace QR vacío.'); continue; }
      via = 'enlace';
    } else {
      if (v.enlace) base.avisos.push('El Enlace QR no tiene ?activo=<id>; se identificó por TAG.');
      if (!v.tag) { err('Falta el TAG (y el Enlace QR) para identificar el activo.'); continue; }
      let c = assets.filter((a) => norm(a.tag) === norm(v.tag));
      if (c.length > 1 && v.tipo) { const t = c.filter((a) => norm(a.tipo) === norm(v.tipo)); if (t.length) c = t; else { err('El TAG «' + v.tag + '» está repetido y ningún activo con ese TAG tiene el Tipo «' + v.tipo + '».'); continue; } }
      if (c.length > 1 && v.serie) { const t = c.filter((a) => norm(a.serie) === norm(v.serie)); if (t.length) c = t; else { err('El TAG «' + v.tag + '» está repetido y ningún activo con ese TAG tiene el N° Serial «' + v.serie + '».'); continue; } }
      if (c.length > 1) { err('El TAG «' + v.tag + '» está repetido en ' + c.length + ' activos y no se puede distinguir por Tipo ni N° Serial. Usa el Enlace QR del listado exportado.'); continue; }
      actual = c[0]; via = actual ? 'tag' : undefined;
    }

    if (actual) {
      const prev = usados.get(actual.id);
      if (prev) { err('Este activo ya aparece en la fila ' + prev + '.'); continue; }
      usados.set(actual.id, f.fila);
      const patch: Partial<Asset> = {}; const cambios: Cambio[] = [];
      const areaNombre = (id: string | null | undefined) => areas.find((a) => a.id === id)?.nombre ?? '';
      for (const [k, label] of CAMPOS_TEXTO) {
        const val = v[k];
        if (val && val !== (actual[k] ?? '')) { patch[k] = val; cambios.push({ campo: label, antes: actual[k] ?? '', despues: val }); }
      }
      if (area_id !== undefined && area_id !== actual.area_id) { patch.area_id = area_id; cambios.push({ campo: 'Área', antes: areaNombre(actual.area_id), despues: areaNombre(area_id) }); }
      if (anio !== undefined && anio !== actual.anio_fab) { patch.anio_fab = anio; cambios.push({ campo: 'Año Fabricación', antes: actual.anio_fab == null ? '' : String(actual.anio_fab), despues: String(anio) }); }
      if (estado && estado !== actual.estado) { patch.estado = estado; cambios.push({ campo: 'Estado', antes: ESTADO_TEXTO[actual.estado], despues: ESTADO_TEXTO[estado] }); }
      if (criticidad && criticidad !== actual.criticidad) { patch.criticidad = criticidad; cambios.push({ campo: 'Criticidad', antes: actual.criticidad ?? '', despues: criticidad }); }
      if (via === 'enlace' && v.tag && norm(v.tag) !== norm(actual.tag)) base.avisos.push('El TAG cambia de «' + actual.tag + '» a «' + v.tag + '».');
      out.push({ ...base, accion: cambios.length ? 'modificado' : 'sin_cambios', asset: actual, id: actual.id, patch, cambios, via });
      continue;
    }

    // Nuevo
    if (!v.tag && !v.tipo) { err('Un activo nuevo necesita al menos TAG o Tipo.'); continue; }
    if (!v.tipo) base.avisos.push('Sin Tipo.');
    const id = nuevoId();
    const row: Asset = {
      id, parent_id: null, area_id: area_id ?? null, tag: v.tag, tipo: v.tipo, marca: v.marca, modelo: v.modelo, serie: v.serie,
      anio_fab: anio ?? null, estado: estado ?? 'operativo', criticidad: criticidad ?? '', diagnostico: v.diagnostico, es_componente: false,
    };
    out.push({ ...base, accion: 'nuevo', id, row });
  }
  return out;
}
