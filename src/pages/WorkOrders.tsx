import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Top } from '../components/Brand';
import VoiceField from '../components/VoiceField';
import { useApp } from '../lib/app';
import { insert, uid, update } from '../lib/db';
import { syncPreventiveAlerts } from '../lib/inbox';
import { calcularProximaFecha, etiquetaPerfil, hoyLocalIso, inferirFrecuencia, nombreResponsable } from '../lib/preventive';
import { Badge, WoBadge, assetLabel, fmt } from '../lib/ui';
import type { WOStatus, WorkOrder } from '../lib/types';

export default function WorkOrders() {
  const { data, can, me, reloadTables } = useApp();
  const nav = useNavigate();
  const [filtroEstado, setFiltroEstado] = useState<WOStatus | ''>('');
  const [waiting, setWaiting] = useState<WorkOrder | null>(null);
  const [motivoEspera, setMotivoEspera] = useState('');
  const [completing, setCompleting] = useState<WorkOrder | null>(null);
  const [completadoPor, setCompletadoPor] = useState('');
  const [resultado, setResultado] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const iniciar = async (w: WorkOrder) => {
    setErr(''); setBusy(true);
    try {
      const nowIso = new Date().toISOString();
      await update('work_orders', w.id, { estado: 'en_curso', inicio: w.inicio ?? nowIso });
      if (me) {
        await insert('work_order_comments', {
          id: uid(), work_order_id: w.id, autor: me.id, comentario: 'Orden iniciada.',
          estado: 'en_curso', fotos: [], videos: [], creado: nowIso,
        });
      }
      await reloadTables(['work_orders', 'work_order_comments']);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo iniciar la orden.');
    } finally {
      setBusy(false);
    }
  };

  const abrirEspera = (w: WorkOrder) => {
    setErr('');
    setCompleting(null);
    setWaiting(w);
    setMotivoEspera(w.motivo_espera ?? '');
  };

  const confirmarEspera = async () => {
    if (!waiting) return;
    if (!motivoEspera.trim()) return setErr('Indica el motivo por el cual la orden pasa a espera.');
    setBusy(true); setErr('');
    try {
      const nowIso = new Date().toISOString();
      const motivo = motivoEspera.trim();
      await update('work_orders', waiting.id, { estado: 'en_espera', motivo_espera: motivo, espera_desde: nowIso });
      if (me) {
        await insert('work_order_comments', {
          id: uid(), work_order_id: waiting.id, autor: me.id, comentario: `Orden puesta en espera: ${motivo}`,
          estado: 'en_espera', fotos: [], videos: [], creado: nowIso,
        });
      }
      await reloadTables(['work_orders', 'work_order_comments']);
      setWaiting(null);
      setMotivoEspera('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo poner la orden en espera.');
    } finally {
      setBusy(false);
    }
  };

  const retomar = async (w: WorkOrder) => {
    setErr(''); setBusy(true);
    try {
      const nowIso = new Date().toISOString();
      await update('work_orders', w.id, { estado: 'en_curso', espera_desde: null });
      if (me) {
        await insert('work_order_comments', {
          id: uid(), work_order_id: w.id, autor: me.id, comentario: 'Ejecución retomada (sale de espera).',
          estado: 'en_curso', fotos: [], videos: [], creado: nowIso,
        });
      }
      await reloadTables(['work_orders', 'work_order_comments']);
      void syncPreventiveAlerts();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo retomar la orden.');
    } finally {
      setBusy(false);
    }
  };

  const abrirCompletar = (w: WorkOrder) => {
    setErr('');
    setWaiting(null);
    setCompleting(w);
    setCompletadoPor(me?.id ?? w.asignado_a ?? '');
    setResultado('');
  };

  const confirmarCompletar = async () => {
    if (!completing) return;
    if (completing.tipo === 'preventivo' && !resultado.trim()) {
      setErr('Describe brevemente la actividad realizada antes de completar la orden.');
      return;
    }
    setBusy(true); setErr('');
    try {
      const nowIso = new Date().toISOString();
      await update('work_orders', completing.id, {
        estado: 'completada',
        fin: nowIso,
        completado_por: completadoPor || me?.id || completing.asignado_a || null,
        resultado: resultado.trim(),
        espera_desde: null,
      });
      if (completing.plan_id) {
        const plan = data.plans.find((p) => p.id === completing.plan_id);
        if (plan) {
          const freq = inferirFrecuencia(plan);
          if (freq !== 'imprevistos') {
            const nuevaProxima = calcularProximaFecha(hoyLocalIso(new Date(nowIso)), freq);
            await update('plans', plan.id, { proxima_fecha: nuevaProxima });
          }
        }
      }
      if (me) {
        await insert('work_order_comments', {
          id: uid(), work_order_id: completing.id, autor: me.id,
          comentario: resultado.trim() || 'Orden completada.',
          estado: 'completada', fotos: [], videos: [], creado: nowIso,
        });
      }
      await reloadTables(['work_orders', 'plans', 'work_order_comments']);
      void syncPreventiveAlerts();
      setCompleting(null);
      setResultado('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo completar la orden.');
    } finally {
      setBusy(false);
    }
  };

  const rows = [...data.work_orders]
    .filter((w) => !filtroEstado || w.estado === filtroEstado)
    .sort((a, b) => b.creado.localeCompare(a.creado));

  const counts = {
    pendiente: data.work_orders.filter((w) => w.estado === 'pendiente').length,
    en_curso: data.work_orders.filter((w) => w.estado === 'en_curso').length,
    en_espera: data.work_orders.filter((w) => w.estado === 'en_espera').length,
    completada: data.work_orders.filter((w) => w.estado === 'completada').length,
  };

  return (
    <>
      <Top><h1>Órdenes de trabajo</h1></Top>
      {err && !waiting && !completing && <div className="alert red" style={{ marginBottom: 12 }}>{err}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className={`btn sm ${filtroEstado === '' ? '' : 'ghost'}`} onClick={() => setFiltroEstado('')}>
            Todas ({data.work_orders.length})
          </button>
          <button type="button" className={`btn sm ${filtroEstado === 'pendiente' ? '' : 'ghost'}`} onClick={() => setFiltroEstado('pendiente')}>
            Pendientes ({counts.pendiente})
          </button>
          <button type="button" className={`btn sm ${filtroEstado === 'en_curso' ? '' : 'ghost'}`} onClick={() => setFiltroEstado('en_curso')}>
            En curso ({counts.en_curso})
          </button>
          <button type="button" className={`btn sm ${filtroEstado === 'en_espera' ? '' : 'ghost'}`} onClick={() => setFiltroEstado('en_espera')}>
            En espera ({counts.en_espera})
          </button>
          <button type="button" className={`btn sm ${filtroEstado === 'completada' ? '' : 'ghost'}`} onClick={() => setFiltroEstado('completada')}>
            Completadas ({counts.completada})
          </button>
        </div>
      </div>

      {waiting && (
        <div className="card form" style={{ marginBottom: 16 }}>
          <div className="row">
            <h2>Poner orden en espera</h2>
            <div className="sp" />
            <button type="button" className="btn ghost sm" onClick={() => setWaiting(null)}>Cancelar</button>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            <b>{assetLabel(data.assets.find((a) => a.id === waiting.asset_id))}</b>
            {waiting.plan_id && ' · Mientras esté en espera, el plan se mostrará en azul y sin avisos de vencimiento.'}
          </p>
          {err && <div className="alert red">{err}</div>}
          <VoiceField
            label="Motivo de espera"
            required
            rows={2}
            value={motivoEspera}
            placeholder="Ej.: Esperando compra de repuesto crítico o fabricación de pieza…"
            onChange={setMotivoEspera}
          />
          <div className="row">
            <button type="button" className="btn sec" disabled={busy} onClick={() => void confirmarEspera()}>
              {busy ? 'Guardando…' : 'Confirmar espera'}
            </button>
            <button type="button" className="btn ghost" onClick={() => setWaiting(null)}>Cancelar</button>
          </div>
        </div>
      )}

      {completing && (
        <div className="card form" style={{ marginBottom: 16 }}>
          <div className="row">
            <h2>Completar orden de trabajo</h2>
            <div className="sp" />
            <button type="button" className="btn ghost sm" onClick={() => setCompleting(null)}>Cancelar</button>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            <b>{assetLabel(data.assets.find((a) => a.id === completing.asset_id))}</b>
            {completing.plan_id && ' · Al completar, la próxima fecha del plan se recalculará desde hoy.'}
          </p>
          {err && <div className="alert red">{err}</div>}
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
          <VoiceField label="Descripción de lo realizado" required={completing.tipo === 'preventivo'} rows={3} placeholder="Detalla el trabajo ejecutado en el activo…" value={resultado} onChange={setResultado} />
          <div className="row">
            <button type="button" className="btn accent" disabled={busy} onClick={() => void confirmarCompletar()}>
              {busy ? 'Guardando…' : 'Confirmar cierre'}
            </button>
            <button type="button" className="btn ghost" onClick={() => setCompleting(null)}>Cancelar</button>
          </div>
        </div>
      )}

      <div className="card">
        <table className="stack labeled">
          <thead>
            <tr>
              <th>Tipo</th>
              <th>Activo</th>
              <th>Descripción / Plan</th>
              <th>Responsable</th>
              <th>Estado</th>
              <th>Fechas</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => {
              const plan = w.plan_id ? data.plans.find((p) => p.id === w.plan_id) : undefined;
              return (
                <tr key={w.id} style={{ cursor: 'pointer' }} onClick={() => nav(`/ordenes/${w.id}`)}>
                  <td data-label="Tipo">
                    <Badge t={w.tipo === 'preventivo' ? 'Preventivo' : 'Correctivo'} c={w.tipo === 'preventivo' ? 'info' : 'warn'} />
                  </td>
                  <td data-label="Activo"><b>{assetLabel(data.assets.find((a) => a.id === w.asset_id))}</b></td>
                  <td data-label="Descripción">
                    <div><b>{plan ? plan.nombre : (w.descripcion || '—')}</b></div>
                    {w.estado === 'en_espera' && w.motivo_espera && (
                      <div className="muted" style={{ color: 'var(--sky-700, #0369a1)' }}>Espera: {w.motivo_espera}</div>
                    )}
                    {w.resultado && <div className="muted">{w.resultado}</div>}
                  </td>
                  <td data-label="Responsable">{nombreResponsable(w.completado_por ?? w.asignado_a, data.profiles)}</td>
                  <td data-label="Estado"><WoBadge s={w.estado} /></td>
                  <td data-label="Fechas">
                    <div>Creada: {fmt(w.creado)}</div>
                    {w.inicio && <div className="muted">Inicio: {fmt(w.inicio)}</div>}
                    {w.fin && <div className="muted">Fin: {fmt(w.fin)}</div>}
                  </td>
                  <td data-label="Acciones" onClick={(e) => e.stopPropagation()}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <Link className="btn ghost sm" to={`/ordenes/${w.id}`}>Detalle</Link>
                      {can('mantenimiento') && w.estado === 'pendiente' && (
                        <button type="button" className="btn sm" disabled={busy} onClick={() => void iniciar(w)}>Iniciar</button>
                      )}
                      {can('mantenimiento') && w.estado === 'en_curso' && (
                        <>
                          <button type="button" className="btn sec sm" disabled={busy} onClick={() => abrirEspera(w)}>En espera</button>
                          <button type="button" className="btn sm accent" disabled={busy} onClick={() => abrirCompletar(w)}>Completar</button>
                        </>
                      )}
                      {can('mantenimiento') && w.estado === 'en_espera' && (
                        <button type="button" className="btn sm accent" disabled={busy} onClick={() => void retomar(w)}>Retomar</button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="muted">Sin órdenes de trabajo en este estado.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
