import { describe, expect, it } from 'vitest';
import {
  avisosPreventivosPendientes,
  calcularSemaforo,
  costoAssetId,
  costosPeriodoPorActivo,
  otEditable,
  tieneOtAbierta,
} from './preventive';
import { repuestosOtEditables, valorPorOrden } from './inventory';
import type { CostDoc, Failure, InventoryMovement, Plan, WorkOrder } from './types';

const basePlan: Plan = {
  id: 'p-1',
  asset_id: 'a-1',
  nombre: 'Lubricación mensual',
  tareas: ['Revisar aceite'],
  frecuencia: 'mensual',
  frecuencia_dias: 30,
  proxima_fecha: '2026-12-10',
  responsable: 'u-1',
};

const makeWo = (overrides: Partial<WorkOrder> = {}): WorkOrder => ({
  id: 'wo-1',
  failure_id: null,
  plan_id: 'p-1',
  asset_id: 'a-1',
  tipo: 'preventivo',
  asignado_a: 'u-1',
  estado: 'en_curso',
  descripcion: 'Lubricación mensual',
  creado: '2026-12-15T10:00:00Z',
  inicio: '2026-12-15T11:00:00Z',
  fin: null,
  ...overrides,
});

describe('Órdenes de trabajo: estado En espera y semáforo azul', () => {
  it('una OT en_espera cuenta como OT abierta del plan', () => {
    const wo = makeWo({ estado: 'en_espera', motivo_espera: 'Esperando rodamiento crítico' });
    expect(tieneOtAbierta('p-1', [wo])?.id).toBe('wo-1');
  });

  it('cuando la OT abierta está en_espera, el semáforo es azul (espera) aunque el plan esté vencido', () => {
    const woEspera = makeWo({ estado: 'en_espera', motivo_espera: 'Compra de sello' });
    // Hoy 2026-12-21 vs proxima_fecha 2026-12-10: sin espera sería rojo (-11 d)
    const sinEspera = calcularSemaforo(basePlan, '2026-12-21', makeWo({ estado: 'en_curso' }));
    expect(sinEspera.estado).toBe('rojo');
    expect(sinEspera.badge).toBe('bad');

    const conEspera = calcularSemaforo(basePlan, '2026-12-21', woEspera);
    expect(conEspera.estado).toBe('espera');
    expect(conEspera.badge).toBe('info');
    expect(conEspera.etiqueta).toBe('En espera');
    expect(conEspera.dias).toBe(-11);
  });

  it('pausa los avisos preventivos mientras la OT del plan esté en_espera y los retoma al volver a en_curso', () => {
    const woEspera = makeWo({ estado: 'en_espera' });
    expect(avisosPreventivosPendientes(basePlan, '2026-12-21', woEspera)).toEqual([]);

    const woCurso = makeWo({ estado: 'en_curso' });
    const avisos = avisosPreventivosPendientes(basePlan, '2026-12-21', woCurso);
    expect(avisos.length).toBe(1);
    expect(avisos[0].nivel).toBe('rojo');
  });
});

describe('Permisos de edición en OT según estado y rol', () => {
  it('mientras esté pendiente, en_curso o en_espera puede editar Mantención y gestores, no supervisor', () => {
    for (const st of ['pendiente', 'en_curso', 'en_espera'] as const) {
      expect(otEditable(st, 'mantenimiento')).toBe(true);
      expect(otEditable(st, 'planificador')).toBe(true);
      expect(otEditable(st, 'jefe_mantencion')).toBe(true);
      expect(otEditable(st, 'gerencia_operaciones')).toBe(true);
      expect(otEditable(st, 'admin')).toBe(true);
      expect(otEditable(st, 'supervisor')).toBe(false);

      expect(repuestosOtEditables(st, 'mantenimiento')).toBe(true);
      expect(repuestosOtEditables(st, 'supervisor')).toBe(false);
    }
  });

  it('cuando la OT está completada queda solo lectura para mantenimiento y editable solo para gestores', () => {
    expect(otEditable('completada', 'mantenimiento')).toBe(false);
    expect(otEditable('completada', 'supervisor')).toBe(false);
    expect(otEditable('completada', 'planificador')).toBe(true);
    expect(otEditable('completada', 'jefe_mantencion')).toBe(true);
    expect(otEditable('completada', 'gerencia_operaciones')).toBe(true);
    expect(otEditable('completada', 'admin')).toBe(true);

    expect(repuestosOtEditables('completada', 'mantenimiento')).toBe(false);
    expect(repuestosOtEditables('completada', 'planificador')).toBe(true);
    expect(repuestosOtEditables('completada', 'admin')).toBe(true);
  });
});

describe('Costos asociados por OT (Costos OPEX y Reportes sin duplicar)', () => {
  const failures: Pick<Failure, 'id' | 'asset_id'>[] = [
    { id: 'f-1', asset_id: 'a-1' },
  ];
  const workOrders: Pick<WorkOrder, 'id' | 'asset_id'>[] = [
    { id: 'wo-1', asset_id: 'a-1' },
    { id: 'wo-2', asset_id: 'a-2' },
  ];
  const docs: Pick<CostDoc, 'failure_id' | 'work_order_id' | 'monto' | 'fecha'>[] = [
    { failure_id: 'f-1', work_order_id: null, monto: 100000, fecha: '2026-12-10' },
    { failure_id: null, work_order_id: 'wo-1', monto: 50000, fecha: '2026-12-18' },
    { failure_id: null, work_order_id: 'wo-2', monto: 75000, fecha: '2026-12-19' },
    // Fuera de rango para Reportes
    { failure_id: null, work_order_id: 'wo-2', monto: 20000, fecha: '2026-01-05' },
    // Si por error trajera ambos vínculos, no se duplica
    { failure_id: 'f-1', work_order_id: 'wo-1', monto: 30000, fecha: '2026-12-11' },
  ];

  it('costoAssetId resuelve el activo de fallas y de OT sin duplicar', () => {
    expect(costoAssetId(docs[0], failures, workOrders)).toBe('a-1');
    expect(costoAssetId(docs[1], failures, workOrders)).toBe('a-1');
    expect(costoAssetId(docs[2], failures, workOrders)).toBe('a-2');
    expect(costoAssetId(docs[4], failures, workOrders)).toBe('a-1');
    expect(costoAssetId({ failure_id: null, work_order_id: null }, failures, workOrders)).toBeNull();
  });

  it('costosPeriodoPorActivo suma costos de fallas del periodo y OT del periodo sin duplicar', () => {
    const map = costosPeriodoPorActivo(
      docs,
      new Set(['f-1']),
      failures,
      workOrders,
      '2026-12-01',
      '2026-12-31',
    );
    // a-1: 100000 (f-1) + 50000 (wo-1) + 30000 (f-1+wo-1, contado una sola vez) = 180000
    expect(map.get('a-1')).toBe(180000);
    // a-2: 75000 (wo-2 en diciembre; el de enero queda fuera)
    expect(map.get('a-2')).toBe(75000);
  });
});

describe('Valor de repuestos consumidos por OT', () => {
  it('calcula el neto descontando devoluciones (anula_id) y marca sin_valor', () => {
    const movs: InventoryMovement[] = [
      { id: 'm1', item_id: 'i1', tipo: 'consumo', cantidad: -2, failure_id: null, work_order_id: 'wo-1', valor_unitario: 15000, nota: '', autor: 'u1', creado: '2026-12-20T10:00:00Z' },
      { id: 'm2', item_id: 'i2', tipo: 'consumo', cantidad: -1, failure_id: null, work_order_id: 'wo-1', valor_unitario: 8000, nota: '', autor: 'u1', creado: '2026-12-20T10:05:00Z' },
      { id: 'm3', item_id: 'i2', tipo: 'ajuste', cantidad: 1, failure_id: null, work_order_id: 'wo-1', valor_unitario: 8000, nota: 'Quitado de la OT', autor: 'u1', creado: '2026-12-20T10:10:00Z', anula_id: 'm2' },
      { id: 'm4', item_id: 'i3', tipo: 'consumo', cantidad: -1, failure_id: null, work_order_id: 'wo-2', valor_unitario: null, nota: '', autor: 'u1', creado: '2026-12-20T10:15:00Z' },
    ];
    const v = valorPorOrden(movs);
    expect(v.get('wo-1')).toEqual({ valor: 30000, sin_valor: false });
    expect(v.get('wo-2')).toEqual({ valor: 0, sin_valor: true });
  });
});
