import { Top } from '../components/Brand';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Download, Plus, QrCode, SlidersHorizontal } from 'lucide-react';
import { useApp } from '../lib/app';
import { capexMissing, uid } from '../lib/db';
import { descargarExcel } from '../lib/inventoryExcel';
import { hojasCapex } from '../lib/capexExcel';
import { hoyLocalIso } from '../lib/preventive';
import { areaLabel, areaOptions } from '../lib/areas';
import {
  CAPEX_ESTADO, CAPEX_PRIORIDAD, CAPEX_TIPO, ESTADOS, PRIORIDADES, TIPOS, aniosDisponibles, avanceTareas, clp, filtrarCapex, proyectoEnBlanco,
  qrPendientes, resumenCapex, sumaDocs, DOC_EJECUTADO, type FiltroCapex,
} from '../lib/capex';
import { Badge, assetLabel } from '../lib/ui';
import CapexProjectForm from '../components/capex/CapexProjectForm';
import type { CapexProject } from '../lib/types';
import { permisosCapex, anioActualChile } from '../lib/capex';



/** Proyecciones CAPEX: cartera anual de inversiones de capital de Mantención, separada del OPEX de fallas. */
export default function Capex() {
  const { data, me, can } = useApp();
  const nav = useNavigate();
  const perm = permisosCapex(me?.rol);
  const isMant = perm.proyecto; // crear/editar proyectos CAPEX: solo los 4 gestores
  const actual = anioActualChile();
  // Filtros en la dirección (?anio=2027&tipo=overhaul…): así el Dashboard enlaza directo y al volver de una ficha se conservan.
  const [sp, setSp] = useSearchParams();
  const anioP = sp.get('anio');
  const f: FiltroCapex = {
    anio: anioP === 'todos' ? 'todos' : anioP && /^\d{4}$/.test(anioP) ? Number(anioP) : actual,
    area: sp.get('area') ?? '', tipo: sp.get('tipo') ?? '', prioridad: sp.get('prioridad') ?? '', estado: sp.get('estado') ?? '', q: sp.get('q') ?? '',
  };
  const setF = (k: keyof FiltroCapex, v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const [mas, setMas] = useState(!!(f.area || f.tipo || f.prioridad));
  const [nuevo, setNuevo] = useState<CapexProject | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (nuevo) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [nuevo]);

  const { capex_projects: ps, capex_tasks: ts, capex_resources: rs, capex_docs: ds } = data;
  const delAnio = ps.filter((p) => f.anio === 'todos' || p.anio === f.anio);
  const shown = filtrarCapex(ps, f, data.assets, data.areas);
  const k = resumenCapex(delAnio, ts, rs, ds);
  const qr = qrPendientes(data.assets);
  const extras = [f.area, f.tipo, f.prioridad].filter(Boolean).length;
  const areaName = (id: string | null) => data.areas.find((a) => a.id === id)?.nombre;
  const A = (id: string | null) => data.assets.find((a) => a.id === id);
  const etiqueta = f.anio === 'todos' ? 'todos los años' : String(f.anio);

  const exportar = () => {
    const hoy = hoyLocalIso();
    void descargarExcel(`gmm-capex-${f.anio}-${hoy}.xlsx`, hojasCapex(`Plan CAPEX · ${etiqueta}${shown.length !== delAnio.length ? ' (filtrado)' : ''}`, shown, ts, rs, ds,
      { areas: data.areas, assets: data.assets, profiles: data.profiles, items: data.inventory_items }, hoy));
  };

  return (
    <>
      <Top><h1>Proyecciones CAPEX</h1>
        <div className="row">
          {perm.exportar && !capexMissing && shown.length > 0 && <button className="btn sec" onClick={exportar} title="Descarga el plan del año (Resumen, Proyectos, Tareas, Recursos y Documentos)"><Download size={16} />Exportar Excel</button>}
          {isMant && !capexMissing && <button className="btn accent" onClick={() => setNuevo(proyectoEnBlanco(uid(), f.anio === 'todos' ? actual : f.anio, me?.id ?? null))}><Plus size={16} />Nuevo proyecto CAPEX</button>}
        </div>
      </Top>
      {capexMissing && <div className="alert" style={{ marginBottom: 16 }}>Proyecciones CAPEX aún no está habilitado en la base de datos: falta aplicar la migración <b>0019_capex.sql</b> en Supabase. El resto de la App funciona igual.</div>}
      {qr.length > 0 && <div className="alert red" style={{ marginBottom: 16 }}><QrCode size={14} /> <b>Tag/QR pendiente</b> en {qr.length} activo(s) nuevo(s) de un reemplazo: {qr.map((a, i) => <span key={a.id}>{i > 0 && ', '}<Link to={`/activos/${a.id}#qr`}>{a.tag || 'S/TAG'} · {a.tipo}</Link></span>)}. Genera e imprime su etiqueta para empezar su historial.</div>}

      <div className="card row inv-filtros" style={{ marginBottom: 16 }}>
        <select style={{ maxWidth: 140 }} aria-label="Año" value={String(f.anio)} onChange={(e) => setF('anio', e.target.value === String(actual) ? '' : e.target.value)}>
          {aniosDisponibles(ps, actual).map((y) => <option key={y} value={y}>{y}</option>)}<option value="todos">Todos los años</option></select>
        <input type="search" style={{ maxWidth: 260 }} placeholder="Buscar proyecto, activo…" value={f.q} onChange={(e) => setF('q', e.target.value)} />
        <select style={{ maxWidth: 180 }} value={f.estado} onChange={(e) => setF('estado', e.target.value)}><option value="">Todo estado</option>{ESTADOS.map((s) => <option key={s} value={s}>{CAPEX_ESTADO[s][0]}</option>)}</select>
        <button type="button" className="btn ghost sm" aria-expanded={mas} onClick={() => setMas(!mas)}><SlidersHorizontal size={14} />{mas ? 'Menos filtros' : 'Más filtros'}{extras > 0 && ` (${extras})`}</button>
        {mas && <>
          <select style={{ maxWidth: 200 }} value={f.tipo} onChange={(e) => setF('tipo', e.target.value)}><option value="">Todos los tipos</option>{TIPOS.map((t) => <option key={t} value={t}>{CAPEX_TIPO[t]}</option>)}</select>
          <select style={{ maxWidth: 200 }} value={f.area} onChange={(e) => setF('area', e.target.value)}><option value="">Todas las áreas</option>{areaOptions(data.areas).map((o) => <option key={o.area.id} value={o.area.id}>{areaLabel(o)}</option>)}</select>
          <select style={{ maxWidth: 160 }} value={f.prioridad} onChange={(e) => setF('prioridad', e.target.value)}><option value="">Toda prioridad</option>{PRIORIDADES.map((t) => <option key={t} value={t}>{CAPEX_PRIORIDAD[t][0]}</option>)}</select>
          {extras > 0 && <button type="button" className="btn ghost sm" onClick={() => setSp((p) => { const n = new URLSearchParams(p); ['area', 'tipo', 'prioridad'].forEach((x) => n.delete(x)); return n; }, { replace: true })}>Limpiar</button>}
        </>}
        <span className="muted">{shown.length} de {delAnio.length}</span>
      </div>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="v">{clp(k.proyectado)}</div><div className="l">Presupuesto proyectado {etiqueta}</div></div>
        <div className="card kpi"><div className="v">{clp(k.aprobado)}</div><div className="l">Presupuesto aprobado</div></div>
        <div className="card kpi"><div className="v">{clp(k.ejecutado)}</div><div className="l">Ejecutado real</div>{k.comprometido > 0 && <div className="muted" style={{ marginTop: 6 }}>+ {clp(k.comprometido)} comprometido en OC</div>}</div>
        <div className="card kpi"><div className="v">{clp(k.bodega)}</div><div className="l">Repuestos de bodega</div><div className="muted" style={{ marginTop: 6 }}>Aparte, no se suma al ejecutado{k.sinValorBodega && ' · hay ítems sin valor unitario'}</div></div>
        <div className="card kpi"><div className="v">{k.completados} / {k.activos}</div><div className="l">Completados</div>
          {k.avance != null && <><div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${k.avance}%` }} /></div><div className="muted" style={{ marginTop: 4 }}>Avance promedio {k.avance}%</div></>}</div>
      </div>

      <div ref={formRef}>{nuevo && <CapexProjectForm key={nuevo.id} p={nuevo} onDone={(saved) => { setNuevo(null); if (saved) nav(`/capex/${saved.id}`); }} />}</div>

      <div className="card">
        <table className="stack labeled"><thead><tr><th>Año</th><th>Proyecto</th><th>Tipo</th><th>Prioridad</th><th>Estado</th><th style={{ textAlign: 'right' }}>Estimado</th><th style={{ textAlign: 'right' }}>Aprobado</th><th style={{ textAlign: 'right' }}>Ejecutado</th><th>Avance</th></tr></thead><tbody>
          {shown.map((p) => {
            const av = p.estado === 'completado' ? 100 : avanceTareas(ts.filter((t) => t.project_id === p.id));
            const ej = sumaDocs(ds.filter((d) => d.project_id === p.id), DOC_EJECUTADO);
            const a = A(p.asset_id);
            return <tr key={p.id}>
              <td data-label="Año">{p.anio}</td>
              <td data-label="Proyecto"><Link to={`/capex/${p.id}`}><b>{p.titulo}</b></Link><div className="muted">{[areaName(p.area_id), a && assetLabel(a)].filter(Boolean).join(' · ') || '—'}</div></td>
              <td data-label="Tipo">{CAPEX_TIPO[p.tipo]}</td>
              <td data-label="Prioridad"><Badge t={CAPEX_PRIORIDAD[p.prioridad][0]} c={CAPEX_PRIORIDAD[p.prioridad][1]} /></td>
              <td data-label="Estado"><Badge t={CAPEX_ESTADO[p.estado][0]} c={CAPEX_ESTADO[p.estado][1]} /></td>
              <td data-label="Estimado" style={{ textAlign: 'right' }}>{clp(p.presupuesto_estimado)}</td>
              <td data-label="Aprobado" style={{ textAlign: 'right' }}>{p.presupuesto_aprobado == null ? '—' : clp(p.presupuesto_aprobado)}</td>
              <td data-label="Ejecutado" style={{ textAlign: 'right' }}>{clp(ej)}</td>
              <td data-label="Avance" style={{ minWidth: 90 }}>{av == null ? <span className="muted">Sin tareas</span> : <><div className="bar"><i style={{ width: `${av}%` }} /></div><span className="muted">{av}%</span></>}</td>
            </tr>;
          })}
          {!shown.length && <tr><td className="muted" colSpan={9}>{delAnio.length ? 'Ningún proyecto coincide con los filtros.' : `Aún no hay proyectos CAPEX para ${etiqueta}.${isMant ? ' Crea el primero con «Nuevo proyecto CAPEX».' : ''}`}</td></tr>}
        </tbody></table>
      </div>
    </>
  );
}
