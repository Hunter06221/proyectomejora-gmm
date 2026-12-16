import { describe, expect, it } from 'vitest';
import { ROLES, ROLE_LABEL, esAdmin, esGestor, esMantencion, filtrarPorRol, puedeRol, rolLabel } from './roles';

describe('roles', () => {
  it('seis roles con su nombre visible, sin Consulta', () => {
    expect(ROLES.map((r) => ROLE_LABEL[r])).toEqual(['Administrador', 'Gerencia Operaciones', 'Jefe de Mantención', 'Planificador de Mantención', 'Mantenimiento', 'Supervisor área']);
    expect(ROLES).not.toContain('consulta');
    expect(rolLabel('supervisor')).toBe('Supervisor área');
  });
  it('niveles: administradores ⊂ gestores ⊂ Mantención', () => {
    expect(ROLES.filter(esAdmin)).toEqual(['admin', 'gerencia_operaciones', 'jefe_mantencion']);
    expect(ROLES.filter(esGestor)).toEqual(['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador']);
    expect(ROLES.filter(esMantencion)).toEqual(['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador', 'mantenimiento']);
  });
  it('can(): sin roles pedidos solo administradores; el Planificador pasa cualquier rol pedido', () => {
    expect(puedeRol('jefe_mantencion')).toBe(true);
    expect(puedeRol('planificador')).toBe(false);
    expect(puedeRol('planificador', 'mantenimiento')).toBe(true);
    expect(puedeRol('mantenimiento', 'mantenimiento')).toBe(true);
    expect(puedeRol('supervisor', 'mantenimiento')).toBe(false);
    expect(puedeRol(null, 'mantenimiento')).toBe(false);
  });
  it('filtro de usuarios por rol', () => {
    const ps = [{ id: '1', rol: 'admin' as const }, { id: '2', rol: 'supervisor' as const }, { id: '3', rol: 'supervisor' as const }];
    expect(filtrarPorRol(ps, '')).toHaveLength(3);
    expect(filtrarPorRol(ps, 'supervisor').map((p) => p.id)).toEqual(['2', '3']);
    expect(filtrarPorRol(ps, 'planificador')).toEqual([]);
  });
});
