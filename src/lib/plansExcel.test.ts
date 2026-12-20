import { describe, expect, it } from 'vitest';
import { leerHojaPlanes, parsearFechaExcel, parsearTareas, planificarPlanes } from './plansExcel';
import type { Asset, Plan, Profile } from './types';

const assets: Asset[] = [
  { id: 'a-1', parent_id: null, area_id: 'ar-1', tag: 'PF-CM1-AT01', tipo: 'Compresor', marca: 'Atlas', modelo: '', serie: '', anio_fab: 2020, estado: 'operativo', criticidad: 'A', diagnostico: '', es_componente: false },
  { id: 'a-2', parent_id: null, area_id: 'ar-1', tag: '3.2t', tipo: 'Grúa puente', marca: 'Inamar', modelo: '', serie: '', anio_fab: 2010, estado: 'operativo', criticidad: 'B', diagnostico: '', es_componente: false },
  { id: 'a-3', parent_id: null, area_id: 'ar-1', tag: '3.2t', tipo: 'Grúa puente', marca: 'Inamar', modelo: '', serie: '', anio_fab: 2010, estado: 'operativo', criticidad: 'B', diagnostico: '', es_componente: false },
];

const profiles: Profile[] = [
  { id: 'p-1', nombre: 'Julio Bustos', email: 'jb@glasstech.cl', rol: 'mantenimiento' },
  { id: 'p-2', nombre: 'Francisco Cáceres', email: 'admin@glasstech.cl', rol: 'admin' },
  { id: 'p-3', nombre: 'Francisco Cáceres', email: 'mant@glasstech.cl', rol: 'mantenimiento' },
];

describe('plansExcel', () => {
  it('parsea fechas en varios formatos y tareas por línea o punto y coma', () => {
    expect(parsearFechaExcel('15-01-2027')).toBe('2027-01-15');
    expect(parsearFechaExcel('2027-02-28')).toBe('2027-02-28');
    expect(parsearFechaExcel(new Date(Date.UTC(2027, 5, 10)))).toBe('2027-06-10');
    expect(parsearFechaExcel(46402)).toBe('2027-01-15');
    expect(parsearTareas('Revisar aceite\nLimpiar filtros; Verificar presión')).toEqual([
      'Revisar aceite',
      'Limpiar filtros',
      'Verificar presión',
    ]);
  });

  it('valida TAG único, rechaza TAG repetido/inexistente, desambigua responsable y soporta actualización por código', () => {
    const aoa: unknown[][] = [
      ['PLANES PREVENTIVOS'],
      ['Código plan (opcional)', 'TAG', 'Nombre del plan', 'Tareas', 'Frecuencia', 'Próxima fecha', 'Responsable', 'Observaciones'],
      ['PREV-001', 'PF-CM1-AT01', 'Revisión semanal compresor', 'Drenar condensado; Revisar presión', 'Semanal', '20-01-2027', 'Francisco Cáceres (Mantenimiento)', 'Nuevo'],
      ['PREV-EXISTE', 'PF-CM1-AT01', 'Lubricación mensual', 'Revisar aceite', 'Mensual', '15-02-2027', 'Julio Bustos', 'Actualizado'],
      ['', '3.2t', 'Inspección grúa', 'Revisar gancho', 'Trimestral', '01-03-2027', 'Julio Bustos', ''],
      ['', 'NO-EXISTE', 'Plan inválido', 'Tarea', 'Anual', '01-06-2027', '', ''],
      ['', 'PF-CM1-AT01', 'Plan con responsable ambiguo', 'Tarea', 'Mensual', '01-04-2027', 'Francisco Cáceres', ''],
      ['', 'PF-CM1-AT01', 'Revisión por condición', 'Termografía', 'Imprevistos', '', 'Julio Bustos', ''],
      ['', 'PF-CM1-AT01', 'EJEMPLO - borrar: test', 'Tarea', 'Mensual', '01-04-2027', '', ''],
    ];

    const leido = leerHojaPlanes(aoa);
    expect(leido.error).toBeUndefined();
    expect(leido.filas).toHaveLength(7);

    const existing: Plan[] = [
      {
        id: 'plan-old',
        codigo: 'PREV-EXISTE',
        asset_id: 'a-1',
        nombre: 'Lubricación mensual',
        tareas: ['Revisar aceite'],
        frecuencia: 'mensual',
        frecuencia_dias: 30,
        proxima_fecha: '2027-01-15',
        responsable: 'p-1',
        observaciones: '',
      },
    ];

    let seq = 1;
    const res = planificarPlanes(leido.filas, existing, assets, profiles, () => `new-${seq++}`);

    expect(res[0].accion).toBe('nuevo');
    expect(res[0].row?.frecuencia).toBe('semanal');
    expect(res[0].row?.responsable).toBe('p-3');

    expect(res[1].accion).toBe('actualizado');
    expect(res[1].id).toBe('plan-old');
    expect(res[1].cambios).toContain('Próxima fecha');

    expect(res[2].accion).toBe('error');
    expect(res[2].error).toMatch(/repetido/i);

    expect(res[3].accion).toBe('error');
    expect(res[3].error).toMatch(/no existe/i);

    expect(res[4].accion).toBe('error');
    expect(res[4].error).toMatch(/repetido/i);

    expect(res[5].accion).toBe('nuevo');
    expect(res[5].row?.frecuencia).toBe('imprevistos');
    expect(res[5].row?.proxima_fecha).toBeNull();

    expect(res[6].accion).toBe('error');
    expect(res[6].error).toMatch(/ejemplo/i);
  });
});
