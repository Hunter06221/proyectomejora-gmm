import { describe, expect, it } from 'vitest';
import { esConsumible, leerLevantamiento, parseFecha, parseNum, parseZona, planificarImportacion, semaforo, ubicacion, validarUmbrales } from './inventory';
import type { InventoryItem } from './types';

const HEAD = ['N°', 'Código sugerido', 'Código definitivo', 'Tipo', 'Categoría general', 'Categoría particular', 'Descripción', 'Marca', 'Modelo', 'N° serie / N° parte',
  'Cantidad contada', 'Unidad', 'Zona', 'Estante/Ubicación', 'Área asignada', 'TAG activo relacionado', 'Estado', 'Requiere calibración', 'Fecha última calibración',
  'Foto (nombre archivo)', 'Fecha levantamiento', 'Responsable conteo', 'Verificado por', 'Observaciones', 'Stock mínimo', 'Punto de reposición', 'Proveedor habitual',
  'Valor unitario CLP', 'Valor total CLP', '_rango_cat_general', '_rango_cat_particular', '_prefijo', '_es_ejemplo'];
const fila = (o: Record<string, unknown>) => HEAD.map((h) => o[h] ?? '');
const hoja = (...rows: Record<string, unknown>[]) => [['LEVANTAMIENTO'], ['ETAPA 1'], ['IDENTIFICACIÓN'], HEAD, ...rows.map(fila)];
const item = (o: Partial<InventoryItem>): InventoryItem => ({
  id: 'x', codigo: 'X', codigo_provisional: false, tipo: 'Suministro/Repuesto', categoria_general: '', categoria_particular: '', descripcion: '', marca: '', modelo: '',
  serie_parte: '', unidad: 'un', lugar: '', rack: '', nivel: '', area: '', asset_tag: '', estado: '', requiere_calibracion: false, fecha_calibracion: null, foto: '',
  proveedor: '', valor_unitario: null, observaciones: '', umbral_rojo: null, umbral_amarillo: null, stock: 0, creado: '', actualizado: '', ...o,
});
let n = 0; const newId = () => `nuevo-${++n}`;

describe('parseZona: Zona del Excel → Lugar + Rack', () => {
  it('Taller Rack A → Taller · A', () => expect(parseZona('Taller Rack A')).toEqual({ lugar: 'Taller', rack: 'A', reconocida: true }));
  it('Bodega Zona B Rack 3 → Bodega · Zona B Rack 3', () => expect(parseZona('Bodega Zona B Rack 3')).toEqual({ lugar: 'Bodega', rack: 'Zona B Rack 3', reconocida: true }));
  it('Bodega Zona A "Bancos de Prueba" conserva el nombre', () => expect(parseZona('Bodega Zona A "Bancos de Prueba"').rack).toBe('Zona A "Bancos de Prueba"'));
  it('Taller Organizador 2 → Taller · Organizador 2', () => expect(parseZona('Taller Organizador 2')).toMatchObject({ lugar: 'Taller', rack: 'Organizador 2' }));
  it('ignora mayúsculas y espacios de más', () => expect(parseZona('  bodega   zona b  rack 18 ')).toMatchObject({ lugar: 'Bodega', rack: 'zona b rack 18' }));
  it('vacío → sin ubicación; desconocida → sin lugar y avisada', () => {
    expect(parseZona('')).toEqual({ lugar: '', rack: '', reconocida: true });
    expect(parseZona('Pañol 2')).toEqual({ lugar: '', rack: 'Pañol 2', reconocida: false });
  });
  it('ubicacion() arma el texto Lugar · Rack · Nivel', () => {
    expect(ubicacion({ lugar: 'Taller', rack: 'A', nivel: 'Estante 2' })).toBe('Taller · Rack A · Estante 2');
    expect(ubicacion({ lugar: 'Bodega', rack: 'Zona B Rack 3', nivel: '' })).toBe('Bodega · Zona B Rack 3');
    expect(ubicacion({ lugar: '', rack: '', nivel: '' })).toBe('Sin ubicación');
  });
});

describe('semáforo de stock', () => {
  it('sin umbrales → gris (Sin definir)', () => expect(semaforo(0, null, null)).toBe('gris'));
  it('≤ rojo → rojo; ≤ amarillo → amarillo; sobre amarillo → verde', () => {
    expect(semaforo(2, 2, 5)).toBe('rojo');
    expect(semaforo(0, 2, 5)).toBe('rojo');
    expect(semaforo(3, 2, 5)).toBe('amarillo');
    expect(semaforo(5, 2, 5)).toBe('amarillo');
    expect(semaforo(6, 2, 5)).toBe('verde');
  });
  it('funciona con un solo umbral definido', () => {
    expect(semaforo(1, 1, null)).toBe('rojo');
    expect(semaforo(2, 1, null)).toBe('verde');
    expect(semaforo(4, null, 4)).toBe('amarillo');
  });
  it('valida que amarillo ≥ rojo y no negativos', () => {
    expect(validarUmbrales(5, 2)).toMatch(/Amarillo/);
    expect(validarUmbrales(-1, null)).toMatch(/negativos/);
    expect(validarUmbrales(2, 5)).toBeNull();
    expect(validarUmbrales(null, null)).toBeNull();
  });
  it('solo repuestos e insumos se descuentan', () => {
    expect(esConsumible('Suministro/Repuesto')).toBe(true);
    expect(esConsumible('Insumo/Consumible')).toBe(true);
    expect(['Herramienta', 'EPP', 'Instrumento de medición', 'Equipo/Máquina de taller'].map((t) => esConsumible(t as never))).toEqual([false, false, false, false]);
  });
});

describe('lectura de celdas', () => {
  it('números en formato chileno', () => {
    expect(parseNum('12.500')).toBe(12500); expect(parseNum('$ 1.250.000')).toBe(1250000); expect(parseNum('1,5')).toBe(1.5);
    expect(parseNum(6)).toBe(6); expect(parseNum('')).toBeNull(); expect(parseNum('abc')).toBeNull();
  });
  it('fechas', () => {
    expect(parseFecha('05-03-2026')).toBe('2026-03-05'); expect(parseFecha('2026-03-05')).toBe('2026-03-05');
    expect(parseFecha(new Date(2026, 2, 5))).toBe('2026-03-05'); expect(parseFecha('')).toBeNull();
  });
});

describe('importación del Excel de levantamiento', () => {
  const aoa = hoja(
    { 'N°': 1, 'Código sugerido': 'REP-MEC-0001', 'Código definitivo': 'REP-MEC-0001', Tipo: 'Suministro/Repuesto', 'Categoría particular': 'Rodamientos', Marca: 'FAG', Modelo: '6015 2RSR C3', 'Cantidad contada': 6, Unidad: 'un', Zona: 'Bodega Zona B Rack 3', 'Estante/Ubicación': 'Estante 2', 'Stock mínimo': 2, 'Punto de reposición': 4, 'Valor unitario CLP': '12.500' },
    { 'N°': 2, 'Código sugerido': 'HER-MAN-0001', Tipo: 'Herramienta', Descripción: 'Llave punta corona 13 mm', 'Cantidad contada': 1, Zona: 'Taller Rack A', 'Estante/Ubicación': 'Panel de herramientas' },
    { 'N°': 3, 'Código sugerido': 'REP-MEC-0002', Tipo: 'Suministro/Repuesto', Marca: 'FAG', Modelo: '6308' },
    { 'N°': 4, 'Código definitivo': 'REP-MEC-0001', Tipo: 'Suministro/Repuesto', Descripción: 'Duplicado' },
    { 'N°': 5, 'Código definitivo': 'XYZ-1', Tipo: 'Cosa rara', Descripción: 'Tipo inválido' },
    { 'N°': 6, 'Código sugerido': 'INS-LUB-0001', Tipo: 'Insumo/Consumible', Descripción: 'EJEMPLO', _es_ejemplo: 1 },
    { 'N°': 7 }, // fila vacía de la plantilla
  );
  const { filas, error } = leerLevantamiento(aoa);
  it('encuentra encabezados y omite filas vacías y de ejemplo', () => {
    expect(error).toBeNull();
    expect(filas.map((f) => f.fila)).toEqual([5, 6, 7, 8, 9]);
  });
  it('mapea columnas, ubicación, umbrales y descripción de respaldo', () => {
    const f = filas[0];
    expect(f.provisional).toBe(false);
    expect(f.data).toMatchObject({ codigo: 'REP-MEC-0001', lugar: 'Bodega', rack: 'Zona B Rack 3', nivel: 'Estante 2', umbral_rojo: 2, umbral_amarillo: 4, valor_unitario: 12500, descripcion: 'Rodamientos FAG 6015 2RSR C3' });
    expect(f.cantidad).toBe(6);
  });
  it('sin código definitivo usa el sugerido y lo marca como provisional', () => {
    expect(filas[1]).toMatchObject({ codigo: 'HER-MAN-0001', provisional: true });
    expect(filas[1].avisos.join()).toMatch(/Sin código definitivo/);
    expect(filas[2].avisos.join()).toMatch(/Sin cantidad contada/);
  });
  it('tipo no reconocido → error', () => expect(filas[4].error).toMatch(/Tipo no reconocido/));
  it('archivo sin encabezados → error claro', () => expect(leerLevantamiento([['hola']]).error).toMatch(/encabezados/));

  it('plan: código nuevo → crear; existente → actualizar con delta de stock; duplicado → error', () => {
    const existentes = [item({ id: 'i1', codigo: 'REP-MEC-0001', stock: 4, proveedor: 'Rodamientos Chile', umbral_rojo: 1 })];
    const plan = planificarImportacion(filas, existentes, newId);
    expect(plan[0]).toMatchObject({ accion: 'actualizar', id: 'i1', stockActual: 4, delta: 2 });
    expect(plan[0].item).toMatchObject({ id: 'i1', proveedor: 'Rodamientos Chile', umbral_rojo: 2 }); // celda vacía no borra; dato del Excel sí actualiza
    expect(plan[1]).toMatchObject({ accion: 'crear', delta: 1 });
    expect(plan[1].item?.id).toBe(plan[1].id);
    expect(plan[2]).toMatchObject({ accion: 'crear', delta: 0 });
    expect(plan[3]).toMatchObject({ accion: 'error' });
    expect(plan[3].error).toMatch(/repetido/);
    expect(plan[4].accion).toBe('error');
  });
  it('sin cantidad contada no cambia el stock de un ítem existente', () => {
    const plan = planificarImportacion([filas[2]], [item({ id: 'i2', codigo: 'REP-MEC-0002', codigo_provisional: true, stock: 7 })], newId);
    expect(plan[0]).toMatchObject({ accion: 'actualizar', delta: 0, stockActual: 7 });
  });
  it('al recibir el código definitivo actualiza el ítem provisional importado con el sugerido', () => {
    const conDef = leerLevantamiento(hoja({ 'Código sugerido': 'HER-MAN-0001', 'Código definitivo': 'HER-MAN-0007', Tipo: 'Herramienta', Descripción: 'Llave', 'Cantidad contada': 2 })).filas;
    const plan = planificarImportacion(conDef, [item({ id: 'p1', codigo: 'HER-MAN-0001', codigo_provisional: true, tipo: 'Herramienta', stock: 1 })], newId);
    expect(plan[0]).toMatchObject({ accion: 'actualizar', id: 'p1', delta: 1 });
    expect(plan[0].item).toMatchObject({ codigo: 'HER-MAN-0007', codigo_provisional: false });
  });
});
