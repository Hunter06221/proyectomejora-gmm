import { Top } from '../components/Brand';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, FileSpreadsheet, Plus, ShoppingCart, SlidersHorizontal } from 'lucide-react';
import { useApp } from '../lib/app';
import { inventoryMissing } from '../lib/db';
import { INV_TIPOS, LUGARES, SEMAFORO, enlaceReposicion, hojaLevantamiento, semaforo, stockBajo, ubicacion, type Semaforo } from '../lib/inventory';
import { descargarExcel } from '../lib/inventoryExcel';
import { Badge } from '../lib/ui';
import InventoryImport from '../components/InventoryImport';
import InventoryItemForm, { blankItem } from '../components/InventoryItemForm';
import type { InventoryItem } from '../lib/types';

export const SemaforoBadge = ({ i }: { i: Pick<InventoryItem, 'stock' | 'umbral_rojo' | 'umbral_amarillo'> }) => {
  const s = semaforo(i.stock, i.umbral_rojo, i.umbral_amarillo);
  return <Badge t={SEMAFORO[s][0]} c={SEMAFORO[s][1]} />;
};
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 2 });
const SEMS: Semaforo[] = ['rojo', 'amarillo', 'verde', 'gris'];
const hoyISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export default function Inventory() {
  const { data, can } = useApp();
  // El semáforo va en la dirección (?semaforo=rojo), como el estado en Activos: así el Dashboard puede enlazar directo a lo crítico.
  const [sp, setSp] = useSearchParams();
  const semParam = sp.get('semaforo') ?? '';
  const sem = (SEMS as string[]).includes(semParam) ? (semParam as Semaforo) : '';
  const setSem = (s: Semaforo | '') => setSp((p) => { const n = new URLSearchParams(p); if (s) n.set('semaforo', s); else n.delete('semaforo'); return n; }, { replace: true });
  const [q, setQ] = useState(''); const [tipo, setTipo] = useState(''); const [lugar, setLugar] = useState(''); const [rack, setRack] = useState('');
  const [nivel, setNivel] = useState(''); const [area, setArea] = useState('');
  const [mas, setMas] = useState(false);
  const [edit, setEdit] = useState<InventoryItem | null>(null); const [imp, setImp] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  // En el teléfono el formulario se abre arriba: se lleva la pantalla hasta él.
  useEffect(() => { if (edit || imp) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [edit, imp]);
  const items = data.inventory_items;
  const isMant = can('mantenimiento');
  const racks = [...new Set(items.filter((i) => !lugar || i.lugar === lugar).map((i) => i.rack).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  const niveles = [...new Set(items.filter((i) => (!lugar || i.lugar === lugar) && (!rack || i.rack === rack)).map((i) => i.nivel).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  const match = (i: InventoryItem) => (!tipo || i.tipo === tipo) && (!lugar || i.lugar === lugar) && (!rack || i.rack === rack) && (!nivel || i.nivel === nivel)
    && (!area || i.area_id === area) && (!sem || semaforo(i.stock, i.umbral_rojo, i.umbral_amarillo) === sem)
    && (!q || `${i.codigo} ${i.descripcion} ${i.marca} ${i.modelo} ${i.serie_parte} ${i.categoria_general} ${i.categoria_particular} ${i.asset_tag}`.toLowerCase().includes(q.toLowerCase()));
  const shown = items.filter(match).sort((a, b) => a.codigo.localeCompare(b.codigo));
  const cuenta = (s: Semaforo) => items.filter((i) => semaforo(i.stock, i.umbral_rojo, i.umbral_amarillo) === s).length;
  const extras = [tipo, lugar, rack, nivel, area].filter(Boolean).length;
  const areaName = (id?: string | null) => data.areas.find((a) => a.id === id)?.nombre;
  const exportar = () => {
    const hoy = hoyISO();
    void descargarExcel(`gmm-levantamiento-${hoy}.xlsx`, [{ nombre: 'Levantamiento', filas: hojaLevantamiento(shown, hoy, data.areas, data.assets), anchos: [5, 16, 16, 20, 18, 18, 36, 14, 16, 16, 10, 8, 22, 16, 16, 14, 12, 10, 12, 18, 12, 14, 14, 30, 10, 10, 18, 12, 12] }]);
  };

  return (
    <>
      <Top><h1>Repuestos y herramientas</h1>
        <div className="row">
          {!inventoryMissing && items.length > 0 && <button className="btn sec" onClick={exportar} title="Descarga la lista filtrada en el formato de la plantilla de levantamiento"><Download size={16} />Exportar Excel</button>}
          {isMant && !inventoryMissing && <>
            <button className="btn sec" onClick={() => { setImp(!imp); setEdit(null); }}><FileSpreadsheet size={16} />Cargar Excel</button>
            <button className="btn accent" onClick={() => { setEdit(blankItem()); setImp(false); }}><Plus size={16} />Nuevo ítem</button>
          </>}
        </div>
      </Top>
      {inventoryMissing && <div className="alert" style={{ marginBottom: 16 }}>El inventario aún no está habilitado en la base de datos: falta aplicar la migración <b>0017_inventario.sql</b> en Supabase.</div>}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="v">{items.length}</div><div className="l">Ítems registrados</div></div>
        {SEMS.map((s) => <button key={s} type="button" className={`card kpi kpi-btn${sem === s ? ' on' : ''}`} aria-pressed={sem === s} onClick={() => setSem(sem === s ? '' : s)}>
          <div className="v">{cuenta(s)}</div><div className="l"><Badge t={SEMAFORO[s][0]} c={SEMAFORO[s][1]} /></div></button>)}
      </div>
      <div ref={formRef}>
        {imp && <InventoryImport onClose={() => setImp(false)} />}
        {edit && <InventoryItemForm key={edit.id} item={edit} onDone={() => setEdit(null)} />}
      </div>
      <div className="card row inv-filtros" style={{ marginBottom: 16 }}>
        <input type="search" style={{ maxWidth: 260 }} placeholder="Buscar código, descripción, marca…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select style={{ maxWidth: 200 }} value={sem} onChange={(e) => setSem(e.target.value as Semaforo | '')}><option value="">Todo semáforo</option>{SEMS.map((s) => <option key={s} value={s}>{SEMAFORO[s][0]}</option>)}</select>
        <button type="button" className="btn ghost sm" aria-expanded={mas} onClick={() => setMas(!mas)}><SlidersHorizontal size={14} />{mas ? 'Menos filtros' : 'Más filtros'}{extras > 0 && ` (${extras})`}</button>
        {mas && <>
          <select style={{ maxWidth: 200 }} value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="">Todos los tipos</option>{INV_TIPOS.map((t) => <option key={t}>{t}</option>)}</select>
          <select style={{ maxWidth: 200 }} value={area} onChange={(e) => setArea(e.target.value)}><option value="">Todas las áreas</option>{data.areas.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}</select>
          <select style={{ maxWidth: 150 }} value={lugar} onChange={(e) => { setLugar(e.target.value); setRack(''); setNivel(''); }}><option value="">Todo lugar</option>{LUGARES.map((l) => <option key={l}>{l}</option>)}</select>
          <select style={{ maxWidth: 180 }} value={rack} onChange={(e) => { setRack(e.target.value); setNivel(''); }}><option value="">Todo rack</option>{racks.map((r) => <option key={r}>{r}</option>)}</select>
          <select style={{ maxWidth: 180 }} value={nivel} onChange={(e) => setNivel(e.target.value)}><option value="">Todo nivel</option>{niveles.map((n) => <option key={n}>{n}</option>)}</select>
          {extras > 0 && <button type="button" className="btn ghost sm" onClick={() => { setTipo(''); setArea(''); setLugar(''); setRack(''); setNivel(''); }}>Limpiar</button>}
        </>}
        <span className="muted">{shown.length} de {items.length}</span>
      </div>
      <div className="card">
        <table className="stack labeled"><thead><tr><th>Código</th><th>Descripción</th><th>Tipo</th><th>Ubicación</th><th style={{ textAlign: 'right' }}>Stock</th><th>Semáforo</th><th /></tr></thead><tbody>
          {shown.map((i) => <tr key={i.id}>
            <td data-label="Código"><Link to={`/inventario/${i.id}`}><b>{i.codigo}</b></Link>{i.codigo_provisional && <> <Badge t="provisional" c="warn" /></>}</td>
            <td data-label="Descripción">{i.descripcion}<div className="muted">{[i.marca, i.modelo, areaName(i.area_id)].filter(Boolean).join(' · ')}</div></td>
            <td data-label="Tipo">{i.tipo}</td>
            <td data-label="Ubicación">{ubicacion(i)}</td>
            <td data-label="Stock" style={{ textAlign: 'right' }}>{num(i.stock)} {i.unidad}</td>
            <td data-label="Semáforo"><SemaforoBadge i={i} /></td>
            <td><div className="row" style={{ flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
              {isMant && stockBajo(i) && <Link className="btn sec sm" to={enlaceReposicion(i.id)} title="Abre una SOLPED de abastecimiento de stock con este ítem precargado"><ShoppingCart size={14} />Solicitar reposición</Link>}
              {isMant && <button className="btn ghost sm" onClick={() => { setEdit(i); setImp(false); }}>Editar</button>}
            </div></td>
          </tr>)}
          {!shown.length && <tr><td className="muted" colSpan={7}>{items.length ? 'Ningún ítem coincide con los filtros.' : 'Aún no hay ítems. Carga el Excel de levantamiento o crea un ítem.'}</td></tr>}
        </tbody></table>
      </div>
    </>
  );
}
