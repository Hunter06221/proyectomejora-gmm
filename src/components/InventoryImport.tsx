import { useRef, useState } from 'react';
import { FileSpreadsheet, Loader2 } from 'lucide-react';
import { useApp } from '../lib/app';
import { uid } from '../lib/db';
import { leerLevantamiento, planificarImportacion, ubicacion, type FilaPlan } from '../lib/inventory';
import { importarFilas } from '../lib/inventoryDb';
import { Badge } from '../lib/ui';

/** Carga del Excel de levantamiento (.xlsx): se lee en el navegador, se muestra una vista previa y se confirma. Clave = Código definitivo. */
export default function InventoryImport({ onClose }: { onClose: () => void }) {
  const { data, me, reloadTables } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<FilaPlan[] | null>(null); const [incl, setIncl] = useState<Set<number>>(new Set());
  const [file, setFile] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);

  const leer = async (f?: File | null) => {
    if (!f) return;
    setErr(''); setMsg(''); setPlan(null); setBusy(true); setFile(f.name);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const name = wb.SheetNames.find((n) => n.trim().toLowerCase() === 'levantamiento') ?? wb.SheetNames[0];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' });
      const r = leerLevantamiento(aoa);
      if (r.error) { setErr(r.error); return; }
      const p = planificarImportacion(r.filas, data.inventory_items, uid, data.areas, data.assets);
      setPlan(p);
      // Por defecto se importan las filas con código definitivo; las provisionales las elige el usuario.
      setIncl(new Set(p.filter((x) => x.accion !== 'error' && !x.provisional).map((x) => x.fila)));
    } catch (e) { setErr(e instanceof Error ? `No se pudo leer el archivo: ${e.message}` : 'No se pudo leer el archivo.'); }
    finally { setBusy(false); }
  };
  const toggle = (fila: number) => setIncl((s) => { const n = new Set(s); if (n.has(fila)) n.delete(fila); else n.add(fila); return n; });
  const validas = plan?.filter((x) => x.accion !== 'error') ?? [];
  const elegidas = validas.filter((x) => incl.has(x.fila));
  const confirmar = async () => {
    if (!elegidas.length) return setErr('No hay filas seleccionadas para importar.');
    setBusy(true); setErr('');
    try {
      const r = await importarFilas(elegidas, me!.id);
      await reloadTables(['inventory_items']); setPlan(null); setMsg(`Importación lista: ${r.creados} ítem(s) creado(s) y ${r.actualizados} actualizado(s).`);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo importar.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="card form" style={{ marginBottom: 16 }}>
      <div className="row"><h2>Cargar Excel de levantamiento</h2><div className="sp" /><button className="btn ghost sm" onClick={onClose}>Cerrar</button></div>
      <p className="muted" style={{ margin: 0 }}>Usa la plantilla «Levantamiento de inventario» (hoja Levantamiento). Si el Código definitivo ya existe, el ítem se actualiza; si no, se crea. La Cantidad contada fija el stock (queda en el kardex como importación). Las celdas vacías no borran datos que ya estén en la App.</p>
      <div className="row">
        <button className="btn sec" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 size={16} className="spin" /> : <FileSpreadsheet size={16} />}Elegir archivo .xlsx</button>
        {file && <span className="muted">{file}</span>}
        <input ref={input} hidden type="file" accept=".xlsx,.xlsm,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { void leer(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {err && <div className="alert red">{err}</div>}
      {msg && <div className="alert ok">{msg}</div>}
      {plan && <>
        <div className="row">
          <Badge t={`${plan.filter((x) => x.accion === 'crear').length} nuevos`} c="ok" />
          <Badge t={`${plan.filter((x) => x.accion === 'actualizar').length} a actualizar`} c="info" />
          {plan.some((x) => x.provisional && x.accion !== 'error') && <Badge t={`${plan.filter((x) => x.provisional && x.accion !== 'error').length} sin código definitivo`} c="warn" />}
          {plan.some((x) => x.accion === 'error') && <Badge t={`${plan.filter((x) => x.accion === 'error').length} con error (se omiten)`} c="bad" />}
          <div className="sp" />
          <button className="btn ghost sm" onClick={() => setIncl(new Set(validas.map((x) => x.fila)))}>Marcar todas</button>
          <button className="btn ghost sm" onClick={() => setIncl(new Set(validas.filter((x) => !x.provisional).map((x) => x.fila)))}>Solo con código definitivo</button>
        </div>
        {plan.some((x) => x.provisional && x.accion !== 'error') && <div className="alert">Hay filas <b>sin código definitivo</b>: se importarían con el código sugerido y quedarían marcadas como provisionales. Márcalas si quieres importarlas, o complétalas en el Excel y vuelve a cargarlo (al poner el código definitivo se actualiza el mismo ítem).</div>}
        <div style={{ overflowX: 'auto' }}>
          <table className="stack labeled"><thead><tr><th>Importar</th><th>Fila</th><th>Código</th><th>Acción</th><th>Tipo</th><th>Descripción</th><th>Ubicación</th><th style={{ textAlign: 'right' }}>Stock</th><th>Avisos</th></tr></thead><tbody>
            {plan.map((x) => <tr key={x.fila}>
              <td data-label="Importar">{x.accion === 'error' ? '—' : <input type="checkbox" style={{ width: 'auto' }} checked={incl.has(x.fila)} onChange={() => toggle(x.fila)} aria-label={`Importar fila ${x.fila}`} />}</td>
              <td data-label="Fila">{x.fila}</td>
              <td data-label="Código"><b>{x.codigo || '—'}</b>{x.provisional && x.codigo && <> <Badge t="sin código definitivo" c="warn" /></>}</td>
              <td data-label="Acción">{x.accion === 'crear' ? <Badge t="Nuevo" c="ok" /> : x.accion === 'actualizar' ? <Badge t="Actualizar" c="info" /> : <Badge t="Error" c="bad" />}</td>
              <td data-label="Tipo">{x.data?.tipo ?? '—'}</td>
              <td data-label="Descripción">{x.data?.descripcion || '—'}</td>
              <td data-label="Ubicación">{x.item ? ubicacion(x.item) : '—'}</td>
              <td data-label="Stock" style={{ textAlign: 'right' }}>{x.cantidad == null ? (x.accion === 'actualizar' ? `${x.stockActual} (sin cambio)` : '0') : x.accion === 'actualizar' ? `${x.stockActual} → ${x.cantidad}` : x.cantidad} {x.data?.unidad}</td>
              <td data-label="Avisos" className="muted">{[x.error, ...x.avisos.filter((a) => !a.startsWith('Sin código definitivo'))].filter(Boolean).join(' · ') || '—'}</td>
            </tr>)}
          </tbody></table>
        </div>
        <div className="row"><button className="btn accent" disabled={busy || !elegidas.length} onClick={confirmar}>{busy ? 'Importando…' : `Importar ${elegidas.length} ítem(s)`}</button><button className="btn ghost" disabled={busy} onClick={() => setPlan(null)}>Cancelar</button></div>
      </>}
    </div>
  );
}
