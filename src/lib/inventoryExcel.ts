/** Exportación a Excel del inventario. SheetJS (xlsx) se carga solo al exportar, en su propio chunk. */

/** Texto seguro para Excel: si empieza con =, +, - o @ se antepone un apóstrofo para que no se interprete como fórmula. */
export const textoSeguro = (v: unknown): unknown => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/** Descarga un libro Excel. */
export async function descargarExcel(nombre: string, hojas: { nombre: string; filas: unknown[][]; anchos?: number[] }[]) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  hojas.forEach((h) => {
    const ws = XLSX.utils.aoa_to_sheet(h.filas.map((fila) => fila.map(textoSeguro)));
    if (h.anchos) ws['!cols'] = h.anchos.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, h.nombre);
  });
  XLSX.writeFile(wb, nombre);
}
