import { Top } from '../components/Brand';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FileSpreadsheet, Plus } from 'lucide-react';
import { useApp } from '../lib/app';
import { inventoryMissing } from '../lib/db';
import { INV_TIPOS, LUGARES, SEMAFORO, semaforo, ubicacion, type Semaforo } from '../lib/inventory';
import { Badge } from '../lib/ui';
import InventoryImport from '../components/InventoryImport';
import InventoryItemForm, { blankItem } from '../components/InventoryItemForm';
import type { InventoryItem } from '../lib/types';

export const SemaforoBadge = ({ i }: { i: Pick<InventoryItem, 'stock' | 'umbral_rojo' | 'umbral_amarillo'> }) => {
  const s = semaforo(i.stock, i.umbral_rojo, i.umbral_amarillo);
  return <Badge t={SEMAFORO[s][0]} c={SEMAFORO[s][1]} />;
};
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 2 });

export default function Inventory() {
  const { data, can } = useApp();
  const [q, setQ] = useState(''); const [tipo, setTipo] = useState(''); const [lugar, setLugar] = useState(''); const [rack, setRack] = useState('');
  const [nivel, setNivel] = useState(''); const [sem, setSem] = useState<Semaforo | ''>('');
  const [edit, setEdit] = useState<InventoryItem | null>(null); const [imp, setImp] = useState(false);
  const items = data.inventory_items;
  const isMant = can('mantenimiento');
  const racks = [...new Set(items.filter((i) => !lugar || i.lugar === lugar).map((i) => i.rack).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  const niveles = [...new Set(items.filter((i) => (!lugar || i.lugar === lugar) && (!rack || i.rack === rack)).map((i) => i.nivel).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  const match = (i: InventoryItem) => (!tipo || i.tipo === tipo) && (!lugar || i.lugar === lugar) && (!rack || i.rack === rack) && (!nivel || i.nivel === nivel)
    && (!sem || semaforo(i.stock, i.umbral_rojo, i.umbral_amarillo) === sem)
    && (!q || `${i.codigo} ${i.descripcion} ${i.marca} ${i.modelo} ${i.serie_parte} ${i.categoria_general} ${i.categoria_particular} ${i.asset_tag}`.toLowerCase().includes(q.toLowerCase()));
  const shown = items.filter(match).sort((a, b) => a.codigo.localeCompare(b.codigo));
  const cuenta = (s: Semaforo) => items.filter((i) => semaforo(i.stock, i.umbral_rojo, i.umbral_amarillo) === s).length;

  return (
    <>
      <Top><h1>Inventario</h1>
        {isMant && !inventoryMissing && <div className="row">
          <button className="btn sec" onClick={() => { setImp(!imp); setEdit(null); }}><FileSpreadsheet size={16} />Cargar Excel</button>
          <button className="btn accent" onClick={() => { setEdit(blankItem()); setImp(false); }}><Plus size={16} />Nuevo ítem</button>
        </div>}
      </Top>
      {inventoryMissing && <div className="alert" style={{ marginBottom: 16 }}>El inventario aún no está habilitado en la base de datos: falta aplicar la migración <b>0012_inventario.sql</b> en Supabase.</div>}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="v">{items.length}</div><div className="l">Ítems registrados</div></div>
        {(['rojo', 'amarillo', 'verde', 'gris'] as Semaforo[]).map((s) => <button key={s} type="button" className="card kpi" style={{ textAlign: 'left', cursor: 'pointer', outline: sem === s ? '2px solid var(--border-focus)' : undefined }} onClick={() => setSem(sem === s ? '' : s)}>
          <div className="v">{cuenta(s)}</div><div className="l"><Badge t={SEMAFORO[s][0]} c={SEMAFORO[s][1]} /></div></button>)}
      </div>
      {imp && <InventoryImport onClose={() => setImp(false)} />}
      {edit && <InventoryItemForm key={edit.id} item={edit} onDone={() => setEdit(null)} />}
      <div className="card row" style={{ marginBottom: 16 }}>
        <input style={{ maxWidth: 240 }} placeholder="Buscar código, descripción, marca…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select style={{ maxWidth: 200 }} value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="">Todos los tipos</option>{INV_TIPOS.map((t) => <option key={t}>{t}</option>)}</select>
        <select style={{ maxWidth: 150 }} value={lugar} onChange={(e) => { setLugar(e.target.value); setRack(''); setNivel(''); }}><option value="">Todo lugar</option>{LUGARES.map((l) => <option key={l}>{l}</option>)}</select>
        <select style={{ maxWidth: 180 }} value={rack} onChange={(e) => { setRack(e.target.value); setNivel(''); }}><option value="">Todo rack</option>{racks.map((r) => <option key={r}>{r}</option>)}</select>
        <select style={{ maxWidth: 180 }} value={nivel} onChange={(e) => setNivel(e.target.value)}><option value="">Todo nivel</option>{niveles.map((n) => <option key={n}>{n}</option>)}</select>
        <select style={{ maxWidth: 200 }} value={sem} onChange={(e) => setSem(e.target.value as Semaforo | '')}><option value="">Todo semáforo</option>{(['rojo', 'amarillo', 'verde', 'gris'] as Semaforo[]).map((s) => <option key={s} value={s}>{SEMAFORO[s][0]}</option>)}</select>
        <span className="muted">{shown.length} de {items.length}</span>
      </div>
      <div className="card">
        <table className="stack labeled"><thead><tr><th>Código</th><th>Descripción</th><th>Tipo</th><th>Ubicación</th><th style={{ textAlign: 'right' }}>Stock</th><th>Semáforo</th><th /></tr></thead><tbody>
          {shown.map((i) => <tr key={i.id}>
            <td data-label="Código"><Link to={`/inventario/${i.id}`}><b>{i.codigo}</b></Link>{i.codigo_provisional && <> <Badge t="provisional" c="warn" /></>}</td>
            <td data-label="Descripción">{i.descripcion}<div className="muted">{[i.marca, i.modelo].filter(Boolean).join(' ')}</div></td>
            <td data-label="Tipo">{i.tipo}</td>
            <td data-label="Ubicación">{ubicacion(i)}</td>
            <td data-label="Stock" style={{ textAlign: 'right' }}>{num(i.stock)} {i.unidad}</td>
            <td data-label="Semáforo"><SemaforoBadge i={i} /></td>
            <td>{isMant && <button className="btn ghost sm" onClick={() => { setEdit(i); setImp(false); }}>Editar</button>}</td>
          </tr>)}
          {!shown.length && <tr><td className="muted" colSpan={7}>{items.length ? 'Ningún ítem coincide con los filtros.' : 'Aún no hay ítems. Carga el Excel de levantamiento o crea un ítem.'}</td></tr>}
        </tbody></table>
      </div>
    </>
  );
}
