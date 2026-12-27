import { useRef, useState } from 'react';
import { FileSpreadsheet, Loader2 } from 'lucide-react';
import { useApp } from '../lib/app';
import { uid } from '../lib/db';
import { importarPlanes } from '../lib/preventiveDb';
import { syncPreventiveAlerts } from '../lib/inbox';
import { HOJA_PLANES, leerHojaPlanes, planificarPlanes, type FilaPlanImport } from '../lib/plansExcel';
import { Badge, fmtDate } from '../lib/ui';

const ETIQUETA: Record<FilaPlanImport['accion'], [string, string]> = {
  nuevo: ['Nuevo', 'ok'],
  actualizado: ['Actualizado', 'info'],
  sin_cambios: ['Sin cambios', ''],
  error: ['Error', 'bad'],
};

/** Importar planes preventivos desde Excel por TAG: vista previa (nuevos, actualizados, sin cambios, errores) y confirmación. */
export default function PlansImport({ onClose }: { onClose: () => void }) {
  const { data, can, reloadTables } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<FilaPlanImport[] | null>(null);
  const [file, setFile] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const permitido = can('mantenimiento');

  const leer = async (f?: File | null) => {
    if (!f) return;
    setErr(''); setMsg(''); setPreview(null); setBusy(true); setFile(f.name);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const name = wb.SheetNames.find((n) => n.trim().toLowerCase() === HOJA_PLANES.toLowerCase()) ?? wb.SheetNames[0];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' });
      const r = leerHojaPlanes(aoa);
      if (r.error) { setErr(r.error); return; }
      if (!r.filas.length) { setErr('El archivo no tiene filas de planes.'); return; }
      setPreview(planificarPlanes(r.filas, data.plans, data.assets, data.profiles, uid));
    } catch (e) {
      setErr(e instanceof Error ? 'No se pudo leer el archivo: ' + e.message : 'No se pudo leer el archivo.');
    } finally {
      setBusy(false);
    }
  };

  const cuenta = (a: FilaPlanImport['accion']) => preview?.filter((x) => x.accion === a).length ?? 0;
  const aplicar = preview?.filter((x) => x.accion === 'nuevo' || x.accion === 'actualizado') ?? [];

  const confirmar = async () => {
    if (!permitido) return setErr('No tienes permiso para importar planes preventivos.');
    if (!aplicar.length) return setErr('No hay planes nuevos ni actualizados para importar.');
    setBusy(true); setErr('');
    try {
      const payload = aplicar.map((x) => {
        const src = x.accion === 'nuevo' ? x.row! : { ...data.plans.find((p) => p.id === x.id)!, ...(x.patch ?? {}) };
        return {
          fila: x.fila, id: src.id, codigo: src.codigo ?? null, asset_id: src.asset_id, nombre: src.nombre, tareas: src.tareas,
          frecuencia: src.frecuencia ?? 'mensual', proxima_fecha: src.proxima_fecha ?? null, responsable: src.responsable ?? null,
          observaciones: src.observaciones ?? '',
        };
      });
      const r = await importarPlanes(payload);
      await reloadTables(['plans']);
      void syncPreventiveAlerts();
      setPreview(null);
      setMsg(`Importación lista: ${r.creados} plan(es) creado(s) y ${r.actualizados} actualizado(s).`);
    } catch (e) {
      await reloadTables(['plans']);
      setErr((e instanceof Error ? e.message : 'No se pudo importar.') + ' No se guardó ningún cambio (la importación es todo o nada).');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card form" style={{ marginBottom: 16 }}>
      <div className="row">
        <h2>Importar planes preventivos desde Excel</h2>
        <div className="sp" />
        <button type="button" className="btn ghost sm" onClick={onClose}>Cerrar</button>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        Usa la plantilla por TAG (hoja <b>Planes</b>). La importación es todo o nada: si una fila falla en la base de datos, no se guarda ningún cambio. Cada activo se identifica por su TAG: si el TAG no existe o está repetido en más de un activo, la fila queda marcada con error y se omite. Si indicas un <b>Código plan</b> que ya existe, se actualiza ese plan.
      </p>
      <div className="row">
        <button type="button" className="btn sec" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 size={16} className="spin" /> : <FileSpreadsheet size={16} />}
          Elegir archivo .xlsx
        </button>
        {file && <span className="muted">{file}</span>}
        <input
          ref={input}
          hidden
          type="file"
          accept=".xlsx,.xlsm,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => { void leer(e.target.files?.[0]); e.target.value = ''; }}
        />
      </div>
      {err && <div className="alert red">{err}</div>}
      {msg && <div className="alert ok">{msg}</div>}
      {preview && (
        <>
          <div className="row">
            <Badge t={`${cuenta('nuevo')} nuevos`} c="ok" />
            <Badge t={`${cuenta('actualizado')} actualizados`} c="info" />
            <Badge t={`${cuenta('sin_cambios')} sin cambios`} />
            {cuenta('error') > 0 && <Badge t={`${cuenta('error')} con error (se omiten)`} c="bad" />}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="stack labeled">
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Acción</th>
                  <th>TAG</th>
                  <th>Plan</th>
                  <th>Frecuencia</th>
                  <th>Próxima fecha</th>
                  <th>Responsable</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((x) => (
                  <tr key={x.fila}>
                    <td data-label="Fila">{x.fila}</td>
                    <td data-label="Acción"><Badge t={ETIQUETA[x.accion][0]} c={ETIQUETA[x.accion][1]} /></td>
                    <td data-label="TAG"><b>{x.tag || '—'}</b></td>
                    <td data-label="Plan">{x.nombre || '—'}{x.codigo && <div className="muted">Cód: {x.codigo}</div>}</td>
                    <td data-label="Frecuencia">{x.frecuenciaLabel}</td>
                    <td data-label="Próxima fecha">{x.proximaFecha ? fmtDate(x.proximaFecha) : '—'}</td>
                    <td data-label="Responsable">{x.responsableNombre}</td>
                    <td data-label="Detalle" className="muted">
                      {x.error ?? (x.accion === 'actualizado' && x.cambios ? `Actualiza: ${x.cambios.join(', ')}` : x.accion === 'nuevo' ? 'Se creará plan nuevo' : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button type="button" className="btn accent" disabled={busy || !aplicar.length} onClick={() => void confirmar()}>
              {busy ? 'Importando…' : `Confirmar: ${cuenta('nuevo')} nuevo(s) y ${cuenta('actualizado')} actualizado(s)`}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setPreview(null)}>Cancelar</button>
          </div>
        </>
      )}
    </div>
  );
}
