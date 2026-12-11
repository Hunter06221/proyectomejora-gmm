import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { useApp } from '../lib/app';
import { inventoryMissing } from '../lib/db';
import { esConsumible, ubicacion } from '../lib/inventory';
import { quitarMovimiento, registrarMovimiento } from '../lib/inventoryDb';
import type { Failure, InventoryMovement } from '../lib/types';

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 2 });

/**
 * Subsección de la falla «Repuestos / insumos y herramientas utilizadas».
 * Repuestos e insumos se descuentan del inventario (movimiento 'consumo'); herramientas, EPP, instrumentos y equipos solo se mencionan ('uso').
 * Quitar una línea o eliminar la falla devuelve el stock. El valor de lo usado se muestra aparte: no se suma a «Costos asociados».
 */
export default function FailureInventory({ f, canEdit }: { f: Failure; canEdit: boolean }) {
  const { data, me, reload } = useApp();
  const [q, setQ] = useState(''); const [itemId, setItemId] = useState(''); const [cant, setCant] = useState('1');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const movs = data.inventory_movements.filter((m) => m.failure_id === f.id).sort((a, b) => a.creado.localeCompare(b.creado));
  const itemOf = (id: string) => data.inventory_items.find((i) => i.id === id);
  const consumos = movs.filter((m) => m.tipo === 'consumo');
  const usos = movs.filter((m) => m.tipo === 'uso');
  const valorDe = (m: InventoryMovement) => (m.valor_unitario ?? 0) * -m.cantidad;
  const total = consumos.reduce((s, m) => s + valorDe(m), 0);
  const sinValor = consumos.some((m) => m.valor_unitario == null);
  const opciones = data.inventory_items
    .filter((i) => !q || `${i.codigo} ${i.descripcion} ${i.marca} ${i.modelo} ${i.categoria_particular}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.codigo.localeCompare(b.codigo)).slice(0, 100);
  const sel = itemOf(itemId);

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
      setItemId(''); setQ(''); setCant('1'); await reload();
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo registrar.'); }
    finally { setBusy(false); }
  };
  const quitar = async (m: InventoryMovement) => {
    const it = itemOf(m.item_id);
    if (!window.confirm(m.tipo === 'consumo' ? `¿Quitar ${it?.codigo ?? 'el ítem'} de esta falla? Se devolverán ${num(-m.cantidad)} ${it?.unidad ?? ''} al inventario.` : `¿Quitar ${it?.codigo ?? 'la herramienta'} de esta falla?`)) return;
    setBusy(true); setErr('');
    try { await quitarMovimiento(m); await reload(); } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo quitar.'); } finally { setBusy(false); }
  };
  const nombre = (id: string) => { const i = itemOf(id); return i ? <><Link to={`/inventario/${i.id}`}><b>{i.codigo}</b></Link> · {i.descripcion}</> : '—'; };

  return (
    <div className="card" style={{ marginTop: 16 }}><h2>Repuestos / insumos y herramientas utilizadas</h2>
      {inventoryMissing && <div className="alert" style={{ marginTop: 12 }}>El inventario aún no está habilitado en la base de datos (falta aplicar la migración 0012).</div>}
      <h3 style={{ marginTop: 12 }}>Repuestos e insumos (se descuentan del inventario)</h3>
      {consumos.length ? <table className="stack labeled"><thead><tr><th>Ítem</th><th>Cantidad</th><th>Ubicación</th>{canEdit && <th />}</tr></thead><tbody>
        {consumos.map((m) => { const i = itemOf(m.item_id); return <tr key={m.id}><td data-label="Ítem">{nombre(m.item_id)}</td><td data-label="Cantidad">{num(-m.cantidad)} {i?.unidad}</td><td data-label="Ubicación">{i ? ubicacion(i) : '—'}</td>{canEdit && <td><button className="btn ghost sm" disabled={busy} onClick={() => quitar(m)} aria-label="Quitar"><Trash2 size={14} />Quitar</button></td>}</tr>; })}
      </tbody></table> : <p className="muted">Sin repuestos ni insumos registrados.</p>}

      <h3 style={{ marginTop: 12 }}>Herramientas, instrumentos, EPP y equipos (solo mención)</h3>
      {usos.length ? <ul style={{ margin: '8px 0', paddingLeft: 18 }}>{usos.map((m) => <li key={m.id} style={{ marginBottom: 4 }}>{nombre(m.item_id)} <span className="muted">({itemOf(m.item_id)?.tipo})</span>{canEdit && <button className="btn ghost sm" disabled={busy} onClick={() => quitar(m)}>Quitar</button>}</li>)}</ul> : <p className="muted">Sin herramientas registradas.</p>}

      {canEdit && !inventoryMissing && <div className="form" style={{ marginTop: 12 }}>
        <div className="grid g4">
          <label className="f">Buscar en inventario<input placeholder="Código, descripción, marca…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <label className="f">Ítem<select value={itemId} onChange={(e) => setItemId(e.target.value)}><option value="">— Elegir ({opciones.length}) —</option>
            {opciones.map((i) => <option key={i.id} value={i.id}>{i.codigo} · {i.descripcion}{esConsumible(i.tipo) ? ` · stock ${num(i.stock)} ${i.unidad}` : ` · ${i.tipo}`}</option>)}</select></label>
          {(!sel || esConsumible(sel.tipo)) && <label className="f">Cantidad{sel ? ` (${sel.unidad})` : ''}<input type="number" inputMode="decimal" min="0" step="any" value={cant} onChange={(e) => setCant(e.target.value)} /></label>}
        </div>
        {sel && !esConsumible(sel.tipo) && <div className="muted">{sel.tipo}: solo queda mencionada en esta falla, no se descuenta del inventario.</div>}
        {sel && esConsumible(sel.tipo) && Number(cant.replace(',', '.')) > sel.stock && <div className="alert">Atención: la cantidad supera el stock disponible ({num(sel.stock)} {sel.unidad}).</div>}
        {!data.inventory_items.length && <div className="muted">El inventario está vacío. Cárgalo en <Link to="/inventario">Inventario</Link>.</div>}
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
