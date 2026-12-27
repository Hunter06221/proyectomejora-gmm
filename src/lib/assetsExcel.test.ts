import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { ENCABEZADOS_ACTIVOS, PROD_ORIGIN, filasActivos, leerEstado, leerHojaActivos, libroActivos, planificarActivos, resolveQrOrigin } from './assetsExcel';
import { esAreaMadre } from './areas';
import { esGestor, esMantencion, ROLES } from './roles';
import type { Area, Asset } from './types';

const areas: Area[] = [
  { id: 'area-cristales', nombre: 'Cristales', parent_id: null },
  { id: 'area-corte', nombre: 'Corte', parent_id: 'area-cristales' },
  { id: 'area-pulido', nombre: 'Pulido', parent_id: 'area-cristales' },
  { id: 'area-horno', nombre: 'Horno', parent_id: 'area-cristales' },
  { id: 'area-aluminio', nombre: 'Aluminio', parent_id: null },
  { id: 'area-perifericos', nombre: 'Perifericos', parent_id: null },
  { id: 'area-instalaciones', nombre: 'Instalaciones', parent_id: null },
  { id: 'area-pvc', nombre: 'PVC', parent_id: null },
];

const A = (p: Partial<Asset> & { id: string }): Asset => ({
  parent_id: null, area_id: 'area-aluminio', tag: '', tipo: '', marca: '', modelo: '', serie: '', anio_fab: null, estado: 'operativo', criticidad: '', diagnostico: '', es_componente: false, ...p,
});

// Incluye los 5 pares reales de TAGs duplicados en gmm-v2 + activos en subáreas de Cristales
const assets: Asset[] = [
  A({ id: 'a-7', area_id: 'area-aluminio', tag: 'AL-CT1-EM5288', tipo: 'Cortadora', marca: 'Emmegi', serie: '225288', anio_fab: 1993, criticidad: 'B2' }),
  A({ id: 'a-10', area_id: 'area-pulido', tag: 'PU-BI1-BA01', tipo: 'Biseladora', marca: 'Bavelloni', anio_fab: 2018 }),
  A({ id: 'a-29', area_id: 'area-horno', tag: 'HN-HT-', tipo: 'T. Soplador' }),
  A({ id: 'a-32', area_id: 'area-horno', tag: 'HN-HT-', tipo: 'T. Soplador' }),
  A({ id: 'a-41', area_id: 'area-perifericos', tag: '3.2t', tipo: 'Grua Puente', marca: 'Inamar', anio_fab: 2010, estado: 'desincorporado' }),
  A({ id: 'a-42', area_id: 'area-perifericos', tag: '3.2t', tipo: 'Grua Puente', marca: 'Inamar', anio_fab: 2010 }),
  A({ id: 'a-43', area_id: 'area-perifericos', tag: '5t', tipo: 'Grua Puente', marca: 'Inamar' }),
  A({ id: 'a-44', area_id: 'area-perifericos', tag: '5t', tipo: 'Grua Puente', marca: 'Inamar' }),
  A({ id: 'a-112', area_id: 'area-instalaciones', tag: 'Por Definir', tipo: 'Marco Ventosas' }),
  A({ id: 'a-113', area_id: 'area-instalaciones', tag: 'Por Definir', tipo: 'Marco Ventosas' }),
  A({ id: 'a-72', area_id: 'area-pvc', tag: 'PV-SI1-SD12MA', tipo: 'Sierra1', serie: '712MA1', diagnostico: 'Nota' }),
  A({ id: 'a-73', area_id: 'area-pvc', tag: 'PV-SI1-SD12MA', tipo: 'Sierra2', serie: '712MA2', estado: 'standby' }),
];

let n = 0;
const nuevoId = () => 'nuevo-' + (++n);

async function hoja(bytes: Uint8Array, nombre = 'Activos') {
  const wb = XLSX.read(bytes, { type: 'buffer' });
  return { wb, aoa: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nombre], { header: 1, raw: true, defval: '' }) };
}

const plan = (aoa: unknown[][], base = assets) => {
  const r = leerHojaActivos(aoa);
  expect(r.error).toBeUndefined();
  return planificarActivos(r.filas, base, areas, nuevoId);
};

describe('exportar activos a Excel', () => {
  it('fija el dominio productivo gmm-v2 para enlaces QR', () => {
    expect(PROD_ORIGIN).toBe('https://gmm-v2.vercel.app');
    expect(resolveQrOrigin('http://localhost:5173')).toBe('https://gmm-v2.vercel.app');
    expect(resolveQrOrigin('https://gmm-v2-git-feat-preview.vercel.app')).toBe('https://gmm-v2.vercel.app');
    expect(resolveQrOrigin('https://gmm-v2.vercel.app')).toBe('https://gmm-v2.vercel.app');
  });

  it('ordena por árbol de áreas (subáreas de Cristales juntas), usa URL gmm-v2 y fórmula _xlfn.IMAGE', () => {
    const f = filasActivos(assets, areas);
    expect(f[0]).toEqual(ENCABEZADOS_ACTIVOS);
    // Pulido y Horno (bajo Cristales) aparecen primero y juntas, luego Aluminio, Perifericos, Instalaciones, PVC
    expect(f.slice(1).map((r) => r[0])).toEqual([
      'Pulido', 'Horno', 'Horno', 'Aluminio', 'Perifericos', 'Perifericos', 'Perifericos', 'Perifericos', 'Instalaciones', 'Instalaciones', 'PVC', 'PVC',
    ]);
    // Enlace QR con dominio gmm-v2 y fórmula universal _xlfn.IMAGE
    expect(f[1][10]).toBe('https://gmm-v2.vercel.app/fallas/nueva?activo=a-10');
    expect(f[1][11]).toEqual({ f: '_xlfn.IMAGE("https://quickchart.io/qr?text="&ENCODEURL(K2))' });
    expect(f[12][7]).toBe('Standby');
  });

  it('el archivo .xlsx conserva _xlfn.IMAGE sin tipo error, autofiltro y hoja Instrucciones', async () => {
    const bytes = await libroActivos(assets, areas);
    const X = await import('xlsx');
    const cfb = X.CFB.read(bytes, { type: 'buffer' });
    const i = cfb.FullPaths.findIndex((p: string) => p.endsWith('xl/workbook.xml'));
    const wbx = new TextDecoder().decode(cfb.FileIndex[i].content as Uint8Array);
    const hojas = [...wbx.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => m[1]);
    expect(hojas).toEqual(['Instrucciones', 'Activos']);
    const j = cfb.FullPaths.findIndex((p: string) => p.endsWith('worksheets/sheet' + (hojas.indexOf('Activos') + 1) + '.xml'));
    const xml = new TextDecoder().decode(cfb.FileIndex[j].content as Uint8Array);
    expect(xml).toContain('<c r="L2"><f>_xlfn.IMAGE(&quot;https://quickchart.io/qr?text=&quot;&amp;ENCODEURL(K2))</f></c>');
    expect(xml).not.toMatch(/t="e"[^>]*><f>_xlfn\.IMAGE/);
    expect(xml).not.toContain('<f>IMAGEN(');
    expect(xml).toContain('<autoFilter ref="A1:L13"/>');
    const { wb } = await hoja(bytes);
    expect(wb.SheetNames).toContain('Activos');
  });

  it('ida y vuelta con los 5 pares de TAGs duplicados reales: 100 % sin cambios y sin cruces', async () => {
    const { aoa } = await hoja(await libroActivos(assets, areas));
    const p = plan(aoa);
    expect(p).toHaveLength(assets.length);
    expect(p.every((x) => x.accion === 'sin_cambios' && x.via === 'enlace')).toBe(true);
    expect(new Set(p.map((x) => x.id)).size).toBe(assets.length);
  });
});

describe('importar activos desde Excel', () => {
  const H = ENCABEZADOS_ACTIVOS;
  const fila = (o: Partial<Record<'area' | 'tag' | 'tipo' | 'marca' | 'modelo' | 'serie' | 'anio' | 'estado' | 'diag' | 'crit' | 'enlace', string | number>>) =>
    [o.area ?? '', o.tag ?? '', o.tipo ?? '', o.marca ?? '', o.modelo ?? '', o.serie ?? '', o.anio ?? '', o.estado ?? '', o.diag ?? '', o.crit ?? '', o.enlace ?? '', ''];

  it('identifica por Enlace QR aunque el TAG esté duplicado y detecta cambios', () => {
    const p = plan([H, fila({ area: 'Perifericos', tag: 'PF-GP2-IN32', tipo: 'Grua Puente', enlace: PROD_ORIGIN + '/fallas/nueva?activo=a-42' })]);
    expect(p[0].accion).toBe('modificado');
    expect(p[0].id).toBe('a-42');
    expect(p[0].via).toBe('enlace');
    expect(p[0].patch).toEqual({ tag: 'PF-GP2-IN32' });
  });

  it('sin enlace desempata PV-SI1-SD12MA por Tipo y/o N° Serial', () => {
    const p = plan([H,
      fila({ tag: 'AL-CT1-EM5288', marca: 'Emmegi SpA' }),
      fila({ tag: 'PV-SI1-SD12MA', tipo: 'sierra2', estado: 'En mantención' }),
      fila({ tag: 'PV-SI1-SD12MA', serie: '712MA1', crit: 'a1' }),
    ]);
    expect(p.map((x) => [x.accion, x.id])).toEqual([['modificado', 'a-7'], ['modificado', 'a-73'], ['modificado', 'a-72']]);
    expect(p[1].patch).toEqual({ tipo: 'sierra2', estado: 'en_mantencion' });
    expect(p[2].patch).toEqual({ criticidad: 'A1' });
  });

  it('bloquea con error seguro los 4 pares indistinguibles sin enlace QR (3.2t, 5t, HN-HT-, Por Definir)', () => {
    const p = plan([H,
      fila({ tag: '3.2t', tipo: 'Grua Puente' }),
      fila({ tag: '5t', tipo: 'Grua Puente' }),
      fila({ tag: 'HN-HT-', tipo: 'T. Soplador' }),
      fila({ tag: 'Por Definir', tipo: 'Marco Ventosas' }),
    ]);
    expect(p.map((x) => x.accion)).toEqual(['error', 'error', 'error', 'error']);
    for (const r of p) expect(r.error).toMatch(/repetido/);
  });

  it('rechaza filas con área madre Cristales indicando las subáreas válidas', () => {
    expect(esAreaMadre('area-cristales', areas)).toBe(true);
    expect(esAreaMadre('area-pulido', areas)).toBe(false);
    const p = plan([H, fila({ area: 'Cristales', tag: 'CR-NEW-1', tipo: 'Mesa' })]);
    expect(p[0].accion).toBe('error');
    expect(p[0].error).toMatch(/agrupa subáreas/);
    expect(p[0].error).toMatch(/Corte/);
    expect(p[0].error).toMatch(/Pulido/);
  });

  it('filas nuevas crean activos con id nuevo; enlace a id inexistente es error', () => {
    const p = plan([H,
      fila({ area: 'PVC', tag: 'PV-NEW-1', tipo: 'Nueva', estado: 'fuera de servicio', anio: 2024 }),
      fila({ tag: 'X-1', tipo: 'Otra', enlace: PROD_ORIGIN + '/fallas/nueva?activo=no-existe' }),
    ]);
    expect(p[0].accion).toBe('nuevo');
    expect(p[0].row).toMatchObject({ area_id: 'area-pvc', tag: 'PV-NEW-1', tipo: 'Nueva', estado: 'fuera_servicio', anio_fab: 2024, parent_id: null });
    expect(p[0].row?.id).toMatch(/^nuevo-/);
    expect(p[1].accion).toBe('error');
  });

  it('celdas vacías no borran datos existentes; activos ausentes no se tocan', () => {
    const p = plan([H, fila({ tag: 'PV-SI1-SD12MA', tipo: 'Sierra1' })]);
    expect(p).toHaveLength(1);
    expect(p[0].accion).toBe('sin_cambios');
    expect(p[0].asset?.diagnostico).toBe('Nota');
  });

  it('valida área, estado, criticidad, año y filas duplicadas para el mismo activo', () => {
    const p = plan([H,
      fila({ area: 'Marte', tag: 'AL-CT1-EM5288' }),
      fila({ tag: 'AL-CT1-EM5288', estado: 'Roto' }),
      fila({ tag: 'AL-CT1-EM5288', crit: 'D9' }),
      fila({ tag: 'AL-CT1-EM5288', anio: 'mil' }),
      fila({ tag: 'AL-CT1-EM5288', diag: 'Uno' }),
      fila({ enlace: PROD_ORIGIN + '/fallas/nueva?activo=a-7', diag: 'Dos' }),
    ]);
    expect(p.map((x) => x.accion)).toEqual(['error', 'error', 'error', 'error', 'modificado', 'error']);
    expect(p[5].error).toMatch(/fila 6/);
  });

  it('acepta estados en texto legible o código, con o sin tildes', () => {
    expect(leerEstado('En mantención')).toBe('en_mantencion');
    expect(leerEstado('FUERA DE SERVICIO')).toBe('fuera_servicio');
    expect(leerEstado('en_mantencion')).toBe('en_mantencion');
    expect(leerEstado('Desincorporado')).toBe('desincorporado');
    expect(leerEstado('x')).toBeNull();
  });

  it('sin encabezado Área/TAG da error de formato', () => {
    expect(leerHojaActivos([['a', 'b'], [1, 2]]).error).toBeTruthy();
  });
});

describe('permisos de activos (Fase 2)', () => {
  it('gestores = 4 roles; mantenimiento es equipo mantención pero no gestor', () => {
    expect(ROLES.filter(esGestor)).toEqual(['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador']);
    expect(esGestor('mantenimiento')).toBe(false);
    expect(esMantencion('mantenimiento')).toBe(true);
    expect(esGestor('supervisor')).toBe(false);
    expect(esMantencion('supervisor')).toBe(false);
  });

  it('Assets.tsx restringe Nuevo/Editar/Importar a gestor y habilita Exportar/QR a mantención', () => {
    const s = fs.readFileSync(new URL('../pages/Assets.tsx', import.meta.url), 'utf8');
    expect(s).toContain('const gestor = esGestor(me?.rol)');
    expect(s).toContain('const mant = esMantencion(me?.rol)');
    for (const txt of ['Importar Excel', 'Nuevo activo / componente', '>Editar<']) {
      const i = s.indexOf(txt);
      expect(i).toBeGreaterThan(0);
      expect(s.slice(Math.max(0, i - 140), i)).toContain('{gestor &&');
    }
    for (const txt of ['Etiquetas QR', 'Exportar Excel']) {
      const i = s.indexOf(txt);
      expect(i).toBeGreaterThan(0);
      expect(s.slice(Math.max(0, i - 160), i)).toContain('{mant &&');
    }
    expect(s).toContain('areaAndDescendants');
    expect(s).toContain('disabled={esAreaMadre(');
  });

  it('AssetDetail.tsx deja el cambio manual de estado solo a gestores', () => {
    const s = fs.readFileSync(new URL('../pages/AssetDetail.tsx', import.meta.url), 'utf8');
    expect(s).toContain('{gestor && <select style={{ maxWidth: 200 }} value={a.estado}');
  });

  it('la migración 0016 restringe INSERT/DELETE a gestores, crea trigger y no referencia columnas CAPEX', () => {
    const s = fs.readFileSync(new URL('../../supabase/migrations/0016_activos_gestores.sql', import.meta.url), 'utf8');
    expect(s).toContain('for insert to authenticated with check (public.gmm_es_gestor())');
    expect(s).toContain('for delete to authenticated using (public.gmm_es_gestor())');
    expect(s).toContain('create trigger gmm_assets_permisos');
    expect(s).not.toContain('qr_pendiente');
    expect(s).not.toContain('replaced_by_asset_id');
    expect(s).not.toContain('replaces_asset_id');
  });
});
