import { describe, expect, it } from 'vitest';
import {
  aniosDisponibles, avanceTareas, faltante, filtrarCapex, nuevoActivoDesde, proyectoEnBlanco, qrPendientes, respaldoActivo, resumenCapex,
  usoPresupuesto, validarReemplazo, valorRecursoBodega, parseMonto, permisosCapex, puedeMarcarEtiquetado, etiquetaMovCapex, anioActualChile,
} from './capex';
import { hojasCapex } from './capexExcel';
import type { Asset, CapexDoc, CapexProject, CapexResource, CapexTask, Failure } from './types';

const proj = (o: Partial<CapexProject>): CapexProject => ({ ...proyectoEnBlanco(o.id ?? 'p', o.anio ?? 2027, null), titulo: 'Proyecto', ...o });
const task = (o: Partial<CapexTask>): CapexTask => ({ id: 't', project_id: 'p1', titulo: 'T', responsable_id: null, fecha_plan: null, fecha_real: null, estado: 'pendiente', orden: 0, nota: '', creado: '2027-01-01', ...o });
const res = (o: Partial<CapexResource>): CapexResource => ({ id: 'r', project_id: 'p1', origen: 'bodega', item_id: 'i1', descripcion: '', categoria: '', unidad: 'un', cantidad_planificada: 1, cantidad_consumida: 0,
  estado: 'planificado', costo_unitario_est: null, costo_unitario_real: null, proveedor: '', movement_id: null, nota: '', creado: '2027-01-01', ...o });
const doc = (o: Partial<CapexDoc>): CapexDoc => ({ id: 'd', project_id: 'p1', tipo: 'factura', numero: '', proveedor: '', descripcion: '', monto: 0, fecha: '2027-03-01', archivo: null, creado_por: null, creado: '2027-03-01', ...o });
const asset = (o: Partial<Asset>): Asset => ({ id: 'a1', parent_id: null, area_id: 'ar1', tag: 'HT-01', tipo: 'Horno', marca: '', modelo: '', serie: '', anio_fab: 2001, estado: 'operativo', criticidad: 'A1', diagnostico: '', es_componente: false, ...o });

describe('avance de tareas', () => {
  it('completada = 1, en curso = 0,5, pendiente = 0; sin tareas → null', () => {
    expect(avanceTareas([])).toBeNull();
    expect(avanceTareas([task({ estado: 'completada' }), task({ estado: 'en_curso' }), task({}), task({})])).toBe(38);
    expect(avanceTareas([task({ estado: 'completada' }), task({ estado: 'completada' })])).toBe(100);
  });
});

describe('KPIs anuales', () => {
  const ps = [
    proj({ id: 'p1', estado: 'aprobado', presupuesto_estimado: 1000, presupuesto_aprobado: 900 }),
    proj({ id: 'p2', estado: 'propuesto', presupuesto_estimado: 500, presupuesto_aprobado: 400 }),
    proj({ id: 'p3', estado: 'completado', presupuesto_estimado: 200, presupuesto_aprobado: 250 }),
    proj({ id: 'p4', estado: 'cancelado', presupuesto_estimado: 9999 }),
  ];
  const ts = [task({ project_id: 'p1', estado: 'completada' }), task({ project_id: 'p1' })];
  const rs = [res({ project_id: 'p1', estado: 'retirado', cantidad_consumida: 2, costo_unitario_real: 50 }), res({ project_id: 'p1', estado: 'retirado', cantidad_consumida: 1, costo_unitario_real: null }),
    res({ project_id: 'otro', estado: 'retirado', cantidad_consumida: 10, costo_unitario_real: 10 })];
  const ds = [doc({ project_id: 'p1', tipo: 'factura', monto: 300 }), doc({ project_id: 'p1', tipo: 'gasto', monto: 50 }), doc({ project_id: 'p1', tipo: 'orden_compra', monto: 700 }),
    doc({ project_id: 'p2', tipo: 'cotizacion', monto: 450 }), doc({ project_id: 'otro', tipo: 'factura', monto: 1e6 })];
  const k = resumenCapex(ps, ts, rs, ds);
  it('proyectado sin cancelados; aprobado solo de proyectos aprobados/en ejecución/completados', () => {
    expect(k.proyectado).toBe(1700);
    expect(k.aprobado).toBe(1150);
  });
  it('ejecutado real = facturas + gastos; OC como comprometido; cotizaciones no suman; solo de la cartera', () => {
    expect(k.ejecutado).toBe(350);
    expect(k.comprometido).toBe(700);
  });
  it('valor de bodega aparte, y avisa ítems sin valor unitario', () => {
    expect(k.bodega).toBe(100);
    expect(k.sinValorBodega).toBe(true);
  });
  it('completados y avance promedio (completado = 100%)', () => {
    expect(k.completados).toBe(1);
    expect(k.activos).toBe(3);
    expect(k.avance).toBe(Math.round((50 + 0 + 100) / 3));
  });
  it('uso del presupuesto: contra aprobado, o estimado si no hay', () => {
    expect(usoPresupuesto({ presupuesto_estimado: 1000, presupuesto_aprobado: 500 }, 250)).toBe(50);
    expect(usoPresupuesto({ presupuesto_estimado: 1000, presupuesto_aprobado: null }, 250)).toBe(25);
    expect(usoPresupuesto({ presupuesto_estimado: 0, presupuesto_aprobado: null }, 250)).toBeNull();
  });
});

describe('faltantes de bodega', () => {
  it('solo para repuestos/insumos planificados de bodega', () => {
    expect(faltante(res({ cantidad_planificada: 5 }), { stock: 2, tipo: 'Suministro/Repuesto' })).toBe(3);
    expect(faltante(res({ cantidad_planificada: 1 }), { stock: 2, tipo: 'Insumo/Consumible' })).toBe(0);
    expect(faltante(res({ cantidad_planificada: 5 }), { stock: 0, tipo: 'Herramienta' })).toBe(0);
    expect(faltante(res({ cantidad_planificada: 5, estado: 'retirado' }), { stock: 0, tipo: 'Suministro/Repuesto' })).toBe(0);
    expect(faltante(res({ origen: 'compra_directa', cantidad_planificada: 5 }), { stock: 0, tipo: 'Suministro/Repuesto' })).toBe(0);
    expect(faltante(res({}), undefined)).toBe(0);
  });
  it('valor retirado solo cuenta lo retirado de bodega', () => {
    expect(valorRecursoBodega(res({ estado: 'retirado', cantidad_consumida: 3, costo_unitario_real: 10 }))).toBe(30);
    expect(valorRecursoBodega(res({ estado: 'usado', cantidad_consumida: 0, costo_unitario_real: 10 }))).toBe(0);
    expect(valorRecursoBodega(res({ origen: 'compra_directa', estado: 'retirado', cantidad_consumida: 3, costo_unitario_real: 10 }))).toBe(0);
  });
});

describe('reemplazo de activos', () => {
  const p = proj({ tipo: 'reemplazo', asset_id: 'a1' });
  it('valida tipo, activo antiguo, estado final y activo nuevo', () => {
    expect(validarReemplazo(p, 'desincorporado', 'a2')).toBeNull();
    expect(validarReemplazo(p, 'fuera_servicio', 'a2')).toBeNull();
    expect(validarReemplazo(p, 'operativo', 'a2')).toMatch(/Desincorporado o Fuera de servicio/);
    expect(validarReemplazo(p, 'desincorporado', null)).toMatch(/activo nuevo/);
    expect(validarReemplazo(p, 'desincorporado', 'a1')).toMatch(/distinto/);
    expect(validarReemplazo({ ...p, asset_id: null }, 'desincorporado', 'a2')).toMatch(/activo que se reemplaza/);
    expect(validarReemplazo({ ...p, tipo: 'overhaul' }, 'desincorporado', 'a2')).toMatch(/Reemplazo de activo/);
  });
  it('el activo nuevo hereda área, tipo, padre y criticidad, con historial limpio y QR pendiente', () => {
    const n = nuevoActivoDesde(asset({ parent_id: 'linea', serie: 'X1', marca: 'Vieja' }), 'nuevo', null);
    expect(n).toMatchObject({ id: 'nuevo', parent_id: 'linea', area_id: 'ar1', tipo: 'Horno', criticidad: 'A1', tag: '', marca: '', serie: '', estado: 'operativo', qr_pendiente: true });
    expect(nuevoActivoDesde(undefined, 'n2', 'ar9').area_id).toBe('ar9');
  });
  it('detecta activos con Tag/QR pendiente', () => {
    expect(qrPendientes([asset({ id: 'x' }), asset({ id: 'y', qr_pendiente: true }), asset({ id: 'z', qr_pendiente: false })]).map((a) => a.id)).toEqual(['y']);
  });
});

describe('respaldo histórico del activo', () => {
  const f = (o: Partial<Failure>): Failure => ({ id: 'f', numero: 1, tipo: 'falla', asset_id: 'a1', reportado_por: 'u', severidad: 'urgente', detiene_produccion: false, inicio_detencion: null, liberacion: null,
    descripcion: '', causa_inmediata: '', extra: {}, estado: 'cerrado', fotos: [], creado: '2026-01-01T00:00:00Z', fecha_inicio_solucion: null, nota_status: '', nota_solucion: '', encargado_id: null, ...o });
  it('cuenta fallas, detenciones, horas, OPEX de documentos y repuestos de sus fallas', () => {
    const fs = [f({ id: 'f1', detiene_produccion: true, inicio_detencion: '2026-01-01T08:00:00Z', liberacion: '2026-01-01T12:00:00Z' }), f({ id: 'f2' }), f({ id: 'f3', asset_id: 'otro' })];
    const r = respaldoActivo('a1', fs, [{ failure_id: 'f1', monto: 1000 }, { failure_id: 'f3', monto: 5 }, { failure_id: null, monto: 7 }], new Map([['f2', { valor: 200 }], ['f3', { valor: 9 }]]));
    expect(r).toMatchObject({ fallas: 2, detenciones: 1, opex: 1000, repuestos: 200, total: 1200 });
    expect(r.horasDetencion).toBeCloseTo(4);
  });
});

describe('cartera: años y filtros', () => {
  it('años 2026–2030, el actual y los que tengan proyectos', () => {
    expect(aniosDisponibles([{ anio: 2033 }], 2026)).toEqual([2026, 2027, 2028, 2029, 2030, 2033]);
  });
  it('filtra por año, tipo, estado y texto (incluye TAG del activo); ordena por prioridad', () => {
    const ps = [proj({ id: '1', anio: 2027, prioridad: 'baja', titulo: 'B' }), proj({ id: '2', anio: 2027, prioridad: 'alta', titulo: 'Overhaul', asset_id: 'a1' }), proj({ id: '3', anio: 2028, tipo: 'reemplazo' })];
    const base = { anio: 2027 as const, area: '', tipo: '', prioridad: '', estado: '', q: '' };
    expect(filtrarCapex(ps, base).map((p) => p.id)).toEqual(['2', '1']);
    expect(filtrarCapex(ps, { ...base, anio: 'todos', tipo: 'reemplazo' }).map((p) => p.id)).toEqual(['3']);
    expect(filtrarCapex(ps, { ...base, q: 'ht-01' }, [{ id: 'a1', tag: 'HT-01' }]).map((p) => p.id)).toEqual(['2']);
  });
});

describe('exportación Excel del plan', () => {
  it('trae las 5 hojas con encabezados y solo filas de los proyectos exportados', () => {
    const ps = [proj({ id: 'p1', titulo: 'Overhaul HT-01', presupuesto_estimado: 1000, asset_id: 'a1' })];
    const hojas = hojasCapex('Plan CAPEX · 2027', ps, [task({ project_id: 'p1', titulo: 'Desmontaje' }), task({ project_id: 'otro' })], [res({ project_id: 'p1', descripcion: 'Rodamiento' })],
      [doc({ project_id: 'p1', monto: 300 }), doc({ project_id: 'otro', monto: 1 })], { areas: [], assets: [{ id: 'a1', tag: 'HT-01', tipo: 'Horno' }], profiles: [], items: [{ id: 'i1', codigo: 'REP-1' }] }, '2027-01-02');
    expect(hojas.map((h) => h.nombre)).toEqual(['Resumen', 'Proyectos', 'Tareas', 'Recursos', 'Documentos']);
    expect(hojas[1].filas[0][0]).toBe('Año');
    expect(hojas[1].filas[1]).toEqual(expect.arrayContaining([2027, 'Overhaul HT-01', 'HT-01', 1000, 300]));
    expect(hojas[2].filas).toHaveLength(2);
    expect(hojas[3].filas[1]).toEqual(expect.arrayContaining(['Bodega', 'REP-1', 'Rodamiento']));
    expect(hojas[4].filas).toHaveLength(2);
    expect(hojas[0].filas).toEqual(expect.arrayContaining([['Presupuesto proyectado', 1000], ['Ejecutado real (facturas y gastos)', 300]]));
    hojas.forEach((h) => h.anchos && expect(h.anchos.length).toBeGreaterThanOrEqual(Math.max(...h.filas.filter((f) => f.length > 2).map((f) => f.length))));
  });
});

describe('Fase 5 · montos, área Cristales, permisos y kardex CAPEX', () => {
  it('parseMonto interpreta montos chilenos sin confundir miles y decimales', () => {
    expect(parseMonto('')).toBeNull();
    expect(parseMonto('1500')).toBe(1500);
    expect(parseMonto('1.500')).toBe(1500);
    expect(parseMonto('1.500.000')).toBe(1500000);
    expect(parseMonto('1.500,50')).toBe(1500.5);
    expect(parseMonto('1500,5')).toBe(1500.5);
    expect(parseMonto('1500.50')).toBe(1500.5);
    expect(parseMonto('$ 2.300')).toBe(2300);
    expect(Number.isNaN(parseMonto('abc'))).toBe(true);
    expect(Number.isNaN(parseMonto('-5'))).toBe(true);
  });

  const areas = [
    { id: 'cr', nombre: 'Cristales', parent_id: null }, { id: 'pu', nombre: 'Pulido', parent_id: 'cr' }, { id: 'co', nombre: 'Corte', parent_id: 'cr' },
    { id: 'sf', nombre: 'Sunflex', parent_id: null },
  ];
  it('filtrar por Cristales incluye proyectos de sus subáreas y los que heredan el área del activo', () => {
    const ps = [
      proj({ id: 'a', area_id: 'cr' }), proj({ id: 'b', area_id: 'pu' }), proj({ id: 'c', area_id: null, asset_id: 'x' }),
      proj({ id: 'd', area_id: 'sf' }),
    ];
    const f = { anio: 'todos' as const, area: 'cr', tipo: '', prioridad: '', estado: '', q: '' };
    expect(filtrarCapex(ps, f, [{ id: 'x', tag: 'X', area_id: 'co' }], areas).map((p) => p.id).sort()).toEqual(['a', 'b', 'c']);
    expect(filtrarCapex(ps, { ...f, area: 'pu' }, [], areas).map((p) => p.id)).toEqual(['b']);
  });

  it('permisos: gestores todo; Mantenimiento solo ejecución en proyecto activo; Supervisor solo lectura', () => {
    const activo = { estado: 'en_ejecucion' as const }; const cerrado = { estado: 'completado' as const }; const canc = { estado: 'cancelado' as const };
    for (const g of ['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador']) {
      expect(permisosCapex(g, cerrado)).toMatchObject({ proyecto: true, documentos: true, reemplazo: true, ejecucion: true, devolverCerrado: true });
      expect(puedeMarcarEtiquetado(g)).toBe(true);
    }
    expect(permisosCapex('mantenimiento', activo)).toMatchObject({ proyecto: false, documentos: false, reemplazo: false, ejecucion: true, devolverCerrado: false });
    expect(permisosCapex('mantenimiento', cerrado).ejecucion).toBe(false);
    expect(permisosCapex('mantenimiento', canc).ejecucion).toBe(false);
    expect(puedeMarcarEtiquetado('mantenimiento')).toBe(false);
    for (const p of [activo, cerrado, canc]) expect(permisosCapex('supervisor', p)).toMatchObject({ proyecto: false, documentos: false, reemplazo: false, ejecucion: false, devolverCerrado: false });
    expect(puedeMarcarEtiquetado('supervisor')).toBe(false);
  });

  it('etiqueta los movimientos CAPEX del kardex', () => {
    expect(etiquetaMovCapex({ tipo: 'consumo' })[0]).toBe('Consumo en CAPEX');
    expect(etiquetaMovCapex({ tipo: 'uso' })[0]).toBe('Uso en CAPEX (sin descuento)');
    expect(etiquetaMovCapex({ tipo: 'ajuste', anula_id: 'm1' })[0]).toBe('Devuelto desde CAPEX');
  });

  it('el año en curso se calcula en hora de Chile', () => {
    expect(anioActualChile(new Date('2027-01-01T01:30:00Z'))).toBe(2026);
  });
});
