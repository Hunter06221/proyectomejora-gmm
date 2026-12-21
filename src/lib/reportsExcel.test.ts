import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import * as XLSX from 'xlsx';
import { availability, downtimeHours, mtbf, mttr } from './kpi';
import { costosPeriodoPorActivo } from './preventive';
import { avgResponse, makeSchedOf } from './schedule';
import { computeReportModel, T_MISION, type ReportDataset } from './reportsData';
import { buildReportExcelBytes } from './reportsExcel';

function makeDataset(): ReportDataset {
  return {
    areas: [
      { id: 'ar-pvc', nombre: 'PVC' },
      { id: 'ar-pul', nombre: 'Pulido' },
    ],
    assets: [
      {
        id: 'a1', parent_id: null, area_id: 'ar-pvc', tag: 'PVC-01', tipo: 'Soldadora', marca: 'Urban',
        modelo: 'AKS', serie: '', anio_fab: 2020, estado: 'operativo', criticidad: 'Alta', diagnostico: '', es_componente: false,
      },
      {
        id: 'a2', parent_id: null, area_id: 'ar-pul', tag: 'PUL-01', tipo: 'Pulidora', marca: 'Bavelloni',
        modelo: 'Gemy', serie: '', anio_fab: 2019, estado: 'operativo', criticidad: 'Media', diagnostico: '', es_componente: false,
      },
    ],
    profiles: [
      { id: 'p1', nombre: 'Francisco Cáceres', email: 'f@test.cl', rol: 'mantenimiento' },
    ],
    failures: [
      {
        id: 'f1', numero: 1, tipo: 'falla', asset_id: 'a1', reportado_por: 'p1', severidad: 'urgente',
        detiene_produccion: true, inicio_detencion: '2026-10-05T08:00:00-03:00', liberacion: '2026-10-05T10:00:00-03:00',
        descripcion: 'Falla neumática', causa_inmediata: '', extra: {}, estado: 'resuelto', fotos: [],
        creado: '2026-10-05T08:00:00-03:00', fecha_inicio_solucion: '2026-10-05T08:30:00-03:00',
        nota_status: '', nota_solucion: 'OK', encargado_id: 'p1',
      },
      {
        id: 'f2', numero: 2, tipo: 'falla', asset_id: 'a1', reportado_por: 'p1', severidad: 'urgente',
        detiene_produccion: true, inicio_detencion: '2026-11-02T09:00:00-03:00', liberacion: '2026-11-02T13:00:00-03:00',
        descripcion: '[SIM] Falla sensor', causa_inmediata: '', extra: {}, estado: 'resuelto', fotos: [],
        creado: '2026-11-02T09:00:00-03:00', fecha_inicio_solucion: '2026-11-02T10:00:00-03:00',
        nota_status: '', nota_solucion: 'OK', encargado_id: 'p1',
      },
      {
        id: 'f3', numero: 3, tipo: 'hallazgo', asset_id: 'a2', reportado_por: 'p1', severidad: 'informativo',
        detiene_produccion: false, inicio_detencion: null, liberacion: null,
        descripcion: 'Ruido rodamiento', causa_inmediata: '', extra: {}, estado: 'abierto', fotos: [],
        creado: '2026-11-10T10:00:00-03:00', fecha_inicio_solucion: null,
        nota_status: '', nota_solucion: '', encargado_id: null,
      },
      // Fuera del periodo: no debe entrar
      {
        id: 'f-old', numero: 99, tipo: 'falla', asset_id: 'a2', reportado_por: 'p1', severidad: 'urgente',
        detiene_produccion: true, inicio_detencion: '2026-01-05T08:00:00-03:00', liberacion: '2026-01-05T10:00:00-03:00',
        descripcion: 'Antigua', causa_inmediata: '', extra: {}, estado: 'cerrado', fotos: [],
        creado: '2026-01-05T08:00:00-03:00', fecha_inicio_solucion: '2026-01-05T08:30:00-03:00',
        nota_status: '', nota_solucion: 'OK', encargado_id: 'p1',
      },
    ],
    plans: [
      {
        id: 'pl1', asset_id: 'a1', nombre: 'Mantención mensual PVC', tareas: ['Revisar'],
        frecuencia: 'mensual', frecuencia_dias: 30, proxima_fecha: '2026-12-10', responsable: 'p1',
      },
      {
        id: 'pl2', asset_id: 'a2', nombre: 'Inspección Pulido', tareas: ['Limpiar'],
        frecuencia: 'mensual', frecuencia_dias: 30, proxima_fecha: '2027-01-20', responsable: 'p1',
      },
    ],
    work_orders: [
      {
        id: 'wo1', failure_id: null, plan_id: 'pl1', asset_id: 'a1', tipo: 'preventivo',
        asignado_a: 'p1', estado: 'en_espera', descripcion: 'OT espera repuesto',
        creado: '2026-11-15T10:00:00-03:00', inicio: '2026-11-15T11:00:00-03:00', fin: null,
        motivo_espera: 'Repuesto en fabricación',
      },
      {
        id: 'wo2', failure_id: null, plan_id: 'pl2', asset_id: 'a2', tipo: 'preventivo',
        asignado_a: 'p1', estado: 'completada', descripcion: 'OT completada',
        creado: '2026-11-20T10:00:00-03:00', inicio: '2026-11-20T11:00:00-03:00', fin: '2026-11-20T14:00:00-03:00',
      },
    ],
    preventive_interventions: [],
    cost_docs: [
      { id: 'c1', tipo: 'factura', numero: '100', proveedor: 'Prov A', monto: 120000, fecha: '2026-10-06', failure_id: 'f1', work_order_id: null, archivo: null },
      { id: 'c2', tipo: 'compra', numero: '200', proveedor: 'Prov B', monto: 80000, fecha: '2026-11-16', failure_id: null, work_order_id: 'wo1', archivo: null },
      { id: 'c3', tipo: 'factura', numero: '300', proveedor: 'Forel', monto: 1500000, fecha: '2026-11-01', failure_id: null, work_order_id: null, archivo: null },
    ],
  };
}

describe('reportsExcel', () => {
  const from = '2026-09-22';
  const to = '2026-12-21';
  const now = new Date('2026-12-21T14:00:00-03:00');
  const valorFallas = new Map([['f1', { valor: 15000 }]]);
  const valorOrdenes = new Map([['wo2', { valor: 5000 }]]);

  it('calcula los mismos KPI que Reportes (kpi.ts, schedule.ts, preventive.ts)', () => {
    const data = makeDataset();
    const model = computeReportModel({ data, from, to, valorFallas, valorOrdenes, now });

    const f0 = new Date(`${from}T00:00:00`);
    const t0 = new Date(`${to}T23:59:59`);
    const schedOf = makeSchedOf(data.assets, data.areas);
    const fs = data.failures.filter((f) => { const d = new Date(f.creado); return d >= f0 && d <= t0; });
    const periodIds = new Set(fs.map((f) => f.id));
    const costosByAsset = costosPeriodoPorActivo(data.cost_docs, periodIds, data.failures, data.work_orders, from, to);

    const expectedM = mttr(fs, schedOf);
    const expectedB = mtbf(fs, f0, t0, now, schedOf);
    const expectedD = availability(expectedB, expectedM);
    const expectedR = avgResponse(fs, schedOf);
    const expectedDown = fs.reduce((s, f) => s + downtimeHours(f, now, schedOf(f)), 0);
    const expectedCost = [...costosByAsset.values()].reduce((s, v) => s + v, 0);

    expect(model.global.fallas).toBe(3);
    expect(model.global.mttr).toBeCloseTo(expectedM!, 6);
    expect(model.global.mtbf).toBeCloseTo(expectedB!, 6);
    expect(model.global.disp).toBeCloseTo(expectedD!, 6);
    expect(model.global.resp).toBeCloseTo(expectedR!, 6);
    expect(model.global.down).toBeCloseTo(expectedDown, 6);
    expect(model.global.cost).toBe(expectedCost);
    expect(model.global.rep).toBe(20000);
    expect(model.unlinkedCosts).toHaveLength(1);
    expect(model.global.Rt).toBeCloseTo(Math.exp(-T_MISION / expectedB!), 6);
  });

  it('genera el libro Excel con 8 hojas, autofiltros, hoja oculta y 6 gráficos OOXML', () => {
    const data = makeDataset();
    const bytes = buildReportExcelBytes({ data, from, to, valorFallas, valorOrdenes, now });

    // Verifica legibilidad con SheetJS
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual([
      'Portada',
      'Resumen por área',
      'Detalle por activo',
      'Registro de fallas',
      'Preventivo',
      'Confiabilidad',
      'Gráficos',
      'Datos gráficos',
    ]);

    // Verifica estructura interna del zip OOXML
    const entries = unzipSync(bytes);
    const workbookXml = strFromU8(entries['xl/workbook.xml']);
    expect(workbookXml).toContain('name="Datos gráficos" sheetId="8" state="hidden"');
    expect(workbookXml).toContain('activeTab="0"');
    expect(workbookXml).toContain('_xlnm._FilterDatabase');

    // Autofiltros en las 5 hojas de tablas (sheets 2..6)
    for (const idx of [2, 3, 4, 5, 6]) {
      const sheetXml = strFromU8(entries[`xl/worksheets/sheet${idx}.xml`]);
      expect(sheetXml).toContain('<autoFilter ref="');
    }

    // Dibujo y los 6 gráficos nativos
    expect(entries['xl/worksheets/_rels/sheet7.xml.rels']).toBeDefined();
    expect(entries['xl/drawings/drawing1.xml']).toBeDefined();
    expect(entries['xl/drawings/_rels/drawing1.xml.rels']).toBeDefined();

    const expectedTitles = [
      'Fallas y hallazgos por área',
      'Pareto de fallas por activo',
      'Disponibilidad por área (%)',
      'MTBF y MTTR por área',
      'Costos por área (documentos y repuestos aparte)',
      'Cumplimiento preventivo por área (%)',
    ];
    expectedTitles.forEach((title, i) => {
      const chartKey = `xl/charts/chart${i + 1}.xml`;
      expect(entries[chartKey]).toBeDefined();
      const xml = strFromU8(entries[chartKey]);
      expect(xml).toContain(title);
      expect(xml).toContain("'Datos gráficos'!");
    });

    // Portada incluye advertencia dinámica de costo sin asociar y semáforo azul en Preventivo
    const portadaXml = strFromU8(entries['xl/worksheets/sheet1.xml']);
    expect(portadaXml).toContain('Forel');
    expect(portadaXml).toContain('[SIM]');
    const prevXml = strFromU8(entries['xl/worksheets/sheet5.xml']);
    expect(prevXml).toContain('Azul · En espera');
  });

  it('maneja un periodo sin registros generando un Excel válido', () => {
    const data = makeDataset();
    const bytes = buildReportExcelBytes({
      data,
      from: '2025-01-01',
      to: '2025-01-31',
      valorFallas: new Map(),
      valorOrdenes: new Map(),
      now,
    });
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toHaveLength(8);
    const entries = unzipSync(bytes);
    expect(entries['xl/charts/chart1.xml']).toBeDefined();
    expect(entries['xl/charts/chart6.xml']).toBeDefined();
  });
});
