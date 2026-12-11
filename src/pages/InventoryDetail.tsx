import { Top } from '../components/Brand';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApp } from '../lib/app';
import { esConsumible, ubicacion } from '../lib/inventory';
import { eliminarItem, registrarMovimiento } from '../lib/inventoryDb';
import { Badge, assetLabel, fmt, fmtDate } from '../lib/ui';
import InventoryItemForm from '../components/InventoryItemForm';
import { SemaforoBadge } from './Inventory';
import type { MovTipo } from '../lib/types';

const MOV: Record<MovTipo, [string, string]> = {
  importacion: ['Importación (Excel)', 'info'], ajuste: ['Ajuste por conteo', ''], entrada: ['Entrada', 'ok'], consumo: ['Consumo en falla', 'warn'], uso: ['Uso en falla (sin descuento)', ''],
};
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 2 });

export default function InventoryDetail() {
  const { id } = useParams();
  const { data, me, can, reload } = useApp();
  const nav = useNavigate();
  const it = data.inventory_items.find((x) => x.id === id);
  const [editing, setEditing] = useState(false);
  const [mov, setMov] = useState<{ tipo: 'entrada' | 'ajuste'; cant: string; nota: string }>({ tipo: 'entrada', cant: '', nota: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  if (!it) return <div className="muted">Ítem no encontrado. <Link to="/inventario">Volver</Link></div>;
  const isMant = can('mantenimiento');
  const movs = data.inventory_movements.filter((m) => m.item_id === it.id).sort((a, b) => b.creado.localeCompare(a.creado));
  const who = (pid: string | null) => data.profiles.find((p) => p.id === pid)?.nombre ?? '—';
  const falla = (fid: string | null) => data.failures.find((f) => f.id === fid);
  const asset = data.assets.find((a) => it.asset_tag && a.tag === it.asset_tag);
  // Saldo después de cada movimiento (el kardex se lista del más nuevo al más antiguo).
  let saldo = it.stock; const saldos = movs.map((m) => { const s = saldo; saldo -= m.cantidad; return s; });

  const registrar = async () => {
    setErr('');
    const n = Number(mov.cant.replace(',', '.'));
    if (mov.cant.trim() === '' || Number.isNaN(n) || n < 0 || (mov.tipo === 'entrada' && n === 0)) return setErr(mov.tipo === 'entrada' ? 'Indica la cantidad que entra.' : 'Indica la cantidad contada.');
    const delta = mov.tipo === 'entrada' ? n : n - it.stock;
    if (delta === 0) return setErr('El conteo coincide con el stock actual: no hay nada que ajustar.');
    setBusy(true);
    try {
      await registrarMovimiento({ item_id: it.id, tipo: mov.tipo, cantidad: delta, failure_id: null, valor_unitario: null, nota: mov.nota.trim() || (mov.tipo === 'ajuste' ? `Conteo: ${num(n)}` : ''), autor: me!.id });
      setMov({ tipo: mov.tipo, cant: '', nota: '' }); await reload();
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo registrar.'); }
    finally { setBusy(false); }
  };
  const borrar = async () => {
    if (!window.confirm(`¿Eliminar definitivamente ${it.codigo} y su historial de movimientos (${movs.length})?\n\nSi fue usado en fallas, desaparecerá de ellas.`)) return;
    setBusy(true);
    try { await eliminarItem(it); await reload(); nav('/inventario'); } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo eliminar.'); setBusy(false); }
  };

  return (
    <div style={{ maxWidth: 900 }}>
      <Top low><div><Link to="/inventario">← Inventario</Link><h1>{it.codigo} · {it.descripcion}</h1></div><div className="row"><Badge t={it.tipo} c="info" /><SemaforoBadge i={it} />{it.codigo_provisional && <Badge t="Código provisional" c="warn" />}</div></Top>
      {isMant && <div className="row" style={{ marginBottom: 12 }}><button className="btn sec sm" onClick={() => setEditing(!editing)}>{editing ? 'Cerrar edición' : 'Editar'}</button>{me?.rol === 'admin' && <button className="btn danger sm" disabled={busy} onClick={borrar}>Eliminar</button>}</div>}
      {editing && <InventoryItemForm key={it.actualizado} item={it} onDone={() => setEditing(false)} />}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="v">{num(it.stock)} <small style={{ fontSize: 16 }}>{it.unidad}</small></div><div className="l">Stock actual</div></div>
        <div className="card"><div className="muted">Ubicación</div><b>{ubicacion(it)}</b><div className="muted" style={{ marginTop: 6 }}>Lugar · Rack · Nivel</div></div>
        <div className="card"><div className="muted">Umbrales del semáforo</div><div>Rojo ≤ {it.umbral_rojo ?? '—'} · Amarillo ≤ {it.umbral_amarillo ?? '—'}</div>{it.umbral_rojo == null && it.umbral_amarillo == null && <div className="muted">Sin definir (se definirán según criticidad)</div>}</div>
        <div className="card"><div className="muted">Valor unitario</div><b>{it.valor_unitario == null ? '—' : `$${it.valor_unitario.toLocaleString('es-CL')}`}</b>{!esConsumible(it.tipo) && <div className="muted">Solo se menciona en fallas (no se descuenta)</div>}</div>
      </div>
      <div className="card form">
        <div className="grid g4">
          {([['Categoría general', it.categoria_general], ['Categoría particular', it.categoria_particular], ['Marca', it.marca], ['Modelo', it.modelo], ['N° serie / N° parte', it.serie_parte], ['Área asignada', it.area], ['Estado', it.estado], ['Proveedor habitual', it.proveedor], ['Requiere calibración', it.requiere_calibracion ? `Sí · última ${fmtDate(it.fecha_calibracion)}` : 'No'], ['Foto (archivo)', it.foto]] as const).map(([l, v]) => <div key={l}><div className="muted">{l}</div>{v || '—'}</div>)}
          <div><div className="muted">TAG activo relacionado</div>{asset ? <Link to={`/activos/${asset.id}`}>{assetLabel(asset)}</Link> : it.asset_tag || '—'}</div>
        </div>
        {it.observaciones && <div><b>Observaciones:</b> {it.observaciones}</div>}
      </div>

      {isMant && <div className="card form" style={{ marginTop: 16 }}><h2>Registrar movimiento</h2>
        <div className="grid g4">
          <label className="f">Tipo<select value={mov.tipo} onChange={(e) => setMov({ ...mov, tipo: e.target.value as 'entrada' | 'ajuste' })}><option value="entrada">Entrada (compra / devolución)</option><option value="ajuste">Ajuste por conteo físico</option></select></label>
          <label className="f">{mov.tipo === 'entrada' ? `Cantidad que entra (${it.unidad})` : `Cantidad contada (${it.unidad})`}<input type="number" min="0" step="any" value={mov.cant} onChange={(e) => setMov({ ...mov, cant: e.target.value })} /></label>
          <label className="f">Nota<input value={mov.nota} placeholder="N° guía, factura, motivo…" onChange={(e) => setMov({ ...mov, nota: e.target.value })} /></label>
        </div>
        {err && <div className="alert red">{err}</div>}
        <div className="row"><button className="btn sec" disabled={busy} onClick={registrar}>Registrar</button><span className="muted">Los consumos se registran desde el detalle de cada falla.</span></div>
      </div>}

      <div className="card" style={{ marginTop: 16 }}><h2>Kardex · historial de movimientos</h2>
        <table className="stack labeled"><thead><tr><th>Fecha</th><th>Movimiento</th><th style={{ textAlign: 'right' }}>Cantidad</th><th style={{ textAlign: 'right' }}>Saldo</th><th>Falla</th><th>Nota</th><th>Por</th></tr></thead><tbody>
          {movs.map((m, k) => { const f = falla(m.failure_id); return <tr key={m.id}>
            <td data-label="Fecha">{fmt(m.creado)}</td><td data-label="Movimiento"><Badge t={MOV[m.tipo][0]} c={MOV[m.tipo][1]} /></td>
            <td data-label="Cantidad" style={{ textAlign: 'right' }}>{m.tipo === 'uso' ? '—' : `${m.cantidad > 0 ? '+' : ''}${num(m.cantidad)}`}</td>
            <td data-label="Saldo" style={{ textAlign: 'right' }}>{num(saldos[k])}</td>
            <td data-label="Falla">{f ? <Link to={`/fallas/${f.id}`}>#{f.numero}</Link> : '—'}</td><td data-label="Nota">{m.nota || '—'}</td><td data-label="Por">{who(m.autor)}</td>
          </tr>; })}
          {!movs.length && <tr><td className="muted" colSpan={7}>Sin movimientos.</td></tr>}
        </tbody></table>
      </div>
    </div>
  );
}
