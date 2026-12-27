import { list, supabase, update } from './db';
import { movimientos } from './inventoryDb';
import { lineasDeFalla } from './inventory';
import { formatCLP, sumNum, toNum } from './format';
import { frecuenciaLabel, inferirFrecuencia, nombreResponsable } from './preventive';
import type { Area, Asset, CostDoc, InventoryItem, InventoryMovement, Plan, Profile, WorkOrder, WorkOrderComment } from './types';

export const BUCKET_INFORMES = 'work-order-reports';

/** Número visible de la OT (no hay correlativo en BD): OT- + primeros 8 caracteres del id. */
export const numeroOt = (id: string) => 'OT-' + id.replace(/-/g, '').slice(0, 8).toUpperCase();
export const rutaInforme = (id: string) => 'ot/' + id + '/informe.pdf';

const TZ = 'America/Santiago';
export const fechaHoraChile = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('es-CL', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
export const fechaChile = (d?: string | null) => {
  if (!d) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : fechaHoraChile(d);
};

export interface FilaRepuesto { codigo: string; descripcion: string; cantidad: string; unidad: string; valor: string }
export interface InformeOt {
  numero: string;
  planCodigo: string;
  planNombre: string;
  frecuencia: string;
  estado: string;
  emision: string;
  equipo: { tag: string; tipo: string; marca: string; modelo: string; area: string };
  ejecucion: { programada: string; creada: string; inicio: string; espera: string; termino: string; ejecutor: string; resultado: string };
  tareas: string[];
  repuestos: FilaRepuesto[];
  herramientas: string[];
  totalRepuestos: string;
  repuestosSinValor: boolean;
  costos: { tipo: string; numero: string; proveedor: string; fecha: string; monto: string }[];
  totalCostos: string;
  comentarios: { autor: string; fecha: string; texto: string; fotos: string[]; videos: number }[];
}

export interface DatosInforme {
  wo: WorkOrder; plan?: Plan; asset?: Asset; areas: Area[]; profiles: Profile[];
  comments: WorkOrderComment[]; costs: CostDoc[]; movs: InventoryMovement[]; items: InventoryItem[]; emision?: Date;
}

function areaTexto(asset: Asset | undefined, areas: Area[]): string {
  if (!asset?.area_id) return '—';
  const byId = new Map(areas.map((a) => [a.id, a]));
  const partes: string[] = [];
  let cur = byId.get(asset.area_id);
  for (let i = 0; cur && i < 6; i++) { partes.unshift(cur.nombre); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined; }
  return partes.join(' / ') || '—';
}

/** Arma el contenido del informe (sin generar el PDF), para poder probarlo. */
export function construirInforme(d: DatosInforme): InformeOt {
  const { wo, plan, asset } = d;
  const who = (id: string | null | undefined) => nombreResponsable(id, d.profiles);
  const itemOf = (id: string) => d.items.find((i) => i.id === id);
  const { consumos, usos } = lineasDeFalla(d.movs.filter((m) => m.work_order_id === wo.id));
  const valorDe = (m: InventoryMovement) => -toNum(m.cantidad) * toNum(m.valor_unitario ?? 0);
  const costos = d.costs.filter((c) => c.work_order_id === wo.id);
  const espera = wo.motivo_espera?.trim()
    ? (wo.espera_desde ? 'Desde ' + fechaHoraChile(wo.espera_desde) + ': ' : '') + wo.motivo_espera.trim()
    : 'Sin pausas registradas';
  return {
    numero: numeroOt(wo.id),
    planCodigo: plan?.codigo?.trim() || '—',
    planNombre: plan?.nombre || wo.descripcion || '—',
    frecuencia: plan ? frecuenciaLabel(inferirFrecuencia(plan)) : '—',
    estado: wo.estado === 'completada' ? 'Completada' : wo.estado,
    emision: fechaHoraChile((d.emision ?? new Date()).toISOString()),
    equipo: { tag: asset?.tag || 'S/TAG', tipo: asset?.tipo || '—', marca: asset?.marca || '—', modelo: asset?.modelo || '—', area: areaTexto(asset, d.areas) },
    ejecucion: {
      // Fecha congelada al crear la OT; solo si falta (OT anteriores sin backfill) se usa la próxima fecha actual del plan.
      programada: wo.fecha_programada
        ? fechaChile(wo.fecha_programada)
        : plan?.proxima_fecha ? fechaChile(plan.proxima_fecha) : 'Sin fecha programada',
      creada: fechaHoraChile(wo.creado),
      inicio: fechaHoraChile(wo.inicio),
      espera,
      termino: fechaHoraChile(wo.fin),
      ejecutor: who(wo.completado_por ?? wo.asignado_a),
      resultado: (wo.resultado ?? '').trim() || '—',
    },
    tareas: plan?.tareas ?? [],
    repuestos: consumos.map((m) => {
      const it = itemOf(m.item_id);
      return {
        codigo: it?.codigo ?? '—', descripcion: it?.descripcion || it?.categoria_particular || '—',
        cantidad: (-toNum(m.cantidad)).toLocaleString('es-CL', { maximumFractionDigits: 2 }), unidad: it?.unidad ?? '',
        valor: m.valor_unitario == null ? 'Sin valor' : formatCLP(valorDe(m)),
      };
    }),
    herramientas: usos.map((m) => { const it = itemOf(m.item_id); return it ? it.codigo + ' · ' + (it.descripcion || it.tipo) + ' (' + it.tipo + ')' : '—'; }),
    totalRepuestos: formatCLP(sumNum(consumos, valorDe)),
    repuestosSinValor: consumos.some((m) => m.valor_unitario == null),
    costos: costos.map((c) => ({ tipo: c.tipo, numero: c.numero || '—', proveedor: c.proveedor || '—', fecha: fechaChile(c.fecha), monto: formatCLP(c.monto) })),
    totalCostos: formatCLP(sumNum(costos, (c) => c.monto)),
    comentarios: [...d.comments].filter((c) => c.work_order_id === wo.id).sort((a, b) => a.creado.localeCompare(b.creado)).map((c) => ({
      autor: who(c.autor), fecha: fechaHoraChile(c.creado), texto: c.comentario || '', fotos: c.fotos ?? [], videos: (c.videos ?? []).length,
    })),
  };
}

async function cargarImagen(url: string): Promise<{ data: string; w: number; h: number } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const data = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(r.error); r.readAsDataURL(blob); });
    const dims = await new Promise<{ w: number; h: number }>((ok) => {
      const img = new Image();
      img.onload = () => ok({ w: img.naturalWidth || 4, h: img.naturalHeight || 3 });
      img.onerror = () => ok({ w: 4, h: 3 });
      img.src = data;
    });
    return { data, ...dims };
  } catch { return null; }
}

/** Genera el PDF del informe. jsPDF y autotable se cargan solo al usarlo (chunk lazy). */
export async function generarPdfInforme(inf: InformeOt): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;
  const azul: [number, number, number] = [0, 50, 75];
  let y = 0;

  const logo = await cargarImagen('/glasstech-logo.png');
  doc.setFillColor(...azul);
  doc.rect(0, 0, W, 26, 'F');
  if (logo) {
    const h = 12; const w = Math.min(45, (logo.w / logo.h) * h);
    try { doc.addImage(logo.data, 'PNG', M, 7, w, h); } catch { /* sin logo */ }
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
  doc.text('GLASSTECH S.A. · GMM', W - M, 12, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text('Informe de Orden de Trabajo Preventiva', W - M, 19, { align: 'right' });
  y = 34;

  const seccion = (titulo: string) => {
    if (y > H - 35) { doc.addPage(); y = 18; }
    doc.setTextColor(...azul); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text(titulo, M, y);
    doc.setDrawColor(...azul); doc.line(M, y + 1.5, W - M, y + 1.5);
    y += 6;
  };
  const finTabla = () => { y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 8; };
  const tablaKV = (filas: [string, string][]) => {
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, theme: 'plain',
      body: filas, styles: { fontSize: 9, cellPadding: 1.4, textColor: [30, 30, 30] },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 48, textColor: azul } },
    });
    finTabla();
  };

  doc.setTextColor(20, 20, 20); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text(inf.numero + ' · ' + inf.planNombre, M, y);
  y += 7;

  seccion('Identificación');
  tablaKV([
    ['N° de OT', inf.numero],
    ['Código del plan', inf.planCodigo],
    ['Plan', inf.planNombre],
    ['Frecuencia', inf.frecuencia],
    ['Estado', inf.estado],
    ['Fecha y hora de emisión', inf.emision + ' (hora de Chile)'],
  ]);

  seccion('Equipo y ubicación');
  tablaKV([
    ['TAG', inf.equipo.tag],
    ['Tipo', inf.equipo.tipo],
    ['Marca', inf.equipo.marca],
    ['Modelo', inf.equipo.modelo],
    ['Área / subárea', inf.equipo.area],
  ]);

  seccion('Ejecución y tiempos');
  tablaKV([
    ['Fecha programada del plan', inf.ejecucion.programada],
    ['OT creada', inf.ejecucion.creada],
    ['Inicio', inf.ejecucion.inicio],
    ['Espera', inf.ejecucion.espera],
    ['Término', inf.ejecucion.termino],
    ['Realizado por', inf.ejecucion.ejecutor],
    ['Resultado', inf.ejecucion.resultado],
  ]);
  if (inf.tareas.length) {
    seccion('Tareas del plan');
    autoTable(doc, { startY: y, margin: { left: M, right: M }, theme: 'striped', head: [['#', 'Tarea']], body: inf.tareas.map((t, i) => [String(i + 1), t]), styles: { fontSize: 9 }, headStyles: { fillColor: azul } });
    finTabla();
  }

  seccion('Repuestos e insumos consumidos');
  if (inf.repuestos.length) {
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, theme: 'grid',
      head: [['Código', 'Descripción', 'Cantidad', 'Unidad', 'Valor']],
      body: inf.repuestos.map((r) => [r.codigo, r.descripcion, r.cantidad, r.unidad, r.valor]),
      foot: [['', '', '', 'Total', inf.totalRepuestos]],
      styles: { fontSize: 9 }, headStyles: { fillColor: azul }, footStyles: { fillColor: [230, 236, 240], textColor: [20, 20, 20] },
      columnStyles: { 2: { halign: 'right' }, 4: { halign: 'right' } },
    });
    finTabla();
  } else {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60, 60, 60);
    doc.text('Sin repuestos ni insumos registrados.', M, y); y += 7;
  }
  if (inf.repuestosSinValor) { doc.setFontSize(8); doc.text('Algunos ítems no tienen valor unitario y no suman al total.', M, y - 4); }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...azul);
  doc.text('Herramientas utilizadas', M, y); y += 5;
  doc.setFont('helvetica', 'normal'); doc.setTextColor(40, 40, 40);
  const herr = inf.herramientas.length ? inf.herramientas : ['Sin herramientas registradas.'];
  for (const h of herr) { const lines = doc.splitTextToSize('• ' + h, W - 2 * M) as string[]; doc.text(lines, M, y); y += lines.length * 4.5; }
  y += 4;

  seccion('Costos OPEX asociados');
  if (inf.costos.length) {
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, theme: 'grid',
      head: [['Tipo', 'N° documento', 'Proveedor', 'Fecha', 'Monto']],
      body: inf.costos.map((c) => [c.tipo, c.numero, c.proveedor, c.fecha, c.monto]),
      foot: [['', '', '', 'Total', inf.totalCostos]],
      styles: { fontSize: 9 }, headStyles: { fillColor: azul }, footStyles: { fillColor: [230, 236, 240], textColor: [20, 20, 20] },
      columnStyles: { 4: { halign: 'right' } },
    });
    finTabla();
  } else {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60, 60, 60);
    doc.text('Sin costos asociados. Total: ' + inf.totalCostos, M, y); y += 8;
  }

  seccion('Bitácora de comentarios y evidencias');
  if (!inf.comentarios.length) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60, 60, 60);
    doc.text('Sin comentarios registrados.', M, y); y += 8;
  }
  for (const c of inf.comentarios) {
    if (y > H - 30) { doc.addPage(); y = 18; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...azul);
    doc.text(c.autor + ' · ' + c.fecha, M, y); y += 4.5;
    doc.setFont('helvetica', 'normal'); doc.setTextColor(30, 30, 30);
    if (c.texto) { const lines = doc.splitTextToSize(c.texto, W - 2 * M) as string[]; for (const l of lines) { if (y > H - 18) { doc.addPage(); y = 18; } doc.text(l, M, y); y += 4.3; } }
    if (c.videos) { doc.setTextColor(80, 80, 80); doc.text('Videos adjuntos: ' + c.videos + ' (disponibles en la aplicación, detalle de la OT).', M, y); y += 4.5; doc.setTextColor(30, 30, 30); }
    if (c.fotos.length) {
      let x = M;
      const ancho = 56;
      for (const f of c.fotos) {
        const img = await cargarImagen(f);
        if (!img) { doc.setFontSize(8); doc.text('[Foto no disponible: ' + f + ']', M, y); y += 4; continue; }
        const alto = Math.min(48, (img.h / img.w) * ancho);
        if (x + ancho > W - M) { x = M; y += 50; }
        if (y + alto > H - 18) { doc.addPage(); y = 18; x = M; }
        try { doc.addImage(img.data, x, y, ancho, alto); } catch { doc.text('[Foto no se pudo incrustar]', x, y + 4); }
        x += ancho + 4;
      }
      y += 52;
    }
    y += 2;
  }

  seccion('Cierre');
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(30, 30, 30);
  doc.text('Ejecutor: ' + inf.ejecucion.ejecutor, M, y); y += 6;
  if (y > H - 40) { doc.addPage(); y = 20; }
  const col = (W - 2 * M - 16) / 2;
  y += 18;
  doc.setDrawColor(80, 80, 80);
  doc.line(M, y, M + col, y);
  doc.line(M + col + 16, y, W - M, y);
  doc.setFontSize(8.5);
  doc.text('Firma del ejecutor', M, y + 4.5);
  doc.text('Conformidad / V°B° supervisión', M + col + 16, y + 4.5);
  doc.text('Nombre:', M, y + 10);
  doc.text('Nombre:', M + col + 16, y + 10);

  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(110, 110, 110);
    doc.text('GLASSTECH S.A. · GMM · ' + inf.numero + ' · Emitido ' + inf.emision, M, H - 8);
    doc.text('Página ' + i + ' de ' + paginas, W - M, H - 8, { align: 'right' });
  }
  return doc.output('blob');
}

async function leerDatos(woId: string): Promise<DatosInforme> {
  const [wos, plans, assets, areas, profiles, comments, costs, items, movs] = await Promise.all([
    list('work_orders'), list('plans'), list('assets'), list('areas'), list('profiles'),
    list('work_order_comments'), list('cost_docs'), list('inventory_items'), movimientos({ work_order_id: woId }),
  ]);
  const wo = wos.find((w) => w.id === woId);
  if (!wo) throw new Error('Orden de trabajo no encontrada.');
  return {
    wo, plan: wo.plan_id ? plans.find((p) => p.id === wo.plan_id) : undefined, asset: assets.find((a) => a.id === wo.asset_id),
    areas, profiles, comments, costs, items, movs,
  };
}

/** Genera el informe con los datos actuales de la OT. */
export async function generarInformeOt(woId: string): Promise<{ blob: Blob; wo: WorkOrder }> {
  const d = await leerDatos(woId);
  const blob = await generarPdfInforme(construirInforme(d));
  return { blob, wo: d.wo };
}

/**
 * Genera el informe y lo archiva en el bucket privado work-order-reports; guarda la ruta y la fecha en la OT.
 * No lanza: si falla (red, permisos), devuelve ok=false y el cierre de la OT se mantiene.
 */
export async function archivarInformeOt(woId: string): Promise<{ ok: boolean; error?: string; path?: string }> {
  try {
    const { blob, wo } = await generarInformeOt(woId);
    if (wo.estado !== 'completada') return { ok: false, error: 'la OT no está completada' };
    if (!supabase) return { ok: true };
    const path = rutaInforme(woId);
    const { error } = await supabase.storage.from(BUCKET_INFORMES).upload(path, blob, { contentType: 'application/pdf', upsert: true });
    if (error) return { ok: false, error: error.message };
    await update('work_orders', woId, { informe_pdf_path: path, informe_pdf_generado: new Date().toISOString() });
    return { ok: true, path };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'error desconocido' };
  }
}

function descargarBlob(blob: Blob, nombre: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Descarga el informe archivado. Si no está en Storage (falló la subida inicial), lo genera al vuelo;
 * si quien descarga es de Mantención, además intenta archivarlo.
 */
export async function descargarInformeOt(wo: WorkOrder, puedeArchivar: boolean): Promise<{ origen: 'archivado' | 'generado'; archivado: boolean }> {
  const nombre = numeroOt(wo.id) + '-informe.pdf';
  if (supabase && wo.informe_pdf_path) {
    const { data, error } = await supabase.storage.from(BUCKET_INFORMES).download(wo.informe_pdf_path);
    if (!error && data) { descargarBlob(data, nombre); return { origen: 'archivado', archivado: true }; }
  }
  if (puedeArchivar && supabase) {
    const r = await archivarInformeOt(wo.id);
    if (r.ok && r.path) {
      const { data } = await supabase.storage.from(BUCKET_INFORMES).download(r.path);
      if (data) { descargarBlob(data, nombre); return { origen: 'generado', archivado: true }; }
    }
  }
  const { blob } = await generarInformeOt(wo.id);
  descargarBlob(blob, nombre);
  return { origen: 'generado', archivado: false };
}
