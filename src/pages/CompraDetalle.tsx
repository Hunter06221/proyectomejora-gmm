import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, CircleAlert, Clock, Star } from 'lucide-react';
import { Top } from '../components/Brand';
import CompraFlow from '../components/CompraFlow';
import DocLink from '../components/DocLink';
import DocPicker from '../components/DocPicker';
import { useApp } from '../lib/app';
import { insert, uid, update } from '../lib/db';
import { uploadDoc, type Picked } from '../lib/docs';
import { KIND_LABEL, ORIGIN_LABEL, STATUS, actionFor, approveOC, approveSolped, cancelSolped, canCancel, cheapest, chosenQuote, closePurchase, money, registerOC, rejectSolped, returnOC, type Result } from '../lib/compras';
import type { Solped } from '../lib/types';
import { Badge, assetLabel, fmt, fmtDate } from '../lib/ui';
import { toNum } from '../lib/format';

const today = () => new Date().toISOString().slice(0, 10);

export default function CompraDetalle() {
  const { id } = useParams();
  const { data, me, reload } = useApp();
  const s = data.solpeds.find((x) => x.id === id);
  const [nota, setNota] = useState(''); const [pick, setPick] = useState<string>(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [oc, setOc] = useState({ numero: '', fecha: today(), monto: '' }); const [ocDoc, setOcDoc] = useState<Picked | null>(null);
  const [fa, setFa] = useState({ numero: '', fecha: today(), monto: '', conforme: false }); const [faDoc, setFaDoc] = useState<Picked | null>(null);
  if (!s) return <><Top><h1>Compras</h1></Top><div className="card muted">No se encontró la solicitud. <Link to="/compras">Volver a Compras</Link></div></>;

  const who = (pid: string | null) => data.profiles.find((p) => p.id === pid)?.nombre;
  const st = STATUS[s.estado]; const action = actionFor(s, me);
  const f = data.failures.find((x) => x.id === s.failure_id); const plan = data.plans.find((x) => x.id === s.plan_id); const asset = data.assets.find((x) => x.id === s.asset_id);
  const elegida = chosenQuote(s); const best = cheapest(s.cotizaciones);
  const selected = pick || elegida?.id || best?.id || '';
  const approvers = (k: 'aprueba_solped' | 'aprueba_oc') => data.profiles.filter((p) => p[k]).map((p) => p.nombre).join(' o ') || (k === 'aprueba_solped' ? 'el Jefe de Mantenimiento' : 'quien aprueba las OC');

  /** Aplica el cambio, guarda y recarga; los errores de validación o de la base se muestran en el panel. */
  const run = async (r: Result<Partial<Solped>>, after?: () => Promise<void>) => {
    if ('error' in r) return setErr(r.error);
    setBusy(true); setErr('');
    try { await update('solpeds', s.id, r.patch); if (after) await after(); setNota(''); await reload(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo guardar.'); }
    setBusy(false);
  };
  const doOC = async () => {
    if (!ocDoc) return setErr('Adjunta la foto o el escaneo de la OC.');
    setBusy(true); setErr('');
    try {
      const archivo = await uploadDoc(`${s.id}/oc`, ocDoc);
      setBusy(false);
      await run(registerOC(s, me!.id, { numero: oc.numero, fecha: oc.fecha, monto: Number(oc.monto || elegida?.monto || 0), archivo }));
    } catch (e) { setBusy(false); setErr(e instanceof Error ? e.message : 'No se pudo subir el archivo.'); }
  };
  const doClose = async () => {
    if (!faDoc) return setErr('Adjunta la foto, escaneo o PDF de la factura.');
    setBusy(true); setErr('');
    try {
      const archivo = await uploadDoc(`${s.id}/factura`, faDoc); setBusy(false);
      const monto = Number(fa.monto || s.oc_monto || 0);
      await run(closePurchase(s, me!.id, { numero: fa.numero, fecha: fa.fecha, monto, archivo, conforme: fa.conforme, nota }), async () => {
        // La factura queda también en Costos, ligada a la falla si la compra nació de una.
        await insert('cost_docs', { id: uid(), tipo: 'factura', numero: fa.numero.trim(), proveedor: elegida?.proveedor ?? '', monto, fecha: fa.fecha, fecha_llegada: null, failure_id: s.failure_id, work_order_id: null, archivo });
      });
    } catch (e) { setBusy(false); setErr(e instanceof Error ? e.message : 'No se pudo subir el archivo.'); }
  };
  const diff = s.oc_monto != null && toNum(fa.monto) > 0 && toNum(fa.monto) !== toNum(s.oc_monto);

  return (
    <>
      <Top low><div><Link to="/compras">← Compras</Link><h1>SOLPED #{s.numero} · {s.titulo}</h1></div><div className="row"><Badge t={KIND_LABEL[s.tipo]} /><Badge t={st.label} c={st.badge} /></div></Top>

      <div className="card" style={{ marginBottom: 16 }}><CompraFlow s={s} who={who} /></div>

      {/* Qué pasa ahora y quién debe actuar */}
      {s.estado === 'cerrada' && <div className="alert ok" style={{ marginBottom: 16 }}><Check size={16} style={{ verticalAlign: -3 }} /> Compra cerrada: factura {s.factura_numero} y recepción conforme registrada el {fmtDate(s.recepcion_fecha)} por {who(s.recepcion_por)}.</div>}
      {s.estado === 'rechazada' && <div className="alert red" style={{ marginBottom: 16 }}><CircleAlert size={16} style={{ verticalAlign: -3 }} /> SOLPED rechazada. Motivo: {s.nota_rechazo}</div>}
      {s.estado === 'anulada' && <div className="alert" style={{ marginBottom: 16 }}>Solicitud anulada.</div>}
      {s.estado === 'espera_oc' && s.nota_rechazo && <div className="alert red" style={{ marginBottom: 16 }}><CircleAlert size={16} style={{ verticalAlign: -3 }} /> La OC anterior fue devuelta: {s.nota_rechazo}</div>}
      {!action && st.waiting && <div className="alert info-box" style={{ marginBottom: 16 }}><Clock size={16} style={{ verticalAlign: -3 }} /> Esperando {st.waiting}{s.estado === 'pendiente_aprobacion' ? ` (${approvers('aprueba_solped')})` : s.estado === 'oc_por_aprobar' ? ` (${approvers('aprueba_oc')})` : ''}.</div>}

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="grid">
          {action && (
            <div className="card action-card">
              {action === 'aprobar_solped' && <>
                <h2>Aprobar SOLPED</h2>
                <p className="muted">Elige la cotización que se aprueba. Después queda esperando la orden de compra.</p>
                <div className="form">
                  {s.cotizaciones.map((q) => <label key={q.id} className={`pickq${selected === q.id ? ' on' : ''}`}><input type="radio" name="q" checked={selected === q.id} onChange={() => setPick(q.id)} /><span><b>{q.proveedor}</b> · {money(q.monto)}{q.id === best.id && s.cotizaciones.length > 1 && <small className="best"> · la más económica</small>}</span></label>)}
                  <label className="f">Comentario<textarea value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Opcional al aprobar; obligatorio al rechazar" /></label>
                  <div className="row"><button className="btn accent" disabled={busy} onClick={() => void run(approveSolped(s, me!.id, selected, nota))}>Aprobar SOLPED</button><button className="btn danger" disabled={busy} onClick={() => void run(rejectSolped(s, me!.id, nota))}>Rechazar</button></div>
                </div>
              </>}
              {action === 'registrar_oc' && <>
                <h2>Registrar la orden de compra</h2>
                <p className="muted">Adjunta la foto o el escaneo de la OC recibida con su fecha de emisión. Luego pasa a aprobación.</p>
                <div className="form">
                  <div className="grid g2" style={{ gap: 10 }}>
                    <label className="f">N° de OC *<input value={oc.numero} onChange={(e) => setOc({ ...oc, numero: e.target.value })} /></label>
                    <label className="f">Fecha de emisión *<input type="date" max={today()} value={oc.fecha} onChange={(e) => setOc({ ...oc, fecha: e.target.value })} /></label>
                  </div>
                  <label className="f">Monto de la OC (CLP) *<input type="number" min="0" inputMode="numeric" value={oc.monto} placeholder={elegida ? String(elegida.monto) : ''} onChange={(e) => setOc({ ...oc, monto: e.target.value })} /></label>
                  <DocPicker value={ocDoc} onChange={setOcDoc} hint="Foto o escaneo de la OC *" />
                  <div><button className="btn accent" disabled={busy} onClick={doOC}>{busy ? 'Subiendo…' : 'Registrar OC y enviar a aprobación'}</button></div>
                </div>
              </>}
              {action === 'aprobar_oc' && <>
                <h2>Aprobar la orden de compra</h2>
                <p className="muted">Al aprobarla se envía al proveedor. Si algo no cuadra, devuélvela con el motivo.</p>
                <div className="form">
                  <div className="oc-sum"><div><small>OC</small><b>{s.oc_numero}</b></div><div><small>Emitida</small><b>{fmtDate(s.oc_fecha)}</b></div><div><small>Monto</small><b>{money(s.oc_monto)}</b></div><div><small>Proveedor</small><b>{elegida?.proveedor ?? '—'}</b></div></div>
                  {elegida && toNum(s.oc_monto) !== toNum(elegida.monto) && <div className="alert">El monto de la OC ({money(s.oc_monto)}) difiere de la cotización aprobada ({money(elegida.monto)}).</div>}
                  <DocLink path={s.oc_archivo} label="Ver la OC" />
                  <label className="f">Comentario<textarea value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Opcional al aprobar; obligatorio al devolver" /></label>
                  <div className="row"><button className="btn accent" disabled={busy} onClick={() => void run(approveOC(s, me!.id, nota))}>Aprobar y enviar al proveedor</button><button className="btn danger" disabled={busy} onClick={() => void run(returnOC(s, me!.id, nota))}>Devolver</button></div>
                </div>
              </>}
              {action === 'cerrar' && <>
                <h2>Cerrar con factura y recepción</h2>
                <p className="muted">Registra la factura recibida y confirma que lo pedido llegó conforme.</p>
                <div className="form">
                  <div className="grid g2" style={{ gap: 10 }}>
                    <label className="f">N° de factura *<input value={fa.numero} onChange={(e) => setFa({ ...fa, numero: e.target.value })} /></label>
                    <label className="f">Fecha de la factura *<input type="date" max={today()} value={fa.fecha} onChange={(e) => setFa({ ...fa, fecha: e.target.value })} /></label>
                  </div>
                  <label className="f">Monto de la factura (CLP) *<input type="number" min="0" inputMode="numeric" value={fa.monto} placeholder={s.oc_monto ? String(s.oc_monto) : ''} onChange={(e) => setFa({ ...fa, monto: e.target.value })} /></label>
                  {diff && <div className="alert">El monto facturado difiere de la OC ({money(s.oc_monto)}). Revísalo antes de cerrar.</div>}
                  <DocPicker value={faDoc} onChange={setFaDoc} hint="Foto, escaneo o PDF de la factura *" />
                  <label className="check"><input type="checkbox" checked={fa.conforme} onChange={(e) => setFa({ ...fa, conforme: e.target.checked })} /><span>Confirmo que {s.tipo === 'servicios' ? 'el servicio fue realizado' : s.tipo === 'insumos' ? 'los insumos fueron recibidos' : 'los repuestos fueron recibidos'} <b>conforme</b>.</span></label>
                  <label className="f">Observaciones de la recepción<textarea value={nota} onChange={(e) => setNota(e.target.value)} /></label>
                  <div><button className="btn accent" disabled={busy} onClick={doClose}>{busy ? 'Guardando…' : 'Cerrar compra'}</button></div>
                </div>
              </>}
              {err && <div className="alert red" role="alert" style={{ marginTop: 10 }}>{err}</div>}
            </div>
          )}
          {!action && err && <div className="alert red" role="alert">{err}</div>}

          <div className="card"><h2>Solicitud</h2>
            <table><tbody>
              {([['Tipo', KIND_LABEL[s.tipo]], ['Origen', <>{ORIGIN_LABEL[s.origen]}{f && <> · <Link to={`/fallas/${f.id}`}>Falla #{f.numero}</Link></>}{plan && <> · {plan.nombre}</>}</>], ['Equipo', asset ? <Link to={`/activos/${asset.id}`}>{assetLabel(asset)}</Link> : 'Stock general'], ['Solicitada por', `${who(s.solicitante) ?? '—'} · ${fmt(s.creado)}`], ['Justificación', s.descripcion || '—']] as [string, React.ReactNode][]).map(([k, v]) => <tr key={k}><td className="muted" style={{ width: 130 }}>{k}</td><td>{v}</td></tr>)}
            </tbody></table>
            <table className="stack" style={{ marginTop: 10 }}><thead><tr><th>Ítem</th><th style={{ width: 90, textAlign: 'right' }}>Cantidad</th></tr></thead><tbody>{s.items.map((i, k) => <tr key={k}><td>{i.descripcion}</td><td style={{ textAlign: 'right' }}>{i.cantidad} {i.unidad}</td></tr>)}</tbody></table>
          </div>
        </div>

        <div className="grid">
          <div className="card"><h2>Cotizaciones · {s.cotizaciones.length}</h2>
            <div className="quotes">{s.cotizaciones.map((q) => (
              <div key={q.id} className={`quote${q.id === s.cotizacion_elegida ? ' on' : ''}`}>
                <div className="row"><b>{q.proveedor}</b><span className="sp" />{q.id === s.cotizacion_elegida && <Badge t="Aprobada" c="ok" />}</div>
                <div className="quote-m">{money(q.monto)}</div>
                {q.nota && <div className="muted">{q.nota}</div>}
                <DocLink path={q.archivo} label="Ver cotización" />
              </div>
            ))}</div>
          </div>

          {(s.oc_numero || s.estado === 'cerrada') && <div className="card"><h2>Orden de compra y factura</h2>
            <table><tbody>
              {s.oc_numero && <><tr><td className="muted" style={{ width: 130 }}>OC</td><td><b>{s.oc_numero}</b> · emitida {fmtDate(s.oc_fecha)} · {money(s.oc_monto)}<div><DocLink path={s.oc_archivo} label="Ver la OC" /></div></td></tr>
                <tr><td className="muted">Aprobación de la OC</td><td>{s.oc_aprobado_por ? `${who(s.oc_aprobado_por)} · ${fmt(s.oc_fecha_aprobacion)}` : <Badge t="Pendiente" c="warn" />}</td></tr></>}
              {s.factura_numero && <><tr><td className="muted">Factura</td><td><b>{s.factura_numero}</b> · {fmtDate(s.factura_fecha)} · {money(s.factura_monto)}<div><DocLink path={s.factura_archivo} label="Ver la factura" /></div></td></tr>
                <tr><td className="muted">Recepción</td><td><Star size={14} style={{ verticalAlign: -2 }} /> Conforme · {who(s.recepcion_por)} · {fmt(s.recepcion_fecha)}{s.recepcion_nota && <div className="muted">{s.recepcion_nota}</div>}</td></tr></>}
            </tbody></table>
          </div>}

          <div className="card"><h2>Historial</h2>
            <ol className="timeline">{[...s.historial].reverse().map((h, i) => <li key={i}><span className="tl-dot" /><div><b>{h.accion}</b><small>{who(h.usuario) ?? '—'} · {fmt(h.fecha)}</small>{h.nota && <div className="tl-note">“{h.nota}”</div>}</div></li>)}</ol>
            {canCancel(s, me) && <div style={{ marginTop: 10 }}><button className="btn ghost sm" disabled={busy} onClick={() => { if (window.confirm(`¿Anular la SOLPED #${s.numero}? No se podrá reactivar.`)) void run(cancelSolped(s, me!.id, '')); }}>Anular solicitud</button></div>}
          </div>
        </div>
      </div>
    </>
  );
}
