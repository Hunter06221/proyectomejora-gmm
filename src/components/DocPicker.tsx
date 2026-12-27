import { useRef, useState } from 'react';
import { Camera, FileText, X } from 'lucide-react';
import { compressImage } from '../lib/ui';
import type { Picked } from '../lib/docs';

/** Adjuntar un documento: foto con la cámara, imagen de la galería o PDF escaneado. */
export default function DocPicker({ value, onChange, hint = 'Foto, escaneo o PDF' }: { value: Picked | null; onChange: (v: Picked | null) => void; hint?: string }) {
  const cam = useRef<HTMLInputElement>(null); const any = useRef<HTMLInputElement>(null); const [err, setErr] = useState('');
  const take = async (f?: File | null) => {
    if (!f) return; setErr('');
    try {
      if (f.type === 'application/pdf') {
        if (f.size > 15 * 1024 * 1024) return setErr('El PDF pesa más de 15 MB.');
        return onChange({ name: f.name, blob: f, preview: null, isPdf: true });
      }
      if (!f.type.startsWith('image/')) return setErr('Elige una foto o un PDF.');
      const dataUrl = await compressImage(f, 1800);
      onChange({ name: f.name || 'foto.jpg', blob: await (await fetch(dataUrl)).blob(), preview: dataUrl, isPdf: false });
    } catch { setErr('No se pudo leer el archivo.'); }
  };
  return (
    <div className="docpick">
      {value ? (
        <div className="docpick-got">
          {value.preview ? <img src={value.preview} alt="Documento adjunto" /> : <span className="docpick-pdf"><FileText size={22} /></span>}
          <span className="docpick-name">{value.name}</span>
          <button type="button" className="btn ghost sm" aria-label="Quitar archivo" onClick={() => onChange(null)}><X size={14} />Quitar</button>
        </div>
      ) : (
        <div className="row">
          <button type="button" className="btn sec sm" onClick={() => cam.current?.click()}><Camera size={14} />Tomar foto</button>
          <button type="button" className="btn ghost sm" onClick={() => any.current?.click()}><FileText size={14} />Subir archivo</button>
          <span className="muted">{hint}</span>
        </div>
      )}
      <input ref={cam} hidden type="file" accept="image/*" capture="environment" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={any} hidden type="file" accept="image/*,application/pdf" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} />
      {err && <div className="alert red" style={{ marginTop: 6 }}>{err}</div>}
    </div>
  );
}
