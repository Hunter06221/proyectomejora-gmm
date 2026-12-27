import { Top } from '../components/Brand';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Download, ShoppingCart } from 'lucide-react';
import { useApp } from '../lib/app';
import { enlaceReposicion, esConsumible, parseNum, stockBajo, ubicacion } from '../lib/inventory';
import { formatCLP, toNum } from '../lib/format';
import { MAX_KARDEX, eliminarItem, registrarConteo, registrarMovimiento, useMovimientos } from '../lib/inventoryDb';
import { descargarExcel } from '../lib/inventoryExcel';
import { Badge, assetLabel, fmt, fmtDate } from '../lib/ui';
import InventoryItemForm, { esFotoReal } from '../components/InventoryItemForm';
import { SemaforoBadge } from './Inventory';
import type { InventoryMovement, MovTipo } from '../lib/types';
import { esGestor } from '../lib/roles';
import { numeroCortoOt } from '../lib/preventive';
import { etiquetaMovCapex } from '../lib/capex';

const MOV: Record<MovTipo, [string, string]> = {
  importacion: ['Importación (Excel)', 'info'], ajuste: ['Ajuste por conteo', ''], entrada: ['Entrada', 'ok'], consumo: ['Consumo en falla', 'warn'], uso: ['Uso en falla (sin descuento)', ''],
};
/** Etiqueta del movimiento; un movimiento inverso (anula_id) es un ítem quitado de una falla. */
const movLabel = (m: InventoryMovement): [string, string] => (m.capex_project_id ? etiquetaMovCapex(m) : m.anula_id ? [m.work_order_id ? 'Quitado de OT (devuelto)' : 'Quitado de falla (devuelto)', 'info'] : m.tipo === 'ajuste' && m.nota === 'Cantidad inicial' ? ['Cantidad inicial', ''] : m.work_order_id && m.tipo === 'consumo' ? ['Consumo en OT', 'warn'] : m.work_order_id && m.tipo === 'uso' ? ['Uso en OT (sin descuento)', ''] : MOV[m.tipo] ?? [m.tipo, '']);
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 2 });

export default function InventoryDetail() {
  const { id } = useParams();
  const { data, me, can, reloadTables } = useApp();
  const nav = useNavigate();
  const it = data.inventory_items.find((x) => x.id === id);
  const [editing, setEditing] = useState(false);
  const [mov, setMov] = useState<{ tipo: 'entrada' | 'ajuste'; cant: string; nota: string }>({ tipo: 'entrada', cant: '', nota: '' });
  const [err, setErr] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const { movs, loading, err: loadErr } = useMovimientos({ item_id: id ?? '' });
  if (!it) return <div className="muted">Ítem no encontrado. <Link to="/inventario">Volver</Link></div>;
  const isMant = can('mantenimiento');
  const who = (pid: string | null) => data.profiles.find((p) => p.id === pid)?.nombre ?? '—';
  const falla = (fid: string | null) => data.failures.find((f) => f.id === fid);
  const capexTxt = (pid?: string | null) => { const c = pid ? data.capex_projects.find((x) => x.id === pid) : undefined; return c ? `CAPEX ${c.anio} · ${c.titulo}` : pid ? 'CAPEX' : ''; };
  const asset = data.assets.find((a) => a.id === it.asset_id) ?? (it.asset_tag ? data.assets.find((a) => a.tag === it.asset_tag) : undefined);
  const area = data.areas.find((a) => a.id === it.area_id);
  // Saldo después de cada movimiento (el kardex se lista del más nuevo al más antiguo).
  let saldo = toNum(it.stock); const saldos = movs.map((m) => { const s = saldo; saldo -= toNum(m.cantidad); return s; });

  const registrar = async () => {
    setErr(''); setOk('');
    const n = parseNum(mov.cant);
    if (n == null) return setErr(mov.tipo === 'entrada' ? 'Indica la cantidad que entra.' : 'Indica la cantidad contada.');
    if (n < 0 || (mov.tipo === 'entrada' && n === 0)) return setErr(mov.tipo === 'entrada' ? 'Indica la cantidad que entra.' : 'Indica la cantidad contada.');
    setBusy(true);
    try {
      if (mov.tipo === 'entrada') {
        await registrarMovimiento({ item_id: it.id, tipo: 'entrada', cantidad: n, failure_id: null, valor_unitario: null, nota: mov.nota.trim(), autor: me!.id });
        setOk(`Entrada registrada: +${num(n)} ${it.unidad}.`);
      } else {
        // La diferencia la calcula la base de datos con el stock real del momento (si otro técnico registró algo recién, igual queda bien).
        const d = await registrarConteo(it.id, n, mov.nota.trim(), me!.id);
        setOk(d === 0 ? 'El conteo coincide con el stock: no hubo que ajustar.' : `Conteo registrado: stock ajustado en ${d > 0 ? '+' : ''}${num(d)} ${it.unidad}.`);
      }
      setMov({ tipo: mov.tipo, cant: '', nota: '' }); await reloadTables(['inventory_items']);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo registrar.'); }
    finally { setBusy(false); }
  };
  const borrar = async () => {
    if (!window.confirm(`¿Eliminar definitivamente ${it.codigo}?\n\nSolo se puede eliminar un ítem sin movimientos en el kardex.`)) return;
    setBusy(true);
    try { await eliminarItem(it); await reloadTables(['inventory_items']); nav('/inventario'); } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo eliminar.'); setBusy(false); }
  };
  const exportar = () => void descargarExcel(`gmm-kardex-${it.codigo}.xlsx`, [{
    nombre: 'Kardex', anchos: [18, 28, 10, 10, 10, 36, 22],
    filas: [[`Kardex ${it.codigo} · ${it.descripcion}`], [`Ubicación: ${ubicacion(it)} · Stock actual: ${it.stock} ${it.unidad}`], [],
      ['Fecha', 'Movimiento', 'Cantidad', 'Saldo', 'Falla / OT / CAPEX', 'Nota', 'Por'],
      ...movs.map((m, k) => [fmt(m.creado), movLabel(m)[0], m.tipo === 'uso' ? '' : m.cantidad, saldos[k], falla(m.failure_id)?.numero ?? (m.work_order_id ? numeroCortoOt(m.work_order_id) : capexTxt(m.capex_project_id)), m.nota, who(m.autor)])],
  }]);

  return (
    <>
      <Top low><div><Link to="/inventario">← Repuestos y herramientas</Link><h1>{it.codigo} · {it.descripcion}</h1></div><div className="row"><Badge t={it.tipo} c="info" /><SemaforoBadge i={it} />{it.codigo_provisional && <Badge t="Código provisional" c="warn" />}</div></Top>
      {isMant && <div className="row" style={{ marginBottom: 12 }}><button className="btn sec sm" onClick={() => setEditing(!editing)}>{editing ? 'Cerrar edición' : 'Editar'}</button>
        {stockBajo(it) && <Link className="btn sec sm" to={enlaceReposicion(it.id)} title="Abre una SOLPED de abastecimiento de stock con este ítem precargado"><ShoppingCart size={14} />Solicitar reposición</Link>}
        {esGestor(me?.rol) && !loading && movs.length === 0 && <button className="btn danger sm" disabled={busy} onClick={borrar}>Eliminar</button>}</div>}
      {editing && <InventoryItemForm key={it.actualizado} item={it} onDone={() => setEditing(false)} />}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="v">{num(it.stock)} <small style={{ fontSize: 16 }}>{it.unidad}</small></div><div className="l">Stock actual</div></div>
        <div className="card"><div className="muted">Ubicación</div><b>{ubicacion(it)}</b><div className="muted" style={{ marginTop: 6 }}>Lugar · Rack · Nivel</div></div>
        <div className="card"><div className="muted">Umbrales del semáforo</div><div>Rojo ≤ {it.umbral_rojo ?? '—'} · Amarillo ≤ {it.umbral_amarillo ?? '—'}</div>{it.umbral_rojo == null && it.umbral_amarillo == null && <div className="muted">Sin definir (se definirán según criticidad)</div>}</div>
        <div className="card"><div className="muted">Valor unitario</div><b>{formatCLP(it.valor_unitario)}</b>{!esConsumible(it.tipo) && <div className="muted">Solo se menciona en fallas (no se descuenta)</div>}</div>
      </div>
      <div className="grid g2">
        <div className="card"><h2>Ficha</h2>
          <table><tbody>
            {([['Categoría general', it.categoria_general], ['Categoría particular', it.categoria_particular], ['Marca', it.marca], ['Modelo', it.modelo], ['N° serie / N° parte', it.serie_parte],
              ['Área asignada', area ? area.nombre : it.area], ['Activo relacionado', asset ? <Link to={`/activos/${asset.id}`}>{assetLabel(asset)}</Link> : it.asset_tag],
              ['Estado', it.estado], ['Proveedor habitual', it.proveedor], ['Requiere calibración', it.requiere_calibracion ? `Sí · última ${fmtDate(it.fecha_calibracion)}` : 'No'],
              ['Observaciones', it.observaciones]] as [string, React.ReactNode][]).map(([k, v]) => <tr key={k}><td className="muted">{k}</td><td>{v || '—'}</td></tr>)}
          </tbody></table>
        </div>
        <div className="card"><h2>Foto</h2>
          {esFotoReal(it.foto) ? <a href={it.foto} target="_blank" rel="noreferrer"><img className="inv-foto" src={it.foto} alt={`Foto de ${it.codigo}`} /></a>
            : <p className="muted">{it.foto ? `Sin foto cargada (el Excel indica el archivo ${it.foto}).` : 'Sin foto.'}{isMant && ' Agrégala desde Editar.'}</p>}
        </div>
      </div>

      {isMant && <div className="card form" style={{ marginTop: 16 }}><h2>Registrar movimiento</h2>
        <div className="grid g4">
          <label className="f">Tipo<select value={mov.tipo} onChange={(e) => setMov({ ...mov, tipo: e.target.value as 'entrada' | 'ajuste' })}><option value="entrada">Entrada (compra / devolución)</option><option value="ajuste">Ajuste por conteo físico</option></select></label>
          <label className="f">{mov.tipo === 'entrada' ? `Cantidad que entra (${it.unidad})` : `Cantidad contada (${it.unidad})`}<input type="number" inputMode="decimal" min="0" step="any" value={mov.cant} onChange={(e) => setMov({ ...mov, cant: e.target.value })} /></label>
          <label className="f">Nota<input value={mov.nota} placeholder="N° guía, factura, motivo…" onChange={(e) => setMov({ ...mov, nota: e.target.value })} /></label>
        </div>
        {err && <div className="alert red">{err}</div>}
        {ok && <div className="alert ok">{ok}</div>}
        <div className="row"><button className="btn sec" disabled={busy} onClick={registrar}>{busy ? 'Guardando…' : 'Registrar'}</button><span className="muted">Los consumos se registran desde el detalle de cada falla.</span></div>
      </div>}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="row"><h2>Kardex · historial de movimientos</h2><div className="sp" />{movs.length > 0 && <button className="btn ghost sm" onClick={exportar}><Download size={14} />Exportar kardex</button>}</div>
        {loadErr && <div className="alert red">{loadErr}</div>}
        <table className="stack labeled"><thead><tr><th>Fecha</th><th>Movimiento</th><th style={{ textAlign: 'right' }}>Cantidad</th><th style={{ textAlign: 'right' }}>Saldo</th><th>Falla / OT / CAPEX</th><th>Nota</th><th>Por</th></tr></thead><tbody>
          {movs.map((m, k) => { const f = falla(m.failure_id); const [t, c] = movLabel(m); return <tr key={m.id}>
            <td data-label="Fecha">{fmt(m.creado)}</td><td data-label="Movimiento"><Badge t={t} c={c} /></td>
            <td data-label="Cantidad" style={{ textAlign: 'right' }}>{m.tipo === 'uso' || (m.anula_id && m.cantidad === 0) ? '—' : `${m.cantidad > 0 ? '+' : ''}${num(m.cantidad)}`}</td>
            <td data-label="Saldo" style={{ textAlign: 'right' }}>{num(saldos[k])}</td>
            <td data-label="Falla / OT / CAPEX">{f ? <Link to={`/fallas/${f.id}`}>#{f.numero}</Link> : m.work_order_id ? <Link to={`/ordenes/${m.work_order_id}`}>{numeroCortoOt(m.work_order_id)}</Link> : m.capex_project_id ? <Link to={`/capex/${m.capex_project_id}`}>{capexTxt(m.capex_project_id)}</Link> : '—'}</td><td data-label="Nota">{m.nota || '—'}</td><td data-label="Por">{who(m.autor)}</td>
          </tr>; })}
          {loading && <tr><td className="muted" colSpan={7}>Cargando…</td></tr>}
          {!loading && !movs.length && <tr><td className="muted" colSpan={7}>Sin movimientos.</td></tr>}
        </tbody></table>
        {movs.length >= MAX_KARDEX && <p className="muted">Se muestran los últimos {MAX_KARDEX} movimientos.</p>}
      </div>
    </>
  );
}
