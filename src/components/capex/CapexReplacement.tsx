import { useState } from 'react';
import { Link } from 'react-router-dom';
import { QrCode } from 'lucide-react';
import { useApp } from '../../lib/app';
import { uid } from '../../lib/db';
import { ESTADO_ANTIGUO, nuevoActivoDesde, validarReemplazo } from '../../lib/capex';
import { ejecutarReemplazo } from '../../lib/capexDb';
import { ASSET_STATUS, AssetBadge, assetLabel } from '../../lib/ui';
import type { Asset, AssetStatus, CapexProject } from '../../lib/types';
import { areaLabel, areaOptions, esAreaMadre } from '../../lib/areas';

/**
 * Reemplazo de activo guiado: estado final del equipo antiguo, activo nuevo (se crea aquí con área y tipo del antiguo, o se vincula uno existente)
 * y ejecución atómica. El nuevo queda con su propio historial desde cero y la alerta «Tag/QR pendiente».
 */
export default function CapexReplacement({ p, edit }: { p: CapexProject; edit: boolean }) {
  const { data, reloadTables } = useApp();
  const old = data.assets.find((a) => a.id === p.asset_id);
  const hecho = p.replacement_asset_id ? data.assets.find((a) => a.id === p.replacement_asset_id) : undefined;
  const [estado, setEstado] = useState<AssetStatus>('desincorporado');
  const [modo, setModo] = useState<'crear' | 'vincular'>('crear');
  const [nuevo, setNuevo] = useState<Asset>(() => nuevoActivoDesde(old, uid(), p.area_id));
  const [existente, setExistente] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const candidatos = data.assets.filter((a) => a.id !== p.asset_id && !a.replaces_asset_id && a.estado !== 'desincorporado').sort((a, b) => a.tag.localeCompare(b.tag));

  if (hecho) return (
    <div className="card" style={{ marginTop: 16 }}><h2>Reemplazo de activo</h2>
      <div className="alert ok" style={{ marginTop: 8 }}>Reemplazo ejecutado: {old ? <Link to={`/activos/${old.id}`}>{assetLabel(old)}</Link> : 'equipo antiguo'} {old && <AssetBadge s={old.estado} />} → <Link to={`/activos/${hecho.id}`}>{assetLabel(hecho)}</Link></div>
      {hecho.qr_pendiente && <div className="alert red" style={{ marginTop: 8 }}><QrCode size={14} /> Tag/QR pendiente para el activo nuevo. <Link to={`/activos/${hecho.id}#qr`}>Generar e imprimir etiqueta →</Link></div>}
    </div>
  );
  if (!edit) return <div className="card" style={{ marginTop: 16 }}><h2>Reemplazo de activo</h2><p className="muted">Aún no se ejecuta el reemplazo{old ? ` de ${assetLabel(old)}` : ''}.</p></div>;

  const ejecutar = async () => {
    setErr('');
    const nid = modo === 'crear' ? nuevo.id : existente || null;
    const v = validarReemplazo(p, estado, nid);
    if (v) return setErr(v);
    if (modo === 'crear' && (!nuevo.tipo.trim() || !nuevo.tag.trim())) return setErr('Indica al menos TAG y tipo del activo nuevo.');
    const areaNuevo = modo === 'crear' ? nuevo.area_id : data.assets.find((a) => a.id === existente)?.area_id ?? null;
    if (areaNuevo && esAreaMadre(areaNuevo, data.areas)) return setErr(`El área «${data.areas.find((a) => a.id === areaNuevo)?.nombre ?? ''}» agrupa subáreas; elige una subárea para el activo nuevo.`);
    const nombre = modo === 'crear' ? `${nuevo.tag} · ${nuevo.tipo}` : assetLabel(data.assets.find((a) => a.id === existente));
    if (!window.confirm(`¿Ejecutar el reemplazo?\n\n• ${assetLabel(old)} quedará «${ASSET_STATUS[estado][0]}».\n• ${nombre} lo reemplaza, con su propio historial desde cero.\n• Se activará la alerta de Tag/QR pendiente del nuevo activo.`)) return;
    setBusy(true);
    try {
      // Atómico en BD: el activo nuevo se crea dentro de la misma transacción del reemplazo.
      await ejecutarReemplazo(p, estado, nid!, modo === 'crear' ? { ...nuevo, id: nid!, tag: nuevo.tag.trim(), tipo: nuevo.tipo.trim() } : null);
      await reloadTables(['assets', 'capex_projects']);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo ejecutar el reemplazo.'); } finally { setBusy(false); }
  };

  return (
    <div className="card form" style={{ marginTop: 16 }}><h2>Reemplazo de activo</h2>
      {!old ? <div className="alert">Indica en el proyecto (Editar) el activo que se reemplaza.</div> : <>
        <div><span className="muted">Equipo antiguo:</span> <Link to={`/activos/${old.id}`}>{assetLabel(old)}</Link> <AssetBadge s={old.estado} /></div>
        <label className="f" style={{ maxWidth: 320 }}>El equipo antiguo queda<select value={estado} onChange={(e) => setEstado(e.target.value as AssetStatus)}>{ESTADO_ANTIGUO.map((s) => <option key={s} value={s}>{ASSET_STATUS[s][0]}</option>)}</select></label>
        <div className="row">
          <button type="button" className={`btn sm ${modo === 'crear' ? '' : 'ghost'}`} aria-pressed={modo === 'crear'} onClick={() => setModo('crear')}>Crear activo nuevo</button>
          <button type="button" className={`btn sm ${modo === 'vincular' ? '' : 'ghost'}`} aria-pressed={modo === 'vincular'} onClick={() => setModo('vincular')}>Vincular uno existente</button>
        </div>
        {modo === 'crear' ? <div className="grid g4">
          {(['tag', 'tipo', 'marca', 'modelo', 'serie'] as const).map((k) => <label key={k} className="f">{k.toUpperCase()}<input value={nuevo[k]} onChange={(e) => setNuevo({ ...nuevo, [k]: e.target.value })} /></label>)}
          <label className="f">Año fabricación<input type="number" value={nuevo.anio_fab ?? ''} onChange={(e) => setNuevo({ ...nuevo, anio_fab: e.target.value ? Number(e.target.value) : null })} /></label>
          <label className="f">Criticidad<input value={nuevo.criticidad} onChange={(e) => setNuevo({ ...nuevo, criticidad: e.target.value })} /></label>
          <label className="f">Área<select value={nuevo.area_id ?? ''} onChange={(e) => setNuevo({ ...nuevo, area_id: e.target.value || null })}><option value="">—</option>{areaOptions(data.areas).map((o) => <option key={o.area.id} value={o.area.id} disabled={esAreaMadre(o.area.id, data.areas)}>{areaLabel(o)}{esAreaMadre(o.area.id, data.areas) ? ' (elige subárea)' : ''}</option>)}</select></label>
        </div> : <label className="f" style={{ maxWidth: 420 }}>Activo nuevo<select value={existente} onChange={(e) => setExistente(e.target.value)}><option value="">—</option>{candidatos.map((a) => <option key={a.id} value={a.id}>{assetLabel(a)}</option>)}</select></label>}
        <p className="muted">Ambos equipos hacen la misma función pero funcionan distinto: el nuevo parte con historial limpio y queda enlazado como «Reemplaza a» / «Reemplazado por».</p>
        {err && <div className="alert red">{err}</div>}
        <div className="row"><button className="btn accent" disabled={busy} onClick={() => void ejecutar()}>{busy ? 'Ejecutando…' : 'Ejecutar reemplazo'}</button></div>
      </>}
    </div>
  );
}
