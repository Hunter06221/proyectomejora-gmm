import { Top } from '../components/Brand';
import { useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { useApp } from '../lib/app';
import { availability, downtimeHours, mtbf, mttr } from '../lib/kpi';
import { costosPeriodoPorActivo } from '../lib/preventive';
import { avgResponse, areaOfAsset, makeSchedOf } from '../lib/schedule';
import { SCHEDULE_TEXT } from '../config/schedules';
import { assetLabel, hrs } from '../lib/ui';
import { useValorFallas, useValorOrdenes } from '../lib/inventoryDb';

const iso = (d: Date) => d.toISOString().slice(0, 10);

export default function Reports() {
  const { data } = useApp();
  const [from, setFrom] = useState(iso(new Date(Date.now() - 90 * 86400000)));
  const [to, setTo] = useState(iso(new Date()));
  const [area, setArea] = useState('');
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const f0 = new Date(`${from}T00:00:00`), t0 = new Date(`${to}T23:59:59`);
  const schedOf = makeSchedOf(data.assets, data.areas); const now = new Date();
  const inArea = (assetId: string) => !area || areaOfAsset(assetId, data.assets) === area;
  const fs = data.failures.filter((f) => { const d = new Date(f.creado); return d >= f0 && d <= t0 && inArea(f.asset_id); });
  const wos = data.work_orders.filter((w) => { const d = new Date(w.creado); return d >= f0 && d <= t0 && inArea(w.asset_id); });
  const M = mttr(fs, schedOf), B = mtbf(fs, f0, t0, now, schedOf), D = availability(B, M), R = avgResponse(fs, schedOf);
  const valorFallas = useValorFallas(); // repuestos consumidos: columna aparte, no se suma al costo de documentos
  const valorOrdenes = useValorOrdenes();
  const repFailOf = (fid: string) => valorFallas.get(fid)?.valor ?? 0;
  const repWoOf = (wid: string) => valorOrdenes.get(wid)?.valor ?? 0;

  const periodFailureIds = new Set(fs.map((f) => f.id));
  const costosByAsset = costosPeriodoPorActivo(data.cost_docs, periodFailureIds, data.failures, data.work_orders, from, to);

  const rows = data.assets
    .filter((a) => inArea(a.id))
    .map((a) => {
      const x = fs.filter((f) => f.asset_id === a.id);
      const ws = wos.filter((w) => w.asset_id === a.id);
      const cost = costosByAsset.get(a.id) ?? 0;
      const rep = x.reduce((s, f) => s + repFailOf(f.id), 0) + ws.reduce((s, w) => s + repWoOf(w.id), 0);
      return {
        a,
        n: x.length,
        down: x.reduce((s, f) => s + downtimeHours(f, now, schedOf(f)), 0),
        mttr: mttr(x, schedOf),
        mtbf: mtbf(x, f0, t0, now, schedOf),
        resp: avgResponse(x, schedOf),
        cost,
        rep,
      };
    })
    .filter((r) => r.n > 0 || r.cost > 0 || r.rep > 0)
    .sort((x, y) => y.n - x.n || y.cost - x.cost);

  const totalN = rows.reduce((s, r) => s + r.n, 0) || 1;
  let acc = 0;

  const csv = () => {
    const head = 'TAG,Equipo,Fallas,Detencion_h_habiles,MTTR_h_habiles,MTBF_h_habiles,Respuesta_h_habiles,Costo_CLP,Repuestos_CLP';
    const body = rows.map((r) => [r.a.tag, `${r.a.tipo} ${r.a.marca}`, r.n, r.down.toFixed(1), r.mttr?.toFixed(1) ?? '', r.mtbf?.toFixed(1) ?? '-', r.resp?.toFixed(1) ?? '-', r.cost, Math.round(r.rep)].join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([`${head}\n${body}`], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `gmm-reporte-${from}_${to}.csv` }).click();
  };

  const exportExcel = async () => {
    setExportingXlsx(true);
    try {
      const { downloadReportExcel } = await import('../lib/reportsExcel');
      downloadReportExcel({ data, from, to, valorFallas, valorOrdenes });
    } finally {
      setExportingXlsx(false);
    }
  };

  return (
    <>
      <Top>
        <h1>Reportes</h1>
        <div className="row" style={{ gap: 8 }}>
          <button
            className="btn"
            onClick={exportExcel}
            disabled={exportingXlsx}
            title="Descarga un libro Excel con todas las áreas del periodo, filtros por área, confiabilidad y gráficos"
          >
            <FileSpreadsheet size={16} />{exportingXlsx ? 'Generando Excel…' : 'Exportar Excel'}
          </button>
          <button className="btn sec" onClick={csv}><Download size={16} />Exportar CSV</button>
        </div>
      </Top>
      <div className="card row" style={{ marginBottom: 16 }}>
        <label className="f">Desde<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="f">Hasta<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="f">Área<select value={area} onChange={(e) => setArea(e.target.value)}><option value="">Todas</option>{data.areas.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}</select></label>
      </div>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="v">{fs.length}</div><div className="l">Fallas</div></div>
        <div className="card kpi"><div className="v">{hrs(M)}</div><div className="l">MTTR (h hábiles)</div></div>
        <div className="card kpi"><div className="v">{hrs(B)}</div><div className="l">MTBF (h hábiles)</div></div>
        <div className="card kpi"><div className="v">{hrs(R)}</div><div className="l">Respuesta Mantención (h hábiles)</div></div>
        <div className="card kpi"><div className="v">{D == null ? '—' : `${D.toFixed(1)}%`}</div><div className="l">Disponibilidad</div></div>
        <div className="card kpi"><div className="v">{hrs(rows.reduce((s, r) => s + r.down, 0))}</div><div className="l">Horas detenidas (hábiles)</div></div>
        <div className="card kpi"><div className="v">${rows.reduce((s, r) => s + r.cost, 0).toLocaleString('es-CL')}</div><div className="l">Costo (fallas + OT)</div></div>
        <div className="card kpi"><div className="v">${Math.round(rows.reduce((s, r) => s + r.rep, 0)).toLocaleString('es-CL')}</div><div className="l">Valor repuestos consumidos (aparte)</div></div>
      </div>
      <div className="card"><h2>Pareto de fallas y costos por activo</h2>
        <table className="stack"><thead><tr><th>Activo</th><th>Fallas</th><th>% acum.</th><th>Detención</th><th>MTTR</th><th title="Requiere al menos 2 fallas con detención en el equipo">MTBF</th><th title="Horas hábiles entre el reporte y el inicio de la solución">Respuesta</th><th>Costo</th><th title="Valor de repuestos e insumos consumidos (aparte del costo de documentos)">Repuestos</th></tr></thead><tbody>
          {rows.map((r) => { acc += r.n; return <tr key={r.a.id}><td>{assetLabel(r.a)}</td><td>{r.n}</td><td><div className="bar" style={{ minWidth: 80 }}><i style={{ width: `${(acc / totalN) * 100}%` }} /></div>{((acc / totalN) * 100).toFixed(0)}%</td><td>{hrs(r.down)}</td><td>{hrs(r.mttr)}</td><td>{hrs(r.mtbf)}</td><td>{hrs(r.resp)}</td><td>${r.cost.toLocaleString('es-CL')}</td><td>${Math.round(r.rep).toLocaleString('es-CL')}</td></tr>; })}
          {!rows.length && <tr><td className="muted" colSpan={9}>Sin fallas ni costos en el periodo.</td></tr>}
        </tbody></table>
        <p className="muted" style={{ marginTop: 8 }}>Todas las horas son <b>hábiles</b> según el horario de cada área. {SCHEDULE_TEXT} No se consideran feriados. El MTBF se calcula solo en equipos con al menos 2 fallas con detención en el periodo; si no, se muestra «—». Los costos incluyen documentos asociados a fallas y a órdenes de trabajo preventivas del periodo, sin duplicarse.</p>
      </div>
    </>
  );
}
