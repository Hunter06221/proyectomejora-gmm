import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { ENCABEZADOS_ACTIVOS, filasActivos, leerHojaActivos, libroActivos, planificarActivos, leerEstado } from './assetsExcel';
import { esGestor, ROLES } from './roles';
import type { Area, Asset } from './types';

const areas: Area[] = [{ id: 'ar-pvc', nombre: 'PVC' }, { id: 'ar-per', nombre: 'Perifericos' }, { id: 'ar-al', nombre: 'Aluminio' }];
const A = (p: Partial<Asset> & { id: string }): Asset => ({ parent_id: null, area_id: 'ar-al', tag: '', tipo: '', marca: '', modelo: '', serie: '', anio_fab: null, estado: 'operativo', criticidad: '', diagnostico: '', es_componente: false, ...p });
const assets: Asset[] = [
  A({ id: 'a-7', tag: 'AL-CT1-EM5288', tipo: 'Cortadora', marca: 'Emmegi', serie: '225288', anio_fab: 1993, criticidad: 'B2' }),
  A({ id: 'a-41', area_id: 'ar-per', tag: '3.2t', tipo: 'Grua Puente', marca: 'Inamar', anio_fab: 2010 }),
  A({ id: 'a-42', area_id: 'ar-per', tag: '3.2t', tipo: 'Grua Puente', marca: 'Inamar', anio_fab: 2010 }),
  A({ id: 'a-72', area_id: 'ar-pvc', tag: 'PV-SI1-SD12MA', tipo: 'Sierra1', serie: '712MA1', diagnostico: 'Nota' }),
  A({ id: 'a-73', area_id: 'ar-pvc', tag: 'PV-SI1-SD12MA', tipo: 'Sierra2', serie: '712MA2', estado: 'standby' }),
];
const ORIGIN = 'https://proyectomejora-gmm.vercel.app';
let n = 0; const nuevoId = () => 'nuevo-' + (++n);

async function hoja(bytes: Uint8Array, nombre = 'Activos') {
  const wb = XLSX.read(bytes, { type: 'buffer' });
  return { wb, aoa: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nombre], { header: 1, raw: true, defval: '' }) };
}
const plan = (aoa: unknown[][], base = assets) => { const r = leerHojaActivos(aoa); expect(r.error).toBeUndefined(); return planificarActivos(r.filas, base, areas, nuevoId); };

describe('exportar activos a Excel', () => {
  it('columnas, orden por área y TAG, estados legibles y enlace QR', () => {
    const f = filasActivos(assets, areas, ORIGIN);
    expect(f[0]).toEqual(ENCABEZADOS_ACTIVOS);
    expect(f.slice(1).map((r) => r[1])).toEqual(['AL-CT1-EM5288', '3.2t', '3.2t', 'PV-SI1-SD12MA', 'PV-SI1-SD12MA']);
    expect(f[1].slice(0, 11)).toEqual(['Aluminio', 'AL-CT1-EM5288', 'Cortadora', 'Emmegi', '', '225288', 1993, 'Operativo', '', 'B2', ORIGIN + '/fallas/nueva?activo=a-7']);
    expect(f[5][7]).toBe('Standby');
    expect(f[1][11]).toEqual({ f: 'IMAGEN("https://quickchart.io/qr?text="&ENCODEURL(K2))' });
  });
  it('el archivo conserva la fórmula IMAGEN (sin tipo error), el autofiltro y la hoja Instrucciones', async () => {
    const bytes = await libroActivos(assets, areas, ORIGIN);
    const X = await import('xlsx');
    const cfb = X.CFB.read(bytes, { type: 'buffer' });
    const i = cfb.FullPaths.findIndex((p: string) => p.endsWith('xl/workbook.xml'));
    const wbx = new TextDecoder().decode(cfb.FileIndex[i].content as Uint8Array);
    const hojas = [...wbx.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => m[1]);
    expect(hojas).toEqual(['Instrucciones', 'Activos']);
    const j = cfb.FullPaths.findIndex((p: string) => p.endsWith('worksheets/sheet' + (hojas.indexOf('Activos') + 1) + '.xml'));
    const xml = new TextDecoder().decode(cfb.FileIndex[j].content as Uint8Array);
    expect(xml).toContain('<c r="L2"><f>IMAGEN(&quot;https://quickchart.io/qr?text=&quot;&amp;ENCODEURL(K2))</f></c>');
    expect(xml).not.toMatch(/t="e"[^>]*><f>IMAGEN/);
    expect(xml).toContain('<autoFilter ref="A1:L6"/>');
    const { wb } = await hoja(bytes);
    expect(xml).toContain('<c r="L6"><f>IMAGEN(&quot;https://quickchart.io/qr?text=&quot;&amp;ENCODEURL(K6))</f></c>');
    expect(wb.SheetNames).toContain('Activos');
  });
  it('ida y vuelta: exportar e importar el mismo listado da todo «sin cambios»', async () => {
    const { aoa } = await hoja(await libroActivos(assets, areas, ORIGIN));
    const p = plan(aoa);
    expect(p).toHaveLength(5);
    expect(p.every((x) => x.accion === 'sin_cambios')).toBe(true);
  });
});

describe('importar activos desde Excel', () => {
  const H = ENCABEZADOS_ACTIVOS;
  const fila = (o: Partial<Record<'area' | 'tag' | 'tipo' | 'marca' | 'modelo' | 'serie' | 'anio' | 'estado' | 'diag' | 'crit' | 'enlace', string | number>>) =>
    [o.area ?? '', o.tag ?? '', o.tipo ?? '', o.marca ?? '', o.modelo ?? '', o.serie ?? '', o.anio ?? '', o.estado ?? '', o.diag ?? '', o.crit ?? '', o.enlace ?? '', ''];

  it('identifica por el Enlace QR aunque el TAG esté repetido, y detecta cambios', () => {
    const p = plan([H, fila({ area: 'Perifericos', tag: 'PF-GP2-IN32', tipo: 'Grua Puente', enlace: ORIGIN + '/fallas/nueva?activo=a-42' })]);
    expect(p[0].accion).toBe('modificado'); expect(p[0].id).toBe('a-42'); expect(p[0].via).toBe('enlace');
    expect(p[0].patch).toEqual({ tag: 'PF-GP2-IN32' });
  });
  it('sin enlace identifica por TAG; TAG repetido se desempata por Tipo y/o N° Serial', () => {
    const p = plan([H,
      fila({ tag: 'AL-CT1-EM5288', marca: 'Emmegi SpA' }),
      fila({ tag: 'PV-SI1-SD12MA', tipo: 'sierra2', estado: 'En mantención' }),
      fila({ tag: 'PV-SI1-SD12MA', serie: '712MA1', crit: 'a1' }),
    ]);
    expect(p.map((x) => [x.accion, x.id])).toEqual([['modificado', 'a-7'], ['modificado', 'a-73'], ['modificado', 'a-72']]);
    expect(p[1].patch).toEqual({ tipo: 'sierra2', estado: 'en_mantencion' });
    expect(p[2].patch).toEqual({ criticidad: 'A1' });
  });
  it('TAG repetido que sigue ambiguo queda con error', () => {
    const p = plan([H, fila({ tag: '3.2t', tipo: 'Grua Puente' }), fila({ tag: '3.2t' })]);
    expect(p.map((x) => x.accion)).toEqual(['error', 'error']);
    expect(p[0].error).toMatch(/repetido/);
  });
  it('filas nuevas crean activos con id nuevo; enlace a un id inexistente es error', () => {
    const p = plan([H,
      fila({ area: 'PVC', tag: 'PV-NEW-1', tipo: 'Nueva', estado: 'fuera de servicio', anio: 2024 }),
      fila({ tag: 'X-1', tipo: 'Otra', enlace: ORIGIN + '/fallas/nueva?activo=no-existe' }),
    ]);
    expect(p[0].accion).toBe('nuevo');
    expect(p[0].row).toMatchObject({ area_id: 'ar-pvc', tag: 'PV-NEW-1', tipo: 'Nueva', estado: 'fuera_servicio', anio_fab: 2024, parent_id: null });
    expect(p[0].row?.id).toMatch(/^nuevo-/);
    expect(p[1].accion).toBe('error');
  });
  it('celdas vacías no borran datos existentes; activos ausentes no se tocan', () => {
    const p = plan([H, fila({ tag: 'PV-SI1-SD12MA', tipo: 'Sierra1' })]);
    expect(p).toHaveLength(1);
    expect(p[0].accion).toBe('sin_cambios');
    expect(p[0].asset?.diagnostico).toBe('Nota');
  });
  it('valida área, estado, criticidad y año; dos filas para el mismo activo: la segunda es error', () => {
    const p = plan([H,
      fila({ area: 'Marte', tag: 'AL-CT1-EM5288' }),
      fila({ tag: 'AL-CT1-EM5288', estado: 'Roto' }),
      fila({ tag: 'AL-CT1-EM5288', crit: 'D9' }),
      fila({ tag: 'AL-CT1-EM5288', anio: 'mil' }),
      fila({ tag: 'AL-CT1-EM5288', diag: 'Uno' }),
      fila({ enlace: ORIGIN + '/fallas/nueva?activo=a-7', diag: 'Dos' }),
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

describe('permisos de activos', () => {
  it('solo Administrador, Gerencia Operaciones, Jefe de Mantención y Planificador gestionan activos', () => {
    expect(ROLES.filter(esGestor)).toEqual(['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador']);
    expect(esGestor('mantenimiento')).toBe(false);
    expect(esGestor('supervisor')).toBe(false);
  });
  it('la pantalla Activos usa esGestor para crear, editar, importar y exportar', () => {
    const s = fs.readFileSync(new URL('../pages/Assets.tsx', import.meta.url), 'utf8');
    expect(s).toContain('const gestor = esGestor(me?.rol)');
    for (const txt of ['Exportar Excel', 'Importar Excel', 'Nuevo activo / componente', '>Editar<']) {
      const i = s.indexOf(txt);
      expect(i).toBeGreaterThan(0);
      expect(s.slice(Math.max(0, i - 120), i)).toContain('{gestor &&');
    }
    expect(s).not.toMatch(/can\('mantenimiento'\) && <button[^>]*setEdit/);
  });
  it('la ficha del activo deja el cambio de estado solo a gestores', () => {
    const s = fs.readFileSync(new URL('../pages/AssetDetail.tsx', import.meta.url), 'utf8');
    expect(s).toContain('{gestor && <select style={{ maxWidth: 200 }} value={a.estado}');
  });
  it('la migración 0017 restringe insertar y eliminar activos a gestores', () => {
    const s = fs.readFileSync(new URL('../../supabase/migrations/0017_activos_gestores.sql', import.meta.url), 'utf8');
    expect(s).toMatch(/for insert to authenticated with check \(gmm_es_gestor\(\)\)/);
    expect(s).toMatch(/for delete to authenticated using \(gmm_es_gestor\(\)\)/);
    expect(s).toContain('create trigger gmm_assets_permisos');
  });
});
