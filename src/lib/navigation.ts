import type { Role } from './types';

/**
 * Definición del menú agrupado de GMM (de lo general a lo particular).
 * Módulo puro: sin React ni íconos, para poder probarlo con Vitest.
 * Las rutas existentes NO cambian; aquí solo se agrupan.
 */

/** Regla de visibilidad: mismos criterios que el menú plano anterior (y la ruta /etiquetas). */
export type Visibilidad =
  | 'todos'          // cualquier usuario con sesión
  | 'admin'          // solo admin (can() sin roles)
  | 'gestion'        // admin, mantenimiento o consulta (can('mantenimiento', 'consulta'))
  | 'mantenimiento'  // admin o mantenimiento (can('mantenimiento'))
  | 'avisos';        // solo si la bandeja de avisos está habilitada (inbox.enabled)

export interface NavItem {
  to: string;
  label: string;
  /** Nombre del ícono de lucide-react (lo resuelve el componente). */
  icon: string;
  visible: Visibilidad;
  /** Otras rutas que también marcan este ítem como activo (p. ej. detalles). */
  match?: string[];
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export interface NavContext {
  rol: Role | null | undefined;
  inboxEnabled: boolean;
}

export const NAV_GROUPS: NavGroup[] = [
  { id: 'inicio', label: 'Inicio', items: [
    { to: '/', label: 'Dashboard', icon: 'LayoutDashboard', visible: 'todos' },
    { to: '/avisos', label: 'Avisos', icon: 'BellRing', visible: 'avisos' },
  ] },
  { id: 'activos', label: 'Activos', items: [
    { to: '/activos', label: 'Activos', icon: 'Boxes', visible: 'todos' },
    { to: '/etiquetas', label: 'Etiquetas QR', icon: 'QrCode', visible: 'mantenimiento' },
  ] },
  { id: 'correctiva', label: 'Mantención correctiva', items: [
    { to: '/fallas/nueva', label: 'Nueva falla', icon: 'PlusCircle', visible: 'todos' },
    { to: '/fallas', label: 'Fallas', icon: 'AlertTriangle', visible: 'todos', match: ['/fallas'] },
    { to: '/tablero', label: 'Tablero', icon: 'Columns3', visible: 'todos' },
  ] },
  { id: 'preventiva', label: 'Mantención preventiva', items: [
    { to: '/planes', label: 'Planes', icon: 'CalendarClock', visible: 'todos' },
    { to: '/ordenes', label: 'Órdenes', icon: 'ClipboardList', visible: 'todos' },
  ] },
  { id: 'recursos', label: 'Recursos', items: [
    { to: '/inventario', label: 'Repuestos y herramientas', icon: 'Package', visible: 'gestion' },
  ] },
  { id: 'gestion', label: 'Gestión y finanzas', items: [
    { to: '/costos', label: 'Costos OPEX', icon: 'Wallet', visible: 'gestion' },
    { to: '/capex', label: 'Proyecciones CAPEX', icon: 'TrendingUp', visible: 'todos' },
    { to: '/reportes', label: 'Reportes', icon: 'BarChart3', visible: 'gestion' },
  ] },
  { id: 'admin', label: 'Administración', items: [
    { to: '/usuarios', label: 'Usuarios', icon: 'Users', visible: 'admin' },
  ] },
];

/** Accesos fijos de la barra inferior del celular (en este orden); "Más" se agrega al final. */
export const MOBILE_FIXED: string[] = ['/', '/fallas', '/avisos', '/tablero'];

/** Misma lógica que can() en app.tsx: admin siempre puede; sin roles pedidos, solo admin. */
export function puedeRol(rol: Role | null | undefined, ...roles: Role[]): boolean {
  return !!rol && (rol === 'admin' || roles.includes(rol));
}

export function esVisible(v: Visibilidad, ctx: NavContext): boolean {
  switch (v) {
    case 'avisos': return ctx.inboxEnabled;
    case 'admin': return puedeRol(ctx.rol);
    case 'gestion': return puedeRol(ctx.rol, 'mantenimiento', 'consulta');
    case 'mantenimiento': return puedeRol(ctx.rol, 'mantenimiento');
    default: return true;
  }
}

/** Grupos con solo los ítems visibles para el rol; los grupos que quedan vacíos se omiten. */
export function filtrarMenu(ctx: NavContext, groups: NavGroup[] = NAV_GROUPS): NavGroup[] {
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => esVisible(i.visible, ctx)) }))
    .filter((g) => g.items.length > 0);
}

function normalizar(pathname: string): string {
  const p = (pathname || '/').split(/[?#]/)[0];
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

function coincide(pathname: string, base: string): boolean {
  if (base === '/') return pathname === '/';
  return pathname === base || pathname.startsWith(base + '/');
}

export interface Activo { groupId: string; to: string }

/**
 * Grupo e ítem activos según la ruta. Gana la coincidencia más específica, así
 * /fallas/nueva activa "Nueva falla" y /fallas/123 activa "Fallas".
 */
export function resolverActivo(pathname: string, groups: NavGroup[] = NAV_GROUPS): Activo | null {
  const p = normalizar(pathname);
  let best: (Activo & { len: number }) | null = null;
  for (const g of groups) for (const i of g.items) {
    for (const base of [i.to, ...(i.match ?? [])]) {
      const b = normalizar(base);
      if (coincide(p, b) && (!best || b.length > best.len)) best = { groupId: g.id, to: i.to, len: b.length };
    }
  }
  return best ? { groupId: best.groupId, to: best.to } : null;
}

export interface BarraMovil {
  /** Botones fijos visibles (3 o 4), ya filtrados por rol y bandeja. */
  fijos: NavItem[];
  /** Grupos restantes para el panel "Más" (sin los accesos fijos); los grupos vacíos se omiten. */
  mas: NavGroup[];
}

/** Barra inferior móvil: accesos fijos + panel "Más" con el resto de secciones visibles. */
export function barraMovil(ctx: NavContext, groups: NavGroup[] = NAV_GROUPS): BarraMovil {
  const visibles = filtrarMenu(ctx, groups);
  const todos = visibles.flatMap((g) => g.items);
  const fijos = MOBILE_FIXED.map((to) => todos.find((i) => i.to === to)).filter((i): i is NavItem => !!i);
  const mas = visibles
    .map((g) => ({ ...g, items: g.items.filter((i) => !MOBILE_FIXED.includes(i.to)) }))
    .filter((g) => g.items.length > 0);
  return { fijos, mas };
}

/** "Más" se marca activo si la sección actual no es ninguno de los accesos fijos visibles. */
export function masActivo(pathname: string, fijos: NavItem[], groups: NavGroup[] = NAV_GROUPS): boolean {
  const a = resolverActivo(pathname, groups);
  if (!a) return false;
  return !fijos.some((f) => f.to === a.to);
}
