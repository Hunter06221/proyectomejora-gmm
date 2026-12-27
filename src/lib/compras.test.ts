import { describe, expect, it } from 'vitest';
import { actionFor, approveOC, approveSolped, cancelSolped, canCancel, closePurchase, pendingFor, registerOC, rejectSolped, returnOC, stepStates, validateDraft } from './compras';
import type { Solped } from './types';

const base: Solped = {
  id: 's1', numero: 1, tipo: 'repuestos', origen: 'stock', failure_id: null, plan_id: null, asset_id: null, titulo: 'Rodamientos', descripcion: '', items: [{ descripcion: 'Rodamiento 6204', cantidad: 4, unidad: 'un' }],
  cotizaciones: [{ id: 'q1', proveedor: 'A', monto: 100000, archivo: 'x' }, { id: 'q2', proveedor: 'B', monto: 80000, archivo: 'y' }], cotizacion_elegida: null,
  solicitante: 'm1', creado: '2026-01-01T00:00:00Z', estado: 'pendiente_aprobacion', aprobado_por: null, fecha_aprobacion: null, nota_rechazo: '',
  oc_numero: '', oc_fecha: null, oc_monto: null, oc_archivo: null, oc_registrada_por: null, oc_aprobado_por: null, oc_fecha_aprobacion: null,
  factura_numero: '', factura_fecha: null, factura_monto: null, factura_archivo: null, recepcion_por: null, recepcion_fecha: null, recepcion_nota: '', historial: [],
};
const jefe = { rol: 'jefe_mantencion' as const, aprueba_solped: true, aprueba_oc: false };
const gerente = { rol: 'gerencia_operaciones' as const, aprueba_solped: false, aprueba_oc: true };
const plan = { rol: 'planificador' as const };
const sup = { rol: 'supervisor' as const };
const mant = { rol: 'mantenimiento' as const };
const apply = (s: Solped, r: ReturnType<typeof approveSolped>) => { if ('error' in r) throw new Error(r.error); return { ...s, ...r.patch }; };

describe('compras: flujo SOLPED → OC → factura', () => {
  it('recorre todo el flujo y cada paso lo hace quien corresponde', () => {
    let s = base;
    expect(actionFor(s, jefe)).toBe('aprobar_solped'); expect(actionFor(s, gerente)).toBeNull(); expect(actionFor(s, mant)).toBeNull();
    s = apply(s, approveSolped(s, 'jefe', 'q2'));
    expect(s.estado).toBe('espera_oc'); expect(s.cotizacion_elegida).toBe('q2');
    expect(actionFor(s, mant)).toBe('registrar_oc'); expect(actionFor(s, jefe)).toBe('registrar_oc'); // admin también opera
    s = apply(s, registerOC(s, 'm1', { numero: 'OC-77', fecha: '2026-01-05', monto: 80000, archivo: 'oc.jpg' }));
    expect(s.estado).toBe('oc_por_aprobar');
    expect(actionFor(s, gerente)).toBe('aprobar_oc'); expect(actionFor(s, jefe)).toBeNull(); expect(actionFor(s, mant)).toBeNull();
    s = apply(s, approveOC(s, 'nico'));
    expect(s.estado).toBe('oc_aprobada'); expect(actionFor(s, mant)).toBe('cerrar');
    s = apply(s, closePurchase(s, 'm1', { numero: 'F-1', fecha: '2026-01-10', monto: 80000, archivo: 'f.pdf', conforme: true, nota: '' }));
    expect(s.estado).toBe('cerrada'); expect(actionFor(s, jefe)).toBeNull();
    expect(s.historial).toHaveLength(4);
  });
  it('exige cotización con archivo, y motivo al rechazar o devolver', () => {
    const d = { titulo: 'x', origen: 'stock', failure_id: null, plan_id: null, items: base.items };
    expect(validateDraft({ ...d, cotizaciones: [] })).toMatch(/al menos una cotización/);
    expect(validateDraft({ ...d, cotizaciones: [{ proveedor: 'A', monto: 5, archivo: null }] })).toMatch(/archivo/);
    expect(validateDraft({ ...d, cotizaciones: [{ proveedor: 'A', monto: 5, archivo: 'f' }] })).toBeNull();
    expect(validateDraft({ ...d, origen: 'falla', cotizaciones: [{ proveedor: 'A', monto: 5, archivo: 'f' }] })).toMatch(/falla/);
    expect('error' in rejectSolped(base, 'j', ' ')).toBe(true);
    expect('error' in returnOC({ ...base, estado: 'oc_por_aprobar' }, 'n', '')).toBe(true);
  });
  it('la OC pide foto/escaneo y fecha de emisión válida; la factura pide conformidad', () => {
    const e = { ...base, estado: 'espera_oc' as const };
    expect('error' in registerOC(e, 'm', { numero: '1', fecha: '2026-01-05', monto: 1, archivo: null })).toBe(true);
    expect('error' in registerOC(e, 'm', { numero: '1', fecha: '', monto: 1, archivo: 'a' })).toBe(true);
    expect('error' in registerOC(e, 'm', { numero: '1', fecha: '2999-01-01', monto: 1, archivo: 'a' })).toBe(true);
    const a = { ...base, estado: 'oc_aprobada' as const };
    expect('error' in closePurchase(a, 'm', { numero: 'F', fecha: '2026-01-01', monto: 1, archivo: 'f', conforme: false, nota: '' })).toBe(true);
  });
  it('no se salta etapas', () => {
    expect('error' in registerOC(base, 'm', { numero: '1', fecha: '2026-01-05', monto: 1, archivo: 'a' })).toBe(true);
    expect('error' in approveOC(base, 'n')).toBe(true);
    expect('error' in closePurchase({ ...base, estado: 'oc_por_aprobar' }, 'm', { numero: 'F', fecha: '2026-01-01', monto: 1, archivo: 'f', conforme: true, nota: '' })).toBe(true);
  });
  it('devolver la OC la deja otra vez esperando una corregida', () => {
    const s = apply({ ...base, estado: 'oc_por_aprobar', oc_numero: 'X', oc_archivo: 'a' }, returnOC({ ...base, estado: 'oc_por_aprobar', oc_numero: 'X', oc_archivo: 'a' }, 'n', 'Monto errado'));
    expect(s.estado).toBe('espera_oc'); expect(s.oc_numero).toBe(''); expect(s.nota_rechazo).toBe('Monto errado');
  });
  it('pendientes por persona, anulación y etapas visibles', () => {
    const list = [base, { ...base, id: 's2', estado: 'oc_por_aprobar' as const }, { ...base, id: 's3', estado: 'cerrada' as const }];
    expect(pendingFor(list, jefe).map((s) => s.id)).toEqual(['s1']);
    expect(pendingFor(list, gerente).map((s) => s.id)).toEqual(['s2']);
    expect(canCancel(base, { ...mant, id: 'm1' })).toBe(true); expect(canCancel(base, { ...mant, id: 'otro' })).toBe(false); expect(canCancel(base, { ...plan, id: 'otro' })).toBe(false); expect(canCancel(base, { ...plan, id: 'm1' })).toBe(true); expect(canCancel(base, { ...jefe, id: 'otro' })).toBe(true); expect(canCancel(base, { ...gerente, id: 'otro' })).toBe(true); expect(canCancel(base, { ...sup, id: 'm1' })).toBe(false); expect(canCancel(list[2], jefe)).toBe(false);
    expect('patch' in cancelSolped(base, 'm1', '')).toBe(true);
    expect(stepStates('espera_oc')).toEqual(['done', 'done', 'current', 'todo', 'todo']);
    expect(stepStates('cerrada')).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(stepStates('rechazada')).toEqual(['done', 'stopped', 'todo', 'todo', 'todo']);
  });
});
