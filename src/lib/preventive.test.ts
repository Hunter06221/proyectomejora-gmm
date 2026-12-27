import { describe, expect, it } from 'vitest';
import {
  avisosPreventivosPendientes,
  calcularProximaFecha,
  calcularSemaforo,
  etiquetaPerfil,
  historialPreventivo,
  FRECUENCIA_DIAS,
  FRECUENCIA_LABEL,
  FRECUENCIAS,
  frecuenciaLabel,
  inferirFrecuencia,
  normalizarFrecuencia,
  tieneOtAbierta,
} from './preventive';
import type { Plan, PreventiveIntervention, Profile, WorkOrder } from './types';

describe('frecuencias y fechas calendario', () => {
  it('calcula próximas fechas por calendario con ajuste de fin de mes', () => {
    expect(calcularProximaFecha('2026-12-20', 'semanal')).toBe('2026-12-27');
    expect(calcularProximaFecha('2027-01-15', 'mensual')).toBe('2027-02-15');
    expect(calcularProximaFecha('2027-01-31', 'mensual')).toBe('2027-02-28');
    expect(calcularProximaFecha('2028-01-31', 'mensual')).toBe('2028-02-29'); // año bisiesto
    expect(calcularProximaFecha('2027-01-31', 'trimestral')).toBe('2027-04-30');
    expect(calcularProximaFecha('2027-01-15', 'semestral')).toBe('2027-07-15');
    expect(calcularProximaFecha('2028-02-29', 'anual')).toBe('2029-02-28');
    expect(calcularProximaFecha('2027-01-15', 'imprevistos')).toBeNull();
  });

  it('normaliza e infiere frecuencias', () => {
    expect(normalizarFrecuencia('Semanal')).toBe('semanal');
    expect(normalizarFrecuencia('MENSUAL')).toBe('mensual');
    expect(normalizarFrecuencia('Imprevisto')).toBe('imprevistos');
    expect(normalizarFrecuencia('otra')).toBeNull();
    expect(inferirFrecuencia({ frecuencia_dias: 7 })).toBe('semanal');
    expect(inferirFrecuencia({ frecuencia_dias: 30 })).toBe('mensual');
    expect(inferirFrecuencia({ frecuencia_dias: 90 })).toBe('trimestral');
    expect(inferirFrecuencia({ frecuencia_dias: 180 })).toBe('semestral');
    expect(inferirFrecuencia({ frecuencia_dias: 365 })).toBe('anual');
    expect(inferirFrecuencia({ frecuencia_dias: 0 })).toBe('imprevistos');
  });
});

describe('semáforo preventivo', () => {
  const hoy = '2027-01-15';

  it('marca verde si faltan más de 15 días', () => {
    const s = calcularSemaforo({ frecuencia: 'mensual', proxima_fecha: '2027-01-31' }, hoy);
    expect(s.estado).toBe('verde');
    expect(s.badge).toBe('ok');
    expect(s.dias).toBe(16);
  });

  it('marca amarillo desde 15 días antes hasta el mismo día', () => {
    expect(calcularSemaforo({ frecuencia: 'mensual', proxima_fecha: '2027-01-30' }, hoy).estado).toBe('amarillo');
    expect(calcularSemaforo({ frecuencia: 'mensual', proxima_fecha: '2027-01-22' }, hoy).estado).toBe('amarillo');
    const hoySem = calcularSemaforo({ frecuencia: 'mensual', proxima_fecha: '2027-01-15' }, hoy);
    expect(hoySem.estado).toBe('amarillo');
    expect(hoySem.etiqueta).toBe('Vence hoy');
  });

  it('marca rojo cuando la fecha ya pasó', () => {
    const s = calcularSemaforo({ frecuencia: 'mensual', proxima_fecha: '2027-01-14' }, hoy);
    expect(s.estado).toBe('rojo');
    expect(s.badge).toBe('bad');
    expect(s.dias).toBe(-1);
  });

  it('deja imprevistos sin semáforo', () => {
    const s = calcularSemaforo({ frecuencia: 'imprevistos', proxima_fecha: null }, hoy);
    expect(s.estado).toBe('sin_semaforo');
    expect(s.dias).toBeNull();
  });
});

describe('avisos quincenales sin duplicados', () => {
  const base = { id: 'p-1', frecuencia: 'mensual' as const };

  it('no genera avisos en verde ni en imprevistos', () => {
    expect(avisosPreventivosPendientes({ ...base, proxima_fecha: '2027-02-01' }, '2027-01-15')).toEqual([]);
    expect(avisosPreventivosPendientes({ id: 'p-2', frecuencia: 'imprevistos', proxima_fecha: null }, '2027-01-15')).toEqual([]);
  });

  it('genera amarillo_15 entre 15 y 8 días antes, y suma amarillo_7 desde 7 días antes', () => {
    const a15 = avisosPreventivosPendientes({ ...base, proxima_fecha: '2027-01-30' }, '2027-01-15');
    expect(a15.map((x) => x.tipo)).toEqual(['amarillo_15']);
    expect(a15[0].tag).toBe('prev:p-1:2027-01-30:amarillo_15');

    const a7 = avisosPreventivosPendientes({ ...base, proxima_fecha: '2027-01-22' }, '2027-01-15');
    expect(a7.map((x) => x.tipo)).toEqual(['amarillo_15', 'amarillo_7']);
  });

  it('genera un aviso rojo por cada quincena vencida', () => {
    expect(avisosPreventivosPendientes({ ...base, proxima_fecha: '2027-01-14' }, '2027-01-15').map((x) => x.tipo)).toEqual(['rojo_1']);
    expect(avisosPreventivosPendientes({ ...base, proxima_fecha: '2026-12-31' }, '2027-01-15').map((x) => x.tipo)).toEqual(['rojo_1']);
    expect(avisosPreventivosPendientes({ ...base, proxima_fecha: '2026-12-30' }, '2027-01-15').map((x) => x.tipo)).toEqual(['rojo_2']);
    expect(avisosPreventivosPendientes({ ...base, proxima_fecha: '2026-12-15' }, '2027-01-15').map((x) => x.tipo)).toEqual(['rojo_3']);
  });
});

describe('OT abierta, historial combinado y desambiguación de perfiles', () => {
  const plan: Plan = {
    id: 'p-1',
    asset_id: 'a-1',
    nombre: 'Lubricación mensual',
    tareas: ['Revisar aceite'],
    frecuencia: 'mensual',
    frecuencia_dias: 30,
    proxima_fecha: '2027-02-01',
    responsable: 'u-1',
  };

  it('detecta OT abierta para evitar duplicados', () => {
    const wos: WorkOrder[] = [
      { id: 'w-1', failure_id: null, plan_id: 'p-1', asset_id: 'a-1', tipo: 'preventivo', asignado_a: 'u-1', estado: 'completada', descripcion: 'ok', creado: '2027-01-01T10:00:00Z', inicio: null, fin: '2027-01-01T12:00:00Z' },
      { id: 'w-2', failure_id: null, plan_id: 'p-1', asset_id: 'a-1', tipo: 'preventivo', asignado_a: 'u-1', estado: 'pendiente', descripcion: 'nueva', creado: '2027-01-10T10:00:00Z', inicio: null, fin: null },
    ];
    expect(tieneOtAbierta('p-1', wos)?.id).toBe('w-2');
    expect(tieneOtAbierta('p-1', [wos[0]])).toBeUndefined();
  });

  it('combina OT completadas del plan e imprevistos del activo ordenados por fecha descendente', () => {
    const wos: WorkOrder[] = [
      { id: 'w-1', failure_id: null, plan_id: 'p-1', asset_id: 'a-1', tipo: 'preventivo', asignado_a: 'u-1', completado_por: 'u-2', resultado: 'Aceite cambiado', estado: 'completada', descripcion: 'Plan', creado: '2027-01-01T10:00:00Z', inicio: null, fin: '2027-01-05T15:00:00Z' },
      { id: 'w-2', failure_id: null, plan_id: 'p-1', asset_id: 'a-1', tipo: 'preventivo', asignado_a: 'u-1', estado: 'en_curso', descripcion: 'En curso', creado: '2027-01-12T10:00:00Z', inicio: null, fin: null },
    ];
    const imps: PreventiveIntervention[] = [
      { id: 'i-1', asset_id: 'a-1', plan_id: null, tipo: 'imprevisto', actividad: 'Ajuste correa', descripcion: 'Se tensó correa', responsable: 'u-1', realizado_en: '2027-01-10T09:30:00Z', creado_por: 'u-1', creado: '2027-01-10T09:35:00Z' },
      { id: 'i-2', asset_id: 'a-otro', plan_id: null, tipo: 'imprevisto', actividad: 'Otro activo', descripcion: 'No debe aparecer', responsable: 'u-1', realizado_en: '2027-01-11T09:30:00Z', creado_por: 'u-1', creado: '2027-01-11T09:35:00Z' },
    ];
    const hist = historialPreventivo(plan, wos, imps);
    expect(hist.map((h) => [h.origen, h.id])).toEqual([['imprevisto', 'i-1'], ['ot', 'w-1']]);
    expect(hist[1].descripcion).toBe('Aceite cambiado');
    expect(hist[1].responsableId).toBe('u-2');
  });

  it('muestra el rol entre paréntesis cuando el nombre del perfil se repite', () => {
    const profiles: Profile[] = [
      { id: 'u-1', nombre: 'Francisco Cáceres', email: 'a@x.cl', rol: 'admin' },
      { id: 'u-2', nombre: 'Francisco Cáceres', email: 'b@x.cl', rol: 'mantenimiento' },
      { id: 'u-3', nombre: 'Julio Bustos', email: 'c@x.cl', rol: 'mantenimiento' },
    ];
    expect(etiquetaPerfil(profiles[0], profiles)).toBe('Francisco Cáceres (Administrador)');
    expect(etiquetaPerfil(profiles[1], profiles)).toBe('Francisco Cáceres (Mantenimiento)');
    expect(etiquetaPerfil(profiles[2], profiles)).toBe('Julio Bustos');
  });
});

describe('frecuencia bimensual (ajustes prueba de fuego)', () => {
  it('está disponible como «Bimensual» entre mensual y trimestral, con 60 días aproximados', () => {
    expect(FRECUENCIAS).toEqual(['semanal', 'mensual', 'bimensual', 'trimestral', 'semestral', 'anual', 'imprevistos']);
    expect(FRECUENCIA_LABEL.bimensual).toBe('Bimensual');
    expect(FRECUENCIA_DIAS.bimensual).toBe(60);
    expect(frecuenciaLabel('bimensual')).toBe('Bimensual');
    expect(inferirFrecuencia({ frecuencia: 'bimensual', frecuencia_dias: 60 })).toBe('bimensual');
  });

  it('suma exactamente 2 meses desde la fecha de cierre, ajustando fin de mes', () => {
    expect(calcularProximaFecha('2026-12-26', 'bimensual')).toBe('2027-02-26');
    expect(calcularProximaFecha('2026-12-31', 'bimensual')).toBe('2027-02-28');
    expect(calcularProximaFecha('2027-12-31', 'bimensual')).toBe('2028-02-29'); // año bisiesto
    expect(calcularProximaFecha('2026-11-15', 'bimensual')).toBe('2027-01-15');
  });

  it('reconoce «Bimensual», «bimestral» y «bimestre» al importar desde Excel', () => {
    expect(normalizarFrecuencia('Bimensual')).toBe('bimensual');
    expect(normalizarFrecuencia('BIMENSUAL')).toBe('bimensual');
    expect(normalizarFrecuencia('bimestral')).toBe('bimensual');
    expect(normalizarFrecuencia('Bimestre')).toBe('bimensual');
  });
});
