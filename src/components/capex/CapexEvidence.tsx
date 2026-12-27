import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApp } from '../../lib/app';
import { insert, remove, uid } from '../../lib/db';
import { ETAPAS } from '../../lib/capex';
import { borrarFotoCapex, subirFotoCapex, useFotosCapex } from '../../lib/capexDb';
import { fmt } from '../../lib/ui';
import PhotoAttach from '../PhotoAttach';
import type { CapexEtapa, CapexProject } from '../../lib/types';

/** Galería Antes / Durante / Después: fotos por etapa con nota y fecha, en columnas para comparar. */
export function CapexPhotos({ p, edit }: { p: CapexProject; edit: boolean }) {
  const { data, me, reloadTables } = useApp();
  const fotos = useFotosCapex(data.capex_photos.filter((f) => f.project_id === p.id).sort((a, b) => a.creado.localeCompare(b.creado)));
  const [etapa, setEtapa] = useState<CapexEtapa>('antes'); const [shots, setShots] = useState<string[]>([]); const [nota, setNota] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const who = (id: string | null) => data.profiles.find((x) => x.id === id)?.nombre ?? '';
  const subir = async () => {
    if (!shots.length) return setErr('Toma o elige al menos una foto.');
    setErr(''); setBusy(true);
    try {
      for (const s of shots) await insert('capex_photos', { id: uid(), project_id: p.id, etapa, url: await subirFotoCapex(p.id, s), nota: nota.trim(), autor_id: me?.id ?? null, creado: new Date().toISOString() });
      setShots([]); setNota(''); await reloadTables(['capex_photos']);
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudieron subir las fotos.'); } finally { setBusy(false); }
  };
  const borrar = async (id: string) => {
    if (!window.confirm('¿Eliminar esta foto?')) return;
    try { const url = data.capex_photos.find((f) => f.id === id)?.url; await remove('capex_photos', id); if (url) await borrarFotoCapex(url); await reloadTables(['capex_photos']); } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo eliminar.'); }
  };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2>Fotos antes / durante / después</h2>
      <div className="capex-etapas" style={{ marginTop: 12 }}>
        {ETAPAS.map(([k, label]) => { const fs = fotos.filter((f) => f.etapa === k); return (
          <div key={k} className="capex-etapa"><h3>{label} <span className="muted">({fs.length})</span></h3>
            {fs.map((f) => <figure key={f.id}>
              <a href={f.url} target="_blank" rel="noreferrer"><img src={f.url} alt={`${label}${f.nota ? `: ${f.nota}` : ''}`} /></a>
              <figcaption>{f.nota && <div>{f.nota}</div>}<span className="muted">{fmt(f.creado)}{who(f.autor_id) && ` · ${who(f.autor_id)}`}</span>
                {edit && <button className="btn ghost sm" aria-label="Eliminar foto" onClick={() => void borrar(f.id)}><Trash2 size={12} /></button>}</figcaption>
            </figure>)}
            {!fs.length && <p className="muted">Sin fotos.</p>}
          </div>); })}
      </div>
      {edit && <div className="form" style={{ marginTop: 12 }}>
        <div className="row">{ETAPAS.map(([k, label]) => <button key={k} type="button" className={`btn sm ${etapa === k ? '' : 'ghost'}`} aria-pressed={etapa === k} onClick={() => setEtapa(k)}>{label}</button>)}</div>
        <PhotoAttach value={shots} onChange={setShots} max={6} />
        <label className="f">Nota de la foto (opcional)<input value={nota} placeholder="Ej.: rodamiento lado acople con desgaste" onChange={(e) => setNota(e.target.value)} /></label>
        <div className="row"><button className="btn sec" disabled={busy || !shots.length} onClick={() => void subir()}>{busy ? 'Subiendo…' : `Subir a «${ETAPAS.find((x) => x[0] === etapa)![1]}»`}</button></div>
      </div>}
      {err && <div className="alert red" style={{ marginTop: 8 }}>{err}</div>}
    </div>
  );
}

/** Bitácora de intervención: puntualidades técnicas con fecha y autor, aparte de las fotos. */
export function CapexNotes({ p, edit }: { p: CapexProject; edit: boolean }) {
  const { data, me, reloadTables } = useApp();
  const notas = data.capex_notes.filter((n) => n.project_id === p.id).sort((a, b) => b.creado.localeCompare(a.creado));
  const [txt, setTxt] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const who = (id: string | null) => data.profiles.find((x) => x.id === id)?.nombre ?? '—';
  const add = async () => {
    if (!txt.trim()) return setErr('Escribe la nota.');
    setErr(''); setBusy(true);
    try { await insert('capex_notes', { id: uid(), project_id: p.id, contenido: txt.trim(), autor_id: me?.id ?? null, creado: new Date().toISOString() }); setTxt(''); await reloadTables(['capex_notes']); }
    catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo guardar.'); } finally { setBusy(false); }
  };
  const borrar = async (id: string) => { if (window.confirm('¿Eliminar esta nota?')) { try { await remove('capex_notes', id); await reloadTables(['capex_notes']); } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo eliminar.'); } } };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2>Bitácora de intervención ({notas.length})</h2>
      {edit && <div className="form" style={{ marginTop: 12 }}>
        <label className="f">Nueva nota<textarea value={txt} placeholder="Mediciones, holguras, torques, hallazgos, cambios respecto del plan…" onChange={(e) => setTxt(e.target.value)} /></label>
        <div className="row"><button className="btn sec" disabled={busy} onClick={() => void add()}>{busy ? 'Guardando…' : 'Agregar nota'}</button></div>
      </div>}
      {err && <div className="alert red" style={{ marginTop: 8 }}>{err}</div>}
      <div className="capex-notas">
        {notas.map((n) => <div key={n.id} className="capex-nota">
          <div className="row"><b>{who(n.autor_id)}</b><span className="muted">{fmt(n.creado)}</span><div className="sp" />{edit && <button className="btn ghost sm" aria-label="Eliminar nota" onClick={() => void borrar(n.id)}><Trash2 size={12} /></button>}</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{n.contenido}</div>
        </div>)}
        {!notas.length && <p className="muted">Sin notas de intervención.</p>}
      </div>
    </div>
  );
}
