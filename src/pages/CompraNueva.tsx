import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { Top } from '../components/Brand';
import DocPicker from '../components/DocPicker';
import { useApp } from '../lib/app';
import { insert, uid } from '../lib/db';
import { uploadDoc, type Picked } from '../lib/docs';
import { KIND_LABEL, ORIGIN_LABEL, canOperate, newEvent, validateDraft } from '../lib/compras';
import type { PurchaseKind, PurchaseOrigin, SolpedItem } from '../lib/types';
import { cantidadReposicion } from '../lib/inventory';
import { ubicacion } from '../lib/inventory';
import { assetLabel } from '../lib/ui';

interface QDraft { id: string; proveedor: string; monto: string; nota: string; doc: Picked | null }
const blankQ = (): QDraft => ({ id: uid(), proveedor: '', monto: '', nota: '', doc: null });

/** Formulario de una SOLPED: qué se necesita, de dónde nace y al menos una cotización adjunta. */
export default function CompraNueva() {
  const { data, me, reload } = useApp();
  const nav = useNavigate(); const [sp] = useSearchParams();
  const fromFailure = sp.get('falla'); const fromPlan = sp.get('plan');
  // «Solicitar reposición» desde el inventario: ?origen=stock&item=<id> precarga origen, título e ítem.
  const fromItem = sp.get('origen') === 'stock' ? sp.get('item') : null;
  const [tipo, setTipo] = useState<PurchaseKind>('repuestos');
  const [origen, setOrigen] = useState<PurchaseOrigin>(fromPlan ? 'preventivo' : fromFailure ? 'falla' : 'stock');
  const [failureId, setFailureId] = useState(fromFailure ?? ''); const [planId, setPlanId] = useState(fromPlan ?? ''); const [assetId, setAssetId] = useState('');
  const [titulo, setTitulo] = useState(''); const [desc, setDesc] = useState('');
  const [items, setItems] = useState<{ descripcion: string; cantidad: string; unidad: string }[]>([{ descripcion: '', cantidad: '1', unidad: 'un' }]);
  const [qs, setQs] = useState<QDraft[]>([blankQ()]);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [precargado, setPrecargado] = useState('');
  const itemRep = fromItem ? data.inventory_items.find((i) => i.id === fromItem) : undefined;
  useEffect(() => {
    if (!itemRep || precargado === itemRep.id) return;
    setPrecargado(itemRep.id);
    setOrigen('stock');
    setTitulo((t) => t || `Reposición de stock: ${itemRep.codigo} · ${itemRep.descripcion}`);
    setItems([{ descripcion: `${itemRep.codigo} · ${itemRep.descripcion}${[itemRep.marca, itemRep.modelo].filter(Boolean).length ? ` (${[itemRep.marca, itemRep.modelo].filter(Boolean).join(' ')})` : ''}`, cantidad: String(cantidadReposicion(itemRep)), unidad: itemRep.unidad || 'un' }]);
    setTipo(itemRep.tipo === 'Insumo/Consumible' ? 'insumos' : 'repuestos');
    if (itemRep.asset_id) setAssetId(itemRep.asset_id);
    setDesc((d) => d || `Abastecimiento de stock de ${itemRep.codigo} (${ubicacion(itemRep)}). Stock actual: ${itemRep.stock} ${itemRep.unidad}.`);
  }, [itemRep, precargado]);
  if (!canOperate(me)) return <Navigate to="/compras" />;

  const fail = data.failures.find((f) => f.id === failureId); const plan = data.plans.find((p) => p.id === planId);
  const asset = origen === 'falla' ? fail?.asset_id : origen === 'preventivo' ? plan?.asset_id : assetId || undefined;
  const openFails = data.failures.filter((f) => f.estado !== 'cerrado' || f.id === failureId).sort((a, b) => b.numero - a.numero);
  const setItem = (i: number, v: Partial<(typeof items)[number]>) => setItems(items.map((x, j) => (j === i ? { ...x, ...v } : x)));
  const setQ = (i: number, v: Partial<QDraft>) => setQs(qs.map((x, j) => (j === i ? { ...x, ...v } : x)));

  const submit = async () => {
    setErr('');
    const its: SolpedItem[] = items.map((i) => ({ descripcion: i.descripcion.trim(), cantidad: Number(i.cantidad), unidad: i.unidad.trim() || 'un' }));
    const e = validateDraft({ titulo, items: its, origen, failure_id: failureId || null, plan_id: planId || null, cotizaciones: qs.map((q) => ({ proveedor: q.proveedor, monto: Number(q.monto), archivo: q.doc })) });
    if (e) return setErr(e);
    setBusy(true);
    try {
      const id = uid();
      const cotizaciones = await Promise.all(qs.map(async (q) => ({ id: q.id, proveedor: q.proveedor.trim(), monto: Number(q.monto), nota: q.nota.trim() || undefined, archivo: await uploadDoc(`${id}/cotizacion`, q.doc!) })));
      const row = (numero: number) => ({
        id, numero, tipo, origen, failure_id: origen === 'falla' ? failureId : null, plan_id: origen === 'preventivo' ? planId : null, asset_id: asset ?? null,
        titulo: titulo.trim(), descripcion: desc.trim(), items: its, cotizaciones, cotizacion_elegida: null, solicitante: me!.id, creado: new Date().toISOString(), estado: 'pendiente_aprobacion' as const,
        aprobado_por: null, fecha_aprobacion: null, nota_rechazo: '', oc_numero: '', oc_fecha: null, oc_monto: null, oc_archivo: null, oc_registrada_por: null, oc_aprobado_por: null, oc_fecha_aprobacion: null,
        factura_numero: '', factura_fecha: null, factura_monto: null, factura_archivo: null, recepcion_por: null, recepcion_fecha: null, recepcion_nota: '',
        historial: [newEvent(me!.id, `Creó la SOLPED con ${cotizaciones.length} cotización${cotizaciones.length === 1 ? '' : 'es'}`)],
      });
      let numero = Math.max(0, ...data.solpeds.map((s) => s.numero)) + 1;
      try { await insert('solpeds', row(numero)); } catch (x) {
        // Otro usuario tomó el mismo número a la vez: se vuelve a leer y se reintenta una vez.
        if ((x as { code?: string }).code !== '23505') throw x;
        await reload(); numero += 1; await insert('solpeds', row(numero));
      }
      await reload(); nav(`/compras/${id}`);
    } catch (x) { setBusy(false); setErr(x instanceof Error ? x.message : 'No se pudo crear la solicitud.'); }
  };

  const seg = <T extends string>(val: T, set: (v: T) => void, opts: Record<string, string>) => (
    <div className="seg" role="radiogroup">{Object.entries(opts).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={val === k} className={val === k ? 'on' : ''} onClick={() => set(k as T)}>{l}</button>)}</div>
  );

  return (
    <>
      <Top low><div><Link to="/compras">← Compras</Link><h1>Nueva solicitud de pedido (SOLPED)</h1></div></Top>
      <div className="card form" style={{ maxWidth: 860 }}>
        {fromItem && <div className="alert">{itemRep ? <>Reposición de <b>{itemRep.codigo}</b> · {itemRep.descripcion}. Revisa la cantidad sugerida y adjunta al menos una cotización.</> : 'El ítem indicado no está en el inventario; completa la solicitud manualmente.'}</div>}
        <div className="step-h"><span>1</span>¿Qué se necesita?</div>
        <div className="f"><span className="lbl">Tipo de compra</span>{seg(tipo, setTipo, KIND_LABEL)}</div>
        <label className="f">Título *<input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Ej.: Rodamientos para cabezal de la pulidora PU-PL1" /></label>
        <div className="f"><span className="lbl">Detalle de ítems *</span>
          {items.map((it, i) => (
            <div className="item-row" key={i}>
              <input aria-label={`Descripción del ítem ${i + 1}`} placeholder="Descripción (modelo, medida, código…)" value={it.descripcion} onChange={(e) => setItem(i, { descripcion: e.target.value })} />
              <input aria-label="Cantidad" type="number" min="0" step="any" value={it.cantidad} onChange={(e) => setItem(i, { cantidad: e.target.value })} />
              <input aria-label="Unidad" value={it.unidad} onChange={(e) => setItem(i, { unidad: e.target.value })} placeholder="un" />
              <button type="button" className="btn ghost sm" aria-label="Quitar ítem" disabled={items.length === 1} onClick={() => setItems(items.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
          <div><button type="button" className="btn ghost sm" onClick={() => setItems([...items, { descripcion: '', cantidad: '1', unidad: 'un' }])}><Plus size={14} />Agregar ítem</button></div>
        </div>
        <label className="f">Justificación (opcional)<textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Por qué se necesita y para cuándo" /></label>

        <div className="step-h"><span>2</span>¿De dónde nace la necesidad?</div>
        <div className="f">{seg(origen, (v) => { setOrigen(v); }, ORIGIN_LABEL)}</div>
        {origen === 'falla' && <label className="f">Falla o hallazgo *<select value={failureId} onChange={(e) => setFailureId(e.target.value)}><option value="">Elige…</option>{openFails.map((f) => <option key={f.id} value={f.id}>#{f.numero} · {assetLabel(data.assets.find((a) => a.id === f.asset_id))} — {f.descripcion.slice(0, 50)}</option>)}</select></label>}
        {origen === 'preventivo' && <label className="f">Plan preventivo *<select value={planId} onChange={(e) => setPlanId(e.target.value)}><option value="">Elige…</option>{data.plans.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {assetLabel(data.assets.find((a) => a.id === p.asset_id))}</option>)}</select></label>}
        {origen === 'stock' && <label className="f">Equipo (opcional)<select value={assetId} onChange={(e) => setAssetId(e.target.value)}><option value="">Stock general</option>{data.assets.filter((a) => a.estado !== 'desincorporado').map((a) => <option key={a.id} value={a.id}>{assetLabel(a)}</option>)}</select></label>}
        {origen !== 'stock' && asset && <div className="muted">Equipo: {assetLabel(data.assets.find((a) => a.id === asset))}</div>}

        <div className="step-h"><span>3</span>Cotizaciones <small>(al menos una, con su archivo)</small></div>
        {qs.map((q, i) => (
          <div className="quote-edit" key={q.id}>
            <div className="row"><b>Cotización {i + 1}</b><span className="sp" />{qs.length > 1 && <button type="button" className="btn ghost sm" onClick={() => setQs(qs.filter((_, j) => j !== i))}><Trash2 size={14} />Quitar</button>}</div>
            <div className="grid g2" style={{ gap: 10 }}>
              <label className="f">Proveedor *<input value={q.proveedor} onChange={(e) => setQ(i, { proveedor: e.target.value })} /></label>
              <label className="f">Monto total (CLP) *<input type="number" min="0" inputMode="numeric" value={q.monto} onChange={(e) => setQ(i, { monto: e.target.value })} /></label>
            </div>
            <label className="f">Nota (plazo, condiciones)<input value={q.nota} onChange={(e) => setQ(i, { nota: e.target.value })} /></label>
            <DocPicker value={q.doc} onChange={(doc) => setQ(i, { doc })} hint="Foto, escaneo o PDF de la cotización *" />
          </div>
        ))}
        <div><button type="button" className="btn ghost sm" onClick={() => setQs([...qs, blankQ()])}><Plus size={14} />Agregar otra cotización</button></div>

        {err && <div className="alert red" role="alert">{err}</div>}
        <div className="row"><button className="btn accent" disabled={busy} onClick={submit}>{busy ? 'Enviando…' : 'Enviar a aprobación'}</button><span className="muted">La aprueba el Jefe de Mantenimiento.</span></div>
      </div>
    </>
  );
}
