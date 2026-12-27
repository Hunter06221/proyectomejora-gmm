import type { Profile, Role } from './types';

/**
 * Roles de GMM y sus capacidades. Módulo puro (sin React) para poder probarlo con Vitest.
 * - Administrador, Gerencia Operaciones y Jefe de Mantención: mismo poder total (incluye Usuarios y anulación de SOLPEDs ajenas).
 * - Planificador de Mantención: gestión operativa completa, salvo Administración (Usuarios/roles) y anulación de SOLPEDs ajenas.
 * - Mantenimiento: electromecánicos (flujo de fallas, edición/eliminación de fallas, OPEX total, planes/OT y Compras propias).
 * - Supervisor área: reporta fallas, comenta, valida/cierra fallas de sus áreas/equipos (incl. Área Cristales), y ve en solo lectura Activos, Planes, Órdenes, Costos OPEX y Reportes (sin Compras ni Usuarios).
 */
export const ROLES: Role[] = ['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador', 'mantenimiento', 'supervisor'];

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrador',
  gerencia_operaciones: 'Gerencia Operaciones',
  jefe_mantencion: 'Jefe de Mantención',
  planificador: 'Planificador de Mantención',
  mantenimiento: 'Mantenimiento',
  supervisor: 'Supervisor área',
};

/** Roles con poder de administrador (incluye Usuarios, cambio de roles y eliminación/anulación de SOLPEDs). */
export const ADMIN_ROLES: Role[] = ['admin', 'gerencia_operaciones', 'jefe_mantencion'];

type R = Role | string | null | undefined;

/** Nombre visible del rol. */
export const rolLabel = (rol: R): string => (rol ? ROLE_LABEL[rol as Role] ?? rol : '');

/** Administrador, Gerencia Operaciones o Jefe de Mantención. */
export const esAdmin = (rol: R): boolean => !!rol && (ADMIN_ROLES as string[]).includes(rol);

/** Gestión total de la operación (todo menos Usuarios): administradores y Planificador. */
export const esGestor = (rol: R): boolean => esAdmin(rol) || rol === 'planificador';

/** Equipo de Mantención: gestores + electromecánicos (rol "mantenimiento"). */
export const esMantencion = (rol: R): boolean => esGestor(rol) || rol === 'mantenimiento';

/**
 * Regla de can(): los administradores siempre pueden; el Planificador puede todo lo que se pida
 * explícitamente por rol (sin roles pedidos = solo administradores, p. ej. Usuarios); el resto, solo los roles pedidos.
 */
export function puedeRol(rol: R, ...roles: Role[]): boolean {
  if (!rol) return false;
  if (esAdmin(rol)) return true;
  if (rol === 'planificador') return roles.length > 0;
  return roles.includes(rol as Role);
}

/** Filtra perfiles por rol ('' = todos). */
export const filtrarPorRol = <T extends Pick<Profile, 'rol'>>(profiles: T[], rol: Role | ''): T[] => (rol ? profiles.filter((p) => p.rol === rol) : profiles);
