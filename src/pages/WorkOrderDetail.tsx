import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Camera, CheckCircle2, FileText, Loader2, PauseCircle, Play, RotateCcw, Trash2, Video, X } from 'lucide-react';
import { Top } from '../components/Brand';
import PhotoAttach from '../components/PhotoAttach';
import VoiceField from '../components/VoiceField';
import VideoCapture, { MAX_VIDEO_SECONDS } from '../components/VideoCapture';
import WorkOrderInventory from '../components/WorkOrderInventory';
import { useApp } from '../lib/app';
import { insert, isDemo, remove, uid, update } from '../lib/db';
import { cambiarEstadoOt, completarOt } from '../lib/preventiveDb';
import { archivarInformeOt, descargarInformeOt, fechaHoraChile, numeroOt } from '../lib/workOrderPdf';
import { esMantencion } from '../lib/roles';
import { formatCLP, sumNum } from '../lib/format';
import { Download, RefreshCw } from 'lucide-react';
import { syncPreventiveAlerts } from '../lib/inbox';
import { repuestosOtEditables } from '../lib/inventory';
import { uploadWorkOrderCommentPhotos, uploadWorkOrderCommentVideos } from '../lib/photos';
import {
  etiquetaPerfil,
  frecuenciaLabel,
  inferirFrecuencia,
  nombreResponsable,
  otEditable,
} from '../lib/preventive';
import { scanInvoice } from '../lib/scanInvoice';
import {
  Badge,
  MAX_VIDEO_BYTES,
  MAX_VIDEOS,
  WoBadge,
  assetLabel,
  fmt,
  fmtDate,
  videoDuration,
} from '../lib/ui';

type PendingVideo = { blob: Blob; url: string };

export default function WorkOrderDetail() {
  const { id } = useParams();
  const { data, me, can, reloadTables } = useApp();
  const wo = data.work_orders.find((w) => w.id === id);

  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [pdfMsg, setPdfMsg] = useState('');
  const [pdfErr, setPdfErr] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);

  // Transición a En espera
  const [waitingForm, setWaitingForm] = useState(false);
  const [motivoEspera, setMotivoEspera] = useState('');

  // Completar OT
  const [completing, setCompleting] = useState(false);
  const [completadoPor, setCompletadoPor] = useState('');
  const [resultado, setResultado] = useState('');

  // Comentarios con fotos y videos
  const [commentTxt, setCommentTxt] = useState('');
  const [shots, setShots] = useState<string[]>([]);
  const [videos, setVideos] = useState<PendingVideo[]>([]);
  const [vidOpen, setVidOpen] = useState(false);
  const [mediaMsg, setMediaMsg] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const vidIn = useRef<HTMLInputElement>(null);

  // Costos asociados
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [cost, setCost] = useState({
    tipo: 'compra' as 'compra' | 'gasto' | 'factura',
    numero: '',
    proveedor: '',
    monto: '',
    fecha: today(),
    llegada: '',
  });
  const [costErr, setCostErr] = useState('');
  const [scanBusy, setScanBusy] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const camIn = useRef<HTMLInputElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    videos.forEach((v) => URL.revokeObjectURL(v.url));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!wo) {
    return (
      <div className="muted">
        Orden de trabajo no encontrada. <Link to="/ordenes">Volver a Órdenes</Link>
      </div>
    );
  }

  const asset = data.assets.find((a) => a.id === wo.asset_id);
  const plan = wo.plan_id ? data.plans.find((p) => p.id === wo.plan_id) : undefined;
  const failure = wo.failure_id ? data.failures.find((f) => f.id === wo.failure_id) : undefined;
  const comments = data.work_order_comments
    .filter((c) => c.work_order_id === wo.id)
    .sort((a, b) => a.creado.localeCompare(b.creado));
  const costs = data.cost_docs.filter((c) => c.work_order_id === wo.id);

  const isMant = can('mantenimiento');
  const editable = otEditable(wo.estado, me?.rol);
  // Decisión 5: Mantenimiento también agrega o edita costos de una OT ya completada.
  const costosEditables = isMant;
  const repEditable = repuestosOtEditables(wo.estado, me?.rol);
  const who = (pid: string | null | undefined) => nombreResponsable(pid, data.profiles);

  const addVideo = async (blob: Blob, knownSec?: number) => {
    setMediaMsg('');
    if (videos.length >= MAX_VIDEOS) return setMediaMsg(`Máximo ${MAX_VIDEOS} videos por comentario.`);
    if (blob.size > MAX_VIDEO_BYTES) return setMediaMsg(`El video pesa más de ${MAX_VIDEO_BYTES / (1024 * 1024)} MB.`);
    const sec = knownSec ?? await videoDuration(blob);
    if (sec != null && sec > MAX_VIDEO_SECONDS + 0.5) {
      return setMediaMsg(`El video dura ${Math.ceil(sec)} s (máximo ${MAX_VIDEO_SECONDS} s).`);
    }
    setVideos((cur) => [...cur, { blob, url: URL.createObjectURL(blob) }]);
  };

  const iniciar = async () => {
    setErr(''); setBusy(true);
    try {
      await cambiarEstadoOt(wo, 'en_curso', 'Orden iniciada.', me?.id ?? null);
      await reloadTables(['work_orders', 'work_order_comments']);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo iniciar la orden.');
    } finally {
      setBusy(false);
    }
  };

  const confirmarEspera = async () => {
    if (!motivoEspera.trim()) return setErr('Indica el motivo por el cual la orden pasa a espera.');
    setErr(''); setBusy(true);
    try {
      const motivo = motivoEspera.trim();
      await cambiarEstadoOt(wo, 'en_espera', `Orden puesta en espera: ${motivo}`, me?.id ?? null, motivo);
      await reloadTables(['work_orders', 'work_order_comments']);
      setWaitingForm(false);
      setMotivoEspera('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo poner la orden en espera.');
    } finally {
      setBusy(false);
    }
  };

  const retomar = async () => {
    setErr(''); setBusy(true);
    try {
      await cambiarEstadoOt(wo, 'en_curso', 'Ejecución retomada (sale de espera).', me?.id ?? null);
      await reloadTables(['work_orders', 'work_order_comments']);
      void syncPreventiveAlerts();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo retomar la orden.');
    } finally {
      setBusy(false);
    }
  };

  const confirmarCompletar = async () => {
    if (wo.tipo === 'preventivo' && !resultado.trim()) {
      return setErr('Describe brevemente la actividad realizada antes de completar la orden.');
    }
    setErr(''); setBusy(true); setPdfMsg(''); setPdfErr('');
    try {
      await completarOt(wo, completadoPor || me?.id || wo.asignado_a || null, resultado.trim() || 'Orden completada.', me?.id ?? null);
      // El cierre ya quedó guardado: si el PDF falla, no se revierte.
      await reloadTables(['work_orders', 'plans', 'work_order_comments']);
      void syncPreventiveAlerts();
      setCompleting(false);
      setResultado('');
      if (wo.tipo === 'preventivo') {
        setPdfBusy(true);
        const r = await archivarInformeOt(wo.id);
        setPdfBusy(false);
        if (r.ok) setPdfMsg('Informe PDF generado y archivado.');
        else setPdfErr(`La OT quedó completada, pero el informe PDF no se pudo archivar (${r.error ?? 'sin detalle'}). Usa «Generar / Descargar PDF».`);
        await reloadTables(['work_orders']);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo completar la orden.');
    } finally {
      setBusy(false); setPdfBusy(false);
    }
  };

  const descargarPdf = async () => {
    setPdfBusy(true); setPdfErr(''); setPdfMsg('');
    try {
      const r = await descargarInformeOt(wo, esMantencion(me?.rol));
      setPdfMsg(r.origen === 'archivado' ? 'Informe PDF descargado desde el archivo.' : r.archivado ? 'Informe PDF generado, archivado y descargado.' : 'Informe PDF generado al momento y descargado (no quedó archivado).');
      await reloadTables(['work_orders']);
    } catch (e) {
      setPdfErr(e instanceof Error ? e.message : 'No se pudo descargar el informe PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  const regenerarPdf = async () => {
    setPdfBusy(true); setPdfErr(''); setPdfMsg('');
    try {
      const r = await archivarInformeOt(wo.id);
      if (r.ok) setPdfMsg('Informe PDF regenerado y archivado con los datos actuales.');
      else setPdfErr(`No se pudo regenerar el informe PDF (${r.error ?? 'sin detalle'}).`);
      await reloadTables(['work_orders']);
    } finally {
      setPdfBusy(false);
    }
  };

  const sendComment = async () => {
    if (!me) return;
    if (!commentTxt.trim() && !shots.length && !videos.length) {
      return setMediaMsg('Escribe un comentario o adjunta al menos una foto o video.');
    }
    setSendingComment(true); setMediaMsg(''); setErr('');
    try {
      const cid = uid();
      const [fotos, vids] = await Promise.all([
        uploadWorkOrderCommentPhotos(wo.id, cid, shots),
        uploadWorkOrderCommentVideos(wo.id, cid, videos),
      ]);
      await insert('work_order_comments', {
        id: cid,
        work_order_id: wo.id,
        autor: me.id,
        comentario: commentTxt.trim(),
        estado: null,
        fotos,
        videos: vids,
        creado: new Date().toISOString(),
      });
      videos.forEach((v) => URL.revokeObjectURL(v.url));
      setCommentTxt('');
      setShots([]);
      setVideos([]);
      await reloadTables(['work_order_comments']);
    } catch (e) {
      setMediaMsg(e instanceof Error ? e.message : 'No se pudo guardar el comentario.');
    } finally {
      setSendingComment(false);
    }
  };

  const scan = async (file: File | undefined) => {
    if (!file) return;
    setScanBusy(true); setScanMsg(''); setCostErr('');
    try {
      const r = await scanInvoice(file);
      const found = [r.tipo && 'tipo', r.numero && 'número', r.proveedor && 'proveedor', r.fecha && 'fecha', r.monto != null && 'monto'].filter(Boolean);
      setCost((c) => ({
        tipo: r.tipo ?? c.tipo,
        numero: r.numero ?? c.numero,
        proveedor: r.proveedor ?? c.proveedor,
        fecha: r.fecha ?? c.fecha,
        monto: r.monto != null ? String(Math.round(r.monto)) : c.monto,
        llegada: (r.tipo ?? c.tipo) === 'compra' ? c.llegada : '',
      }));
      setScanMsg(found.length
        ? `Se completaron: ${found.join(', ')}. Revisa los datos antes de agregar.`
        : 'No se reconocieron datos en el documento. Complétalos a mano.');
    } catch (e) {
      setScanMsg(e instanceof Error ? e.message : 'No se pudo leer el documento.');
    } finally {
      setScanBusy(false);
    }
  };

  const addCost = async () => {
    const monto = Number(cost.monto);
    if (!Number.isFinite(monto) || monto <= 0) return setCostErr('Ingresa un monto mayor que cero.');
    if (!cost.fecha) return setCostErr('Indica la fecha de compra.');
    if (cost.tipo === 'compra') {
      if (!cost.llegada) return setCostErr('Indica la fecha estimada de llegada de la compra.');
      if (cost.llegada < cost.fecha) return setCostErr('La llegada estimada no puede ser anterior a la fecha de compra.');
    }
    setCostErr('');
    try {
      await insert('cost_docs', {
        id: uid(),
        tipo: cost.tipo,
        numero: cost.numero.trim(),
        proveedor: cost.proveedor.trim(),
        monto,
        fecha: cost.fecha,
        fecha_llegada: cost.tipo === 'compra' ? cost.llegada : null,
        failure_id: null,
        work_order_id: wo.id,
        archivo: null,
      });
      setCost({ tipo: 'compra', numero: '', proveedor: '', monto: '', fecha: today(), llegada: '' });
      setScanMsg('');
      await reloadTables(['cost_docs']);
    } catch (e) {
      setCostErr(e instanceof Error ? e.message : 'No se pudo agregar el costo.');
    }
  };

  const deleteCost = async (costId: string) => {
    setCostErr('');
    try {
      await remove('cost_docs', costId);
      await reloadTables(['cost_docs']);
    } catch (e) {
      setCostErr(e instanceof Error ? e.message : 'No se pudo eliminar el costo.');
    }
  };

  const fullVid = videos.length >= MAX_VIDEOS;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Top>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Link to="/ordenes" className="btn ghost sm"><ArrowLeft size={16} />Órdenes</Link>
          <h1 style={{ margin: 0 }}>
            {wo.tipo === 'preventivo' ? 'Orden de trabajo preventiva' : 'Orden de trabajo correctiva'}
          </h1>
          <WoBadge s={wo.estado} />
        </div>
      </Top>

      {err && <div className="alert red">{err}</div>}

      {wo.estado === 'completada' && wo.tipo === 'preventivo' && (
        <div className="card">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0 }}>Informe PDF de la OT</h2>
            <div className="sp" />
            <button type="button" className="btn sm" disabled={pdfBusy} onClick={() => void descargarPdf()}>
              <Download size={15} />{pdfBusy ? 'Preparando…' : wo.informe_pdf_path ? 'Descargar informe PDF' : 'Generar / Descargar PDF'}
            </button>
            {isMant && (
              <button type="button" className="btn ghost sm" disabled={pdfBusy} onClick={() => void regenerarPdf()}>
                <RefreshCw size={15} />Regenerar PDF
              </button>
            )}
          </div>
          <p className="muted" style={{ margin: '6px 0 0' }}>
            {numeroOt(wo.id)} · {wo.informe_pdf_path ? `Archivado el ${fechaHoraChile(wo.informe_pdf_generado)} (hora de Chile).` : 'Aún no hay un informe archivado; al descargarlo se genera con los datos actuales.'}
            {isMant && ' Si después del cierre se agregaron costos, comentarios o repuestos, usa «Regenerar PDF».'}
          </p>
          {pdfMsg && <div className="alert ok" style={{ marginTop: 8 }}>{pdfMsg}</div>}
          {pdfErr && <div className="alert red" style={{ marginTop: 8 }}>{pdfErr}</div>}
        </div>
      )}

      {/* Banner destacado si está en espera */}
      {wo.estado === 'en_espera' && (
        <div className="card" style={{ borderLeft: '4px solid var(--sky-700, #0369a1)', background: 'var(--sky-100, #e0f2fe)' }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <PauseCircle size={18} />
            <b>Orden en espera de procedimiento / repuesto</b>
            {wo.espera_desde && <span className="muted">desde {fmt(wo.espera_desde)}</span>}
          </div>
          {wo.motivo_espera && <p style={{ margin: '6px 0 0' }}><b>Motivo:</b> {wo.motivo_espera}</p>}
          <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
            El plan preventivo se muestra en azul en Planes y los avisos de vencimiento quedan pausados hasta retomar.
          </p>
        </div>
      )}

      {/* Resumen de la orden + Acciones */}
      <div className="card">
        <div className="row" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'grid', gap: 6 }}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Badge t={wo.tipo === 'preventivo' ? 'Preventivo' : 'Correctivo'} c={wo.tipo === 'preventivo' ? 'info' : 'warn'} />
              <WoBadge s={wo.estado} />
              {plan && <Badge t={frecuenciaLabel(inferirFrecuencia(plan))} c="info" />}
            </div>
            <h2 style={{ margin: '4px 0 0' }}>{plan ? plan.nombre : wo.descripcion || 'Orden de trabajo'}</h2>
            <div className="muted">
              Activo: <Link to={`/activos/${wo.asset_id}`}><b>{assetLabel(asset)}</b></Link>
              {plan && <> · Plan: <Link to={`/planes?plan=${plan.id}`}>{plan.nombre}</Link></>}
              {failure && <> · Falla: <Link to={`/fallas/${failure.id}`}>#{failure.numero}</Link></>}
            </div>
          </div>
          <div className="sp" />
          {isMant && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {wo.estado === 'pendiente' && (
                <button type="button" className="btn accent sm" disabled={busy} onClick={() => void iniciar()}>
                  <Play size={15} />Iniciar
                </button>
              )}
              {wo.estado === 'en_curso' && (
                <>
                  <button
                    type="button"
                    className="btn sec sm"
                    disabled={busy}
                    onClick={() => { setWaitingForm((v) => !v); setCompleting(false); setErr(''); }}
                  >
                    <PauseCircle size={15} />Poner en espera
                  </button>
                  <button
                    type="button"
                    className="btn accent sm"
                    disabled={busy}
                    onClick={() => {
                      setCompleting((v) => !v);
                      setWaitingForm(false);
                      setCompletadoPor(me?.id ?? wo.asignado_a ?? '');
                      setResultado(wo.resultado ?? '');
                      setErr('');
                    }}
                  >
                    <CheckCircle2 size={15} />Completar
                  </button>
                </>
              )}
              {wo.estado === 'en_espera' && (
                <button type="button" className="btn accent sm" disabled={busy} onClick={() => void retomar()}>
                  <RotateCcw size={15} />Retomar ejecución
                </button>
              )}
            </div>
          )}
        </div>

        <div className="grid g4" style={{ marginTop: 14 }}>
          <div><div className="muted">Responsable</div><b>{who(wo.asignado_a)}</b></div>
          <div><div className="muted">Creada</div><b>{fmt(wo.creado)}</b></div>
          <div><div className="muted">Inicio</div><b>{fmt(wo.inicio)}</b></div>
          <div><div className="muted">Término</div><b>{fmt(wo.fin)}</b></div>
        </div>

        {wo.descripcion && plan && wo.descripcion !== plan.nombre && (
          <p style={{ marginTop: 12, marginBottom: 0 }}><b>Descripción:</b> {wo.descripcion}</p>
        )}

        {plan && plan.tareas.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <b>Tareas del plan ({plan.tareas.length}):</b>
            <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
              {plan.tareas.map((t, i) => <li key={i}>{t}</li>)}
            </ul>
          </div>
        )}

        {wo.estado === 'completada' && (
          <div className="card" style={{ marginTop: 12, background: 'var(--surface-alt)' }}>
            <div><b>Realizado por:</b> {who(wo.completado_por ?? wo.asignado_a)}</div>
            <div style={{ marginTop: 4, whiteSpace: 'pre-line' }}><b>Trabajo ejecutado:</b> {wo.resultado || '—'}</div>
            {!editable && <p className="muted" style={{ margin: '8px 0 0' }}>Orden completada · solo lectura (solo gestores pueden modificar registros).</p>}
          </div>
        )}

        {/* Formulario inline: Poner en espera */}
        {waitingForm && wo.estado === 'en_curso' && (
          <div className="card form" style={{ marginTop: 14, background: 'var(--surface-alt)' }}>
            <h3 style={{ marginTop: 0 }}>Poner orden en espera</h3>
            <VoiceField label="Motivo de espera" required rows={2} value={motivoEspera} placeholder="Ej.: Esperando compra de rodamiento crítico o fabricación de pieza…" onChange={setMotivoEspera} />
            <div className="row">
              <button type="button" className="btn sec sm" disabled={busy} onClick={() => void confirmarEspera()}>
                {busy ? 'Guardando…' : 'Confirmar espera'}
              </button>
              <button type="button" className="btn ghost sm" onClick={() => setWaitingForm(false)}>Cancelar</button>
            </div>
          </div>
        )}

        {/* Formulario inline: Completar orden */}
        {completing && wo.estado === 'en_curso' && (
          <div className="card form" style={{ marginTop: 14, background: 'var(--surface-alt)' }}>
            <h3 style={{ marginTop: 0 }}>Completar orden de trabajo</h3>
            {plan && <p className="muted" style={{ margin: 0 }}>Al completar, la próxima fecha del plan se recalculará desde hoy.</p>}
            <div className="grid g2">
              <label className="f">
                Realizado por
                <select value={completadoPor} onChange={(e) => setCompletadoPor(e.target.value)}>
                  <option value="">—</option>
                  {data.profiles.map((p) => (
                    <option key={p.id} value={p.id}>{etiquetaPerfil(p, data.profiles)}</option>
                  ))}
                </select>
              </label>
            </div>
            <VoiceField label="Descripción de lo realizado" required={wo.tipo === 'preventivo'} rows={3} value={resultado} placeholder="Detalla lo ejecutado, mediciones, ajustes o hallazgos durante el trabajo…" onChange={setResultado} />
            <div className="row">
              <button type="button" className="btn accent sm" disabled={busy} onClick={() => void confirmarCompletar()}>
                {busy ? 'Guardando…' : 'Confirmar cierre de OT'}
              </button>
              <button type="button" className="btn ghost sm" onClick={() => setCompleting(false)}>Cancelar</button>
            </div>
          </div>
        )}
      </div>

      {/* Comentarios con dictado, fotos y videos */}
      <div className="card">
        <h2>Comentarios y evidencia ({comments.length})</h2>
        {comments.length ? (
          <div style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
            {comments.map((c) => (
              <div key={c.id} className="card" style={{ margin: 0, background: 'var(--surface-alt)', padding: 12 }}>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <b>{who(c.autor)}</b>
                  <span className="muted">{fmt(c.creado)}</span>
                  {c.estado && <WoBadge s={c.estado} />}
                </div>
                {c.comentario && <p style={{ margin: '6px 0 0', whiteSpace: 'pre-line' }}>{c.comentario}</p>}
                {!!c.fotos?.length && (
                  <div className="photos" style={{ marginTop: 8 }}>
                    {c.fotos.map((u, i) => (
                      <a key={i} href={u} target="_blank" rel="noreferrer">
                        <img src={u} alt={`Foto ${i + 1}`} />
                      </a>
                    ))}
                  </div>
                )}
                {!!c.videos?.length && (
                  <div className="photos" style={{ marginTop: 8 }}>
                    {c.videos.map((u, i) => (
                      <video key={i} src={u} controls playsInline preload="metadata" />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">Sin comentarios ni evidencia adjunta aún.</p>
        )}

        {costosEditables ? (
          <div className="form" style={{ marginTop: 12 }}>
            <VoiceField label="Nuevo comentario" rows={3} value={commentTxt} placeholder="Avances de la mantención, mediciones, observaciones o estado del repuesto…" onChange={setCommentTxt} />
            <PhotoAttach value={shots} onChange={setShots} />
            <div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn sec sm"
                  disabled={fullVid}
                  onClick={() => { setMediaMsg(''); setVidOpen(true); }}
                >
                  <Video size={16} />Grabar video
                </button>
                <button
                  type="button"
                  className="btn ghost sm"
                  disabled={fullVid}
                  onClick={() => vidIn.current?.click()}
                >
                  Video de galería
                </button>
                <span className="muted">{videos.length} de {MAX_VIDEOS} videos · máx. {MAX_VIDEO_SECONDS} s</span>
              </div>
              <input
                ref={vidIn}
                hidden
                type="file"
                accept="video/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void addVideo(file);
                }}
              />
              {vidOpen && (
                <VideoCapture
                  count={videos.length}
                  max={MAX_VIDEOS}
                  onCapture={(b, sec) => void addVideo(b, sec)}
                  onClose={() => setVidOpen(false)}
                  onFallback={() => { setVidOpen(false); vidIn.current?.click(); }}
                />
              )}
              {!!videos.length && (
                <div className="photos" style={{ marginTop: 8 }}>
                  {videos.map((v, i) => (
                    <div key={v.url} style={{ position: 'relative' }}>
                      <video src={v.url} controls playsInline preload="metadata" />
                      <button
                        type="button"
                        aria-label="Quitar video"
                        className="btn danger sm"
                        style={{ position: 'absolute', top: 2, right: 2, padding: 2, minHeight: 0 }}
                        onClick={() => {
                          URL.revokeObjectURL(v.url);
                          setVideos((cur) => cur.filter((_, j) => j !== i));
                          setMediaMsg('');
                        }}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {mediaMsg && <div className="alert red">{mediaMsg}</div>}
            <div className="row">
              <button type="button" className="btn" disabled={sendingComment} onClick={() => void sendComment()}>
                {sendingComment ? 'Guardando…' : 'Agregar comentario'}
              </button>
            </div>
          </div>
        ) : (
          isMant && <p className="muted" style={{ marginBottom: 0 }}>Orden completada: solo un gestor puede agregar comentarios.</p>
        )}
      </div>

      {/* Costos asociados (compras de repuestos externos / genéricos, gastos, facturas) */}
      <div className="card">
        <h2>Costos asociados · {formatCLP(sumNum(costs, (c) => c.monto))}</h2>
        {!!costs.length ? (
          <table className="stack labeled">
            <thead>
              <tr>
                <th>Tipo</th>
                <th>N° documento</th>
                <th>Proveedor</th>
                <th>Fecha de compra</th>
                <th>Llegada estimada</th>
                <th style={{ textAlign: 'right' }}>Monto</th>
                {costosEditables && <th />}
              </tr>
            </thead>
            <tbody>
              {costs.map((c) => (
                <tr key={c.id}>
                  <td data-label="Tipo" style={{ textTransform: 'capitalize' }}>{c.tipo}</td>
                  <td data-label="N° documento">{c.numero || '—'}</td>
                  <td data-label="Proveedor">{c.proveedor || '—'}</td>
                  <td data-label="Fecha de compra">{fmtDate(c.fecha)}</td>
                  <td data-label="Llegada estimada">
                    {c.tipo !== 'compra' ? 'No aplica' : costosEditables ? (
                      <input
                        type="date"
                        aria-label={`Llegada estimada de la compra ${c.numero}`}
                        min={c.fecha}
                        defaultValue={c.fecha_llegada ?? ''}
                        key={c.fecha_llegada ?? ''}
                        style={{ minWidth: 140 }}
                        onChange={async (e) => {
                          if (e.target.value && e.target.value >= c.fecha) {
                            await update('cost_docs', c.id, { fecha_llegada: e.target.value });
                            await reloadTables(['cost_docs']);
                          }
                        }}
                      />
                    ) : fmtDate(c.fecha_llegada)}
                  </td>
                  <td data-label="Monto" style={{ textAlign: 'right' }}>{formatCLP(c.monto)}</td>
                  {costosEditables && (
                    <td>
                      <button
                        type="button"
                        className="btn ghost sm"
                        title="Eliminar costo"
                        onClick={() => void deleteCost(c.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">Aún sin costos registrados para esta orden.</p>
        )}

        {costosEditables ? (
          <div className="form" style={{ marginTop: 12 }}>
            {!isDemo && (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn sec" disabled={scanBusy} onClick={() => camIn.current?.click()}>
                  {scanBusy ? <Loader2 size={16} className="spin" /> : <Camera size={16} />}Escanear factura o boleta
                </button>
                <button type="button" className="btn ghost" disabled={scanBusy} onClick={() => fileIn.current?.click()}>
                  <FileText size={16} />Subir foto o PDF
                </button>
                <input ref={camIn} hidden type="file" accept="image/*" capture="environment" onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = ''; }} />
                <input ref={fileIn} hidden type="file" accept="image/*,application/pdf" onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = ''; }} />
              </div>
            )}
            {scanBusy && <div className="muted">Leyendo el documento…</div>}
            {scanMsg && !scanBusy && <div className="alert">{scanMsg}</div>}
            <div className="grid g4">
              <label className="f">
                Tipo
                <select value={cost.tipo} onChange={(e) => setCost({ ...cost, tipo: e.target.value as typeof cost.tipo })}>
                  <option value="compra">Compra</option>
                  <option value="gasto">Gasto</option>
                  <option value="factura">Factura</option>
                </select>
              </label>
              <label className="f">N° documento<input value={cost.numero} onChange={(e) => setCost({ ...cost, numero: e.target.value })} /></label>
              <label className="f">Proveedor<input value={cost.proveedor} onChange={(e) => setCost({ ...cost, proveedor: e.target.value })} /></label>
              <label className="f">Fecha de compra *<input type="date" value={cost.fecha} onChange={(e) => setCost({ ...cost, fecha: e.target.value })} /></label>
              <label className="f">
                Llegada estimada{cost.tipo === 'compra' ? ' *' : ''}
                <input
                  type="date"
                  min={cost.fecha || undefined}
                  disabled={cost.tipo !== 'compra'}
                  title={cost.tipo !== 'compra' ? 'Solo aplica a compras' : undefined}
                  value={cost.tipo === 'compra' ? cost.llegada : ''}
                  onChange={(e) => setCost({ ...cost, llegada: e.target.value })}
                />
              </label>
              <label className="f">Monto CLP *<input type="number" inputMode="numeric" min="0" value={cost.monto} onChange={(e) => setCost({ ...cost, monto: e.target.value })} /></label>
            </div>
            {costErr && <div className="alert red">{costErr}</div>}
            <div className="row"><button type="button" className="btn sec" onClick={() => void addCost()}>Agregar costo</button></div>
          </div>
        ) : (
          isMant && <p className="muted" style={{ marginBottom: 0 }}></p>
        )}
      </div>

      {/* Repuestos / insumos y herramientas utilizadas */}
      <WorkOrderInventory wo={wo} canEdit={repEditable} cerrada={isMant && !repEditable} />
    </div>
  );
}
