import { SCHEDULE_TEXT } from '../config/schedules';
import { availability, downtimeHours, MIN_FAILURES_MTBF, mtbf, mttr } from './kpi';
import { costosPeriodoPorActivo } from './preventive';
import { areaOfAsset, avgResponse, makeSchedOf, responseHours, workingHours } from './schedule';
import type { Area, Asset, CostDoc, Failure, Plan, PreventiveIntervention, Profile, WorkOrder } from './types';

export const T_MISION = 720;
export const CRIT_MIN_FALLAS = 2;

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
  area: string;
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

export type CriticidadClasif = 'Alta' | 'Media' | 'Baja';

export interface RelAssetRow extends AssetReportRow {
  prog: number;
  oper: number | null;
  lam: number | null;
  Rt: number | null;
  disp: number | null;
  obs: string;
  clasif: CriticidadClasif;
}

export interface RelAreaRow extends AreaReportRow {
  elegibles: number;
  prog: number | null;
  oper: number | null;
  stops_el: number | null;
  lam: number | null;
  Rt: number | null;
  obs: string;
}

export interface PlanReportRow {
  p: Plan;
  area: string;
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
  area: string;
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
  areaLabel: (assetId: string) => string;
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
    operElig: number;
    lam: number | null;
    Rt: number | null;
  };
  relAssets: RelAssetRow[];
  relAreas: RelAreaRow[];
  hiN: number;
  hiD: number;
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

function localIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysBetweenIso(a: string, b: string): number {
  const da = Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)));
  const db = Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  return Math.round((db - da) / 86_400_000);
}

function classifyCriticidad(n: number, down: number, hiN: number, hiD: number): CriticidadClasif {
  const a = n >= hiN;
  const b = down >= hiD && down > 0;
  if (a && b) return 'Alta';
  if (a || b) return 'Media';
  return 'Baja';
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

  const areaLabel = (assetId: string): string => {
    const aid = areaOfAsset(assetId, data.assets);
    return (aid && areaNameById.get(aid)) || 'Sin área';
  };
  const profileName = (id: string | null | undefined): string => (id && profileById.get(id)) || '—';
  const repFailOf = (id: string): number => valorFallas.get(id)?.valor ?? 0;
  const repWoOf = (id: string): number => valorOrdenes.get(id)?.valor ?? 0;

  const isStop = (f: Failure): boolean => Boolean(f.detiene_produccion && f.inicio_detencion);
  const downtimeOf = (f: Failure): number => downtimeHours(f, now, schedOf(f));
  const responseOf = (f: Failure): number => responseHours(f, schedOf(f), now);

  // Opción B: todas las áreas, respetando el periodo Desde/Hasta
  const fs = data.failures.filter((f) => inPeriod(f.creado));
  const wsPeriod = data.work_orders.filter((w) => inPeriod(w.creado));
  const periodIds = new Set(fs.map((f) => f.id));

  const costosByAsset = costosPeriodoPorActivo(data.cost_docs, periodIds, data.failures, data.work_orders, from, to);
  const costByFail = new Map<string, number>();
  const costByWo = new Map<string, number>();
  const unlinkedCosts: CostDoc[] = [];

  for (const c of data.cost_docs) {
    const monto = Number(c.monto) || 0;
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

  const areaOrderSet = new Set(data.areas.map((a) => a.nombre));
  // Si existiera algún activo sin área con registros, incluir "Sin área"
  for (const f of fs) {
    const lbl = areaLabel(f.asset_id);
    if (!areaOrderSet.has(lbl)) areaOrderSet.add(lbl);
  }
  const areaOrder = [...areaOrderSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const eligibleAssetIds = (fl: Failure[]): string[] => {
    const by = new Map<string, number>();
    for (const f of fl) {
      if (isStop(f)) by.set(f.asset_id, (by.get(f.asset_id) ?? 0) + 1);
    }
    return [...by.entries()].filter(([, c]) => c >= MIN_FAILURES_MTBF).map(([id]) => id);
  };

  const horasProgramadas = (aids: string[]): number =>
    aids.reduce((s, id) => s + workingHours(schedOf({ asset_id: id }), f0, t0), 0);

  const assetRows: AssetReportRow[] = [];
  for (const a of data.assets) {
    const x = fs.filter((f) => f.asset_id === a.id);
    const wsr = wsPeriod.filter((w) => w.asset_id === a.id);
    const cost = costosByAsset.get(a.id) ?? 0;
    const rep = x.reduce((s, f) => s + repFailOf(f.id), 0) + wsr.reduce((s, w) => s + repWoOf(w.id), 0);
    if (!x.length && cost === 0 && rep === 0) continue;
    assetRows.push({
      a,
      area: areaLabel(a.id),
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

  const areaRows: AreaReportRow[] = areaOrder.map((an) => {
    const aids = data.assets.filter((a) => areaLabel(a.id) === an);
    const x = fs.filter((f) => areaLabel(f.asset_id) === an);
    const M = mttr(x, schedOf);
    const B = mtbf(x, f0, t0, now, schedOf);
    const ar = assetRows.filter((r) => r.area === an);
    return {
      area: an,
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
  const gDown = assetRows.reduce((s, r) => s + r.down, 0);
  const gCost = assetRows.reduce((s, r) => s + r.cost, 0);
  const gRep = assetRows.reduce((s, r) => s + r.rep, 0);
  const gEl = eligibleAssetIds(fs);
  const gElSet = new Set(gEl);
  const gProg = horasProgramadas(gEl);
  const gDownEl = fs.filter((f) => isStop(f) && gElSet.has(f.asset_id)).reduce((s, f) => s + downtimeOf(f), 0);
  const gOper = Math.max(0, gProg - gDownEl);
  const gStopsEl = fs.filter((f) => isStop(f) && gElSet.has(f.asset_id)).length;

  // Confiabilidad por activo
  const downsPos = assetRows.map((r) => r.down).filter((d) => d > 0).sort((a, b) => a - b);
  const hiN = CRIT_MIN_FALLAS;
  const hiD = downsPos.length ? downsPos[Math.floor(downsPos.length / 2)] : 0;

  const relAssets: RelAssetRow[] = assetRows.map((r) => {
    const elig = r.stops >= MIN_FAILURES_MTBF;
    const prog = workingHours(schedOf({ asset_id: r.a.id }), f0, t0);
    const oper = elig ? Math.max(0, prog - r.down) : null;
    const B = r.mtbf;
    const lam = elig && oper ? r.stops / oper : null;
    const Rt = B ? Math.exp(-T_MISION / B) : null;
    const obs: string[] = [];
    if (r.stops === 0) obs.push('Sin fallas con detención: no aplica MTBF');
    else if (r.stops < MIN_FAILURES_MTBF) obs.push('Solo 1 falla con detención: MTBF no confiable');
    else if (r.stops < 5) obs.push(`Solo ${r.stops} fallas con detención: estimación orientativa`);
    const abiertas = r.x.filter((f) => isStop(f) && !f.liberacion).length;
    if (abiertas) obs.push(`${abiertas} detención(es) aún sin liberar (cuentan hasta hoy)`);
    if (r.mttr === null && B !== null) obs.push('Sin reparación terminada: disponibilidad no calculable');
    return {
      ...r,
      prog,
      oper,
      lam,
      Rt,
      disp: availability(B, r.mttr),
      obs: obs.join('; '),
      clasif: classifyCriticidad(r.n, r.down, hiN, hiD),
    };
  });

  const relAreas: RelAreaRow[] = areaRows.map((ar) => {
    const el = eligibleAssetIds(ar.x);
    const elSet = new Set(el);
    const prog = el.length ? horasProgramadas(el) : null;
    const downEl = el.length ? ar.x.filter((f) => isStop(f) && elSet.has(f.asset_id)).reduce((s, f) => s + downtimeOf(f), 0) : null;
    const oper = prog !== null && downEl !== null ? Math.max(0, prog - downEl) : null;
    const stopsEl = el.length ? ar.x.filter((f) => isStop(f) && elSet.has(f.asset_id)).length : null;
    const lam = oper && stopsEl !== null ? stopsEl / oper : null;
    const Rt = ar.mtbf ? Math.exp(-T_MISION / ar.mtbf) : null;
    const obs: string[] = [];
    if (!ar.x.length) obs.push('Sin registros en el periodo');
    else if (!el.length) obs.push('Ningún equipo con 2 o más fallas con detención: MTBF no confiable');
    else if (stopsEl !== null && stopsEl < 5) obs.push(`${stopsEl} fallas con detención en ${el.length} equipo(s): estimación orientativa`);
    if (ar.mtbf !== null && ar.mttr === null) obs.push('Sin reparación terminada: disponibilidad no calculable');
    return {
      ...ar,
      elegibles: el.length,
      prog,
      oper,
      stops_el: stopsEl,
      lam,
      Rt,
      obs: obs.join('; '),
    };
  });

  // Preventivo
  const hoy = localIsoDate(now);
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

  const prevArea: PrevAreaRow[] = areaOrder.map((an) => {
    const pr = planRows.filter((r) => r.area === an);
    const pw = prevWos.filter((w) => areaLabel(w.asset_id) === an);
    const gen = pw.length;
    const comp = pw.filter((w) => w.estado === 'completada').length;
    return {
      area: an,
      planes: pr.length,
      gen,
      comp,
      curso: pw.filter((w) => w.estado === 'en_curso').length,
      espera: pw.filter((w) => w.estado === 'en_espera').length,
      pend: pw.filter((w) => w.estado === 'pendiente').length,
      vencidos: pr.filter((r) => r.vencido).length,
      cumpl: gen ? comp / gen : null,
      interv: pr.reduce((s, r) => s + r.interv.length, 0),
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
      elegibles: gEl.length,
      mttr: gM,
      mtbf: gB,
      disp: gD,
      resp: gR,
      down: gDown,
      cost: gCost,
      rep: gRep,
      operElig: gOper,
      lam: gOper ? gStopsEl / gOper : null,
      Rt: gB ? Math.exp(-T_MISION / gB) : null,
    },
    relAssets,
    relAreas,
    hiN,
    hiD,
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
