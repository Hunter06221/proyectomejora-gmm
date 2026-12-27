import { FRECUENCIA_DIAS, FRECUENCIA_LABEL, FRECUENCIAS, inferirFrecuencia, normalizarFrecuencia } from './preventive';
import { rolLabel } from './roles';
import type { Area, Asset, Plan, PlanFrequency, Profile } from './types';

export const HOJA_PLANES = 'Planes';

export interface FilaPlanExcel {
  fila: number;
  codigo: string;
  tag: string;
  nombre: string;
  tareasRaw: string;
  frecuenciaRaw: string;
  proximaFechaRaw: unknown;
  responsableRaw: string;
  observaciones: string;
}

export interface FilaPlanImport {
  fila: number;
  accion: 'nuevo' | 'actualizado' | 'sin_cambios' | 'error';
  codigo: string;
  tag: string;
  nombre: string;
  frecuenciaLabel: string;
  proximaFecha: string | null;
  responsableNombre: string;
  error?: string;
  cambios?: string[];
  id?: string;
  row?: Plan;
  patch?: Partial<Plan>;
}

const normHeader = (v: unknown) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[*()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const str = (v: unknown) => String(v ?? '').trim();

/** Parsea fechas desde Excel (Date, número serial de Excel, dd-mm-aaaa, dd/mm/aaaa o aaaa-mm-dd). */
export function parsearFechaExcel(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getUTCFullYear();
    const m = String(raw.getUTCMonth() + 1).padStart(2, '0');
    const d = String(raw.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Serial Excel (base 1899-12-30)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(raw) * 86_400_000;
    const dt = new Date(utcMs);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  }
  const s = String(raw).trim();
  if (!s) return null;
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (m) {
    const [, y, mo, d] = m;
    return validarFecha(+y, +mo, +d);
  }
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (m) {
    const [, d, mo, y] = m;
    return validarFecha(+y, +mo, +d);
  }
  return null;
}

function validarFecha(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Separa tareas escritas una por línea o separadas por «;». */
export function parsearTareas(raw: string): string[] {
  return raw
    .split(/[\r\n;]+/)
    .map((t) => t.replace(/^[•\-☐☑*]\s*/, '').trim())
    .filter(Boolean);
}

/** Lee la hoja Planes (busca la fila de encabezados en las primeras 10 filas). */
export function leerHojaPlanes(aoa: unknown[][]): { filas: FilaPlanExcel[]; error?: string } {
  let headerRow = -1;
  const idx = { codigo: -1, tag: -1, nombre: -1, tareas: -1, frecuencia: -1, proximaFecha: -1, responsable: -1, observaciones: -1 };

  for (let r = 0; r < Math.min(10, aoa.length); r++) {
    const row = aoa[r] ?? [];
    const mapped = row.map(normHeader);
    const iTag = mapped.findIndex((h) => h === 'tag' || h.startsWith('tag '));
    const iNom = mapped.findIndex((h) => h.startsWith('nombre del plan') || h === 'nombre' || h === 'plan');
    const iFreq = mapped.findIndex((h) => h.startsWith('frecuencia'));
    if (iTag >= 0 && iNom >= 0 && iFreq >= 0) {
      headerRow = r;
      idx.tag = iTag;
      idx.nombre = iNom;
      idx.frecuencia = iFreq;
      idx.codigo = mapped.findIndex((h) => h.startsWith('codigo plan') || h === 'codigo');
      idx.tareas = mapped.findIndex((h) => h.startsWith('tareas'));
      idx.proximaFecha = mapped.findIndex((h) => h.startsWith('proxima fecha'));
      idx.responsable = mapped.findIndex((h) => h.startsWith('responsable'));
      idx.observaciones = mapped.findIndex((h) => h.startsWith('observacion'));
      break;
    }
  }

  if (headerRow < 0) {
    return {
      filas: [],
      error: 'No se encontraron los encabezados esperados (TAG, Nombre del plan, Frecuencia) en la hoja «Planes». Usa la plantilla TAG de la app.',
    };
  }

  const filas: FilaPlanExcel[] = [];
  for (let r = headerRow + 1; r < aoa.length; r++) {
    const row = aoa[r] ?? [];
    const codigo = idx.codigo >= 0 ? str(row[idx.codigo]) : '';
    const tag = str(row[idx.tag]);
    const nombre = str(row[idx.nombre]);
    const tareasRaw = idx.tareas >= 0 ? str(row[idx.tareas]) : '';
    const frecuenciaRaw = str(row[idx.frecuencia]);
    const proximaFechaRaw = idx.proximaFecha >= 0 ? row[idx.proximaFecha] : '';
    const responsableRaw = idx.responsable >= 0 ? str(row[idx.responsable]) : '';
    const observaciones = idx.observaciones >= 0 ? str(row[idx.observaciones]) : '';

    // Saltar filas completamente vacías (aunque tengan número correlativo N° o fórmulas vacías)
    if (!codigo && !tag && !nombre && !tareasRaw && !frecuenciaRaw && !str(proximaFechaRaw) && !responsableRaw && !observaciones) {
      continue;
    }

    filas.push({
      fila: r + 1,
      codigo,
      tag,
      nombre,
      tareasRaw,
      frecuenciaRaw,
      proximaFechaRaw,
      responsableRaw,
      observaciones,
    });
  }

  return { filas };
}

function resolverResponsable(raw: string, profiles: Profile[]): { id: string | null; label: string; error?: string } {
  const s = raw.trim();
  if (!s) return { id: null, label: 'Sin asignar' };
  const lower = s.toLowerCase();

  // 1. Coincidencia exacta por "Nombre (Rol)"
  const porNombreYRol = profiles.find((p) => `${p.nombre} (${rolLabel(p.rol)})`.toLowerCase() === lower);
  if (porNombreYRol) return { id: porNombreYRol.id, label: `${porNombreYRol.nombre} (${rolLabel(porNombreYRol.rol)})` };

  // 2. Coincidencia por correo
  const porEmail = profiles.find((p) => p.email.toLowerCase() === lower);
  if (porEmail) return { id: porEmail.id, label: porEmail.nombre };

  // 3. Coincidencia por nombre simple (solo si es único)
  const porNombre = profiles.filter((p) => p.nombre.trim().toLowerCase() === lower);
  if (porNombre.length === 1) return { id: porNombre[0].id, label: porNombre[0].nombre };
  if (porNombre.length > 1) {
    const opciones = porNombre.map((p) => `"${p.nombre} (${rolLabel(p.rol)})"`).join(' o ');
    return { id: null, label: s, error: `Responsable «${s}» está repetido; especifica ${opciones}.` };
  }

  return { id: null, label: s, error: `No se encontró el responsable «${s}».` };
}

/** Valida cada fila y genera la vista previa de importación (nuevo / actualizado / sin_cambios / error). */
export function planificarPlanes(
  filas: FilaPlanExcel[],
  existingPlans: Plan[],
  assets: Asset[],
  profiles: Profile[],
  newId: () => string,
): FilaPlanImport[] {
  // Índice de activos por TAG normalizado (case-insensitive)
  const assetsByTag = new Map<string, Asset[]>();
  for (const a of assets) {
    const k = a.tag.trim().toLowerCase();
    if (!k) continue;
    const list = assetsByTag.get(k) ?? [];
    list.push(a);
    assetsByTag.set(k, list);
  }

  // Índice de planes existentes por código
  const plansByCodigo = new Map<string, Plan>();
  for (const p of existingPlans) {
    const c = (p.codigo ?? '').trim().toLowerCase();
    if (c) plansByCodigo.set(c, p);
  }

  const codigosVistos = new Set<string>();
  const out: FilaPlanImport[] = [];

  for (const f of filas) {
    const base = {
      fila: f.fila,
      codigo: f.codigo,
      tag: f.tag,
      nombre: f.nombre,
      frecuenciaLabel: f.frecuenciaRaw || '—',
      proximaFecha: null as string | null,
      responsableNombre: f.responsableRaw || 'Sin asignar',
    };

    if (/^ejemplo\b/i.test(f.nombre)) {
      out.push({ ...base, accion: 'error', error: 'Fila de ejemplo: bórrala del Excel antes de importar.' });
      continue;
    }

    if (!f.tag) {
      out.push({ ...base, accion: 'error', error: 'Falta el TAG del activo.' });
      continue;
    }

    const matches = assetsByTag.get(f.tag.toLowerCase()) ?? [];
    if (matches.length === 0) {
      out.push({ ...base, accion: 'error', error: `No existe ningún activo con TAG «${f.tag}».` });
      continue;
    }
    if (matches.length > 1) {
      out.push({
        ...base,
        accion: 'error',
        error: `El TAG «${f.tag}» está repetido en ${matches.length} activos (ambiguo). Corrige el TAG en Activos antes de importar.`,
      });
      continue;
    }
    const asset = matches[0];

    if (!f.nombre) {
      out.push({ ...base, accion: 'error', error: 'Falta el nombre del plan.' });
      continue;
    }

    const tareas = parsearTareas(f.tareasRaw);
    if (!tareas.length) {
      out.push({ ...base, accion: 'error', error: 'Debes indicar al menos una tarea.' });
      continue;
    }

    const freq = normalizarFrecuencia(f.frecuenciaRaw);
    if (!freq) {
      out.push({
        ...base,
        accion: 'error',
        error: `Frecuencia «${f.frecuenciaRaw}» no reconocida. Usa: Semanal, Mensual, Bimensual, Trimestral, Semestral, Anual o Imprevistos.`,
      });
      continue;
    }

    let proximaFecha: string | null = null;
    if (freq !== 'imprevistos') {
      proximaFecha = parsearFechaExcel(f.proximaFechaRaw);
      if (!proximaFecha) {
        out.push({
          ...base,
          frecuenciaLabel: FRECUENCIA_LABEL[freq],
          accion: 'error',
          error: 'Falta una próxima fecha válida (usa dd-mm-aaaa o aaaa-mm-dd).',
        });
        continue;
      }
    }

    const resp = resolverResponsable(f.responsableRaw, profiles);
    if (resp.error) {
      out.push({
        ...base,
        frecuenciaLabel: FRECUENCIA_LABEL[freq],
        proximaFecha,
        accion: 'error',
        error: resp.error,
      });
      continue;
    }

    const codNorm = f.codigo.trim().toLowerCase();
    if (codNorm) {
      if (codigosVistos.has(codNorm)) {
        out.push({
          ...base,
          frecuenciaLabel: FRECUENCIA_LABEL[freq],
          proximaFecha,
          responsableNombre: resp.label,
          accion: 'error',
          error: `Código de plan «${f.codigo}» repetido dentro del mismo archivo.`,
        });
        continue;
      }
      codigosVistos.add(codNorm);
    }

    const existing = codNorm ? plansByCodigo.get(codNorm) : undefined;
    const planObj: Plan = {
      id: existing ? existing.id : newId(),
      codigo: f.codigo.trim() || null,
      asset_id: asset.id,
      nombre: f.nombre.trim(),
      tareas,
      frecuencia: freq,
      frecuencia_dias: FRECUENCIA_DIAS[freq],
      proxima_fecha: proximaFecha,
      responsable: resp.id,
      observaciones: f.observaciones.trim(),
    };

    if (existing) {
      const cambios: string[] = [];
      if (existing.asset_id !== planObj.asset_id) cambios.push('Activo');
      if (existing.nombre !== planObj.nombre) cambios.push('Nombre');
      if (JSON.stringify(existing.tareas) !== JSON.stringify(planObj.tareas)) cambios.push('Tareas');
      if (inferirFrecuencia(existing) !== planObj.frecuencia) cambios.push('Frecuencia');
      if ((existing.proxima_fecha ?? null) !== (planObj.proxima_fecha ?? null)) cambios.push('Próxima fecha');
      if ((existing.responsable ?? null) !== (planObj.responsable ?? null)) cambios.push('Responsable');
      if ((existing.observaciones ?? '') !== (planObj.observaciones ?? '')) cambios.push('Observaciones');

      if (!cambios.length) {
        out.push({
          ...base,
          frecuenciaLabel: FRECUENCIA_LABEL[freq],
          proximaFecha,
          responsableNombre: resp.label,
          accion: 'sin_cambios',
          id: existing.id,
        });
      } else {
        out.push({
          ...base,
          frecuenciaLabel: FRECUENCIA_LABEL[freq],
          proximaFecha,
          responsableNombre: resp.label,
          accion: 'actualizado',
          cambios,
          id: existing.id,
          patch: {
            codigo: planObj.codigo,
            asset_id: planObj.asset_id,
            nombre: planObj.nombre,
            tareas: planObj.tareas,
            frecuencia: planObj.frecuencia,
            frecuencia_dias: planObj.frecuencia_dias,
            proxima_fecha: planObj.proxima_fecha,
            responsable: planObj.responsable,
            observaciones: planObj.observaciones,
          },
        });
      }
    } else {
      out.push({
        ...base,
        frecuenciaLabel: FRECUENCIA_LABEL[freq],
        proximaFecha,
        responsableNombre: resp.label,
        accion: 'nuevo',
        row: planObj,
      });
    }
  }

  return out;
}

/** Genera en el navegador un libro Excel plantilla actualizado con los TAG y responsables de la app. */
export async function descargarPlantillaPlanes(assets: Asset[], profiles: Profile[], areas: Area[]): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const areaName = (id: string | null) => areas.find((a) => a.id === id)?.nombre ?? '';

  // Contar repeticiones de TAG para advertir en la hoja Activos GMM
  const tagCounts = new Map<string, number>();
  for (const a of assets) {
    const k = a.tag.trim().toLowerCase();
    if (k) tagCounts.set(k, (tagCounts.get(k) ?? 0) + 1);
  }

  const instrucciones = [
    ['PLAN DE MANTENIMIENTO PREVENTIVO · GLASSTECH S.A.'],
    ['Plantilla de importación por TAG para la app GMM'],
    [],
    ['Paso', 'Indicaciones'],
    ['1. Hoja «Planes»', 'Complete una fila por cada plan preventivo desde la fila 2.'],
    ['2. TAG', 'Use el TAG exacto del activo (ver hoja «Activos GMM»). Si un TAG está repetido o no existe, la app lo marcará como error en la vista previa.'],
    ['3. Frecuencia', 'Valores válidos: Semanal, Mensual, Bimensual, Trimestral, Semestral, Anual o Imprevistos.'],
    ['4. Próxima fecha', 'Formato dd-mm-aaaa o aaaa-mm-dd. Obligatoria salvo en Imprevistos.'],
    ['5. Tareas', 'Una tarea por línea (Alt+Enter) o separadas por «;».'],
    ['6. Responsable', 'Use «Nombre (Rol)» si hay nombres repetidos (ej. Francisco Cáceres (Mantenimiento)), o el nombre exacto de la hoja «Responsables GMM».'],
    ['7. Código plan', 'Opcional. Si coincide con un código ya existente en la app, actualiza ese plan en lugar de duplicarlo.'],
  ];
  const wsInst = XLSX.utils.aoa_to_sheet(instrucciones);
  wsInst['!cols'] = [{ wch: 22 }, { wch: 95 }];
  XLSX.utils.book_append_sheet(wb, wsInst, 'Instrucciones');

  const planesRows = [
    ['Código plan (opcional)', 'TAG', 'Nombre del plan', 'Tareas', 'Frecuencia', 'Próxima fecha', 'Responsable', 'Observaciones'],
  ];
  const wsPlanes = XLSX.utils.aoa_to_sheet(planesRows);
  wsPlanes['!cols'] = [{ wch: 20 }, { wch: 18 }, { wch: 30 }, { wch: 45 }, { wch: 14 }, { wch: 15 }, { wch: 32 }, { wch: 28 }];
  XLSX.utils.book_append_sheet(wb, wsPlanes, HOJA_PLANES);

  const activosRows = [
    ['TAG', 'Estado TAG', 'Área', 'Tipo', 'Marca', 'Modelo', 'N° Serial'],
    ...[...assets]
      .sort((a, b) => a.tag.localeCompare(b.tag))
      .map((a) => {
        const cnt = tagCounts.get(a.tag.trim().toLowerCase()) ?? 0;
        return [
          a.tag,
          !a.tag.trim() ? 'Sin TAG' : cnt > 1 ? `Repetido (${cnt} activos - no importar hasta corregir)` : 'Único',
          areaName(a.area_id),
          a.tipo,
          a.marca,
          a.modelo,
          a.serie,
        ];
      }),
  ];
  const wsActivos = XLSX.utils.aoa_to_sheet(activosRows);
  wsActivos['!cols'] = [{ wch: 18 }, { wch: 40 }, { wch: 18 }, { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsActivos, 'Activos GMM');

  const respRows = [
    ['Responsable (Nombre y Rol)', 'Nombre', 'Rol'],
    ...[...profiles]
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
      .map((p) => [`${p.nombre} (${rolLabel(p.rol)})`, p.nombre, rolLabel(p.rol)]),
  ];
  const wsResp = XLSX.utils.aoa_to_sheet(respRows);
  wsResp['!cols'] = [{ wch: 38 }, { wch: 24 }, { wch: 28 }];
  XLSX.utils.book_append_sheet(wb, wsResp, 'Responsables GMM');

  const listasRows = [['Frecuencia'], ...FRECUENCIAS.map((f) => [FRECUENCIA_LABEL[f]])];
  const wsListas = XLSX.utils.aoa_to_sheet(listasRows);
  wsListas['!cols'] = [{ wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsListas, 'Listas');

  XLSX.writeFile(wb, 'Plantilla_Planes_Preventivos_GMM_TAG.xlsx');
}
