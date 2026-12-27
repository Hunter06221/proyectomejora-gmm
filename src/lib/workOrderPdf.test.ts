import { describe, expect, it } from 'vitest';
import { construirInforme, fechaHoraChile, numeroOt, rutaInforme } from './workOrderPdf';
import { hoyLocalIso, inferirFrecuencia, otEditable } from './preventive';
import { repuestosOtEditables, valorPorOrden } from './inventory';
import { rutaPermitida } from './navigation';
import { areaAndDescendants } from './areas';
import type { Area, Asset, InventoryMovement, Plan, PreventiveIntervention, WorkOrder } from './types';

const wo: WorkOrder = {
  id: 'abcd1234-0000-4000-8000-000000000001', failure_id: null, plan_id: 'p1', asset_id: 'a1', tipo: 'preventivo',
  asignado_a: 'u2', estado: 'completada', descripcion: 'Lubricación', creado: '2026-12-20T12:00:00Z',
  inicio: '2026-12-21T12:00:00Z', fin: '2026-12-22T01:30:00Z', completado_por: 'u1', resultado: 'Se lubricó y ajustó.',
  motivo_espera: 'Esperando repuesto', espera_desde: '2026-12-21T15:00:00Z',
};
const plan: Plan = { id: 'p1', asset_id: 'a1', nombre: 'Lubricación mensual', tareas: ['Lubricar', 'Ajustar'], frecuencia_dias: 30, proxima_fecha: '2026-12-20', responsable: 'u2', codigo: 'PREV-001', frecuencia: 'mensual', observaciones: '' };
const areas: Area[] = [{ id: 'cr', nombre: 'Cristales', parent_id: null }, { id: 'pu', nombre: 'Pulido', parent_id: 'cr' }, { id: 'de', nombre: 'Destaje', parent_id: 'cr' }];
const asset: Asset = { id: 'a1', parent_id: null, area_id: 'pu', tag: 'PU-01', tipo: 'Pulidora', marca: 'Bavelloni', modelo: 'VE500', serie: '', anio_fab: null, estado: 'operativo', criticidad: '', diagnostico: '', es_componente: false };

describe('informe PDF de OT', () => {
  it('arma el contenido con identificación, equipo, ejecución, repuestos, costos y bitácora', () => {
    const movs = [
      { id: 'm1', item_id: 'i1', tipo: 'consumo', cantidad: -2, failure_id: null, work_order_id: wo.id, valor_unitario: 1500, nota: '', autor: 'u1', creado: '2026-12-21T13:00:00Z' },
      { id: 'm2', item_id: 'i1', tipo: 'ajuste', cantidad: 2, failure_id: null, work_order_id: wo.id, valor_unitario: 1500, nota: 'Quitado de la OT', autor: 'u1', creado: '2026-12-21T14:00:00Z', anula_id: 'm1' },
      { id: 'm3', item_id: 'i2', tipo: 'consumo', cantidad: '-3' as unknown as number, failure_id: null, work_order_id: wo.id, valor_unitario: '1000' as unknown as number, nota: '', autor: 'u1', creado: '2026-12-21T13:30:00Z' },
      { id: 'm4', item_id: 'i3', tipo: 'uso', cantidad: 0, failure_id: null, work_order_id: wo.id, valor_unitario: null, nota: '', autor: 'u1', creado: '2026-12-21T13:40:00Z' },
      { id: 'm5', item_id: 'i2', tipo: 'consumo', cantidad: -9, failure_id: 'f1', work_order_id: null, valor_unitario: 1, nota: '', autor: 'u1', creado: '2026-12-21T13:40:00Z' },
    ] as InventoryMovement[];
    const inf = construirInforme({
      wo, plan, asset, areas,
      profiles: [{ id: 'u1', nombre: 'Brian Reyes', email: 'b@x', rol: 'mantenimiento' }, { id: 'u2', nombre: 'Otro', email: 'o@x', rol: 'mantenimiento' }],
      comments: [
        { id: 'c2', work_order_id: wo.id, autor: 'u1', comentario: 'Segundo', estado: null, fotos: [], videos: ['v1'], creado: '2026-12-22T00:00:00Z' },
        { id: 'c1', work_order_id: wo.id, autor: 'u2', comentario: 'Primero', estado: null, fotos: ['f.jpg'], videos: [], creado: '2026-12-21T00:00:00Z' },
      ],
      costs: [
        { id: 'k1', tipo: 'compra', numero: 'F-1', proveedor: 'Prov', monto: '25000' as unknown as number, fecha: '2026-12-21', failure_id: null, work_order_id: wo.id, archivo: null },
        { id: 'k2', tipo: 'gasto', numero: '', proveedor: '', monto: 999, fecha: '2026-12-21', failure_id: 'f1', work_order_id: null, archivo: null },
      ],
      movs,
      items: [
        { id: 'i1', codigo: 'ROD-6002', descripcion: 'Rodamiento 6002', unidad: 'un' },
        { id: 'i2', codigo: 'GRASA', descripcion: 'Grasa', unidad: 'kg' },
        { id: 'i3', codigo: 'LLAVE', descripcion: 'Llave', unidad: 'un', tipo: 'Herramienta' },
      ] as never,
      emision: new Date('2026-12-22T02:00:00Z'),
    });
    expect(inf.numero).toBe('OT-ABCD1234');
    expect(inf.planCodigo).toBe('PREV-001');
    expect(inf.estado).toBe('Completada');
    expect(inf.frecuencia).toBe('Mensual');
    expect(inf.equipo).toMatchObject({ tag: 'PU-01', marca: 'Bavelloni', modelo: 'VE500', area: 'Cristales / Pulido' });
    expect(inf.ejecucion.ejecutor).toBe('Brian Reyes');
    expect(inf.ejecucion.resultado).toBe('Se lubricó y ajustó.');
    expect(inf.ejecucion.espera).toContain('Esperando repuesto');
    // El consumo devuelto no aparece; el de la falla tampoco.
    expect(inf.repuestos.map((r) => r.codigo)).toEqual(['GRASA']);
    expect(inf.totalRepuestos).toContain('3.000');
    expect(inf.herramientas).toHaveLength(1);
    expect(inf.costos).toHaveLength(1);
    expect(inf.totalCostos).toContain('25.000');
    expect(inf.comentarios.map((c) => c.texto)).toEqual(['Primero', 'Segundo']);
    expect(inf.comentarios[1].videos).toBe(1);
    expect(inf.comentarios[0].fotos).toEqual(['f.jpg']);
  });

  it('usa hora de Chile y rutas estables', () => {
    expect(numeroOt(wo.id)).toBe('OT-ABCD1234');
    expect(rutaInforme(wo.id)).toBe('ot/' + wo.id + '/informe.pdf');
    // 01:30 UTC del 22-12 es 22:30 del 21-12 en Chile (verano, UTC-3).
    expect(fechaHoraChile('2026-12-22T01:30:00Z')).toMatch(/^21-12-2026/);
  });
});

describe('reglas de Fase 4', () => {
  it('hoyLocalIso usa la fecha de Chile aunque en UTC ya sea el día siguiente', () => {
    expect(hoyLocalIso(new Date('2026-12-27T01:30:00Z'))).toBe('2026-12-26');
  });

  it('comentarios y repuestos de OT completada: solo gestores; abierta: Mantención', () => {
    expect(otEditable('completada', 'mantenimiento')).toBe(false);
    expect(otEditable('completada', 'planificador')).toBe(true);
    expect(otEditable('en_curso', 'mantenimiento')).toBe(true);
    expect(otEditable('en_curso', 'supervisor')).toBe(false);
    expect(repuestosOtEditables('completada', 'mantenimiento')).toBe(false);
    expect(repuestosOtEditables('completada', 'jefe_mantencion')).toBe(true);
    expect(repuestosOtEditables('en_espera', 'mantenimiento')).toBe(true);
    expect(repuestosOtEditables('en_curso', 'supervisor')).toBe(false);
  });

  it('la insignia de imprevistos suma planes de frecuencia imprevistos + intervenciones registradas', () => {
    const plans = [{ frecuencia: 'imprevistos' }, { frecuencia: 'mensual' }, { frecuencia_dias: 0 }] as Pick<Plan, 'frecuencia' | 'frecuencia_dias'>[];
    const interventions = [{}, {}] as PreventiveIntervention[];
    expect(plans.filter((p) => inferirFrecuencia(p) === 'imprevistos').length + interventions.length).toBe(4);
  });

  it('supervisor puede abrir /ordenes/:id (solo lectura) y el filtro de Cristales incluye subáreas', () => {
    expect(rutaPermitida('/ordenes/' + wo.id, { rol: 'supervisor', inboxEnabled: false })).toBe(true);
    expect(rutaPermitida('/ordenes/' + wo.id, { rol: 'mantenimiento', inboxEnabled: false })).toBe(true);
    expect([...areaAndDescendants('cr', areas)].sort()).toEqual(['cr', 'de', 'pu']);
  });

  it('valor por OT neto con devoluciones y numeric en texto', () => {
    const movs = [
      { id: 'm1', item_id: 'i1', tipo: 'consumo', cantidad: '-2', work_order_id: 'w1', valor_unitario: '1500' },
      { id: 'm2', item_id: 'i1', tipo: 'ajuste', cantidad: '2', work_order_id: 'w1', valor_unitario: '1500', anula_id: 'm1' },
      { id: 'm3', item_id: 'i2', tipo: 'consumo', cantidad: -1, work_order_id: 'w1', valor_unitario: null },
    ] as unknown as InventoryMovement[];
    const v = valorPorOrden(movs).get('w1')!;
    expect(v.valor).toBe(0);
    expect(v.sin_valor).toBe(true);
  });
});

describe('fecha programada congelada en el informe PDF (ajustes prueba de fuego)', () => {
  const base = { plan: { ...plan, proxima_fecha: '2027-01-07' }, asset, areas, profiles: [], comments: [], costs: [], movs: [], items: [] };
  it('usa ot.fecha_programada aunque el plan ya haya avanzado a una fecha futura', () => {
    const inf = construirInforme({ ...base, wo: { ...wo, fecha_programada: '2026-05-13' } });
    expect(inf.ejecucion.programada).toBe('13-05-2026');
  });
  it('si la OT no tiene fecha congelada, usa la próxima fecha del plan', () => {
    expect(construirInforme({ ...base, wo: { ...wo, fecha_programada: null } }).ejecucion.programada).toBe('07-01-2027');
    expect(construirInforme({ ...base, wo }).ejecucion.programada).toBe('07-01-2027');
  });
  it('sin fecha congelada ni plan con fecha, indica «Sin fecha programada»', () => {
    expect(construirInforme({ ...base, plan: { ...plan, proxima_fecha: null }, wo: { ...wo, fecha_programada: null } }).ejecucion.programada).toBe('Sin fecha programada');
  });
  it('muestra «Bimensual» cuando el plan tiene esa frecuencia', () => {
    expect(construirInforme({ ...base, plan: { ...plan, frecuencia: 'bimensual', frecuencia_dias: 60 }, wo }).frecuencia).toBe('Bimensual');
  });
});
