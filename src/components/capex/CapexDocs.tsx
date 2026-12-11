import { useRef, useState } from 'react';
import { Paperclip, Trash2 } from 'lucide-react';
import { useApp } from '../../lib/app';
import { insert, remove, uid } from '../../lib/db';
import { DOC_TIPO, clp } from '../../lib/capex';
import { borrarArchivoDoc, enlaceDocCapex, subirDocCapex } from '../../lib/capexDb';
import { Badge, fmtDate } from '../../lib/ui';
import type { CapexDocTipo, CapexProject } from '../../lib/types';

const TIPOS = Object.keys(DOC_TIPO) as CapexDocTipo[];
const hoy = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const COLOR: Record<CapexDocTipo, string> = { cotizacion: 'info', orden_compra: 'warn', factura: 'ok', gasto: 'ok' };

/** Documentos CAPEX (cotización, orden de compra, factura, gasto) con archivo adjunto. Independientes de los costos de fallas (OPEX). */
export default function CapexDocs({ p, edit }: { p: CapexProject; edit: boolean }) {
  const { data, me, reloadTables } = useApp();
  const ds = data.capex_docs.filter((d) => d.project_id === p.id).sort((a, b) => b.fecha.localeCompare(a.fecha));
  const [d, setD] = useState({ tipo: 'cotizacion' as CapexDocTipo, numero: '', proveedor: '', descripcion: '', monto: '', fecha: hoy() });
  const [file, setFile] = useState<File | null>(null); const input = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const add = async () => {
    setErr('');
    const m = Number(d.monto.replace(/\./g, '').replace(',', '.'));
    if (!d.monto.trim() || Number.isNaN(m) || m < 0) return setErr('Indica el monto.');
    if (!d.fecha) return setErr('Indica la fecha del documento.');
    setBusy(true);
    try {
      const archivo = file ? await subirDocCapex(p.id, file) : null;
      await insert('capex_docs', { id: uid(), project_id: p.id, tipo: d.tipo, numero: d.numero.trim(), proveedor: d.proveedor.trim(), descripcion: d.descripcion.trim(), monto: m, fecha: d.fecha, archivo, creado_por: me?.id ?? null, creado: new Date().toISOString() });
      setD({ ...d, numero: '', proveedor: '', descripcion: '', monto: '', fecha: hoy() }); setFile(null); await reloadTables(['capex_docs']);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo guardar el documento.'); } finally { setBusy(false); }
  };
  const abrir = async (archivo: string) => {
    const w = window.open('', '_blank'); // se abre antes de esperar el enlace (los teléfonos bloquean ventanas abiertas después)
    try { const url = await enlaceDocCapex(archivo); if (w) w.location.href = url; else window.location.href = url; } catch (e) { w?.close(); setErr(e instanceof Error ? e.message : 'No se pudo abrir.'); }
  };
  const borrar = async (id: string, archivo: string | null) => {
    if (!window.confirm('¿Eliminar este documento?')) return;
    setBusy(true);
    try { await remove('capex_docs', id); await borrarArchivoDoc(archivo); await reloadTables(['capex_docs']); } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo eliminar.'); } finally { setBusy(false); }
  };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2>Documentos CAPEX ({ds.length})</h2>
      <p className="muted" style={{ marginTop: 4 }}>Separados de los costos de fallas (OPEX). Facturas y gastos suman al ejecutado real; las órdenes de compra quedan como comprometido y las cotizaciones como referencia.</p>
      <table className="stack labeled"><thead><tr><th>Fecha</th><th>Tipo</th><th>N° documento</th><th>Proveedor</th><th>Descripción</th><th style={{ textAlign: 'right' }}>Monto</th><th /></tr></thead><tbody>
        {ds.map((x) => <tr key={x.id}>
          <td data-label="Fecha">{fmtDate(x.fecha)}</td><td data-label="Tipo"><Badge t={DOC_TIPO[x.tipo]} c={COLOR[x.tipo]} /></td>
          <td data-label="N° documento">{x.numero || '—'}</td><td data-label="Proveedor">{x.proveedor || '—'}</td><td data-label="Descripción">{x.descripcion || '—'}</td>
          <td data-label="Monto" style={{ textAlign: 'right' }}>{clp(x.monto)}</td>
          <td><div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
            {x.archivo && <button className="btn ghost sm" onClick={() => void abrir(x.archivo!)}><Paperclip size={14} />Ver</button>}
            {edit && <button className="btn ghost sm" aria-label="Eliminar documento" disabled={busy} onClick={() => void borrar(x.id, x.archivo)}><Trash2 size={14} /></button>}</div></td>
        </tr>)}
        {!ds.length && <tr><td className="muted" colSpan={7}>Sin documentos.</td></tr>}
      </tbody></table>
      {edit && <div className="form" style={{ marginTop: 12 }}>
        <div className="grid g4">
          <label className="f">Tipo<select value={d.tipo} onChange={(e) => setD({ ...d, tipo: e.target.value as CapexDocTipo })}>{TIPOS.map((t) => <option key={t} value={t}>{DOC_TIPO[t]}</option>)}</select></label>
          <label className="f">N° documento<input value={d.numero} onChange={(e) => setD({ ...d, numero: e.target.value })} /></label>
          <label className="f">Proveedor<input value={d.proveedor} onChange={(e) => setD({ ...d, proveedor: e.target.value })} /></label>
          <label className="f">Monto ($)<input inputMode="numeric" value={d.monto} onChange={(e) => setD({ ...d, monto: e.target.value })} /></label>
          <label className="f">Fecha<input type="date" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} /></label>
          <label className="f">Descripción<input value={d.descripcion} placeholder="Qué cubre" onChange={(e) => setD({ ...d, descripcion: e.target.value })} /></label>
        </div>
        <div className="row">
          <button type="button" className="btn ghost sm" onClick={() => input.current?.click()}><Paperclip size={14} />{file ? file.name : 'Adjuntar archivo (PDF o foto)'}</button>
          {file && <button type="button" className="btn ghost sm" onClick={() => setFile(null)}>Quitar archivo</button>}
          <input ref={input} hidden type="file" accept="application/pdf,image/*,.xlsx,.xls,.doc,.docx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
          <div className="sp" /><button className="btn sec" disabled={busy} onClick={() => void add()}>{busy ? 'Guardando…' : 'Agregar documento'}</button>
        </div>
      </div>}
      {err && <div className="alert red" style={{ marginTop: 8 }}>{err}</div>}
    </div>
  );
}
