import type { InvLugar, InvTipo, InventoryItem } from './types';

/** Tipos del Excel de levantamiento (hoja «Listas»), con el prefijo de su código PPP-CCC-NNNN. */
export const INV_TIPOS: InvTipo[] = ['Herramienta', 'Suministro/Repuesto', 'Insumo/Consumible', 'Instrumento de medición', 'EPP', 'Equipo/Máquina de taller'];
export const TIPO_PREFIJO: Record<InvTipo, string> = {
  Herramienta: 'HER', 'Suministro/Repuesto': 'REP', 'Insumo/Consumible': 'INS', 'Instrumento de medición': 'MED', EPP: 'EPP', 'Equipo/Máquina de taller': 'EQP',
};
/** Niveles (Estante/Ubicación) sugeridos en la plantilla; se aceptan otros valores. */
export const NIVELES = ['Estante 1', 'Estante 2', 'Estante 3', 'Estante 4', 'Estante 5', 'Cajón 1', 'Cajón 2', 'Cajón 3', 'Cajón 4', 'Banco 1', 'Banco 2', 'Panel de herramientas', 'Piso / área abierta', 'Muro', 'Gabinete', 'Carro de herramientas'];
export const LUGARES: Exclude<InvLugar, ''>[] = ['Taller', 'Bodega'];

/** Repuestos e insumos se gastan con el uso: al usarlos en una falla se descuentan del stock. El resto (herramientas, EPP, instrumentos, equipos) solo se menciona. */
export const esConsumible = (tipo: InvTipo) => tipo === 'Suministro/Repuesto' || tipo === 'Insumo/Consumible';

/** Texto sin tildes, en minúsculas y con espacios simples (para comparar encabezados y valores). */
export const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_]+/g, ' ').trim();

/**
 * Separa la «Zona» del Excel en Lugar + Rack.
 * - La primera palabra, si es Taller o Bodega, es el Lugar; el resto es el Rack.
 * - Si el resto empieza con «Rack », se quita esa palabra: «Taller Rack A» → Taller · A.
 * - En Bodega el resto se conserva completo: «Bodega Zona B Rack 3» → Bodega · Zona B Rack 3; «Bodega Zona A "Bancos de Prueba"» → Bodega · Zona A "Bancos de Prueba".
 * - Una zona que no empieza con Taller/Bodega queda sin Lugar y con el texto completo como Rack (se avisa en la vista previa).
 */
export function parseZona(zona: unknown): { lugar: InvLugar; rack: string; reconocida: boolean } {
  const z = String(zona ?? '').replace(/\s+/g, ' ').trim();
  if (!z) return { lugar: '', rack: '', reconocida: true };
  const m = /^(taller|bodega)\b\s*(.*)$/i.exec(z);
  if (!m) return { lugar: '', rack: z, reconocida: false };
  const lugar = (m[1].toLowerCase() === 'taller' ? 'Taller' : 'Bodega') as InvLugar;
  return { lugar, rack: m[2].replace(/^rack\s+/i, '').trim(), reconocida: true };
}
/** Texto de ubicación para mostrar: «Bodega · Zona B Rack 3 · Estante 2». */
export const ubicacion = (i: Pick<InventoryItem, 'lugar' | 'rack' | 'nivel'>) =>
  [i.lugar, i.rack && (i.lugar === 'Taller' ? `Rack ${i.rack}` : i.rack), i.nivel].filter(Boolean).join(' · ') || 'Sin ubicación';

export type Semaforo = 'rojo' | 'amarillo' | 'verde' | 'gris';
export const SEMAFORO: Record<Semaforo, [string, string]> = {
  rojo: ['Cantidad insuficiente', 'bad'], amarillo: ['Atención', 'warn'], verde: ['Cantidad suficiente', 'ok'], gris: ['Sin definir', ''],
};
/** Semáforo de stock: ≤ umbral rojo → Rojo; ≤ umbral amarillo → Amarillo; sobre él → Verde; sin umbrales → Gris («Sin definir»). */
export function semaforo(stock: number, rojo: number | null | undefined, amarillo: number | null | undefined): Semaforo {
  const r = rojo ?? null; const a = amarillo ?? null;
  if (r == null && a == null) return 'gris';
  if (r != null && stock <= r) return 'rojo';
  if (a != null && stock <= a) return 'amarillo';
  return 'verde';
}
/** Valida los umbrales de un ítem; devuelve el error o null. */
export function validarUmbrales(rojo: number | null, amarillo: number | null): string | null {
  if ((rojo != null && rojo < 0) || (amarillo != null && amarillo < 0)) return 'Los umbrales no pueden ser negativos.';
  if (rojo != null && amarillo != null && amarillo < rojo) return 'El umbral Amarillo debe ser mayor o igual al Rojo.';
  return null;
}

/** Número desde una celda: acepta 12500, "12.500", "$ 12.500", "1,5". Vacío o inválido → null. */
export function parseNum(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/[$\s]/g, '').trim();
  if (!s) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const parseBool = (v: unknown) => ['si', 's', 'yes', 'true', '1', 'x'].includes(norm(v));
/** Fecha AAAA-MM-DD desde Date, serial de Excel o texto (dd-mm-aaaa, dd/mm/aaaa, aaaa-mm-dd). */
export function parseFecha(v: unknown): string | null {
  if (v == null || v === '') return null;
  const iso = (d: Date) => (Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  if (v instanceof Date) return iso(v);
  if (typeof v === 'number') return iso(new Date(Math.round((v - 25569) * 86400000) + new Date().getTimezoneOffset() * 60000));
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return iso(new Date(+m[1], +m[2] - 1, +m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
  if (m) return iso(new Date(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]));
  return null;
}
/** Tipo del Excel normalizado; si no se reconoce, se deduce del prefijo del código (HER, REP, INS, MED, EPP, EQP). */
export function parseTipo(tipo: unknown, codigo: string): InvTipo | null {
  const t = INV_TIPOS.find((x) => norm(x) === norm(tipo));
  if (t) return t;
  const p = codigo.slice(0, 3).toUpperCase();
  return INV_TIPOS.find((x) => TIPO_PREFIJO[x] === p) ?? null;
}

/** Campos de un ítem que trae el Excel (sin id ni stock). */
export type ItemData = Omit<InventoryItem, 'id' | 'stock' | 'creado' | 'actualizado'>;
export interface FilaExcel {
  fila: number; // número de fila en Excel
  codigo: string; provisional: boolean; // provisional = sin Código definitivo (se usa el sugerido)
  sugerido: string; data: ItemData | null; cantidad: number | null;
  avisos: string[]; error: string | null;
}

const COLS: Record<string, string> = {
  sugerido: 'codigo sugerido', definitivo: 'codigo definitivo', tipo: 'tipo', catGeneral: 'categoria general', catParticular: 'categoria particular',
  descripcion: 'descripcion', marca: 'marca', modelo: 'modelo', serie: 'n serie n parte', cantidad: 'cantidad contada', unidad: 'unidad',
  zona: 'zona', estante: 'estante ubicacion', area: 'area asignada', tag: 'tag activo relacionado', estado: 'estado',
  calib: 'requiere calibracion', fechaCalib: 'fecha ultima calibracion', foto: 'foto nombre archivo', observaciones: 'observaciones',
  stockMin: 'stock minimo', reposicion: 'punto de reposicion', proveedor: 'proveedor habitual', valor: 'valor unitario clp', ejemplo: '_es_ejemplo',
};

/**
 * Lee las filas de la hoja «Levantamiento» (matriz de celdas). Busca la fila de encabezados (la que contiene «Código definitivo»)
 * y mapea las columnas por nombre, así sigue funcionando si se agregan columnas. Ignora filas vacías y las de ejemplo.
 */
export function leerLevantamiento(aoa: unknown[][]): { filas: FilaExcel[]; error: string | null } {
  const h = aoa.slice(0, 20).findIndex((r) => (r ?? []).some((c) => norm(c) === 'codigo definitivo'));
  if (h < 0) return { filas: [], error: 'No se encontró la fila de encabezados (con la columna «Código definitivo»). ¿Es la plantilla de levantamiento?' };
  const head = (aoa[h] ?? []).map(norm);
  const idx = Object.fromEntries(Object.entries(COLS).map(([k, name]) => [k, head.indexOf(name)])) as Record<keyof typeof COLS, number>;
  const filas: FilaExcel[] = [];
  aoa.slice(h + 1).forEach((r, i) => {
    const cell = (k: keyof typeof COLS) => (idx[k] >= 0 ? (r ?? [])[idx[k]] : undefined);
    const txt = (k: keyof typeof COLS) => String(cell(k) ?? '').replace(/\s+/g, ' ').trim();
    if (parseNum(cell('ejemplo')) === 1) return;
    const definitivo = txt('definitivo').toUpperCase(); const sugerido = txt('sugerido').toUpperCase();
    // Fila vacía (la plantilla trae fórmulas hasta abajo): sin tipo, descripción ni código definitivo.
    if (!definitivo && !txt('tipo') && !txt('descripcion') && !txt('marca') && !txt('modelo')) return;
    const fila = h + i + 2; const avisos: string[] = [];
    const codigo = definitivo || sugerido; const provisional = !definitivo;
    const base = { fila, codigo, provisional, sugerido, cantidad: null, avisos };
    if (!codigo) return filas.push({ ...base, data: null, error: 'Sin código definitivo ni sugerido' });
    if (provisional) avisos.push('Sin código definitivo (se usaría el sugerido)');
    const tipo = parseTipo(cell('tipo'), codigo);
    if (!tipo) return filas.push({ ...base, data: null, error: `Tipo no reconocido: «${txt('tipo') || 'vacío'}»` });
    const z = parseZona(cell('zona'));
    if (!z.reconocida) avisos.push(`Zona «${txt('zona')}» no empieza con Taller o Bodega: queda sin Lugar`);
    if (!txt('zona')) avisos.push('Sin zona');
    const cantidad = parseNum(cell('cantidad'));
    if (cantidad == null) avisos.push('Sin cantidad contada (no cambia el stock)');
    const rojo = parseNum(cell('stockMin')); let amarillo = parseNum(cell('reposicion'));
    if (rojo != null && amarillo != null && amarillo < rojo) { avisos.push('Punto de reposición menor que el stock mínimo: se ignora'); amarillo = null; }
    const descripcion = txt('descripcion') || [txt('catParticular'), txt('marca'), txt('modelo')].filter(Boolean).join(' ');
    filas.push({
      ...base, cantidad, error: null,
      data: {
        codigo, codigo_provisional: provisional, tipo, categoria_general: txt('catGeneral'), categoria_particular: txt('catParticular'),
        descripcion, marca: txt('marca'), modelo: txt('modelo'), serie_parte: txt('serie'), unidad: txt('unidad') || 'un',
        lugar: z.lugar, rack: z.rack, nivel: txt('estante'), area: txt('area'), asset_tag: txt('tag'), estado: txt('estado'),
        requiere_calibracion: parseBool(cell('calib')), fecha_calibracion: parseFecha(cell('fechaCalib')), foto: txt('foto'),
        proveedor: txt('proveedor'), valor_unitario: parseNum(cell('valor')), observaciones: txt('observaciones'),
        umbral_rojo: rojo != null && rojo >= 0 ? rojo : null, umbral_amarillo: amarillo != null && amarillo >= 0 ? amarillo : null,
      },
    });
  });
  return { filas, error: filas.length ? null : 'El archivo no trae filas con datos.' };
}

export type Accion = 'crear' | 'actualizar' | 'error';
export interface FilaPlan extends FilaExcel {
  accion: Accion; id: string; stockActual: number; delta: number; // delta = cambio de stock que registrará el movimiento de importación
  /** Ítem final (ya combinado con el existente: celdas vacías del Excel no borran datos de la App). */
  item: (ItemData & { id: string }) | null;
}

/**
 * Plan de importación (clave = código). Código existente → actualizar; nuevo → crear.
 * Una fila con código definitivo que aún no existe, pero cuyo código sugerido coincide con un ítem provisional, actualiza ese ítem (y le asigna el código definitivo).
 * En una actualización, las celdas vacías no borran lo que ya tiene el ítem. Códigos repetidos en el archivo: vale la primera fila.
 */
export function planificarImportacion(filas: FilaExcel[], existentes: InventoryItem[], newId: () => string): FilaPlan[] {
  const byCode = new Map(existentes.map((x) => [x.codigo.trim().toUpperCase(), x]));
  const vistos = new Set<string>();
  return filas.map((f): FilaPlan => {
    const err = (error: string): FilaPlan => ({ ...f, error, accion: 'error', id: '', stockActual: 0, delta: 0, item: null });
    if (f.error || !f.data) return err(f.error ?? 'Fila inválida');
    if (vistos.has(f.codigo)) return err(`Código ${f.codigo} repetido en el archivo (se usa la primera fila)`);
    vistos.add(f.codigo);
    let ex = byCode.get(f.codigo);
    if (!ex && !f.provisional && f.sugerido && f.sugerido !== f.codigo) {
      const prov = byCode.get(f.sugerido);
      if (prov?.codigo_provisional) ex = prov;
    }
    if (!ex) { const id = newId(); return { ...f, accion: 'crear', id, stockActual: 0, delta: f.cantidad ?? 0, item: { ...f.data, id } }; }
    const merged = { ...f.data } as ItemData;
    (Object.keys(merged) as (keyof ItemData)[]).forEach((k) => {
      const v = merged[k];
      if (v === '' || v == null) (merged as Record<string, unknown>)[k] = ex![k as keyof InventoryItem];
    });
    merged.codigo = f.codigo; merged.codigo_provisional = f.provisional;
    return { ...f, accion: 'actualizar', id: ex.id, stockActual: ex.stock, delta: f.cantidad == null ? 0 : f.cantidad - ex.stock, item: { ...merged, id: ex.id } };
  });
}
