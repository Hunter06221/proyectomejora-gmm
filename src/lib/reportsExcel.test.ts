import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { strFromU8, unzipSync } from 'fflate';
import * as XLSX from 'xlsx';
import { computeReportModel, type ReportDataset } from './reportsData';
import { buildReportExcelBytes, dateToExcelSerial, escXml, partesChile } from './reportsExcel';
import { hoyLocalIso } from './preventive';

const BACKUP = '/workspace/gmm-v2-backups/pre-fase-5/data/';
const hayBackup = fs.existsSync(BACKUP + 'failures.json');
const HOJAS = ['Portada', 'Resumen por área', 'Detalle por activo', 'Registro de fallas', 'Preventivo', 'Gráficos', 'Datos gráficos'];
const TITULOS = [
  'Fallas y hallazgos por área',
  'Pareto de fallas por activo',
  'Disponibilidad por área (%)',
  'MTBF y MTTR por área',
  'Costos por área (documentos y repuestos aparte)',
  'Cumplimiento preventivo por área (%)',
];

function loadBackup(): ReportDataset {
  const L = (n: string) => {
    const j = JSON.parse(fs.readFileSync(BACKUP + n, 'utf8'));
    return Array.isArray(j) ? (j[0]?.rows ?? j) : j.rows;
  };
  return {
    areas: L('areas.json'), assets: L('assets.json'), failures: L('failures.json'), plans: L('plans.json'),
    work_orders: L('work_orders.json'), preventive_interventions: L('preventive_interventions.json'),
    cost_docs: L('cost_docs.json'), profiles: L('profiles.json'),
  };
}

const FROM = '2026-09-27';
const TO = '2026-12-26';
const NOW = new Date('2026-12-26T15:56:00-03:00');
const vacio = { valorFallas: new Map<string, { valor: number }>(), valorOrdenes: new Map<string, { valor: number }>() };

const parts = (bytes: Uint8Array) => {
  const z = unzipSync(bytes);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(z)) out[k] = strFromU8(v);
  return out;
};

/** Valida que cada parte XML del ZIP esté bien formada (lxml si está disponible; si no, xmllint). */
function xmlInvalido(xml: string): string | null {
  const py = spawnSync('python3', ['-c', 'import sys\nfrom lxml import etree\ntry:\n    etree.fromstring(sys.stdin.buffer.read())\nexcept Exception as e:\n    print(e); sys.exit(1)\n'], { input: xml });
  if (py.error || py.status === null) {
    const x = spawnSync('xmllint', ['--noout', '-'], { input: xml });
    if (x.error) return null; // sin validador disponible
    return x.status === 0 ? null : String(x.stderr);
  }
  return py.status === 0 ? null : String(py.stdout);
}

function caracteresInvalidos(xml: string): string[] {
  const bad: string[] = [];
  for (const ch of xml) {
    const cp = ch.codePointAt(0)!;
    const ok = cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
    if (!ok) bad.push('U+' + cp.toString(16).toUpperCase());
  }
  return bad;
}

function verificarLibro(bytes: Uint8Array) {
  const wb = XLSX.read(bytes, { type: 'array' });
  expect(wb.SheetNames).toEqual(HOJAS);
  const p = parts(bytes);
  expect(p['xl/workbook.xml']).toMatch(/name="Datos gráficos" sheetId="7" state="hidden"/);
  expect(p['xl/workbook.xml']).not.toMatch(/Confiabilidad/i);
  const charts = Object.keys(p).filter((k) => /^xl\/charts\/chart\d+\.xml$/.test(k));
  expect(charts).toHaveLength(6);
  TITULOS.forEach((t, i) => expect(p[`xl/charts/chart${i + 1}.xml`]).toContain(`<a:t>${t}</a:t>`));
  // El dibujo está enlazado desde la hoja «Gráficos» (posición 6).
  expect(p['xl/worksheets/_rels/sheet6.xml.rels']).toContain('drawing1.xml');
  expect(p['xl/worksheets/sheet6.xml']).toContain('<drawing ');
  expect(p['xl/worksheets/_rels/sheet7.xml.rels']).toBeUndefined();
  for (const [name, xml] of Object.entries(p)) {
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;
    expect(caracteresInvalidos(xml), name).toEqual([]);
    expect(xmlInvalido(xml), name).toBeNull();
    expect(xml, name).not.toMatch(/NaN|Infinity/);
    expect(xml, name).not.toMatch(/R\(t\)|R\(720|Confiabilidad/i);
  }
  for (const [name, xml] of Object.entries(p)) {
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) expect(xml, name).not.toMatch(/<f[ >]/);
  }
  return { wb, p };
}

/** Rangos de los gráficos apuntan a filas existentes en «Datos gráficos». */
function verificarRangos(p: Record<string, string>) {
  const dg = XLSX.read(unzipSyncFromParts(p), { type: 'array' }).Sheets['Datos gráficos'];
  for (let i = 1; i <= 6; i++) {
    const refs = [...p[`xl/charts/chart${i}.xml`].matchAll(/<f>'Datos gráficos'!\$([A-Z]+)\$(\d+):\$([A-Z]+)\$(\d+)<\/f>/g)];
    expect(refs.length).toBeGreaterThan(0);
    for (const m of refs) {
      const r1 = Number(m[2]), r2 = Number(m[4]);
      expect(r2).toBeGreaterThanOrEqual(r1);
      // Las categorías deben existir; las series pueden dejar celdas vacías (p. ej. área sin disponibilidad calculable).
      for (let r = r1; r <= r2; r++) if (m[1] === 'T') expect(dg[`T${r}`], `chart${i} T${r}`).toBeDefined();
    }
  }
}
let ultimoBytes: Uint8Array = new Uint8Array();
function unzipSyncFromParts(_p: Record<string, string>) { return ultimoBytes; }

const areas = [
  { id: 'cr', nombre: 'Cristales', parent_id: null },
  { id: 'co', nombre: 'Corte', parent_id: 'cr' },
  { id: 'pu', nombre: 'Pulido', parent_id: 'cr' },
  { id: 'de', nombre: 'Destaje', parent_id: 'cr' },
  { id: 'im', nombre: 'Impresión', parent_id: 'cr' },
  { id: 'ho', nombre: 'Horno', parent_id: 'cr' },
  { id: 'pv', nombre: 'PVC', parent_id: null },
];
const asset = (id: string, area_id: string | null, tag = id) => ({
  id, parent_id: null, area_id, tag, tipo: 'Equipo', marca: 'M', modelo: '', serie: '', anio_fab: null,
  estado: 'operativo' as const, criticidad: 'A', diagnostico: '', es_componente: false,
});
const falla = (n: number, asset_id: string, creado: string, descripcion = 'Falla') => ({
  id: `f${n}`, numero: n, tipo: 'falla' as const, asset_id, reportado_por: 'p1', severidad: 'urgente' as const,
  detiene_produccion: true, inicio_detencion: creado, liberacion: null, descripcion, causa_inmediata: '', extra: {},
  estado: 'abierto' as const, fotos: [], creado, fecha_inicio_solucion: null, nota_status: '', nota_solucion: '', encargado_id: null,
});
function ds(p: Partial<ReportDataset> = {}): ReportDataset {
  return {
    areas, assets: [asset('a1', 'co'), asset('a2', 'pu'), asset('a3', 'pv')], failures: [], plans: [], work_orders: [],
    preventive_interventions: [], cost_docs: [], profiles: [], ...p,
  };
}
const build = (data: ReportDataset, from = FROM, to = TO, extra: Partial<typeof vacio> = {}) => {
  const bytes = buildReportExcelBytes({ data, from, to, ...vacio, ...extra, now: NOW });
  ultimoBytes = bytes;
  return bytes;
};

describe('reportsExcel · estructura del libro', () => {
  it('genera exactamente 7 hojas (sin Confiabilidad ni R(t)) y 6 gráficos nativos', () => {
    const { p } = verificarLibro(build(ds({ failures: [falla(1, 'a1', '2026-10-05T08:00:00-03:00')] })));
    verificarRangos(p);
  });

  it('rangos válidos con 0 filas, periodo vacío, 1 fila y más de 12 activos', () => {
    // Sin áreas ni datos
    let r = verificarLibro(build({ areas: [], assets: [], failures: [], plans: [], work_orders: [], preventive_interventions: [], cost_docs: [], profiles: [] }));
    verificarRangos(r.p);
    // Periodo vacío con áreas
    r = verificarLibro(build(ds({ failures: [falla(1, 'a1', '2026-10-05T08:00:00-03:00')] }), '2025-01-01', '2025-01-31'));
    verificarRangos(r.p);
    expect(r.p['xl/worksheets/sheet7.xml']).toContain('Sin datos');
    // 1 sola fila
    r = verificarLibro(build(ds({ failures: [falla(1, 'a1', '2026-10-05T08:00:00-03:00')] })));
    verificarRangos(r.p);
    // 20 activos con fallas: Pareto limitado a 12
    const assets = Array.from({ length: 20 }, (_, i) => asset(`m${i}`, i % 2 ? 'co' : 'pv'));
    const failures = assets.flatMap((a, i) => Array.from({ length: (i % 4) + 1 }, (_, k) => falla(i * 10 + k + 1, a.id, '2026-11-05T08:00:00-03:00')));
    r = verificarLibro(build(ds({ assets, failures })));
    verificarRangos(r.p);
    expect(r.p['xl/charts/chart2.xml']).toContain("'Datos gráficos'!$T$18:$T$29");
  });

  it('escXml deja solo caracteres válidos de XML 1.0 y escapa & < > " \'', () => {
    expect(escXml('A&B <C> "D" \'E\'')).toBe('A&amp;B &lt;C&gt; &quot;D&quot; &apos;E&apos;');
    const sucio = 'a\u0000b\u0001c\u0008d\u000Be\u000Cf\u001Fg\uFFFEh\uFFFFi\uD800j\uDC00k\tl\nm😀';
    expect(escXml(sucio)).toBe('abcdefghijk\tl\nm😀');
  });

  it('filtra caracteres XML inválidos en todas las hojas y gráficos del ZIP', () => {
    const data = ds({
      areas: [...areas, { id: 'ax', nombre: 'A&B <C> "D" \uFFFE', parent_id: null }],
      assets: [asset('a1', 'co', 'T&1<2>'), asset('a2', 'ax', 'X\uFFFF')],
      failures: [
        falla(1, 'a1', '2026-10-05T08:00:00-03:00', 'Corte & <pulido> "x" \u0001 fin \uFFFE \uFFFF 😀'),
        falla(2, 'a2', '2026-10-06T08:00:00-03:00', 'Suelto \uD83D fin'),
      ],
    });
    const { p } = verificarLibro(build(data));
    expect(p['xl/worksheets/sheet4.xml']).toContain('Corte &amp; &lt;pulido&gt; &quot;x&quot;  fin   😀');
    expect(p['xl/worksheets/sheet4.xml']).toContain('T&amp;1&lt;2&gt;');
  });

  it('escribe las fechas en hora de Chile aunque el proceso corra en otra zona', () => {
    const d = new Date('2026-11-25T01:30:00Z'); // 24-11-2026 22:30 en Chile (UTC-3)
    expect(partesChile(d)).toMatchObject({ y: 2026, m: 11, d: 24, hh: 22, mi: 30 });
    const serial = dateToExcelSerial(d);
    const esperado = (Date.UTC(2026, 10, 24, 22, 30) - Date.UTC(1899, 11, 30)) / 86_400_000;
    expect(serial).toBeCloseTo(esperado, 9);
    // Horario de invierno chileno (UTC-4): 2026-06-10 02:15Z = 09-06-2026 22:15
    expect(partesChile(new Date('2026-06-10T02:15:00Z'))).toMatchObject({ m: 6, d: 9, hh: 22, mi: 15 });

    const data = ds({ failures: [falla(1, 'a1', '2026-11-25T01:30:00Z')] });
    const leer = () => {
      const wb = XLSX.read(build(data), { type: 'array', cellDates: false });
      const rows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Registro de fallas'], { header: 1 });
      return rows[4][1] as number;
    };
    const base = leer();
    expect(base).toBeCloseTo(esperado, 6);
    const src = new URL('./reportsExcel.ts', import.meta.url).pathname;
    const dataSrc = new URL('./reportsData.ts', import.meta.url).pathname;
    for (const tz of ['UTC', 'Asia/Tokyo']) {
      const run = spawnSync(process.execPath, ['--import', 'tsx', '--no-warnings', '-e',
        `Promise.all([import(${JSON.stringify(src)}), import(${JSON.stringify(dataSrc)})]).then(([x]) => { console.log(x.dateToExcelSerial(new Date('2026-11-25T01:30:00Z'))); })`,
      ], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
      if (run.status === 0 && run.stdout.trim()) expect(Number(run.stdout.trim()), tz).toBeCloseTo(esperado, 9);
      else throw new Error(`TZ=${tz}: ${run.stderr}`);
    }
  });

  it('el rango por defecto de /reportes usa hoyLocalIso (hora de Chile)', () => {
    const src = fs.readFileSync(new URL('../pages/Reports.tsx', import.meta.url), 'utf8');
    expect(src).toContain('hoyLocalIso()');
    expect(src).not.toMatch(/new Date\(\)\.toISOString|Date\.now\(\)/);
    expect(src).toContain("await import('../lib/reportsExcel')");
    expect(src).not.toMatch(/^import .*reportsExcel/m);
    expect(src).toContain('areaAndDescendants(area, data.areas)');
    expect(hoyLocalIso(new Date('2026-12-27T01:30:00Z'))).toBe('2026-12-26');
  });
});

describe.skipIf(!hayBackup)('reportsExcel · datos reales del respaldo pre-fase-5', () => {
  const data = hayBackup ? loadBackup() : ({} as ReportDataset);

  it('libro real: 7 hojas, 6 gráficos, KPIs base y sin R(t)', () => {
    const { wb, p } = verificarLibro(build(data));
    verificarRangos(p);
    const portada = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Portada'], { header: 1 });
    const iK = portada.findIndex((r) => r[0] === 'Fallas y hallazgos');
    const vals = portada[iK + 1];
    expect(vals[0]).toBe(56);
    expect(Number(vals[1]).toFixed(1)).toBe('14.0');
    expect(Number(vals[3]).toFixed(1)).toBe('11.0');
    expect(vals[6]).toBe(119000);
    expect(vals[7]).toBe(0);
    expect(p['xl/worksheets/sheet1.xml']).toContain('Forel');
    expect(p['xl/worksheets/sheet1.xml']).toContain('(hora de Chile)');
  });

  it('incluye todas las áreas operativas y solo las subáreas de Cristales (sin fila de Cristales)', () => {
    const { wb, p } = verificarLibro(build(data));
    const resumen = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Resumen por área'], { header: 1 });
    const filas = resumen.slice(4).filter((r) => typeof r[0] === 'string' && !String(r[0]).startsWith('Total') && r.length > 3);
    const nombres = filas.map((r) => String(r[0]));
    expect(nombres).toEqual(['Corte', 'Destaje', 'Horno', 'Impresión', 'Pulido', 'Aluminio', 'Despacho', 'Instalaciones', 'Perifericos', 'PVC', 'SunFlex', 'Termopanel']);
    expect(nombres).not.toContain('Cristales');
    expect(filas.filter((r) => r[1] === 'Cristales')).toHaveLength(5);
    const dg = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Datos gráficos'], { header: 1 });
    const cats = dg.slice(2, 14).map((r) => r[19]);
    expect(cats).toEqual(nombres);
    expect(cats).not.toContain('Cristales');
    expect(p['xl/charts/chart1.xml']).toContain("'Datos gráficos'!$T$3:$T$14");
    const m = computeReportModel({ data, from: FROM, to: TO, ...vacio, now: NOW });
    expect(m.fs).toHaveLength(56);
  });

  it('Registro de fallas conserva marcas de tiempo exactas en hora de Chile', () => {
    const { wb } = verificarLibro(build(data));
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Registro de fallas'], { header: 1 });
    expect(rows[3]).toEqual(expect.arrayContaining(['Fecha y hora reporte', 'Área', 'Área madre', 'Inicio detención', 'Liberación', 'Inicio solución', 'Detención (h hábiles)', 'Respuesta (h hábiles)']));
    const f2 = data.failures.find((f) => f.numero === 2)!;
    const row = rows.find((r) => r[0] === 2)!;
    const c = partesChile(new Date(f2.creado));
    const esperado = (Date.UTC(c.y, c.m - 1, c.d, c.hh, c.mi, c.ss) - Date.UTC(1899, 11, 30)) / 86_400_000;
    expect(Number(row[1])).toBeCloseTo(esperado, 6);
    expect(rows.slice(4).filter((r) => typeof r[0] === 'number')).toHaveLength(56);
  });
});
