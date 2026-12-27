import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { areasOperativas, computeReportModel, nombreAreaMadre, type ReportDataset } from './reportsData';
import { hoyLocalIso } from './preventive';
import { availability, mtbf, mttr } from './kpi';
import { avgResponse, areaOfAsset, makeSchedOf } from './schedule';
import { areaAndDescendants } from './areas';

const BACKUP = '/workspace/gmm-v2-backups/pre-fase-5/data/';
const hayBackup = fs.existsSync(BACKUP + 'failures.json');

function loadBackup(): ReportDataset {
  const L = (n: string) => {
    const j = JSON.parse(fs.readFileSync(BACKUP + n, 'utf8'));
    return Array.isArray(j) ? (j[0]?.rows ?? j) : j.rows;
  };
  return {
    areas: L('areas.json'), assets: L('assets.json'), failures: L('failures.json'), plans: L('plans.json'),
    work_orders: L('work_orders.json'), preventive_interventions: L('preventive_interventions.json'),
    cost_docs: L('cost_docs.json'), profiles: L('profiles.json'),
  };
}

const FROM = '2026-09-27';
const TO = '2026-12-26';
const NOW = new Date('2026-12-26T15:56:00-03:00');

describe.skipIf(!hayBackup)('reportsData · datos reales del respaldo pre-fase-5', () => {
  const data = hayBackup ? loadBackup() : ({} as ReportDataset);
  const model = () => computeReportModel({ data, from: FROM, to: TO, valorFallas: new Map(), valorOrdenes: new Map(), now: NOW });

  it('reproduce los KPIs base: 56 fallas, MTTR 14,0 h, respuesta 11,0 h, costo OPEX $119.000 y repuestos 0 aparte', () => {
    const g = model().global;
    expect(g.fallas).toBe(56);
    expect(g.mttr!.toFixed(1)).toBe('14.0');
    expect(g.mttr!).toBeCloseTo(13.9833, 3);
    expect(g.resp!.toFixed(1)).toBe('11.0');
    expect(g.resp!).toBeCloseTo(10.9791, 3);
    expect(g.mtbf!).toBeCloseTo(132.3377, 3);
    expect(g.disp!).toBeCloseTo(90.4434, 3);
    expect(g.cost).toBe(119000);
    expect(g.rep).toBe(0);
  });

  it('coincide con el cálculo actual de la pantalla /reportes (mismas funciones de kpi.ts)', () => {
    const f0 = new Date(`${FROM}T00:00:00`), t0 = new Date(`${TO}T23:59:59`);
    const schedOf = makeSchedOf(data.assets, data.areas);
    const fs = data.failures.filter((f) => { const d = new Date(f.creado); return d >= f0 && d <= t0; });
    const m = model();
    expect(m.global.mttr).toBe(mttr(fs, schedOf));
    expect(m.global.mtbf).toBe(mtbf(fs, f0, t0, NOW, schedOf));
    expect(m.global.disp).toBe(availability(mtbf(fs, f0, t0, NOW, schedOf), mttr(fs, schedOf)));
    expect(m.global.resp).toBe(avgResponse(fs, schedOf));
  });

  it('con now 25-12-2026 20:09 Chile el MTBF vuelve a ≈ 133,9 h y la disponibilidad a ≈ 90,5 %', () => {
    const g = computeReportModel({ data, from: FROM, to: TO, valorFallas: new Map(), valorOrdenes: new Map(), now: new Date('2026-12-25T20:09:00-03:00') }).global;
    expect(g.mtbf!).toBeCloseTo(133.95, 1);
    expect(g.disp!).toBeCloseTo(90.5, 1);
  });

  it('lista todas las áreas operativas con las subáreas de Cristales por separado y sin fila de Cristales', () => {
    const m = model();
    const nombres = m.areaRows.map((a) => a.area);
    expect(nombres).not.toContain('Cristales');
    for (const s of ['Corte', 'Pulido', 'Destaje', 'Impresión', 'Horno']) expect(nombres).toContain(s);
    expect(nombres).toHaveLength(12);
    expect(m.areaRows.reduce((s, a) => s + a.activos, 0)).toBe(117);
    expect(m.areaRows.reduce((s, a) => s + a.n, 0)).toBe(56);
    const cristales = m.areaRows.filter((a) => a.areaMadre === 'Cristales');
    expect(cristales.map((a) => a.area)).toEqual(['Corte', 'Destaje', 'Horno', 'Impresión', 'Pulido']);
    expect(cristales.reduce((s, a) => s + a.n, 0)).toBe(33);
    expect(m.prevArea.map((a) => a.area)).toEqual(nombres);
  });

  it('el filtro Cristales de la pantalla sigue sumando sus 5 subáreas (33 fallas)', () => {
    const ids = areaAndDescendants('area-cristales', data.areas);
    const f0 = new Date(`${FROM}T00:00:00`), t0 = new Date(`${TO}T23:59:59`);
    const fs = data.failures.filter((f) => { const d = new Date(f.creado); return d >= f0 && d <= t0 && ids.has(areaOfAsset(f.asset_id, data.assets) ?? ''); });
    expect(fs).toHaveLength(33);
  });

  it('el documento Forel sin falla ni OT queda fuera del costo y se lista en notas', () => {
    const m = model();
    expect(m.unlinkedCosts.map((c) => c.proveedor)).toEqual(['Forel']);
  });
});

const areas = [
  { id: 'cr', nombre: 'Cristales', parent_id: null },
  { id: 'co', nombre: 'Corte', parent_id: 'cr' },
  { id: 'pu', nombre: 'Pulido', parent_id: 'cr' },
  { id: 'pv', nombre: 'PVC', parent_id: null },
];
const asset = (id: string, area_id: string | null, tag = id) => ({
  id, parent_id: null, area_id, tag, tipo: 'Equipo', marca: 'M', modelo: '', serie: '', anio_fab: null,
  estado: 'operativo' as const, criticidad: 'A', diagnostico: '', es_componente: false,
});
const falla = (id: string, asset_id: string, creado: string, extra: Partial<ReportDataset['failures'][number]> = {}) => ({
  id, numero: Number(id.replace(/\D/g, '')) || 1, tipo: 'falla' as const, asset_id, reportado_por: 'p1', severidad: 'urgente' as const,
  detiene_produccion: true, inicio_detencion: creado, liberacion: null, descripcion: 'x', causa_inmediata: '', extra: {},
  estado: 'abierto' as const, fotos: [], creado, fecha_inicio_solucion: null, nota_status: '', nota_solucion: '', encargado_id: null,
  ...extra,
});

function ds(p: Partial<ReportDataset> = {}): ReportDataset {
  return {
    areas, assets: [asset('a1', 'co'), asset('a2', 'pu'), asset('a3', 'pv')], failures: [], plans: [], work_orders: [],
    preventive_interventions: [], cost_docs: [], profiles: [], ...p,
  };
}

describe('reportsData · áreas, costos y repuestos', () => {
  it('áreas operativas: hojas del árbol; un área madre solo si tiene activos directos', () => {
    expect(areasOperativas(areas, [asset('a1', 'co')]).map((a) => a.nombre)).toEqual(['Corte', 'Pulido', 'PVC']);
    expect(areasOperativas(areas, [asset('a1', 'cr')]).map((a) => a.nombre)).toEqual(['Cristales', 'Corte', 'Pulido', 'PVC']);
    expect(nombreAreaMadre('co', areas)).toBe('Cristales');
    expect(nombreAreaMadre('pv', areas)).toBe('PVC');
    expect(nombreAreaMadre(null, areas)).toBe('Sin área');
  });

  it('costos: documento de falla + documento de OT sin duplicar; repuestos aparte; montos en texto', () => {
    const data = ds({
      failures: [falla('f1', 'a1', '2026-10-05T08:00:00-03:00')],
      plans: [{ id: 'pl1', asset_id: 'a3', nombre: 'Plan', tareas: [], frecuencia_dias: 30, proxima_fecha: '2026-12-01', responsable: null }],
      work_orders: [{ id: 'w1', failure_id: null, plan_id: 'pl1', asset_id: 'a3', tipo: 'preventivo', asignado_a: null, estado: 'completada', descripcion: '', creado: '2026-11-01T10:00:00-03:00', inicio: null, fin: null }],
      cost_docs: [
        { id: 'c1', tipo: 'compra', numero: '1', proveedor: 'A', monto: '1000' as unknown as number, fecha: '2026-10-06', failure_id: 'f1', work_order_id: null, archivo: null },
        { id: 'c2', tipo: 'factura', numero: '2', proveedor: 'B', monto: 2500, fecha: '2026-11-02', failure_id: null, work_order_id: 'w1', archivo: null },
        { id: 'c3', tipo: 'compra', numero: '3', proveedor: 'C', monto: 700, fecha: '2026-11-02', failure_id: 'f1', work_order_id: 'w1', archivo: null },
        { id: 'c4', tipo: 'compra', numero: '4', proveedor: 'Forel', monto: 1500000, fecha: '2026-11-24', failure_id: null, work_order_id: null, archivo: null },
        { id: 'c5', tipo: 'compra', numero: '5', proveedor: 'OT fuera', monto: 999, fecha: '2026-12-30', failure_id: null, work_order_id: 'w1', archivo: null },
      ],
    });
    const m = computeReportModel({
      data, from: FROM, to: TO, now: NOW,
      valorFallas: new Map([['f1', { valor: '300' as unknown as number }]]),
      valorOrdenes: new Map([['w1', { valor: 450 }]]),
    });
    expect(m.global.cost).toBe(1000 + 2500 + 700);
    expect(m.global.rep).toBe(750);
    expect(m.unlinkedCosts.map((c) => c.proveedor)).toEqual(['Forel']);
    const a1 = m.assetRows.find((r) => r.a.id === 'a1')!;
    const a3 = m.assetRows.find((r) => r.a.id === 'a3')!;
    expect(a1.cost).toBe(1700);
    expect(a1.rep).toBe(300);
    expect(a3.n).toBe(0);
    expect(a3.cost).toBe(2500);
    expect(a3.rep).toBe(450);
    expect(a1.areaMadre).toBe('Cristales');
    const corte = m.areaRows.find((a) => a.area === 'Corte')!;
    const pvc = m.areaRows.find((a) => a.area === 'PVC')!;
    expect(corte.cost).toBe(1700);
    expect(pvc.cost).toBe(2500);
    expect(pvc.rep).toBe(450);
    expect(m.areaRows.reduce((s, a) => s + a.cost, 0)).toBe(m.global.cost);
  });

  it('hoyLocalIso usa la fecha de Chile aunque en UTC ya sea el día siguiente', () => {
    // 26-12-2026 22:30 en Chile (UTC-3) = 27-12-2026 01:30 UTC
    expect(hoyLocalIso(new Date('2026-12-27T01:30:00Z'))).toBe('2026-12-26');
    expect(hoyLocalIso(new Date('2026-12-27T02:59:00Z'))).toBe('2026-12-26');
    expect(hoyLocalIso(new Date('2026-12-27T03:30:00Z'))).toBe('2026-12-27');
  });

  it('el modelo no expone ningún cálculo de confiabilidad R(t)', () => {
    const m = computeReportModel({ data: ds(), from: FROM, to: TO, valorFallas: new Map(), valorOrdenes: new Map(), now: NOW }) as unknown as Record<string, unknown>;
    expect(m.relAreas).toBeUndefined();
    expect(m.relAssets).toBeUndefined();
    expect((m.global as Record<string, unknown>).Rt).toBeUndefined();
    const src = fs.readFileSync(new URL('./reportsData.ts', import.meta.url), 'utf8') + fs.readFileSync(new URL('./reportsExcel.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/Math\.exp|T_MISION|R\(720/);
  });
});
