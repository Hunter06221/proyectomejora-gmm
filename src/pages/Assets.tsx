import { Top } from '../components/Brand';
import AssetsImport from '../components/AssetsImport';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, Plus, QrCode, Upload } from 'lucide-react';
import { useApp } from '../lib/app';
import { insert, uid, update } from '../lib/db';
import { descargarActivosExcel } from '../lib/assetsExcel';
import { esGestor, esMantencion } from '../lib/roles';
import { AssetBadge, Badge } from '../lib/ui';
import type { Area, Asset, AssetStatus } from '../lib/types';
import { areaAndDescendants, areaOptions, areaLabel, childrenOf, esAreaMadre } from '../lib/areas';

const blank = (): Asset => ({ id: uid(), parent_id: null, area_id: null, tag: '', tipo: '', marca: '', modelo: '', serie: '', anio_fab: null, estado: 'operativo', criticidad: '', diagnostico: '', es_componente: false });

export default function Assets() {
  const { data, me, reload } = useApp();
  const gestor = esGestor(me?.rol);
  const mant = esMantencion(me?.rol);
  const [q, setQ] = useState(''); const [area, setArea] = useState(''); const [sp] = useSearchParams(); const [st, setSt] = useState(sp.get('estado') ?? '');
  const [edit, setEdit] = useState<Asset | null>(null);
  const [imp, setImp] = useState(false);
  const [expBusy, setExpBusy] = useState(false);
  const [expErr, setExpErr] = useState('');
  const [saveErr, setSaveErr] = useState('');
  const [view, setView] = useState<'arbol' | 'tabla'>('arbol');
  const match = (a: Asset) => (!area || (!!a.area_id && areaAndDescendants(area, data.areas).has(a.area_id))) && (!st || a.estado === st)
    && (!q || `${a.tag} ${a.tipo} ${a.marca} ${a.modelo} ${a.serie}`.toLowerCase().includes(q.toLowerCase()));
  const kids = useMemo(() => {
    const m = new Map<string | null, Asset[]>();
    data.assets.forEach((a) => m.set(a.parent_id, [...(m.get(a.parent_id) ?? []), a]));
    return m;
  }, [data.assets]);
  const filtering = !!(q || area || st);

  const Node = ({ a }: { a: Asset }) => {
    const c = kids.get(a.id) ?? [];
    return (
      <li>
        <div className="node">
          <Link to={`/activos/${a.id}`}><b>{a.tag || 'S/TAG'}</b></Link>
          <span>{a.tipo} {a.marca} {a.modelo}</span><AssetBadge s={a.estado} />
          {a.criticidad && <Badge t={a.criticidad} c="info" />}
          {a.es_componente && <Badge t="componente" />}
        </div>
        {c.length > 0 && <ul>{c.map((x) => <Node key={x.id} a={x} />)}</ul>}
      </li>
    );
  };

  const save = async () => {
    if (!gestor || !edit) return;
    if (edit.area_id && esAreaMadre(edit.area_id, data.areas)) {
      const ar = data.areas.find((x) => x.id === edit.area_id);
      const subs = childrenOf(edit.area_id, data.areas).map((c) => c.nombre).join(', ');
      setSaveErr(`«${ar?.nombre ?? 'Esa área'}» agrupa subáreas; elige una subárea (${subs}).`);
      return;
    }
    setSaveErr('');
    try {
      const exists = data.assets.some((a) => a.id === edit.id);
      if (exists) await update('assets', edit.id, edit); else await insert('assets', edit);
      setEdit(null); await reload();
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : 'No se pudo guardar el activo.');
    }
  };

  const exportar = async () => {
    if (!mant) return;
    setExpErr(''); setExpBusy(true);
    try { await descargarActivosExcel(data.assets, data.areas, window.location.origin); }
    catch (e) { setExpErr(e instanceof Error ? e.message : 'No se pudo exportar el listado.'); }
    finally { setExpBusy(false); }
  };

  const AreaNode = (ar: Area, depth: number): React.ReactNode => {
    const ids = areaAndDescendants(ar.id, data.areas);
    const total = roots.filter((a) => a.area_id && ids.has(a.area_id)).length;
    const rs = roots.filter((a) => a.area_id === ar.id);
    return total ? <details key={ar.id} open style={depth ? { marginLeft: 16 } : undefined}><summary style={{ cursor: 'pointer', padding: '6px 0' }}><h3 style={{ display: 'inline' }}>{ar.nombre} <span className="muted">({total})</span></h3></summary>
      {childrenOf(ar.id, data.areas).map((c) => AreaNode(c, depth + 1))}
      {rs.length > 0 && <ul>{rs.map((a) => <Node key={a.id} a={a} />)}</ul>}</details> : null;
  };
  const areaName = (id: string | null) => data.areas.find((a) => a.id === id)?.nombre ?? '—';
  const roots = (kids.get(null) ?? []);

  return (
    <>
      <Top><h1>Activos</h1>
        <div className="row">
          <button className="btn sec" onClick={() => setView(view === 'arbol' ? 'tabla' : 'arbol')}>{view === 'arbol' ? 'Ver tabla' : 'Ver árbol'}</button>
          {mant && <Link className="btn sec" to="/etiquetas"><QrCode size={16} />Etiquetas QR</Link>}
          {mant && <button className="btn sec" disabled={expBusy} onClick={() => void exportar()}><Download size={16} />{expBusy ? 'Exportando…' : 'Exportar Excel'}</button>}
          {gestor && <button className="btn sec" onClick={() => { setImp((v) => !v); setEdit(null); }}><Upload size={16} />Importar Excel</button>}
          {gestor && <button className="btn accent" onClick={() => { setSaveErr(''); setImp(false); setEdit(blank()); }}><Plus size={16} />Nuevo activo / componente</button>}
        </div>
      </Top>
      {expErr && <div className="alert red" style={{ marginBottom: 16 }}>{expErr}</div>}
      <div className="card row" style={{ marginBottom: 16 }}>
        <input style={{ maxWidth: 260 }} placeholder="Buscar TAG, tipo, marca…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select style={{ maxWidth: 200 }} value={area} onChange={(e) => setArea(e.target.value)}><option value="">Todas las áreas</option>{areaOptions(data.areas).map((o) => <option key={o.area.id} value={o.area.id}>{areaLabel(o)}</option>)}</select>
        <select style={{ maxWidth: 200 }} value={st} onChange={(e) => setSt(e.target.value)}><option value="">Todos los estados</option><option value="operativo">Operativo</option><option value="fuera_servicio">Fuera de servicio</option><option value="en_mantencion">En mantención</option><option value="standby">Standby</option><option value="desincorporado">Desincorporado</option></select>
        <span className="muted">{data.assets.filter(match).length} de {data.assets.length}</span>
      </div>

      {gestor && imp && <AssetsImport onClose={() => setImp(false)} />}

      {gestor && edit && (
        <div className="card form" style={{ marginBottom: 16 }}>
          <h2>{data.assets.some((a) => a.id === edit.id) ? 'Editar activo' : 'Nuevo activo'}</h2>
          {saveErr && <div className="alert red">{saveErr}</div>}
          <div className="grid g4">
            {(['tag', 'tipo', 'marca', 'modelo', 'serie'] as const).map((k) => <label key={k} className="f">{k.toUpperCase()}<input value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></label>)}
            <label className="f">Año fabricación<input type="number" value={edit.anio_fab ?? ''} onChange={(e) => setEdit({ ...edit, anio_fab: e.target.value ? Number(e.target.value) : null })} /></label>
            <label className="f">Criticidad<input value={edit.criticidad} placeholder="A1…C3" onChange={(e) => setEdit({ ...edit, criticidad: e.target.value })} /></label>
            <label className="f">Área<select value={edit.area_id ?? ''} onChange={(e) => setEdit({ ...edit, area_id: e.target.value || null })}><option value="">—</option>{areaOptions(data.areas).map((o) => <option key={o.area.id} value={o.area.id} disabled={esAreaMadre(o.area.id, data.areas)}>{areaLabel(o)}{esAreaMadre(o.area.id, data.areas) ? ' (elige subárea)' : ''}</option>)}</select></label>
            <label className="f">Estado<select value={edit.estado} onChange={(e) => setEdit({ ...edit, estado: e.target.value as AssetStatus })}><option value="operativo">Operativo</option><option value="fuera_servicio">Fuera de servicio</option><option value="en_mantencion">En mantención</option><option value="standby">Standby</option><option value="desincorporado">Desincorporado</option></select></label>
            <label className="f">Anidar bajo<select value={edit.parent_id ?? ''} onChange={(e) => setEdit({ ...edit, parent_id: e.target.value || null })}><option value="">(ninguno · activo raíz)</option>{data.assets.filter((a) => a.id !== edit.id).map((a) => <option key={a.id} value={a.id}>{a.tag || 'S/TAG'} · {a.tipo}</option>)}</select></label>
          </div>
          <label className="f">Diagnóstico / notas<textarea value={edit.diagnostico} onChange={(e) => setEdit({ ...edit, diagnostico: e.target.value })} /></label>
          <label className="row"><input type="checkbox" style={{ width: 'auto' }} checked={edit.es_componente} onChange={(e) => setEdit({ ...edit, es_componente: e.target.checked })} />Es un componente (parte de otro activo)</label>
          <div className="row"><button className="btn" onClick={() => void save()}>Guardar</button><button className="btn ghost" onClick={() => { setSaveErr(''); setEdit(null); }}>Cancelar</button></div>
        </div>
      )}

      <div className="card">
        {view === 'arbol' && !filtering ? (
          <div className="tree">
            {data.areas.filter((ar) => !ar.parent_id).map((ar) => AreaNode(ar, 0))}
            {roots.filter((a) => !a.area_id).length > 0 && <ul>{roots.filter((a) => !a.area_id).map((a) => <Node key={a.id} a={a} />)}</ul>}
          </div>
        ) : (
          <table className="stack"><thead><tr><th>TAG</th><th>Equipo</th><th>Área</th><th>Estado</th><th>Crit.</th><th /></tr></thead><tbody>
            {data.assets.filter(match).map((a) => (
              <tr key={a.id}><td><Link to={`/activos/${a.id}`}><b>{a.tag || 'S/TAG'}</b></Link></td><td>{a.tipo} {a.marca} {a.modelo}</td><td>{areaName(a.area_id)}</td><td><AssetBadge s={a.estado} /></td><td>{a.criticidad}</td>
                <td>{gestor && <button className="btn ghost sm" onClick={() => { setSaveErr(''); setImp(false); setEdit(a); }}>Editar</button>}</td></tr>
            ))}
          </tbody></table>
        )}
      </div>
    </>
  );
}
