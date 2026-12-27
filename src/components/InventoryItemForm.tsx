import { useState } from 'react';
import { useApp } from '../lib/app';
import { INV_TIPOS, LUGARES, NIVELES, TIPO_PREFIJO, validarUmbrales } from '../lib/inventory';
import { crearItem, guardarItem, subirFotoItem } from '../lib/inventoryDb';
import PhotoAttach from './PhotoAttach';
import { uid } from '../lib/db';
import type { InventoryItem, InvLugar, InvTipo } from '../lib/types';
import { areaLabel, areaOptions } from '../lib/areas';
import { parseNum } from '../lib/inventory';

export const blankItem = (): InventoryItem => ({
  id: uid(), codigo: '', codigo_provisional: false, tipo: 'Suministro/Repuesto', categoria_general: '', categoria_particular: '', descripcion: '',
  marca: '', modelo: '', serie_parte: '', unidad: 'un', lugar: '', rack: '', nivel: '', area: '', asset_tag: '', estado: '',
  requiere_calibracion: false, fecha_calibracion: null, foto: '', proveedor: '', valor_unitario: null, observaciones: '',
  umbral_rojo: null, umbral_amarillo: null, stock: 0, creado: '', actualizado: '', area_id: null, asset_id: null,
});
/** ¿El campo foto es una imagen guardada (dirección o data URL) y no solo el nombre de archivo que trae el Excel? */
export const esFotoReal = (foto: string) => /^(https?:|data:image)/.test(foto);
const numOrNull = (s: string) => (s.trim() === '' ? null : parseNum(s) ?? Number.NaN);

/** Crear / editar un ítem del inventario. En un ítem nuevo, la cantidad inicial queda como movimiento de ajuste en el kardex (en el mismo paso). */
export default function InventoryItemForm({ item, onDone }: { item: InventoryItem; onDone: () => void }) {
  const { data, me, reloadTables } = useApp();
  const nuevo = !data.inventory_items.some((x) => x.id === item.id);
  const [e, setE] = useState<InventoryItem>(item); const [inicial, setInicial] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [foto, setFoto] = useState<string[]>(esFotoReal(item.foto) ? [item.foto] : []);
  const set = <K extends keyof InventoryItem>(k: K, v: InventoryItem[K]) => setE((x) => ({ ...x, [k]: v }));
  const racks = [...new Set(data.inventory_items.filter((x) => !e.lugar || x.lugar === e.lugar).map((x) => x.rack).filter(Boolean))].sort();
  const sugerirCodigo = () => {
    const p = `${TIPO_PREFIJO[e.tipo]}-`;
    const max = data.inventory_items.filter((x) => x.codigo.startsWith(p)).map((x) => Number(x.codigo.split('-')[2]) || 0).reduce((a, b) => Math.max(a, b), 0);
    return `${p}${(e.categoria_general || 'GEN').normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase().padEnd(3, 'X')}-${String(max + 1).padStart(4, '0')}`;
  };
  const save = async () => {
    setErr('');
    const codigo = e.codigo.trim().toUpperCase();
    if (!codigo) return setErr('Indica el código del ítem.');
    if (!e.descripcion.trim()) return setErr('Indica la descripción.');
    if (data.inventory_items.some((x) => x.id !== e.id && x.codigo.toUpperCase() === codigo)) return setErr(`Ya existe un ítem con el código ${codigo}.`);
    const u = validarUmbrales(e.umbral_rojo, e.umbral_amarillo); if (u) return setErr(u);
    if ([e.umbral_rojo, e.umbral_amarillo, e.valor_unitario].some((v) => v != null && Number.isNaN(v))) return setErr('Revisa los valores numéricos.');
    const ini = numOrNull(inicial);
    if (nuevo && ini != null && (Number.isNaN(ini) || ini < 0)) return setErr('La cantidad inicial no es válida.');
    setBusy(true);
    try {
      // Foto: si se tomó una nueva (data URL) se sube; si se quitó, queda vacía; si no, se conserva el nombre de archivo del Excel.
      let f = e.foto;
      if (foto[0] && foto[0] !== item.foto) f = await subirFotoItem(e.id, foto[0]);
      else if (!foto.length && esFotoReal(item.foto)) f = '';
      const fin = { ...e, codigo, descripcion: e.descripcion.trim(), foto: f };
      if (nuevo) await crearItem(fin, ini, me!.id); else await guardarItem(fin);
      await reloadTables(['inventory_items']); onDone();
    } catch (x) { setErr(x instanceof Error ? x.message : 'No se pudo guardar.'); setBusy(false); }
  };
  const txt = (k: 'categoria_general' | 'categoria_particular' | 'marca' | 'modelo' | 'serie_parte' | 'unidad' | 'estado' | 'proveedor', label: string) =>
    <label className="f">{label}<input value={e[k]} onChange={(x) => set(k, x.target.value)} /></label>;
  return (
    <div className="card form" style={{ marginBottom: 16 }}>
      <h2>{nuevo ? 'Nuevo ítem de inventario' : `Editar ${item.codigo}`}</h2>
      <div className="grid g4">
        <label className="f">Tipo<select value={e.tipo} onChange={(x) => set('tipo', x.target.value as InvTipo)}>{INV_TIPOS.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label className="f">Código *<div className="row" style={{ flexWrap: 'nowrap' }}><input value={e.codigo} placeholder="REP-MEC-0001" onChange={(x) => set('codigo', x.target.value)} />{nuevo && <button type="button" className="btn ghost sm" onClick={() => set('codigo', sugerirCodigo())}>Sugerir</button>}</div></label>
        {txt('categoria_general', 'Categoría general')}{txt('categoria_particular', 'Categoría particular')}
      </div>
      <label className="f">Descripción *<input value={e.descripcion} onChange={(x) => set('descripcion', x.target.value)} /></label>
      <div className="grid g4">{txt('marca', 'Marca')}{txt('modelo', 'Modelo')}{txt('serie_parte', 'N° serie / N° parte')}{txt('unidad', 'Unidad')}</div>
      <h3>Ubicación</h3>
      <div className="grid g4">
        <label className="f">Lugar<select value={e.lugar} onChange={(x) => set('lugar', x.target.value as InvLugar)}><option value="">—</option>{LUGARES.map((l) => <option key={l}>{l}</option>)}</select></label>
        <label className="f">Rack<input list="inv-racks" value={e.rack} placeholder={e.lugar === 'Bodega' ? 'Zona B Rack 3' : 'A'} onChange={(x) => set('rack', x.target.value)} /><datalist id="inv-racks">{racks.map((r) => <option key={r} value={r} />)}</datalist></label>
        <label className="f">Nivel<input list="inv-niveles" value={e.nivel} placeholder="Estante 1" onChange={(x) => set('nivel', x.target.value)} /><datalist id="inv-niveles">{NIVELES.map((n) => <option key={n} value={n} />)}</datalist></label>
      </div>
      <h3>Relación GMM, estado y valor</h3>
      <div className="grid g4">
        <label className="f">Área asignada<select value={e.area_id ?? ''} onChange={(x) => { const a = data.areas.find((y) => y.id === x.target.value); setE((v) => ({ ...v, area_id: a?.id ?? null, area: a?.nombre ?? '' })); }}>
          <option value="">{e.area && !e.area_id ? `— (Excel: ${e.area})` : '—'}</option>{areaOptions(data.areas).map((o) => <option key={o.area.id} value={o.area.id}>{areaLabel(o)}</option>)}</select></label>
        <label className="f">Activo relacionado<select value={e.asset_id ?? ''} onChange={(x) => { const a = data.assets.find((y) => y.id === x.target.value); setE((v) => ({ ...v, asset_id: a?.id ?? null, asset_tag: a?.tag ?? '', area_id: v.area_id ?? a?.area_id ?? null, area: v.area_id ? v.area : (data.areas.find((y) => y.id === a?.area_id)?.nombre ?? v.area) })); }}>
          <option value="">{e.asset_tag && !e.asset_id ? `— (Excel: ${e.asset_tag})` : '—'}</option>
          {data.assets.filter((a) => !e.area_id || a.area_id === e.area_id || a.id === e.asset_id).sort((a, b) => (a.tag || '').localeCompare(b.tag || '')).map((a) => <option key={a.id} value={a.id}>{a.tag || 'S/TAG'} · {a.tipo} {a.marca}</option>)}</select></label>
        {txt('estado', 'Estado')}{txt('proveedor', 'Proveedor habitual')}
        <label className="f">Valor unitario CLP<input type="number" inputMode="numeric" min="0" value={e.valor_unitario ?? ''} onChange={(x) => set('valor_unitario', numOrNull(x.target.value))} /></label>
        <label className="f">Fecha última calibración<input type="date" value={e.fecha_calibracion ?? ''} onChange={(x) => set('fecha_calibracion', x.target.value || null)} /></label>
        <label className="row" style={{ alignSelf: 'end' }}><input type="checkbox" style={{ width: 'auto' }} checked={e.requiere_calibracion} onChange={(x) => set('requiere_calibracion', x.target.checked)} />Requiere calibración</label>
      </div>
      <h3>Foto</h3>
      <PhotoAttach value={foto} onChange={setFoto} max={1} />
      {!foto.length && e.foto && !esFotoReal(e.foto) && <div className="muted">Archivo indicado en el Excel: {e.foto}</div>}
      <h3>Semáforo de stock</h3>
      <div className="grid g4">
        <label className="f">Umbral Rojo (≤ cantidad insuficiente)<input type="number" min="0" step="any" value={e.umbral_rojo ?? ''} placeholder="Sin definir" onChange={(x) => set('umbral_rojo', numOrNull(x.target.value))} /></label>
        <label className="f">Umbral Amarillo (≤ atención)<input type="number" min="0" step="any" value={e.umbral_amarillo ?? ''} placeholder="Sin definir" onChange={(x) => set('umbral_amarillo', numOrNull(x.target.value))} /></label>
        {nuevo && <label className="f">Cantidad inicial<input type="number" min="0" step="any" value={inicial} onChange={(x) => setInicial(x.target.value)} /></label>}
      </div>
      <label className="f">Observaciones<textarea value={e.observaciones} onChange={(x) => set('observaciones', x.target.value)} /></label>
      {item.codigo_provisional && <label className="row"><input type="checkbox" style={{ width: 'auto' }} checked={!e.codigo_provisional} onChange={(x) => set('codigo_provisional', !x.target.checked)} />El código ya es definitivo</label>}
      {err && <div className="alert red">{err}</div>}
      <div className="row"><button className="btn" disabled={busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar'}</button><button className="btn ghost" disabled={busy} onClick={onDone}>Cancelar</button></div>
    </div>
  );
}
