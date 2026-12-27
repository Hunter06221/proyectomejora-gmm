import { SCHEDULE_TEXT } from '../config/schedules';
import { areaOptions, childrenOf } from './areas';
import { toNum } from './format';
import { availability, downtimeHours, MIN_FAILURES_MTBF, mtbf, mttr } from './kpi';
import { hoyLocalIso } from './preventive';
import { areaOfAsset, avgResponse, makeSchedOf, responseHours } from './schedule';
import type { Area, Asset, CostDoc, Failure, Plan, PreventiveIntervention, Profile, WorkOrder } from './types';

/**
 * Fase 6 · Modelo de datos del reporte (pantalla /reportes y Excel).
 * Sin cálculo de confiabilidad R(t): el libro solo detalla y grafica los datos presentes en la app.
 * Áreas: se listan las áreas operativas (hojas del árbol). Un área madre como Cristales no aparece como fila
 * propia salvo que tenga activos asignados directamente; sus subáreas se muestran por separado y la columna
 * «Área madre» permite filtrar Cristales completo dentro de Excel.
 */

export interface ValorMapEntry {
  valor: number;
}

export interface ReportDataset {
  areas: Area[];
  assets: Asset[];
  failures: Failure[];
  plans: Plan[];
  work_orders: WorkOrder[];
  preventive_interventions: PreventiveIntervention[];
  cost_docs: CostDoc[];
  profiles: Profile[];
}

export interface ReportInput {
  data: ReportDataset;
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
  valorFallas: Map<string, ValorMapEntry>;
  valorOrdenes: Map<string, ValorMapEntry>;
  now?: Date;
}

export interface AssetReportRow {
  a: Asset;
  area: string;
  areaMadre: string;
  n: number;
  stops: number;
  down: number;
  mttr: number | null;
  mtbf: number | null;
  resp: number | null;
  cost: number;
  rep: number;
  x: Failure[];
}

export interface AreaReportRow {
  areaId: string | null;
  area: string;
  areaMadre: string;
  activos: number;
  con_fallas: number;
  n: number;
  stops: number;
  down: number;
  mttr: number | null;
  mtbf: number | null;
  disp: number | null;
  resp: number | null;
  cost: number;
  rep: number;
  elig: number;
  x: Failure[];
}

export interface PlanReportRow {
  p: Plan;
  area: string;
  areaMadre: string;
  a: Asset | undefined;
  freq: string;
  sem: string;
  ot: WorkOrder | null;
  gen: number;
  comp: number;
  interv: PreventiveIntervention[];
  vencido: boolean;
}

export interface PrevAreaRow {
  areaId: string | null;
  area: string;
  areaMadre: string;
  planes: number;
  gen: number;
  comp: number;
  curso: number;
  espera: number;
  pend: number;
  vencidos: number;
  cumpl: number | null;
  interv: number;
}

export interface ReportModel {
  from: string;
  to: string;
  now: Date;
  scheduleText: string;
  fs: Failure[];
  wsPeriod: WorkOrder[];
  prevWos: WorkOrder[];
  unlinkedCosts: CostDoc[];
  costByFail: Map<string, number>;
  costByWo: Map<string, number>;
  repFailOf: (id: string) => number;
  repWoOf: (id: string) => number;
  profileName: (id: string | null | undefined) => string;
  assetById: Map<string, Asset>;
  planById: Map<string, Plan>;
  /** Área propia del activo (subárea si cuelga de un área madre). */
  areaLabel: (assetId: string) => string;
  /** Área madre del activo (p. ej. Cristales); si no cuelga de ninguna, su misma área. */
  areaMadreLabel: (assetId: string) => string;
  isStop: (f: Failure) => boolean;
  downtimeOf: (f: Failure) => number;
  responseOf: (f: Failure) => number;
  assetRows: AssetReportRow[];
  totalN: number;
  areaRows: AreaReportRow[];
  global: {
    fallas: number;
    stops: number;
    activosConFallas: number;
    elegibles: number;
    mttr: number | null;
    mtbf: number | null;
    disp: number | null;
    resp: number | null;
    down: number;
    cost: number;
    rep: number;
  };
  planRows: PlanReportRow[];
  prevArea: PrevAreaRow[];
  primeraFalla: Date | null;
  simFallas: number;
  simPlanes: number;
  simWos: number;
  detencionesAbiertas: number;
  hasDuplicateTags: boolean;
}

const FREQ_LABELS: Record<string, string> = {
  semanal: 'Semanal',
  mensual: 'Mensual',
  bimensual: 'Bimensual',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
  imprevistos: 'Imprevistos',
};

export const EST_F_LABELS: Record<string, string> = {
  abierto: 'Abierto',
  en_revision: 'En revisión',
  gestion_compra: 'Gestión de compra',
  resuelto: 'Resuelto',
  cerrado: 'Cerrado',
};

export const EST_OT_LABELS: Record<string, string> = {
  pendiente: 'Pendiente',
  en_curso: 'En curso',
  en_espera: 'En espera',
  completada: 'Completada',
};

const SIN_AREA = 'Sin área';

function daysBetweenIso(a: string, b: string): number {
  const da = Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)));
  const db = Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  return Math.round((db - da) / 86_400_000);
}

/**
 * Áreas operativas del reporte, en orden de árbol: todas las áreas hoja. Un área madre (con subáreas) solo se
 * incluye si tiene activos asignados directamente, para no perder datos ni mostrar una fila vacía.
 */
export function areasOperativas(areas: Area[], assets: Pick<Asset, 'area_id'>[]): Area[] {
  const directos = new Set(assets.map((a) => a.area_id).filter((x): x is string => Boolean(x)));
  return areaOptions(areas)
    .map((o) => o.area)
    .filter((a) => childrenOf(a.id, areas).length === 0 || directos.has(a.id));
}

/** Nombre del área madre de un área (la raíz de su rama); si es raíz, su propio nombre. */
export function nombreAreaMadre(areaId: string | null | undefined, areas: Area[]): string {
  const byId = new Map(areas.map((a) => [a.id, a]));
  let cur = areaId ? byId.get(areaId) : undefined;
  if (!cur) return SIN_AREA;
  const seen = new Set<string>([cur.id]);
  while (cur.parent_id && byId.has(cur.parent_id) && !seen.has(cur.parent_id)) {
    cur = byId.get(cur.parent_id)!;
    seen.add(cur.id);
  }
  return cur.nombre;
}

export function computeReportModel(input: ReportInput): ReportModel {
  const { data, from, to, valorFallas, valorOrdenes } = input;
  const now = input.now ? new Date(input.now.getTime()) : new Date();
  const f0 = new Date(`${from}T00:00:00`);
  const t0 = new Date(`${to}T23:59:59`);
  const inPeriod = (ts: string) => {
    const d = new Date(ts);
    return d >= f0 && d <= t0;
  };

  const schedOf = makeSchedOf(data.assets, data.areas);
  const areaNameById = new Map(data.areas.map((a) => [a.id, a.nombre]));
  const assetById = new Map(data.assets.map((a) => [a.id, a]));
  const planById = new Map(data.plans.map((p) => [p.id, p]));
  const profileById = new Map(data.profiles.map((p) => [p.id, p.nombre]));

  const areaIdOf = (assetId: string): string | null => {
    const aid = areaOfAsset(assetId, data.assets);
    return aid && areaNameById.has(aid) ? aid : null;
  };
  const areaLabel = (assetId: string): string => {
    const aid = areaIdOf(assetId);
    return (aid && areaNameById.get(aid)) || SIN_AREA;
  };
  const areaMadreLabel = (assetId: string): string => nombreAreaMadre(areaIdOf(assetId), data.areas);
  const profileName = (id: string | null | undefined): string => (id && profileById.get(id)) || '—';
  const repFailOf = (id: string): number => toNum(valorFallas.get(id)?.valor);
  const repWoOf = (id: string): number => toNum(valorOrdenes.get(id)?.valor);

  const isStop = (f: Failure): boolean => Boolean(f.detiene_produccion && f.inicio_detencion);
  const downtimeOf = (f: Failure): number => downtimeHours(f, now, schedOf(f));
  const responseOf = (f: Failure): number => responseHours(f, schedOf(f), now);

  // Siempre todas las áreas del periodo Desde/Hasta (el filtro de área de la pantalla no se aplica al Excel).
  const fs = data.failures.filter((f) => inPeriod(f.creado));
  const wsPeriod = data.work_orders.filter((w) => inPeriod(w.creado));
  const periodIds = new Set(fs.map((f) => f.id));

  // Misma regla que costosPeriodoPorActivo (documentos de fallas del periodo + documentos de OT con fecha en el
  // periodo, sin duplicar), sumando montos con toNum por si PostgREST los entrega como texto.
  const costosByAsset = new Map<string, number>();
  for (const c of data.cost_docs) {
    let aid: string | undefined;
    if (c.failure_id) {
      if (!periodIds.has(c.failure_id)) continue;
      aid = data.failures.find((f) => f.id === c.failure_id)?.asset_id;
    } else if (c.work_order_id) {
      const fecha = c.fecha.slice(0, 10);
      if (fecha < from || fecha > to) continue;
      aid = data.work_orders.find((w) => w.id === c.work_order_id)?.asset_id;
    } else continue;
    if (aid) costosByAsset.set(aid, (costosByAsset.get(aid) ?? 0) + toNum(c.monto));
  }
  const costByFail = new Map<string, number>();
  const costByWo = new Map<string, number>();
  const unlinkedCosts: CostDoc[] = [];

  for (const c of data.cost_docs) {
    const monto = toNum(c.monto);
    if (c.failure_id) {
      if (periodIds.has(c.failure_id)) costByFail.set(c.failure_id, (costByFail.get(c.failure_id) ?? 0) + monto);
    } else if (c.work_order_id) {
      const fecha = c.fecha.slice(0, 10);
      if (fecha >= from && fecha <= to) costByWo.set(c.work_order_id, (costByWo.get(c.work_order_id) ?? 0) + monto);
    } else {
      const fecha = c.fecha.slice(0, 10);
      if (fecha >= from && fecha <= to) unlinkedCosts.push(c);
    }
  }

  // Áreas operativas en orden de árbol (Cristales solo con sus subáreas).
  const ops = areasOperativas(data.areas, data.assets);
  const areaList: { id: string | null; nombre: string; madre: string }[] = ops.map((a) => ({
    id: a.id, nombre: a.nombre, madre: nombreAreaMadre(a.id, data.areas),
  }));
  const knownIds = new Set(ops.map((a) => a.id));
  const haySinArea = [...data.assets.map((a) => a.id), ...fs.map((f) => f.asset_id)].some((id) => {
    const aid = areaIdOf(id);
    return !aid || !knownIds.has(aid);
  });
  if (haySinArea) areaList.push({ id: null, nombre: SIN_AREA, madre: SIN_AREA });
  const keyOf = (assetId: string): string | null => {
    const aid = areaIdOf(assetId);
    return aid && knownIds.has(aid) ? aid : null;
  };

  const eligibleAssetIds = (fl: Failure[]): string[] => {
    const by = new Map<string, number>();
    for (const f of fl) {
      if (isStop(f)) by.set(f.asset_id, (by.get(f.asset_id) ?? 0) + 1);
    }
    return [...by.entries()].filter(([, c]) => c >= MIN_FAILURES_MTBF).map(([id]) => id);
  };

  const assetRows: AssetReportRow[] = [];
  for (const a of data.assets) {
    const x = fs.filter((f) => f.asset_id === a.id);
    const wsr = wsPeriod.filter((w) => w.asset_id === a.id);
    const cost = toNum(costosByAsset.get(a.id));
    const rep = x.reduce((s, f) => s + repFailOf(f.id), 0) + wsr.reduce((s, w) => s + repWoOf(w.id), 0);
    if (!x.length && cost === 0 && rep === 0) continue;
    assetRows.push({
      a,
      area: areaLabel(a.id),
      areaMadre: areaMadreLabel(a.id),
      n: x.length,
      stops: x.filter(isStop).length,
      down: x.reduce((s, f) => s + downtimeOf(f), 0),
      mttr: mttr(x, schedOf),
      mtbf: mtbf(x, f0, t0, now, schedOf),
      resp: avgResponse(x, schedOf),
      cost,
      rep,
      x,
    });
  }
  assetRows.sort((x, y) => y.n - x.n || y.cost - x.cost);
  const totalN = assetRows.reduce((s, r) => s + r.n, 0) || 1;

  const areaRows: AreaReportRow[] = areaList.map((al) => {
    const aids = data.assets.filter((a) => keyOf(a.id) === al.id);
    const x = fs.filter((f) => keyOf(f.asset_id) === al.id);
    const M = mttr(x, schedOf);
    const B = mtbf(x, f0, t0, now, schedOf);
    const ar = assetRows.filter((r) => keyOf(r.a.id) === al.id);
    return {
      areaId: al.id,
      area: al.nombre,
      areaMadre: al.madre,
      activos: aids.length,
      con_fallas: new Set(x.map((f) => f.asset_id)).size,
      n: x.length,
      stops: x.filter(isStop).length,
      down: x.reduce((s, f) => s + downtimeOf(f), 0),
      mttr: M,
      mtbf: B,
      disp: availability(B, M),
      resp: avgResponse(x, schedOf),
      cost: ar.reduce((s, r) => s + r.cost, 0),
      rep: ar.reduce((s, r) => s + r.rep, 0),
      elig: eligibleAssetIds(x).length,
      x,
    };
  });

  const gM = mttr(fs, schedOf);
  const gB = mtbf(fs, f0, t0, now, schedOf);
  const gD = availability(gB, gM);
  const gR = avgResponse(fs, schedOf);

  // Preventivo
  const hoy = hoyLocalIso(now);
  const planRows: PlanReportRow[] = data.plans.map((p) => {
    const abiertas = data.work_orders.filter((w) => w.plan_id === p.id && w.estado !== 'completada');
    const ot = abiertas[0] ?? null;
    const freq = p.frecuencia || '';
    let sem: string;
    if (ot && ot.estado === 'en_espera') {
      sem = 'Azul · En espera';
    } else if (freq === 'imprevistos' || !p.proxima_fecha) {
      sem = 'Sin semáforo';
    } else {
      const d = daysBetweenIso(hoy, p.proxima_fecha.slice(0, 10));
      sem = d > 15 ? 'Verde' : d >= 0 ? 'Amarillo' : 'Rojo · Vencido';
    }
    const pw = data.work_orders.filter((w) => w.plan_id === p.id && inPeriod(w.creado));
    return {
      p,
      area: areaLabel(p.asset_id),
      areaMadre: areaMadreLabel(p.asset_id),
      a: assetById.get(p.asset_id),
      freq: FREQ_LABELS[freq] ?? freq,
      sem,
      ot,
      gen: pw.length,
      comp: pw.filter((w) => w.estado === 'completada').length,
      interv: data.preventive_interventions.filter((i) => i.plan_id === p.id && inPeriod(i.realizado_en)),
      vencido: sem.startsWith('Rojo'),
    };
  });

  const prevWos = data.work_orders
    .filter((w) => w.tipo === 'preventivo' && inPeriod(w.creado))
    .sort((a, b) => a.creado.localeCompare(b.creado));

  // Intervenciones imprevistas sin plan: se cuentan en el área de su activo.
  const intervSueltas = data.preventive_interventions.filter((i) => !i.plan_id && inPeriod(i.realizado_en));

  const prevArea: PrevAreaRow[] = areaList.map((al) => {
    const pr = planRows.filter((r) => keyOf(r.p.asset_id) === al.id);
    const pw = prevWos.filter((w) => keyOf(w.asset_id) === al.id);
    const gen = pw.length;
    const comp = pw.filter((w) => w.estado === 'completada').length;
    return {
      areaId: al.id,
      area: al.nombre,
      areaMadre: al.madre,
      planes: pr.length,
      gen,
      comp,
      curso: pw.filter((w) => w.estado === 'en_curso').length,
      espera: pw.filter((w) => w.estado === 'en_espera').length,
      pend: pw.filter((w) => w.estado === 'pendiente').length,
      vencidos: pr.filter((r) => r.vencido).length,
      cumpl: gen ? comp / gen : null,
      interv: pr.reduce((s, r) => s + r.interv.length, 0) + intervSueltas.filter((i) => keyOf(i.asset_id) === al.id).length,
    };
  });

  const primeraFalla = data.failures.length
    ? new Date(Math.min(...data.failures.map((f) => new Date(f.creado).getTime())))
    : null;
  const simFallas = fs.filter((f) => f.descripcion.startsWith('[SIM]')).length;
  const simPlanes = data.plans.filter((p) => p.nombre.startsWith('[SIM]') || (p.observaciones ?? '').includes('[SIM]')).length;
  const simWos = prevWos.filter((w) => (w.descripcion ?? '').startsWith('[SIM]')).length;
  const detencionesAbiertas = fs.filter((f) => isStop(f) && !f.liberacion).length;

  const tagCounts = new Map<string, number>();
  for (const a of data.assets) {
    const t = (a.tag || '').trim().toUpperCase();
    if (t) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  }
  const hasDuplicateTags = [...tagCounts.values()].some((c) => c > 1);

  return {
    from,
    to,
    now,
    scheduleText: SCHEDULE_TEXT,
    fs,
    wsPeriod,
    prevWos,
    unlinkedCosts,
    costByFail,
    costByWo,
    repFailOf,
    repWoOf,
    profileName,
    assetById,
    planById,
    areaLabel,
    areaMadreLabel,
    isStop,
    downtimeOf,
    responseOf,
    assetRows,
    totalN,
    areaRows,
    global: {
      fallas: fs.length,
      stops: fs.filter(isStop).length,
      activosConFallas: new Set(fs.map((f) => f.asset_id)).size,
      elegibles: eligibleAssetIds(fs).length,
      mttr: gM,
      mtbf: gB,
      disp: gD,
      resp: gR,
      down: fs.reduce((s, f) => s + downtimeOf(f), 0),
      cost: [...costByFail.values()].reduce((s, v) => s + v, 0) + [...costByWo.values()].reduce((s, v) => s + v, 0),
      rep: fs.reduce((s, f) => s + repFailOf(f.id), 0) + wsPeriod.reduce((s, w) => s + repWoOf(w.id), 0),
    },
    planRows,
    prevArea,
    primeraFalla,
    simFallas,
    simPlanes,
    simWos,
    detencionesAbiertas,
    hasDuplicateTags,
  };
}
