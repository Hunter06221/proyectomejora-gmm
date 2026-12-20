import { useState } from 'react';
import { Top } from '../components/Brand';
import { useApp } from '../lib/app';
import { update } from '../lib/db';
import { syncPreventiveAlerts } from '../lib/inbox';
import { calcularProximaFecha, etiquetaPerfil, hoyLocalIso, inferirFrecuencia, nombreResponsable } from '../lib/preventive';
import { Badge, assetLabel, fmt } from '../lib/ui';
import type { WorkOrder } from '../lib/types';

export default function WorkOrders() {
  const { data, can, me, reloadTables } = useApp();
  const [completing, setCompleting] = useState<WorkOrder | null>(null);
  const [completadoPor, setCompletadoPor] = useState('');
  const [resultado, setResultado] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const iniciar = async (w: WorkOrder) => {
    setErr('');
    await update('work_orders', w.id, { estado: 'en_curso', inicio: new Date().toISOString() });
    await reloadTables(['work_orders']);
  };

  const abrirCompletar = (w: WorkOrder) => {
    setErr('');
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
      await reloadTables(['work_orders', 'plans']);
      void syncPreventiveAlerts();
      setCompleting(null);
      setResultado('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo completar la orden.');
    } finally {
      setBusy(false);
    }
  };

  const rows = [...data.work_orders].sort((a, b) => b.creado.localeCompare(a.creado));

  return (
    <>
      <Top><h1>Órdenes de trabajo</h1></Top>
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
          <label className="f">
            Descripción de lo realizado {completing.tipo === 'preventivo' ? '*' : '(opcional)'}
            <textarea
              rows={3}
              placeholder="Detalla qué trabajo se realizó, mediciones, ajustes o repuestos revisados…"
              value={resultado}
              onChange={(e) => setResultado(e.target.value)}
            />
          </label>
          <div className="row">
            <button type="button" className="btn accent" disabled={busy} onClick={() => void confirmarCompletar()}>
              {busy ? 'Guardando…' : 'Confirmar cierre'}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setCompleting(null)}>Cancelar</button>
          </div>
        </div>
      )}
      <div className="card">
        <table className="stack labeled">
          <thead>
            <tr>
              <th>Creada</th>
              <th>Activo</th>
              <th>Tipo</th>
              <th>Descripción / resultado</th>
              <th>Responsable</th>
              <th>Estado</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => (
              <tr key={w.id}>
                <td data-label="Creada">{fmt(w.creado)}</td>
                <td data-label="Activo">{assetLabel(data.assets.find((a) => a.id === w.asset_id))}</td>
                <td data-label="Tipo"><Badge t={w.tipo} c={w.tipo === 'preventivo' ? 'info' : 'warn'} /></td>
                <td data-label="Descripción" style={{ whiteSpace: 'pre-line' }}>
                  {w.descripcion}
                  {w.estado === 'completada' && w.resultado && (
                    <div className="muted" style={{ marginTop: 4 }}>
                      <b>Realizado ({fmt(w.fin)}):</b> {w.resultado}
                    </div>
                  )}
                </td>
                <td data-label="Responsable">
                  {w.estado === 'completada'
                    ? nombreResponsable(w.completado_por ?? w.asignado_a, data.profiles)
                    : nombreResponsable(w.asignado_a, data.profiles)}
                </td>
                <td data-label="Estado">
                  <Badge t={w.estado} c={w.estado === 'completada' ? 'ok' : w.estado === 'en_curso' ? 'info' : 'warn'} />
                </td>
                <td data-label="Acciones">
                  {can('mantenimiento') && w.estado === 'pendiente' && (
                    <button type="button" className="btn sm" onClick={() => void iniciar(w)}>Iniciar</button>
                  )}
                  {can('mantenimiento') && w.estado === 'en_curso' && (
                    <button type="button" className="btn sm accent" onClick={() => abrirCompletar(w)}>Completar</button>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="muted">Sin órdenes. Se generan desde Preventivo.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
