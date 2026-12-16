import { describe, expect, it } from 'vitest';
import { MOBILE_FIXED, NAV_GROUPS, barraMovil, esVisible, filtrarMenu, masActivo, resolverActivo } from './navigation';
import type { Role } from './types';

const ctx = (rol: Role, inboxEnabled = true) => ({ rol, inboxEnabled });
const etiquetas = (gs: { label: string; items: { label: string }[] }[]) => gs.map((g) => [g.label, g.items.map((i) => i.label)]);

describe('definición del menú', () => {
  it('tiene los 7 grupos aprobados en orden', () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual(['Inicio', 'Activos', 'Mantención correctiva', 'Mantención preventiva', 'Recursos', 'Gestión y finanzas', 'Administración']);
  });
  it('no repite rutas', () => {
    const rutas = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to));
    expect(new Set(rutas).size).toBe(rutas.length);
  });
  it('conserva todas las secciones del menú anterior', () => {
    const rutas = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to));
    for (const r of ['/', '/avisos', '/activos', '/tablero', '/fallas', '/ordenes', '/planes', '/inventario', '/capex', '/costos', '/reportes', '/usuarios']) expect(rutas).toContain(r);
  });
});

describe('filtrarMenu por rol', () => {
  it('admin ve todo, con avisos habilitados', () => {
    expect(etiquetas(filtrarMenu(ctx('admin')))).toEqual([
      ['Inicio', ['Dashboard', 'Avisos']],
      ['Activos', ['Activos', 'Etiquetas QR']],
      ['Mantención correctiva', ['Nueva falla', 'Fallas', 'Tablero']],
      ['Mantención preventiva', ['Planes', 'Órdenes']],
      ['Recursos', ['Repuestos y herramientas']],
      ['Gestión y finanzas', ['Costos OPEX', 'Proyecciones CAPEX', 'Reportes']],
      ['Administración', ['Usuarios']],
    ]);
  });
  it('mantenimiento ve Etiquetas QR pero no Usuarios', () => {
    const gs = filtrarMenu(ctx('mantenimiento'));
    expect(gs.flatMap((g) => g.items.map((i) => i.to))).toContain('/etiquetas');
    expect(gs.find((g) => g.id === 'admin')).toBeUndefined();
  });
  it('consulta ve inventario, costos y reportes, pero no Etiquetas QR ni Usuarios', () => {
    const rutas = filtrarMenu(ctx('consulta')).flatMap((g) => g.items.map((i) => i.to));
    expect(rutas).toEqual(expect.arrayContaining(['/inventario', '/costos', '/reportes']));
    expect(rutas).not.toContain('/etiquetas');
    expect(rutas).not.toContain('/usuarios');
  });
  it('supervisor no ve Recursos ni Costos/Reportes (como el menú anterior), pero sí CAPEX', () => {
    const gs = filtrarMenu(ctx('supervisor'));
    const rutas = gs.flatMap((g) => g.items.map((i) => i.to));
    expect(gs.find((g) => g.id === 'recursos')).toBeUndefined(); // grupo vacío: no se muestra
    expect(rutas).not.toContain('/costos');
    expect(rutas).not.toContain('/reportes');
    expect(rutas).toContain('/capex');
    expect(gs.find((g) => g.id === 'gestion')?.items.map((i) => i.to)).toEqual(['/capex']);
  });
  it('sin bandeja de avisos se oculta Avisos, pero Inicio sigue con Dashboard', () => {
    const inicio = filtrarMenu(ctx('admin', false)).find((g) => g.id === 'inicio');
    expect(inicio?.items.map((i) => i.to)).toEqual(['/']);
  });
  it('sin sesión no hay secciones restringidas', () => {
    expect(esVisible('admin', { rol: null, inboxEnabled: true })).toBe(false);
    expect(esVisible('gestion', { rol: null, inboxEnabled: true })).toBe(false);
  });
});

describe('resolverActivo', () => {
  const casos: [string, string, string][] = [
    ['/', 'inicio', '/'],
    ['/avisos', 'inicio', '/avisos'],
    ['/activos', 'activos', '/activos'],
    ['/activos/a-12', 'activos', '/activos'],
    ['/etiquetas', 'activos', '/etiquetas'],
    ['/etiquetas?area=x', 'activos', '/etiquetas'],
    ['/fallas', 'correctiva', '/fallas'],
    ['/fallas/nueva', 'correctiva', '/fallas/nueva'],
    ['/fallas/f-123', 'correctiva', '/fallas'],
    ['/fallas/', 'correctiva', '/fallas'],
    ['/tablero', 'correctiva', '/tablero'],
    ['/planes', 'preventiva', '/planes'],
    ['/ordenes', 'preventiva', '/ordenes'],
    ['/inventario/abc', 'recursos', '/inventario'],
    ['/costos', 'gestion', '/costos'],
    ['/capex/abc', 'gestion', '/capex'],
    ['/reportes', 'gestion', '/reportes'],
    ['/usuarios', 'admin', '/usuarios'],
  ];
  for (const [ruta, grupo, item] of casos) {
    it(`${ruta} → ${grupo} / ${item}`, () => expect(resolverActivo(ruta)).toEqual({ groupId: grupo, to: item }));
  }
  it('no confunde prefijos parciales (/fallasx no es Fallas)', () => expect(resolverActivo('/fallasx')).toBeNull());
  it('ruta desconocida → null', () => expect(resolverActivo('/otra')).toBeNull());
});

describe('barraMovil', () => {
  it('4 accesos fijos + Más cuando hay avisos', () => {
    const b = barraMovil(ctx('admin'));
    expect(b.fijos.map((i) => i.to)).toEqual(MOBILE_FIXED);
  });
  it('sin avisos quedan 3 accesos fijos', () => {
    expect(barraMovil(ctx('admin', false)).fijos.map((i) => i.to)).toEqual(['/', '/fallas', '/tablero']);
  });
  it('el panel Más no repite los accesos fijos y omite grupos vacíos', () => {
    const b = barraMovil(ctx('admin'));
    const rutas = b.mas.flatMap((g) => g.items.map((i) => i.to));
    for (const f of MOBILE_FIXED) expect(rutas).not.toContain(f);
    expect(b.mas.map((g) => g.id)).toEqual(['activos', 'correctiva', 'preventiva', 'recursos', 'gestion', 'admin']);
    expect(b.mas.find((g) => g.id === 'correctiva')?.items.map((i) => i.to)).toEqual(['/fallas/nueva']);
  });
  it('Más respeta el rol', () => {
    const b = barraMovil(ctx('supervisor'));
    expect(b.mas.map((g) => g.id)).toEqual(['activos', 'correctiva', 'preventiva', 'gestion']);
    expect(b.mas.find((g) => g.id === 'activos')?.items.map((i) => i.to)).toEqual(['/activos']);
  });
  it('"Más" activo solo fuera de los accesos fijos', () => {
    const { fijos } = barraMovil(ctx('admin'));
    expect(masActivo('/', fijos)).toBe(false);
    expect(masActivo('/fallas/123', fijos)).toBe(false);
    expect(masActivo('/tablero', fijos)).toBe(false);
    expect(masActivo('/avisos', fijos)).toBe(false);
    expect(masActivo('/fallas/nueva', fijos)).toBe(true);
    expect(masActivo('/capex/abc', fijos)).toBe(true);
    expect(masActivo('/activos/a-1', fijos)).toBe(true);
    expect(masActivo('/otra', fijos)).toBe(false);
  });
});
