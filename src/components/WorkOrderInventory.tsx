import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { useApp } from '../lib/app';
import { inventoryMissing } from '../lib/db';
import { esConsumible, lineasDeFalla, opcionesParaFalla, ubicacion } from '../lib/inventory';

const num = (n: number) => Number(Number(n).toFixed(3)).toLocaleString('es-CL');
const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
import { quitarDeOrden, registrarMovimiento, useMovimientos } from '../lib/inventoryDb';
import { Badge } from '../lib/ui';
import type { InventoryMovement, WorkOrder } from '../lib/types';

/**
 * Repuestos, insumos y herramientas utilizados en una orden de trabajo (mismo patrón que FailureInventory).
 * Suministro/Repuesto e Insumo/Consumible descuentan stock; herramientas, EPP e instrumentos solo se mencionan (uso).
 * Al quitar una línea se registra un movimiento inverso en el kardex y el stock vuelve.
 */
export default function WorkOrderInventory({ wo, canEdit, cerrada = false }: { wo: WorkOrder; canEdit: boolean; cerrada?: boolean }) {
  const { data, me, reloadTables } = useApp();
  const { movs, loading, err: loadErr } = useMovimientos({ work_order_id: wo.id });
  const [q, setQ] = useState('');
  const [selId, setSelId] = useState('');
  const [cant, setCant] = useState('1');
  const [nota, setNota] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (inventoryMissing) return null;

  const asset = data.assets.find((a) => a.id === wo.asset_id);
  const itemOf = (id: string) => data.inventory_items.find((i) => i.id === id);
  const sel = itemOf(selId);
  const { lista: opciones, total: totalOpc, relacionados } = opcionesParaFalla(data.inventory_items, q, wo.asset_id, asset?.area_id ?? null);
  const { consumos, usos } = lineasDeFalla(movs);
  const valorDe = (m: InventoryMovement) => (m.valor_unitario == null ? 0 : -m.cantidad * m.valor_unitario);
  const total = consumos.reduce((s, m) => s + valorDe(m), 0);
  const sinValor = consumos.some((m) => m.valor_unitario == null);

  const agregar = async () => {
    if (!sel || !me) return;
    const consume = esConsumible(sel.tipo);
    const n = consume ? Number(cant.replace(',', '.')) : 0;
    if (consume && (!Number.isFinite(n) || n <= 0)) return setErr('Ingresa una cantidad mayor que cero.');
    setErr(''); setBusy(true);
    try {
      await registrarMovimiento({
        item_id: sel.id,
        tipo: consume ? 'consumo' : 'uso',
        cantidad: consume ? -n : 0,
        failure_id: null,
        work_order_id: wo.id,
        valor_unitario: consume ? sel.valor_unitario : null,
        nota: nota.trim(),
        autor: me.id,
      });
      setSelId(''); setCant('1'); setNota('');
      await reloadTables(['inventory_items']);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo registrar.'); }
    finally { setBusy(false); }
  };

  const quitar = async (m: InventoryMovement) => {
    if (!me) return;
    setErr(''); setBusy(true);
    try {
      await quitarDeOrden(m, me.id);
      await reloadTables(['inventory_items']);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo quitar el ítem.'); }
    finally { setBusy(false); }
  };

  const lineas = [...consumos, ...usos];
  return (
    <div className="card">
      <h2>Repuestos / insumos y herramientas utilizadas</h2>
      {loadErr && <div className="alert red">{loadErr}</div>}
      {lineas.length ? <table className="stack labeled"><thead><tr><th>Ítem</th><th>Tipo</th><th>Ubicación</th><th style={{ textAlign: 'right' }}>Cantidad</th><th>Nota</th>{canEdit && <th />}</tr></thead><tbody>
        {lineas.map((m) => {
          const it = itemOf(m.item_id);
          return <tr key={m.id}>
            <td data-label="Ítem">{it ? <Link to={`/inventario/${it.id}`}><b>{it.codigo}</b> · {it.descripcion || it.categoria_particular}</Link> : '—'}</td>
            <td data-label="Tipo"><Badge t={m.tipo === 'consumo' ? 'Repuesto / insumo' : 'Herramienta / equipo'} c={m.tipo === 'consumo' ? 'warn' : 'info'} /></td>
            <td data-label="Ubicación">{it ? ubicacion(it) : '—'}</td>
            <td data-label="Cantidad" style={{ textAlign: 'right' }}>{m.tipo === 'consumo' ? `${num(-m.cantidad)} ${it?.unidad ?? ''}` : 'Mencionado'}</td>
            <td data-label="Nota">{m.nota || '—'}</td>
            {canEdit && <td><button className="btn ghost sm" disabled={busy} title={m.tipo === 'consumo' ? 'Quitar de la OT (el stock vuelve al inventario)' : 'Quitar mención'} onClick={() => void quitar(m)}><Trash2 size={14} /></button></td>}
          </tr>;
        })}
      </tbody></table> : <p className="muted">{loading ? 'Cargando…' : 'Sin repuestos ni herramientas registrados en esta orden.'}</p>}

      {cerrada && <p className="muted" style={{ marginTop: 8 }}>La orden está completada: solo un gestor puede modificar sus repuestos.</p>}

      {canEdit && <div className="form" style={{ marginTop: 12 }}>
        <div className="grid g3">
          <label className="f">Buscar en inventario<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, descripción, marca, N° parte…" /></label>
          <label className="f">Ítem<select value={selId} onChange={(e) => { setSelId(e.target.value); setErr(''); }}>
            <option value="">{data.inventory_items.length ? `— Selecciona (${totalOpc}${!q && relacionados ? `, ${relacionados} del equipo/área` : ''}) —` : '— Sin inventario cargado —'}</option>
            {opciones.map((i) => <option key={i.id} value={i.id}>
              {i.codigo} · {i.descripcion || i.categoria_particular}{i.asset_id === wo.asset_id ? ' ★ equipo' : asset?.area_id && i.area_id === asset.area_id ? ' · área' : ''} (stock {num(i.stock)} {i.unidad})
            </option>)}
          </select>{totalOpc > opciones.length && <small className="muted">Mostrando los primeros {opciones.length} de {totalOpc}. Escribe para acotar.</small>}</label>
          {sel && esConsumible(sel.tipo)
            ? <label className="f">Cantidad ({sel.unidad})<input type="number" min="0.01" step="any" value={cant} onChange={(e) => setCant(e.target.value)} /></label>
            : <label className="f">Nota (opcional)<input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Detalle de uso…" /></label>}
        </div>
        {sel && esConsumible(sel.tipo) && <label className="f">Nota (opcional)<input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej. cambio preventivo, kit instalado…" /></label>}
        {sel && <div className="card" style={{ background: 'var(--surface-alt)', padding: 12 }}>
          <div className="row"><b>{sel.codigo} · {sel.descripcion || sel.categoria_particular}</b><Badge t={sel.tipo} /><span className="muted">{ubicacion(sel)}</span></div>
          {esConsumible(sel.tipo)
            ? <div className="muted" style={{ marginTop: 6 }}>Stock actual: <b>{num(sel.stock)} {sel.unidad}</b>{sel.valor_unitario != null && ` · Valor unitario: ${clp(sel.valor_unitario)}`} · Al agregar se descuenta del inventario.</div>
            : <div className="muted" style={{ marginTop: 6 }}>{sel.tipo}: solo queda mencionada en esta OT, no se descuenta del inventario.</div>}
          {esConsumible(sel.tipo) && Number(cant.replace(',', '.')) > sel.stock && <div className="alert" style={{ marginTop: 8 }}>Atención: la cantidad supera el stock disponible ({num(sel.stock)} {sel.unidad}).</div>}
        </div>}
        <div className="row"><button className="btn sec" disabled={busy || !sel} onClick={() => void agregar()}>{busy ? 'Guardando…' : 'Agregar a la OT'}</button></div>
      </div>}
      {err && <div className="alert red" style={{ marginTop: 8 }}>{err}</div>}

      <div className="card" style={{ marginTop: 12, background: 'var(--surface-alt)' }}>
        <h3>Valor de repuestos e insumos utilizados · {clp(total)}</h3>
        {consumos.length ? <table className="stack labeled" style={{ marginTop: 8 }}><thead><tr><th>Ítem</th><th style={{ textAlign: 'right' }}>Cantidad</th><th style={{ textAlign: 'right' }}>Valor unitario</th><th style={{ textAlign: 'right' }}>Subtotal</th></tr></thead><tbody>
          {consumos.map((m) => <tr key={m.id}><td data-label="Ítem">{itemOf(m.item_id)?.codigo ?? '—'}</td><td data-label="Cantidad" style={{ textAlign: 'right' }}>{num(-m.cantidad)}</td><td data-label="Valor unitario" style={{ textAlign: 'right' }}>{m.valor_unitario == null ? 'Sin valor' : clp(m.valor_unitario)}</td><td data-label="Subtotal" style={{ textAlign: 'right' }}>{m.valor_unitario == null ? '—' : clp(valorDe(m))}</td></tr>)}
        </tbody></table> : <p className="muted">Sin consumos valorizados.</p>}
        {sinValor && <p className="muted">Algunos ítems no tienen valor unitario en el inventario y no suman al total.</p>}
        <p className="muted" style={{ marginBottom: 0 }}>Este valor es independiente de «Costos asociados» y no se suma a ellos.</p>
      </div>
    </div>
  );
}
