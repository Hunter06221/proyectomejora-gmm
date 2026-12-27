import { Top } from '../components/Brand';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useApp } from '../lib/app';
import { areaOfAsset } from '../lib/schedule';
import { FAIL_STATUS, FailBadge, KindBadge, SevBadge, assetLabel, fmt } from '../lib/ui';
import { areaAndDescendants, areaOptions, areaLabel } from '../lib/areas';

export default function Failures() {
  const { data, can, me } = useApp();
  const [sts, setSts] = useState<string[]>([]); const [sev, setSev] = useState(''); const [kind, setKind] = useState(''); const [area, setArea] = useState('');
  // El área de una falla es la de su equipo (los componentes heredan la de su equipo).
  const areaName = (assetId: string) => data.areas.find((x) => x.id === areaOfAsset(assetId, data.assets))?.nombre;
  const rows = [...data.failures].filter((f) => (!sts.length || sts.includes(f.estado)) && (!sev || f.severidad === sev) && (!kind || (f.tipo ?? 'falla') === kind) && (!area || areaAndDescendants(area, data.areas).has(areaOfAsset(f.asset_id, data.assets) ?? ''))).sort((a, b) => b.creado.localeCompare(a.creado));
  return (
    <>
      <Top><h1>Fallas y hallazgos</h1>{can('supervisor', 'mantenimiento') && <Link className="btn accent" to="/fallas/nueva"><Plus size={16} />Reportar falla/hallazgo</Link>}</Top>
      <div className="card row" style={{ marginBottom: 16 }}>
        <details className="multi">
          <summary>{sts.length ? sts.map((k) => FAIL_STATUS[k as keyof typeof FAIL_STATUS][0]).join(', ') : 'Todos los estados'}</summary>
          <div className="multi-menu">
            {(Object.keys(FAIL_STATUS) as (keyof typeof FAIL_STATUS)[]).map((k) => <label key={k}><input type="checkbox" checked={sts.includes(k)} onChange={(e) => setSts(e.target.checked ? [...sts, k] : sts.filter((x) => x !== k))} />{FAIL_STATUS[k][0]}</label>)}
            {sts.length > 0 && <button type="button" className="btn sec" onClick={() => setSts([])}>Limpiar</button>}
          </div>
        </details>
        <select style={{ maxWidth: 200 }} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Fallas y hallazgos</option><option value="falla">Fallas</option><option value="hallazgo">Hallazgos</option></select>
        <select style={{ maxWidth: 200 }} value={area} onChange={(e) => setArea(e.target.value)}><option value="">Todas las áreas</option>{areaOptions(data.areas).map((o) => <option key={o.area.id} value={o.area.id}>{areaLabel(o)}</option>)}</select>
        <select style={{ maxWidth: 200 }} value={sev} onChange={(e) => setSev(e.target.value)}><option value="">Toda severidad</option><option value="urgente">Urgente</option><option value="informativo">Informativo</option></select>
      </div>
      <div className="card"><table className="stack"><thead><tr><th>N°</th><th>Fecha</th><th>Área</th><th>Equipo</th><th>Descripción</th><th>Clase</th><th>Tipo</th><th>Status</th><th>Encargado</th></tr></thead><tbody>
        {rows.map((f) => (
          <tr key={f.id} className="click"><td><Link to={`/fallas/${f.id}`}>{f.numero}</Link></td><td>{fmt(f.creado)}</td><td>{areaName(f.asset_id)}</td><td>{assetLabel(data.assets.find((a) => a.id === f.asset_id))}</td><td>{f.descripcion.slice(0, 80)}</td><td><KindBadge k={f.tipo} /></td><td><SevBadge s={f.severidad} /></td><td><FailBadge s={f.estado} /></td><td>{data.profiles.find((p) => p.id === f.encargado_id)?.nombre ?? '—'}{f.reportado_por === me?.id && ' · (reportada por mí)'}</td></tr>
        ))}
        {!rows.length && <tr><td className="muted">Sin resultados.</td></tr>}
      </tbody></table></div>
    </>
  );
}
