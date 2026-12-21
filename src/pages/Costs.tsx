import { Top } from '../components/Brand';
import { Link } from 'react-router-dom';
import { useApp } from '../lib/app';
import { costoAssetId } from '../lib/preventive';
import { assetLabel, fmtDate } from '../lib/ui';
import { useValorFallas, useValorOrdenes } from '../lib/inventoryDb';

export default function Costs() {
  const { data } = useApp();
  const fail = (id: string | null) => data.failures.find((f) => f.id === id);
  const woOf = (id: string | null) => data.work_orders.find((w) => w.id === id);
  const planOf = (id: string | null) => data.plans.find((p) => p.id === id);

  const byAsset = new Map<string, number>();
  data.cost_docs.forEach((c) => {
    const aid = costoAssetId(c, data.failures, data.work_orders);
    if (aid) byAsset.set(aid, (byAsset.get(aid) ?? 0) + c.monto);
  });
  const total = data.cost_docs.reduce((s, c) => s + c.monto, 0);

  // Valor de repuestos consumidos en fallas y OT: se muestra aparte y nunca se suma al total de documentos.
  const valorFallas = useValorFallas();
  const valorOrdenes = useValorOrdenes();
  const repuestos = [...valorFallas.values()].reduce((s, v) => s + v.valor, 0)
    + [...valorOrdenes.values()].reduce((s, v) => s + v.valor, 0);

  return (
    <>
      <Top><h1>Costos</h1></Top>
      <div className="grid g2">
        <div className="card kpi">
          <div className="v">${total.toLocaleString('es-CL')}</div>
          <div className="l">Total documentos asociados</div>
          <div className="muted" style={{ marginTop: 10 }}>
            Valor de repuestos consumidos: <b>${Math.round(repuestos).toLocaleString('es-CL')}</b> <span>(aparte, no se suma al total)</span>
          </div>
        </div>
        <div className="card">
          <h2>Por activo</h2>
          <table>
            <tbody>
              {[...byAsset].sort((a, b) => b[1] - a[1]).map(([id, m]) => (
                <tr key={id}>
                  <td><Link to={`/activos/${id}`}>{assetLabel(data.assets.find((a) => a.id === id))}</Link></td>
                  <td>${m.toLocaleString('es-CL')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Documentos</h2>
        <table className="stack labeled">
          <thead>
            <tr>
              <th>Fecha de compra</th>
              <th>Llegada estimada</th>
              <th>Tipo</th>
              <th>N° documento</th>
              <th>Proveedor</th>
              <th>Falla / Orden de trabajo</th>
              <th style={{ textAlign: 'right' }}>Monto</th>
            </tr>
          </thead>
          <tbody>
            {data.cost_docs.map((c) => {
              const f = fail(c.failure_id);
              const w = !f ? woOf(c.work_order_id) : undefined;
              const p = w ? planOf(w.plan_id) : undefined;
              return (
                <tr key={c.id}>
                  <td data-label="Fecha de compra">{fmtDate(c.fecha)}</td>
                  <td data-label="Llegada estimada">{c.tipo === 'compra' ? fmtDate(c.fecha_llegada) : 'No aplica'}</td>
                  <td data-label="Tipo" style={{ textTransform: 'capitalize' }}>{c.tipo}</td>
                  <td data-label="N° documento">{c.numero || '—'}</td>
                  <td data-label="Proveedor">{c.proveedor || '—'}</td>
                  <td data-label="Falla / OT">
                    {f ? (
                      <Link to={`/fallas/${f.id}`}>#{f.numero} · {assetLabel(data.assets.find((a) => a.id === f.asset_id))}</Link>
                    ) : w ? (
                      <Link to={`/ordenes/${w.id}`}>
                        OT {p ? p.nombre : (w.tipo === 'preventivo' ? 'Preventiva' : 'Correctiva')} · {assetLabel(data.assets.find((a) => a.id === w.asset_id))}
                      </Link>
                    ) : '—'}
                  </td>
                  <td data-label="Monto" style={{ textAlign: 'right' }}>${c.monto.toLocaleString('es-CL')}</td>
                </tr>
              );
            })}
            {!data.cost_docs.length && <tr><td className="muted" colSpan={7}>Agrega documentos desde el detalle de cada falla u orden de trabajo.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
