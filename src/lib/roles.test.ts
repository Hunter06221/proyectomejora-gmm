import { describe, expect, it } from 'vitest';
import { ADMIN_ROLES, ROLE_LABEL, ROLES, esAdmin, esGestor, esMantencion, filtrarPorRol, puedeRol, rolLabel } from './roles';

describe('roles (6 roles GMM v2)', () => {
  it('define exactamente los 6 roles sin consulta y con etiqueta legible', () => {
    expect(ROLES).toEqual(['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador', 'mantenimiento', 'supervisor']);
    expect(ADMIN_ROLES).toEqual(['admin', 'gerencia_operaciones', 'jefe_mantencion']);
    for (const r of ROLES) expect(ROLE_LABEL[r].length).toBeGreaterThan(2);
    expect(rolLabel('gerencia_operaciones')).toBe('Gerencia Operaciones');
    expect(rolLabel(null)).toBe('');
  });

  it('jerarquía esAdmin ⊂ esGestor ⊂ esMantencion', () => {
    for (const r of ['admin', 'gerencia_operaciones', 'jefe_mantencion'] as const) {
      expect(esAdmin(r)).toBe(true);
      expect(esGestor(r)).toBe(true);
      expect(esMantencion(r)).toBe(true);
    }
    expect(esAdmin('planificador')).toBe(false);
    expect(esGestor('planificador')).toBe(true);
    expect(esMantencion('planificador')).toBe(true);

    expect(esAdmin('mantenimiento')).toBe(false);
    expect(esGestor('mantenimiento')).toBe(false);
    expect(esMantencion('mantenimiento')).toBe(true);

    expect(esAdmin('supervisor')).toBe(false);
    expect(esGestor('supervisor')).toBe(false);
    expect(esMantencion('supervisor')).toBe(false);
  });

  it('puedeRol respeta admin-only sin argumentos y planificador con argumentos', () => {
    expect(puedeRol('admin')).toBe(true);
    expect(puedeRol('gerencia_operaciones')).toBe(true);
    expect(puedeRol('jefe_mantencion')).toBe(true);
    expect(puedeRol('planificador')).toBe(false);
    expect(puedeRol('mantenimiento')).toBe(false);
    expect(puedeRol('supervisor')).toBe(false);

    expect(puedeRol('planificador', 'mantenimiento')).toBe(true);
    expect(puedeRol('mantenimiento', 'mantenimiento')).toBe(true);
    expect(puedeRol('supervisor', 'mantenimiento')).toBe(false);
    expect(puedeRol('supervisor', 'supervisor', 'mantenimiento')).toBe(true);
    expect(puedeRol(null, 'mantenimiento')).toBe(false);
  });

  it('filtrarPorRol filtra correctamente o devuelve todos con ""', () => {
    const list = [{ id: '1', rol: 'admin' as const }, { id: '2', rol: 'jefe_mantencion' as const }, { id: '3', rol: 'supervisor' as const }];
    expect(filtrarPorRol(list, '')).toHaveLength(3);
    expect(filtrarPorRol(list, 'jefe_mantencion').map((x) => x.id)).toEqual(['2']);
  });
});
