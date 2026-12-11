import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { useApp } from '../lib/app';
import { insert, inventoryMissing, uid } from '../lib/db';
import { esConsumible, lineasDeFalla, opcionesParaFalla, ubicacion } from '../lib/inventory';
import { quitarDeFalla, registrarMovimiento, useMovimientos } from '../lib/inventoryDb';
import { areaOfAsset } from '../lib/schedule';
import { SemaforoBadge } from '../pages/Inventory';
import type { Failure, InventoryMovement } from '../lib/types';

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 2 });

/**
 * Subsección de la falla «Repuestos / insumos y herramientas utilizadas».
 * Repuestos e insumos se descuentan del inventario (movimiento 'consumo'); herramientas, EPP, instrumentos y equipos solo se mencionan ('uso').
 * Quitar una línea registra un movimiento inverso (el stock vuelve y queda en el kardex). Agregar o quitar deja una línea en el historial de la falla.
 * El valor de lo usado se muestra aparte: no se suma a «Costos asociados».
 * `canEdit`: Mantención con la falla abierta, o un administrador. `cerrada`: Mantención con la falla resuelta/cerrada (solo lectura, con aviso).
 */
export default function FailureInventory({ f, canEdit, cerrada = false }: { f: Failure; canEdit: boolean; cerrada?: boolean }) {
  const { data, me, reloadTables } = useApp();
  const [q, setQ] = useState(''); const [itemId, setItemId] = useState(''); const [cant, setCant] = useState('1');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const { movs: todos, loading, err: loadErr } = useMovimientos({ failure_id: f.id });
  const movs = [...todos].sort((a, b) => a.creado.localeCompare(b.creado));
  const itemOf = (id: string) => data.inventory_items.find((i) => i.id === id);
  const { consumos, usos } = lineasDeFalla(movs);
  const valorDe = (m: InventoryMovement) => (m.valor_unitario ?? 0) * -m.cantidad;
  const total = consumos.reduce((s, m) => s + valorDe(m), 0);
  const sinValor = consumos.some((m) => m.valor_unitario == null);
  const opc = opcionesParaFalla(data.inventory_items, q, f.asset_id, areaOfAsset(f.asset_id, data.assets) ?? null);
  const sel = itemOf(itemId);

  // Línea en el historial de la falla, como hace GMM al editar datos (lib/failureAdmin.ts → logEdit).
  const anotar = (comentario: string) => insert('feedback', { id: uid(), failure_id: f.id, autor: me!.id, comentario, estado: null, creado: new Date().toISOString() });
  const agregar = async () => {
    setErr('');
    if (!sel) return setErr('Elige un ítem del inventario.');
    const consume = esConsumible(sel.tipo);
    const n = Number(cant.replace(',', '.'));
    if (consume && !(n > 0)) return setErr('Indica la cantidad usada.');
    if (consume && n > sel.stock && !window.confirm(`La cantidad (${num(n)} ${sel.unidad}) supera el stock disponible de ${sel.codigo} (${num(sel.stock)} ${sel.unidad}).\n\n¿Registrar igual? El stock quedará en ${num(sel.stock - n)}.`)) return;
    if (!consume && usos.some((m) => m.item_id === sel.id)) return setErr('Esa herramienta ya está registrada en esta falla.');
    setBusy(true);
    try {
      await registrarMovimiento({ item_id: sel.id, tipo: consume ? 'consumo' : 'uso', cantidad: consume ? -n : 0, failure_id: f.id, valor_unitario: consume ? sel.valor_unitario : null, nota: `Falla #${f.numero}`, autor: me!.id });
      await anotar(consume ? `Repuesto/insumo usado: ${sel.codigo} · ${sel.descripcion} × ${num(n)} ${sel.unidad} (descontado del inventario).` : `Herramienta usada: ${sel.codigo} · ${sel.descripcion}.`).catch(() => {});
      setItemId(''); setQ(''); setCant('1'); await reloadTables(['inventory_items', 'feedback']);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo registrar.'); }
    finally { setBusy(false); }
  };
  const quitar = async (m: InventoryMovement) => {
    const it = itemOf(m.item_id);
    if (!window.confirm(m.tipo === 'consumo' ? `¿Quitar ${it?.codigo ?? 'el ítem'} de esta falla? Se devolverán ${num(-m.cantidad)} ${it?.unidad ?? ''} al inventario.` : `¿Quitar ${it?.codigo ?? 'la herramienta'} de esta falla?`)) return;
    setBusy(true); setErr('');
    try {
      await quitarDeFalla(m, me!.id, f.numero);
      await anotar(m.tipo === 'consumo' ? `Repuesto/insumo quitado: ${it?.codigo ?? ''} × ${num(-m.cantidad)} ${it?.unidad ?? ''} (devuelto al inventario).` : `Herramienta quitada: ${it?.codigo ?? ''}.`).catch(() => {});
      await reloadTables(['inventory_items', 'feedback']);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo quitar.'); } finally { setBusy(false); }
  };
  const nombre = (id: string) => { const i = itemOf(id); return i ? <><Link to={`/inventario/${i.id}`}><b>{i.codigo}</b></Link> · {i.descripcion}</> : '—'; };

  return (
    <div className="card" style={{ marginTop: 16 }}><h2>Repuestos / insumos y herramientas utilizadas</h2>
      {inventoryMissing && <div className="alert" style={{ marginTop: 12 }}>El inventario aún no está habilitado en la base de datos (falta aplicar la migración 0012).</div>}
      {cerrada && <div className="alert" style={{ marginTop: 12 }}>La falla está {f.estado === 'cerrado' ? 'cerrada' : 'resuelta'}: sus repuestos quedan solo de lectura. Si hay que corregirlos, pídeselo a un administrador.</div>}
      {loadErr && <div className="alert red" style={{ marginTop: 12 }}>{loadErr}</div>}
      <h3 style={{ marginTop: 12 }}>Repuestos e insumos (se descuentan del inventario)</h3>
      {loading ? <p className="muted">Cargando…</p> : consumos.length ? <table className="stack labeled"><thead><tr><th>Ítem</th><th>Cantidad</th><th>Ubicación</th>{canEdit && <th />}</tr></thead><tbody>
        {consumos.map((m) => { const i = itemOf(m.item_id); return <tr key={m.id}><td data-label="Ítem">{nombre(m.item_id)}</td><td data-label="Cantidad">{num(-m.cantidad)} {i?.unidad}</td><td data-label="Ubicación">{i ? ubicacion(i) : '—'}</td>{canEdit && <td><button className="btn ghost sm" disabled={busy} onClick={() => quitar(m)}><Trash2 size={14} />Quitar</button></td>}</tr>; })}
      </tbody></table> : <p className="muted">Sin repuestos ni insumos registrados.</p>}

      <h3 style={{ marginTop: 12 }}>Herramientas, instrumentos, EPP y equipos (solo mención)</h3>
      {loading ? null : usos.length ? <ul style={{ margin: '8px 0', paddingLeft: 18 }}>{usos.map((m) => <li key={m.id} style={{ marginBottom: 4 }}>{nombre(m.item_id)} <span className="muted">({itemOf(m.item_id)?.tipo})</span>{canEdit && <> <button className="btn ghost sm" disabled={busy} onClick={() => quitar(m)}><Trash2 size={14} />Quitar</button></>}</li>)}</ul> : <p className="muted">Sin herramientas registradas.</p>}

      {canEdit && !inventoryMissing && <div className="form" style={{ marginTop: 12 }}>
        <label className="f">Buscar en el inventario<input type="search" placeholder="Código, descripción, marca…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        {!data.inventory_items.length ? <div className="muted">El inventario está vacío. Cárgalo en <Link to="/inventario">Repuestos y herramientas</Link>.</div> : <>
          <ul className="picker" aria-label="Ítems del inventario">
            {opc.lista.map((i) => <li key={i.id}><button type="button" className={i.id === itemId ? 'sel' : ''} aria-pressed={i.id === itemId} onClick={() => setItemId(i.id === itemId ? '' : i.id)}>
              <span className="pk-main"><b>{i.codigo}</b> · {i.descripcion}{(f.asset_id && i.asset_id === f.asset_id) && <span className="muted"> · de este equipo</span>}</span>
              <span className="pk-sub muted">{ubicacion(i)}</span>
              <span className="pk-side">{esConsumible(i.tipo) ? <><b>{num(i.stock)}</b> {i.unidad} <SemaforoBadge i={i} /></> : <span className="muted">{i.tipo}</span>}</span>
            </button></li>)}
            {!opc.lista.length && <li className="muted" style={{ padding: 8 }}>Ningún ítem coincide con «{q}».</li>}
          </ul>
          <div className="muted">{opc.total > opc.lista.length ? `Se muestran ${opc.lista.length} de ${opc.total}: escribe para acotar.` : `${opc.total} ítem(s).`}{opc.relacionados > 0 && ' Primero aparecen los vinculados a este equipo o su área.'}</div>
        </>}
        {sel && <div className="card" style={{ background: 'var(--surface-alt)' }}>
          <div><b>{sel.codigo}</b> · {sel.descripcion}</div>
          {esConsumible(sel.tipo)
            ? <label className="f" style={{ maxWidth: 220, marginTop: 8 }}>Cantidad usada ({sel.unidad})<input type="number" inputMode="decimal" min="0" step="any" value={cant} onChange={(e) => setCant(e.target.value)} /></label>
            : <div className="muted" style={{ marginTop: 6 }}>{sel.tipo}: solo queda mencionada en esta falla, no se descuenta del inventario.</div>}
          {esConsumible(sel.tipo) && Number(cant.replace(',', '.')) > sel.stock && <div className="alert" style={{ marginTop: 8 }}>Atención: la cantidad supera el stock disponible ({num(sel.stock)} {sel.unidad}).</div>}
        </div>}
        <div className="row"><button className="btn sec" disabled={busy || !sel} onClick={agregar}>{busy ? 'Guardando…' : 'Agregar a la falla'}</button></div>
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
