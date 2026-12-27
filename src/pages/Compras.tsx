import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { Top } from '../components/Brand';
import { useApp } from '../lib/app';
import { KIND_LABEL, ORIGIN_LABEL, PIPELINE, STATUS, actionFor, canOperate, chosenQuote, isFinal, money, pendingFor } from '../lib/compras';
import type { SolpedStatus } from '../lib/types';
import { Badge, assetLabel, fmtDate } from '../lib/ui';
import { sumNum, toNum } from '../lib/format';

type View = 'curso' | 'todas' | SolpedStatus;
const ACTION_TXT = { aprobar_solped: 'Te toca aprobar', registrar_oc: 'Falta registrar la OC', aprobar_oc: 'Te toca aprobar la OC', cerrar: 'Falta factura y recepción' } as const;

export default function Compras() {
  const { data, me } = useApp();
  const nav = useNavigate();
  const [view, setView] = useState<View>('curso'); const [q, setQ] = useState(''); const [kind, setKind] = useState('');
  const mine = useMemo(() => pendingFor(data.solpeds, me), [data.solpeds, me]);
  const count = (e: SolpedStatus) => data.solpeds.filter((s) => s.estado === e).length;
  const mineIn = (e: SolpedStatus) => mine.filter((s) => s.estado === e).length;
  const who = (id: string | null) => data.profiles.find((p) => p.id === id)?.nombre;
  const text = q.trim().toLowerCase();
  const rows = data.solpeds
    .filter((s) => (view === 'todas' ? true : view === 'curso' ? !isFinal(s.estado) : s.estado === view) && (!kind || s.tipo === kind)
      && (!text || `${s.numero} ${s.titulo} ${s.oc_numero} ${s.factura_numero} ${s.cotizaciones.map((c) => c.proveedor).join(' ')}`.toLowerCase().includes(text)))
    .sort((a, b) => b.creado.localeCompare(a.creado));
  const enCurso = data.solpeds.filter((s) => !isFinal(s.estado));
  const montoSolped = (s: (typeof data.solpeds)[number]) => toNum(s.oc_monto ?? chosenQuote(s)?.monto ?? (s.cotizaciones.length ? Math.min(...s.cotizaciones.map((c) => toNum(c.monto))) : 0));
  const montoCurso = sumNum(enCurso, montoSolped);

  return (
    <>
      <Top><h1>Compras</h1>{canOperate(me) && <Link className="btn accent" to="/compras/nueva"><Plus size={16} />Nueva SOLPED</Link>}</Top>

      {mine.length > 0 && (
        <div className="card todo-card" style={{ marginBottom: 16 }}>
          <h2>Esperan tu acción · {mine.length}</h2>
          <div className="todo-list">
            {mine.map((s) => (
              <Link key={s.id} to={`/compras/${s.id}`} className="todo-item">
                <span><b>#{s.numero} · {s.titulo}</b><small>{KIND_LABEL[s.tipo]} · {ORIGIN_LABEL[s.origen]}</small></span>
                <Badge t={ACTION_TXT[actionFor(s, me)!]} c="warn" />
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="pipe" role="group" aria-label="Resumen por etapa">
        {PIPELINE.map((e, i) => (
          <button key={e} type="button" className={`pipe-step${view === e ? ' on' : ''}${e === 'cerrada' ? ' end' : ''}`} onClick={() => setView(view === e ? 'curso' : e)} aria-pressed={view === e}>
            <span className="pipe-n">{count(e)}</span>
            <span className="pipe-l">{i + 1}. {STATUS[e].label}</span>
            {mineIn(e) > 0 && <span className="pipe-me">{mineIn(e)} para ti</span>}
          </button>
        ))}
      </div>

      <div className="card row" style={{ margin: '16px 0' }}>
        <label className="searchbox"><Search size={16} /><input placeholder="Buscar por N°, descripción, proveedor, OC o factura" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <select style={{ maxWidth: 180 }} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Todos los tipos</option>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select style={{ maxWidth: 240 }} value={view} onChange={(e) => setView(e.target.value as View)}>
          <option value="curso">En curso</option><option value="todas">Todas</option>
          {(Object.keys(STATUS) as SolpedStatus[]).map((e) => <option key={e} value={e}>{STATUS[e].label}</option>)}
        </select>
        <span className="sp" /><span className="muted">{enCurso.length} en curso · {money(montoCurso)} estimado en curso</span>
      </div>

      <div className="card">
        <table className="stack labeled"><thead><tr><th>N°</th><th>Fecha</th><th>Solicitud</th><th>Origen</th><th>Proveedor</th><th style={{ textAlign: 'right' }}>Monto</th><th>Etapa</th></tr></thead><tbody>
          {rows.map((s) => {
            const cq = chosenQuote(s); const a = data.assets.find((x) => x.id === s.asset_id); const f = data.failures.find((x) => x.id === s.failure_id);
            const mineNow = !!actionFor(s, me);
            return (
              <tr key={s.id} className={`click${mineNow ? ' mine' : ''}`} onClick={() => nav(`/compras/${s.id}`)}>
                <td data-label="N°"><Link to={`/compras/${s.id}`} onClick={(e) => e.stopPropagation()}>{s.numero}</Link></td>
                <td data-label="Fecha">{fmtDate(s.creado)}</td>
                <td data-label="Solicitud"><b>{s.titulo}</b><div className="muted">{KIND_LABEL[s.tipo]} · {s.items.length} ítem{s.items.length === 1 ? '' : 's'} · {who(s.solicitante)}</div></td>
                <td data-label="Origen">{ORIGIN_LABEL[s.origen]}{f ? <div className="muted">Falla #{f.numero}</div> : null}{a ? <div className="muted">{assetLabel(a)}</div> : null}</td>
                <td data-label="Proveedor">{cq?.proveedor ?? (s.cotizaciones.length > 1 ? `${s.cotizaciones.length} cotizaciones` : s.cotizaciones[0]?.proveedor) ?? '—'}</td>
                <td data-label="Monto" style={{ textAlign: 'right' }}>{money(s.factura_monto ?? s.oc_monto ?? cq?.monto ?? (s.cotizaciones.length === 1 ? s.cotizaciones[0].monto : null))}</td>
                <td data-label="Etapa"><Badge t={STATUS[s.estado].label} c={STATUS[s.estado].badge} />{mineNow && <div className="mine-tag">Te toca a ti</div>}</td>
              </tr>
            );
          })}
          {!rows.length && <tr><td className="muted">{!data.solpeds.length ? 'Aún no hay solicitudes. Crea una desde "Nueva SOLPED", o desde una falla o un plan preventivo.' : view === 'curso' && !text && !kind ? 'No hay compras en curso. Toca "Cerrada" en el resumen para ver las finalizadas.' : 'Ninguna solicitud coincide con el filtro.'}</td></tr>}
        </tbody></table>
      </div>
    </>
  );
}
