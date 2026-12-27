import { useRef, useState } from 'react';
import { FileSpreadsheet, Loader2 } from 'lucide-react';
import { useApp } from '../lib/app';
import { insert, uid, update } from '../lib/db';
import { HOJA_ACTIVOS, leerHojaActivos, planificarActivos, type FilaImport } from '../lib/assetsExcel';
import { esGestor } from '../lib/roles';
import { Badge } from '../lib/ui';

const ETIQUETA: Record<FilaImport['accion'], [string, string]> = { nuevo: ['Nuevo', 'ok'], modificado: ['Modificado', 'info'], sin_cambios: ['Sin cambios', ''], error: ['Error', 'bad'] };

/** Importar activos desde el Excel del listado: vista previa (nuevos, modificados, sin cambios, errores) y confirmación. Nunca borra activos. */
export default function AssetsImport({ onClose }: { onClose: () => void }) {
  const { data, me, reloadTables } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<FilaImport[] | null>(null);
  const [file, setFile] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const permitido = esGestor(me?.rol);

  const leer = async (f?: File | null) => {
    if (!f) return;
    if (!permitido) { setErr('No tienes permiso para importar activos.'); return; }
    setErr(''); setMsg(''); setPlan(null); setBusy(true); setFile(f.name);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const name = wb.SheetNames.find((n) => n.trim().toLowerCase() === HOJA_ACTIVOS.toLowerCase()) ?? wb.SheetNames[0];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' });
      const r = leerHojaActivos(aoa);
      if (r.error) { setErr(r.error); return; }
      if (!r.filas.length) { setErr('El archivo no tiene filas de activos.'); return; }
      setPlan(planificarActivos(r.filas, data.assets, data.areas, uid));
    } catch (e) { setErr(e instanceof Error ? 'No se pudo leer el archivo: ' + e.message : 'No se pudo leer el archivo.'); }
    finally { setBusy(false); }
  };
  const cuenta = (a: FilaImport['accion']) => plan?.filter((x) => x.accion === a).length ?? 0;
  const aplicar = plan?.filter((x) => x.accion === 'nuevo' || x.accion === 'modificado') ?? [];

  const confirmar = async () => {
    if (!permitido) return setErr('No tienes permiso para importar activos.');
    if (!aplicar.length) return setErr('No hay activos nuevos ni modificados para importar.');
    setBusy(true); setErr('');
    let creados = 0; let modificados = 0;
    try {
      for (const x of aplicar) {
        if (x.accion === 'nuevo' && x.row) { await insert('assets', x.row); creados++; }
        else if (x.accion === 'modificado' && x.id && x.patch) { await update('assets', x.id, x.patch); modificados++; }
      }
      await reloadTables(['assets']); setPlan(null);
      setMsg('Importación lista: ' + creados + ' activo(s) creado(s) y ' + modificados + ' modificado(s). Vuelve a exportar el listado para obtener el enlace y el QR de los activos nuevos.');
    } catch (e) {
      await reloadTables(['assets']);
      setErr((e instanceof Error ? e.message : 'No se pudo importar.') + ' (se alcanzaron a guardar ' + creados + ' creado(s) y ' + modificados + ' modificado(s)).');
    } finally { setBusy(false); }
  };

  if (!permitido) return null;

  return (
    <div className="card form" style={{ marginBottom: 16 }}>
      <div className="row"><h2>Importar activos desde Excel</h2><div className="sp" /><button className="btn ghost sm" onClick={onClose}>Cerrar</button></div>
      <p className="muted" style={{ margin: 0 }}>Usa el listado exportado desde la app (hoja Activos). Antes de guardar verás una vista previa. La importación nunca borra activos y las celdas vacías no borran datos existentes. Un activo nuevo se agrega con su fila y el Enlace QR vacío (indicando una subárea concreta); después de importar, vuelve a exportar para obtener su enlace y QR.</p>
      <div className="row">
        <button className="btn sec" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 size={16} className="spin" /> : <FileSpreadsheet size={16} />}Elegir archivo .xlsx</button>
        {file && <span className="muted">{file}</span>}
        <input ref={input} hidden type="file" accept=".xlsx,.xlsm,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { void leer(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {err && <div className="alert red">{err}</div>}
      {msg && <div className="alert ok">{msg}</div>}
      {plan && <>
        <div className="row">
          <Badge t={cuenta('nuevo') + ' nuevos'} c="ok" />
          <Badge t={cuenta('modificado') + ' modificados'} c="info" />
          <Badge t={cuenta('sin_cambios') + ' sin cambios'} />
          {cuenta('error') > 0 && <Badge t={cuenta('error') + ' con error (se omiten)'} c="bad" />}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="stack labeled"><thead><tr><th>Fila</th><th>Acción</th><th>TAG</th><th>Tipo</th><th>Área</th><th>Cambios / detalle</th></tr></thead><tbody>
            {plan.map((x) => <tr key={x.fila}>
              <td data-label="Fila">{x.fila}</td>
              <td data-label="Acción"><Badge t={ETIQUETA[x.accion][0]} c={ETIQUETA[x.accion][1]} /></td>
              <td data-label="TAG"><b>{x.tag || x.asset?.tag || 'S/TAG'}</b></td>
              <td data-label="Tipo">{x.tipo || x.asset?.tipo || '—'}</td>
              <td data-label="Área">{x.area || '—'}</td>
              <td data-label="Cambios / detalle" className="muted">
                {x.error ?? (x.accion === 'modificado' ? x.cambios.map((c) => c.campo + ': ' + (c.antes || '—') + ' → ' + (c.despues || '—')).join(' · ') : x.accion === 'nuevo' ? 'Se creará con identificador nuevo' : '—')}
                {x.avisos.length > 0 && <div>{x.avisos.join(' · ')}</div>}
              </td>
            </tr>)}
          </tbody></table>
        </div>
        <div className="row"><button className="btn accent" disabled={busy || !aplicar.length} onClick={() => void confirmar()}>{busy ? 'Importando…' : 'Confirmar: ' + cuenta('nuevo') + ' nuevo(s) y ' + cuenta('modificado') + ' modificado(s)'}</button><button className="btn ghost" disabled={busy} onClick={() => setPlan(null)}>Cancelar</button></div>
      </>}
    </div>
  );
}
