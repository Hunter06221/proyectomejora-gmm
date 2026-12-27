import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PackageMinus, PackagePlus, Trash2 } from 'lucide-react';
import { useApp } from '../../lib/app';
import { insert, inventoryMissing, remove, uid } from '../../lib/db';
import { esConsumible, opcionesParaFalla, ubicacion } from '../../lib/inventory';
import { RECURSO_ESTADO, clp, parseMonto, costoEstimadoRecurso, faltante, valorRecursoBodega } from '../../lib/capex';
import { devolverRecurso, guardarRecurso, retirarRecurso } from '../../lib/capexDb';
import { Badge } from '../../lib/ui';
import { SemaforoBadge } from '../../pages/Inventory';
import type { CapexProject, CapexResource, InventoryItem } from '../../lib/types';

const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 2 });
const parse = parseMonto;

/**
 * Recursos del proyecto: ítems de bodega (inventario) y compras directas.
 * Un ítem de bodega parte «Planificado» (solo referencia, avisa si falta stock); al ejecutar se retira (repuestos/insumos descuentan stock en el kardex)
 * o se registra su uso (herramientas, instrumentos, EPP y equipos). Devolverlo crea el movimiento inverso: el stock vuelve y queda la huella.
 */
export default function CapexResources({ p, edit, puedeDevolverCerrado = false }: { p: CapexProject; edit: boolean; puedeDevolverCerrado?: boolean }) {
  const { data, me, reloadTables } = useApp();
  const rs = data.capex_resources.filter((r) => r.project_id === p.id).sort((a, b) => a.creado.localeCompare(b.creado));
  const bodega = rs.filter((r) => r.origen === 'bodega'); const directas = rs.filter((r) => r.origen === 'compra_directa');
  const item = (id: string | null) => data.inventory_items.find((i) => i.id === id);
  const [modo, setModo] = useState<'' | 'bodega' | 'compra'>('');
  const [q, setQ] = useState(''); const [sel, setSel] = useState<InventoryItem | null>(null); const [cant, setCant] = useState('1');
  const [cd, setCd] = useState({ descripcion: '', categoria: '', unidad: 'un', cantidad: '1', costo: '', proveedor: '' });
  const [err, setErr] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, msg = '') => {
    setErr(''); setOk(''); setBusy(true);
    try { await fn(); await reloadTables(['capex_resources', 'inventory_items']); if (msg) setOk(msg); return true; } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo guardar.'); return false; } finally { setBusy(false); }
  };
  const asset = data.assets.find((a) => a.id === p.asset_id);
  const opciones = opcionesParaFalla(data.inventory_items, q, p.asset_id, p.area_id ?? asset?.area_id ?? null);
  const base = (): Omit<CapexResource, 'origen' | 'item_id' | 'descripcion' | 'categoria' | 'unidad' | 'cantidad_planificada' | 'costo_unitario_est' | 'proveedor'> =>
    ({ id: uid(), project_id: p.id, cantidad_consumida: 0, estado: 'planificado', costo_unitario_real: null, movement_id: null, nota: '', creado: new Date().toISOString() });

  const addBodega = () => {
    const n = parse(cant);
    if (!sel) return setErr('Elige un ítem de bodega.');
    if (n == null || Number.isNaN(n) || n <= 0) return setErr('Indica la cantidad planificada.');
    void run(async () => {
      await insert('capex_resources', { ...base(), origen: 'bodega', item_id: sel.id, descripcion: `${sel.codigo} · ${sel.descripcion}`, categoria: sel.tipo, unidad: sel.unidad,
        cantidad_planificada: n, costo_unitario_est: sel.valor_unitario, proveedor: sel.proveedor });
      setSel(null); setQ(''); setCant('1');
    }, 'Ítem agregado como planificado (aún no descuenta stock).');
  };
  const addCompra = () => {
    const n = parse(cd.cantidad); const c = parse(cd.costo);
    if (!cd.descripcion.trim()) return setErr('Describe el material o equipo a comprar.');
    if (n == null || Number.isNaN(n) || n <= 0) return setErr('Indica la cantidad.');
    if (c != null && (Number.isNaN(c) || c < 0)) return setErr('El costo unitario no es válido.');
    void run(async () => {
      await insert('capex_resources', { ...base(), origen: 'compra_directa', item_id: null, descripcion: cd.descripcion.trim(), categoria: cd.categoria.trim(), unidad: cd.unidad.trim() || 'un',
        cantidad_planificada: n, costo_unitario_est: c, proveedor: cd.proveedor.trim() });
      setCd({ descripcion: '', categoria: '', unidad: 'un', cantidad: '1', costo: '', proveedor: '' });
    }, 'Compra directa agregada.');
  };
  const retirar = (r: CapexResource) => {
    const it = item(r.item_id); if (!it) return setErr('El ítem ya no existe en bodega.');
    if (!esConsumible(it.tipo)) {
      if (window.confirm(`¿Registrar el uso de ${it.codigo} en este proyecto?\n\n${it.tipo}: no descuenta stock, queda la mención en el kardex.`)) void run(() => retirarRecurso(r, 0, '', me!.id, p), 'Uso registrado en el kardex.');
      return;
    }
    const v = window.prompt(`Cantidad a retirar de bodega (${it.unidad}). Stock actual: ${num(it.stock)}.`, String(r.cantidad_planificada));
    if (v == null) return;
    const n = parse(v);
    if (n == null || Number.isNaN(n) || n <= 0) return setErr('Indica una cantidad mayor que cero.');
    // El stock nunca queda negativo: si no alcanza, la base de datos rechaza el retiro y se muestra su mensaje.
    if (n > it.stock) return setErr(`Stock insuficiente de ${it.codigo}: hay ${num(it.stock)} ${it.unidad} y se intentan retirar ${num(n)}.`);
    void run(() => retirarRecurso(r, n, '', me!.id, p), `Retirado: −${num(n)} ${it.unidad} de ${it.codigo}.`);
  };
  const devolver = (r: CapexResource) => {
    const it = item(r.item_id);
    if (!window.confirm(r.estado === 'retirado' ? `¿Devolver a bodega ${num(r.cantidad_consumida)} ${r.unidad} de ${it?.codigo ?? r.descripcion}?\n\nEl stock vuelve y queda la devolución en el kardex.` : `¿Quitar el uso registrado de ${it?.codigo ?? r.descripcion}?`)) return;
    void run(() => devolverRecurso(r, '', me!.id, p), 'Devuelto a bodega: el recurso vuelve a «Planificado».');
  };
  const setCostoReal = (r: CapexResource, v: string) => { const c = parse(v); if (c != null && (Number.isNaN(c) || c < 0)) return; if (c !== r.costo_unitario_real) void run(() => guardarRecurso({ ...r, costo_unitario_real: c })); };
  const quitar = (r: CapexResource) => window.confirm(`¿Quitar «${r.descripcion}» de los recursos del proyecto?`) && void run(() => remove('capex_resources', r.id));

  const valBodega = bodega.reduce((s, r) => s + valorRecursoBodega(r), 0);
  const estimado = rs.reduce((s, r) => s + costoEstimadoRecurso(r), 0);
  const realDirectas = directas.reduce((s, r) => s + r.cantidad_planificada * (r.costo_unitario_real ?? 0), 0);
  const faltantes = bodega.filter((r) => faltante(r, item(r.item_id)) > 0);

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="row"><h2>Recursos · bodega y compras directas</h2><div className="sp" />
        {edit && !inventoryMissing && <button className="btn sec sm" onClick={() => { setModo(modo === 'bodega' ? '' : 'bodega'); setErr(''); }}><PackageMinus size={14} />Desde bodega</button>}
        {edit && <button className="btn sec sm" onClick={() => { setModo(modo === 'compra' ? '' : 'compra'); setErr(''); }}><PackagePlus size={14} />Compra directa</button>}
      </div>
      <div className="grid g4" style={{ margin: '12px 0' }}>
        <div className="kpi"><div className="v">{clp(estimado)}</div><div className="l">Costo estimado recursos</div></div>
        <div className="kpi"><div className="v">{clp(valBodega)}</div><div className="l">Retirado de bodega</div></div>
        <div className="kpi"><div className="v">{clp(realDirectas)}</div><div className="l">Compras directas (real)</div></div>
      </div>
      {faltantes.length > 0 && <div className="alert" style={{ marginBottom: 12 }}>Falta stock para {faltantes.length} ítem(s) planificado(s): {faltantes.map((r) => { const it = item(r.item_id)!; return `${it.codigo} (faltan ${num(faltante(r, it))} ${it.unidad})`; }).join(', ')}. Considera comprarlos antes de la ejecución.</div>}

      {modo === 'bodega' && <div className="card form" style={{ marginBottom: 12 }}>
        <h3>Agregar ítem de bodega (planificado)</h3>
        <input type="search" placeholder="Buscar código, descripción, marca…" value={q} onChange={(e) => { setQ(e.target.value); setSel(null); }} />
        {opciones.relacionados > 0 && !q && <div className="muted">Primero los ítems vinculados a este activo o área.</div>}
        <ul className="picker">{opciones.lista.map((i) => <li key={i.id}><button type="button" className={sel?.id === i.id ? 'sel' : ''} onClick={() => { setSel(i); setCant('1'); }}>
          <span className="pk-main"><b>{i.codigo}</b> · {i.descripcion}</span><span className="pk-sub muted">{i.tipo} · {ubicacion(i)}</span>
          <span className="pk-side">{esConsumible(i.tipo) ? <><b>{num(i.stock)}</b> {i.unidad} <SemaforoBadge i={i} /></> : <span className="muted">{i.tipo}</span>}</span></button></li>)}
          {!opciones.lista.length && <li className="muted" style={{ padding: 12 }}>Sin resultados.</li>}</ul>
        {opciones.total > opciones.lista.length && <div className="muted">Se muestran {opciones.lista.length} de {opciones.total}: escribe para acotar.</div>}
        {sel && <div className="row"><label className="f" style={{ maxWidth: 220 }}>Cantidad planificada ({sel.unidad})<input type="number" inputMode="decimal" min="0" step="any" value={cant} onChange={(e) => setCant(e.target.value)} /></label>
          {esConsumible(sel.tipo) && Number(cant) > sel.stock && <div className="alert">Stock actual {num(sel.stock)} {sel.unidad}: faltarían {num(Number(cant) - sel.stock)}.</div>}</div>}
        <div className="row"><button className="btn sec" disabled={busy || !sel} onClick={addBodega}>Agregar al plan</button><span className="muted">No descuenta stock hasta que lo retires.</span></div>
      </div>}
      {modo === 'compra' && <div className="card form" style={{ marginBottom: 12 }}>
        <h3>Agregar compra directa (no pasa por bodega)</h3>
        <div className="grid g4">
          <label className="f">Descripción<input value={cd.descripcion} placeholder="Ej.: Motor 15 kW IE3" onChange={(e) => setCd({ ...cd, descripcion: e.target.value })} /></label>
          <label className="f">Categoría<input value={cd.categoria} placeholder="Equipo, material, servicio…" onChange={(e) => setCd({ ...cd, categoria: e.target.value })} /></label>
          <label className="f">Cantidad<input type="number" inputMode="decimal" min="0" step="any" value={cd.cantidad} onChange={(e) => setCd({ ...cd, cantidad: e.target.value })} /></label>
          <label className="f">Unidad<input value={cd.unidad} onChange={(e) => setCd({ ...cd, unidad: e.target.value })} /></label>
          <label className="f">Costo unitario estimado ($)<input inputMode="decimal" value={cd.costo} onChange={(e) => setCd({ ...cd, costo: e.target.value })} /></label>
          <label className="f">Proveedor<input value={cd.proveedor} onChange={(e) => setCd({ ...cd, proveedor: e.target.value })} /></label>
        </div>
        <div className="row"><button className="btn sec" disabled={busy} onClick={addCompra}>Agregar</button></div>
      </div>}
      {err && <div className="alert red" style={{ marginBottom: 8 }}>{err}</div>}
      {ok && <div className="alert ok" style={{ marginBottom: 8 }}>{ok}</div>}

      <h3 style={{ marginTop: 8 }}>Bodega ({bodega.length})</h3>
      <table className="stack labeled"><thead><tr><th>Ítem</th><th style={{ textAlign: 'right' }}>Planificado</th><th style={{ textAlign: 'right' }}>Stock actual</th><th style={{ textAlign: 'right' }}>Retirado</th><th>Estado</th><th /></tr></thead><tbody>
        {bodega.map((r) => { const it = item(r.item_id); const fal = faltante(r, it); return <tr key={r.id}>
          <td data-label="Ítem">{it ? <Link to={`/inventario/${it.id}`}><b>{it.codigo}</b></Link> : <b>—</b>} {it?.descripcion ?? r.descripcion}<div className="muted">{it?.tipo ?? r.categoria}{it && ` · ${ubicacion(it)}`}</div></td>
          <td data-label="Planificado" style={{ textAlign: 'right' }}>{num(r.cantidad_planificada)} {r.unidad}</td>
          <td data-label="Stock actual" style={{ textAlign: 'right' }}>{it && esConsumible(it.tipo) ? <>{num(it.stock)} {it.unidad}{fal > 0 && <div><Badge t={`Faltan ${num(fal)}`} c="bad" /></div>}</> : '—'}</td>
          <td data-label="Retirado" style={{ textAlign: 'right' }}>{r.estado === 'retirado' ? <>{num(r.cantidad_consumida)} {r.unidad}{r.costo_unitario_real != null && <div className="muted">{clp(valorRecursoBodega(r))}</div>}</> : '—'}</td>
          <td data-label="Estado"><Badge t={RECURSO_ESTADO[r.estado][0]} c={RECURSO_ESTADO[r.estado][1]} /></td>
          <td>{edit && <div className="row" style={{ justifyContent: 'flex-end' }}>
            {r.estado === 'planificado' && it && <button className="btn sec sm" disabled={busy} onClick={() => retirar(r)}>{esConsumible(it.tipo) ? 'Retirar de bodega' : 'Registrar uso'}</button>}
            {r.estado !== 'planificado' && (edit || puedeDevolverCerrado) && (p.estado !== 'completado' && p.estado !== 'cancelado' || puedeDevolverCerrado) && <button className="btn ghost sm" disabled={busy} onClick={() => devolver(r)}>Devolver a bodega</button>}
            {r.estado === 'planificado' && <button className="btn ghost sm" aria-label="Quitar del plan" disabled={busy} onClick={() => quitar(r)}><Trash2 size={14} /></button>}</div>}</td>
        </tr>; })}
        {!bodega.length && <tr><td className="muted" colSpan={6}>Sin ítems de bodega.{inventoryMissing && ' (El inventario aún no está habilitado: falta la migración 0017.)'}</td></tr>}
      </tbody></table>

      <h3 style={{ marginTop: 16 }}>Compras directas ({directas.length})</h3>
      <table className="stack labeled"><thead><tr><th>Descripción</th><th style={{ textAlign: 'right' }}>Cantidad</th><th>Proveedor</th><th style={{ textAlign: 'right' }}>Costo u. estimado</th><th>Costo u. real</th><th /></tr></thead><tbody>
        {directas.map((r) => <tr key={r.id}>
          <td data-label="Descripción"><b>{r.descripcion}</b>{r.categoria && <div className="muted">{r.categoria}</div>}</td>
          <td data-label="Cantidad" style={{ textAlign: 'right' }}>{num(r.cantidad_planificada)} {r.unidad}</td>
          <td data-label="Proveedor">{r.proveedor || '—'}</td>
          <td data-label="Costo u. estimado" style={{ textAlign: 'right' }}>{r.costo_unitario_est == null ? '—' : clp(r.costo_unitario_est)}</td>
          <td data-label="Costo u. real">{edit ? <input key={r.costo_unitario_real ?? ''} style={{ maxWidth: 140 }} inputMode="decimal" defaultValue={r.costo_unitario_real ?? ''} placeholder="Al comprar" onBlur={(e) => setCostoReal(r, e.target.value)} /> : r.costo_unitario_real == null ? '—' : clp(r.costo_unitario_real)}</td>
          <td>{edit && <button className="btn ghost sm" aria-label="Quitar compra" disabled={busy} onClick={() => quitar(r)}><Trash2 size={14} /></button>}</td>
        </tr>)}
        {!directas.length && <tr><td className="muted" colSpan={6}>Sin compras directas. Registra aquí equipos o materiales que se compran para el proyecto y no pasan por bodega.</td></tr>}
      </tbody></table>
    </div>
  );
}
