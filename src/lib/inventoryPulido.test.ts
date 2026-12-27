import { textoSeguro } from './inventoryExcel';
import { describe, expect, it } from 'vitest';
import { hojaLevantamiento, leerLevantamiento, lineasDeFalla, opcionesParaFalla, planificarImportacion, rackTexto, repuestosEditables, ubicacion, valorPorFalla, vincular, zonaExcel, parseZona, semaforo, superaStock, cantidadReposicion, stockBajo, enlaceReposicion } from './inventory';
import { esTablaFaltante } from './db';
import type { InventoryItem, InventoryMovement } from './types';

const item = (o: Partial<InventoryItem>): InventoryItem => ({
  id: 'x', codigo: 'X', codigo_provisional: false, tipo: 'Suministro/Repuesto', categoria_general: '', categoria_particular: '', descripcion: '', marca: '', modelo: '',
  serie_parte: '', unidad: 'un', lugar: '', rack: '', nivel: '', area: '', asset_tag: '', estado: '', requiere_calibracion: false, fecha_calibracion: null, foto: '',
  proveedor: '', valor_unitario: null, observaciones: '', umbral_rojo: null, umbral_amarillo: null, stock: 0, creado: '', actualizado: '', area_id: null, asset_id: null, ...o,
});
const mov = (o: Partial<InventoryMovement>): InventoryMovement => ({ id: 'm', item_id: 'i', tipo: 'consumo', cantidad: -1, failure_id: 'f1', valor_unitario: null, nota: '', autor: null, creado: '2026-01-01', anula_id: null, ...o });
const areas = [{ id: 'a1', nombre: 'Templado' }, { id: 'a2', nombre: 'Corte' }];
const assets = [{ id: 's1', tag: 'HT-01', area_id: 'a1' }, { id: 's2', tag: 'CT-01', area_id: 'a2' }, { id: 's3', tag: 'DUP', area_id: 'a1' }, { id: 's4', tag: 'dup', area_id: 'a2' }];

describe('esTablaFaltante: solo «tabla inexistente» cuenta como migración faltante', () => {
  it('reconoce los códigos de tabla inexistente', () => {
    expect(esTablaFaltante({ code: 'PGRST205', message: "Could not find the table 'public.inventory_items' in the schema cache" })).toBe(true);
    expect(esTablaFaltante({ code: '42P01', message: 'relation does not exist' })).toBe(true);
  });
  it('un corte de red o un permiso no es «falta la migración»', () => {
    expect(esTablaFaltante({ message: 'TypeError: Failed to fetch' })).toBe(false);
    expect(esTablaFaltante({ code: '42501', message: 'permission denied for table inventory_items' })).toBe(false);
    expect(esTablaFaltante(null)).toBe(false);
  });
});

describe('ubicación coherente', () => {
  it('código corto de rack → «Rack X» en Taller y en Bodega; nombres quedan tal cual', () => {
    expect(rackTexto('a')).toBe('Rack A');
    expect(ubicacion({ lugar: 'Bodega', rack: '5', nivel: '' })).toBe('Bodega · Rack 5');
    expect(ubicacion({ lugar: 'Taller', rack: 'Organizador 2', nivel: 'Cajón 1' })).toBe('Taller · Organizador 2 · Cajón 1');
    expect(ubicacion({ lugar: 'Bodega', rack: 'Zona B Rack 3', nivel: '' })).toBe('Bodega · Zona B Rack 3');
  });
  it('zonaExcel es la inversa de parseZona', () => {
    for (const z of ['Taller Rack A', 'Bodega Zona B Rack 3', 'Taller Organizador 2']) {
      const p = parseZona(z); expect(zonaExcel(p)).toBe(z);
    }
  });
});

describe('vincular: área por nombre y activo por TAG único', () => {
  it('encuentra área y activo', () => expect(vincular('templado', 'ht-01', areas, assets)).toEqual({ area_id: 'a1', asset_id: 's1' }));
  it('sin área en el Excel toma la del activo', () => expect(vincular('', 'CT-01', areas, assets)).toEqual({ area_id: 'a2', asset_id: 's2' }));
  it('TAG repetido o desconocido no vincula activo', () => {
    expect(vincular('', 'DUP', areas, assets)).toEqual({ area_id: null, asset_id: null });
    expect(vincular('Pañol', 'XX', areas, assets)).toEqual({ area_id: null, asset_id: null });
  });
  it('la importación agrega el vínculo y, sin coincidencia, conserva el que ya tenía el ítem', () => {
    const fila = { fila: 5, codigo: 'REP-A-0001', provisional: false, sugerido: '', cantidad: null, avisos: [], error: null };
    const data = { ...item({}), codigo: 'REP-A-0001' } as never;
    const nuevo = planificarImportacion([{ ...fila, data: { ...(data as object), area: 'Corte', asset_tag: 'CT-01' } as never }], [], () => 'n1', areas, assets);
    expect(nuevo[0].item).toMatchObject({ area_id: 'a2', asset_id: 's2' });
    const ex = item({ id: 'e1', codigo: 'REP-A-0001', area_id: 'a1', asset_id: 's1' });
    const upd = planificarImportacion([{ ...fila, data: { ...(data as object), area: '', asset_tag: '' } as never }], [ex], () => 'n2', areas, assets);
    expect(upd[0].item).not.toHaveProperty('area_id', null);
    expect(upd[0].item?.asset_id ?? 's1').toBe('s1');
  });
});

describe('repuestos de una falla con movimientos inversos', () => {
  const movs = [
    mov({ id: 'c1', cantidad: -2, valor_unitario: 1000 }),
    mov({ id: 'c2', item_id: 'j', cantidad: -1, valor_unitario: 500 }),
    mov({ id: 'r2', item_id: 'j', tipo: 'ajuste', cantidad: 1, valor_unitario: 500, anula_id: 'c2' }),
    mov({ id: 'u1', item_id: 'h', tipo: 'uso', cantidad: 0 }),
    mov({ id: 'c3', failure_id: 'f2', cantidad: -3, valor_unitario: null }),
    mov({ id: 'e1', tipo: 'entrada', cantidad: 10, failure_id: null }),
  ];
  it('lo quitado no aparece', () => {
    const l = lineasDeFalla(movs.filter((m) => m.failure_id === 'f1'));
    expect(l.consumos.map((m) => m.id)).toEqual(['c1']);
    expect(l.usos.map((m) => m.id)).toEqual(['u1']);
  });
  it('valor neto por falla (como la vista inventario_valor_fallas)', () => {
    const v = valorPorFalla(movs);
    expect(v.get('f1')).toEqual({ valor: 2000, sin_valor: false });
    expect(v.get('f2')).toEqual({ valor: 0, sin_valor: true });
    expect(v.size).toBe(2);
  });
});

describe('repuestosEditables: fallas resueltas o cerradas solo las corrige un administrador', () => {
  it('reglas por rol y estado', () => {
    expect(repuestosEditables('abierto', 'mantenimiento')).toBe(true);
    expect(repuestosEditables('resuelto', 'mantenimiento')).toBe(false);
    expect(repuestosEditables('cerrado', 'admin')).toBe(true);
    expect(repuestosEditables('abierto', 'supervisor')).toBe(false);
    expect(repuestosEditables('abierto', undefined)).toBe(false);
    for (const r of ['gerencia_operaciones', 'jefe_mantencion', 'planificador'] as const) expect(repuestosEditables('cerrado', r)).toBe(true);
    expect(repuestosEditables('cerrado', 'mantenimiento')).toBe(false);
  });
});

describe('opcionesParaFalla: selector táctil', () => {
  const items = [item({ id: '1', codigo: 'REP-0003', descripcion: 'Correa' }), item({ id: '2', codigo: 'REP-0002', descripcion: 'Rodamiento FAG', area_id: 'a1' }),
    item({ id: '3', codigo: 'REP-0001', descripcion: 'Rodamiento SKF', asset_id: 's1' })];
  it('primero lo del equipo, luego lo del área, luego por código', () => {
    expect(opcionesParaFalla(items, '', 's1', 'a1').lista.map((i) => i.id)).toEqual(['3', '2', '1']);
    expect(opcionesParaFalla(items, '', null, null).lista.map((i) => i.id)).toEqual(['3', '2', '1']);
    expect(opcionesParaFalla(items, '', 's9', null).relacionados).toBe(0);
  });
  it('busca sin tildes ni mayúsculas y respeta el máximo', () => {
    const r = opcionesParaFalla(items, 'rodamiento', null, null, 1);
    expect(r.total).toBe(2); expect(r.lista).toHaveLength(1);
  });
});

describe('Exportar Excel en el formato de la plantilla', () => {
  it('se puede volver a cargar con «Cargar Excel» (ida y vuelta)', () => {
    const its = [item({ id: '1', codigo: 'REP-MEC-0001', descripcion: 'Rodamiento', marca: 'FAG', lugar: 'Taller', rack: 'A', nivel: 'Estante 2', stock: 6, umbral_rojo: 2, umbral_amarillo: 4, valor_unitario: 1500, area_id: 'a1', asset_id: 's1' }),
      item({ id: '2', codigo: 'HER-MAN-0001', tipo: 'Herramienta', codigo_provisional: true, descripcion: 'Llave', lugar: 'Bodega', rack: 'Zona B Rack 3', stock: 1 })];
    const aoa = hojaLevantamiento(its, '2026-12-11', areas, assets);
    expect(aoa[3][2]).toBe('Código definitivo');
    const { filas, error } = leerLevantamiento(aoa);
    expect(error).toBeNull();
    const a = filas.find((f) => f.codigo === 'REP-MEC-0001')!; const b = filas.find((f) => f.codigo === 'HER-MAN-0001')!;
    expect(a).toMatchObject({ codigo: 'REP-MEC-0001', provisional: false, cantidad: 6 });
    expect(a.data).toMatchObject({ lugar: 'Taller', rack: 'A', nivel: 'Estante 2', area: 'Templado', asset_tag: 'HT-01', umbral_rojo: 2, umbral_amarillo: 4, valor_unitario: 1500 });
    expect(b).toMatchObject({ codigo: 'HER-MAN-0001', provisional: true });
    expect(b.data).toMatchObject({ tipo: 'Herramienta', lugar: 'Bodega', rack: 'Zona B Rack 3' });
  });
});

describe('Fase 3 · correcciones y decisiones aprobadas', () => {
  it('semáforo acepta numeric entregado como texto por PostgREST', () => {
    expect(semaforo('2' as unknown as number, '2.00' as unknown as number, '5' as unknown as number)).toBe('rojo');
    expect(semaforo('3.5' as unknown as number, '2' as unknown as number, '5' as unknown as number)).toBe('amarillo');
    expect(semaforo('12.50' as unknown as number, null, null)).toBe('gris');
  });
  it('cantidad mayor al stock queda bloqueada (stock nunca negativo)', () => {
    expect(superaStock(3, 2)).toBe(true);
    expect(superaStock(2, '2.00' as unknown as number)).toBe(false);
    expect(superaStock(1, 2)).toBe(false);
  });
  it('repuestos de una falla: mantenimiento solo con la falla abierta; gestores siempre; supervisor nunca', () => {
    expect(repuestosEditables('abierto', 'mantenimiento')).toBe(true);
    expect(repuestosEditables('en_revision', 'mantenimiento')).toBe(true);
    expect(repuestosEditables('resuelto', 'mantenimiento')).toBe(false);
    expect(repuestosEditables('cerrado', 'mantenimiento')).toBe(false);
    for (const r of ['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador'] as const) expect(repuestosEditables('cerrado', r)).toBe(true);
    expect(repuestosEditables('abierto', 'supervisor')).toBe(false);
  });
  it('cantidad sugerida de reposición y enlace a SOLPED de abastecimiento', () => {
    expect(cantidadReposicion({ stock: 1, umbral_rojo: 2, umbral_amarillo: 5 })).toBe(5);
    expect(cantidadReposicion({ stock: 5, umbral_rojo: 2, umbral_amarillo: 5 })).toBe(1);
    expect(cantidadReposicion({ stock: 0, umbral_rojo: null, umbral_amarillo: null })).toBe(1);
    expect(stockBajo({ stock: 1, umbral_rojo: 2, umbral_amarillo: 5 })).toBe(true);
    expect(stockBajo({ stock: 9, umbral_rojo: 2, umbral_amarillo: 5 })).toBe(false);
    expect(enlaceReposicion('abc')).toBe('/compras/nueva?origen=stock&item=abc');
  });
  it('la exportación no escribe fórmulas desde texto', () => {
    expect(textoSeguro('=HYPERLINK("http://x")')).toBe('\'=HYPERLINK("http://x")');
    expect(textoSeguro('+1')).toBe("'+1");
    expect(textoSeguro('@cmd')).toBe("'@cmd");
    expect(textoSeguro('Rodamiento')).toBe('Rodamiento');
    expect(textoSeguro(5)).toBe(5);
  });
});
