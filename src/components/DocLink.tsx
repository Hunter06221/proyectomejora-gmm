import { FileText } from 'lucide-react';
import { isPdfPath, useDocUrl } from '../lib/docs';

/** Muestra un documento guardado: miniatura si es foto, o enlace si es PDF. Se abre en una pestaña nueva. */
export default function DocLink({ path, label = 'Ver documento' }: { path?: string | null; label?: string }) {
  const url = useDocUrl(path);
  if (!path) return <span className="muted">Sin archivo</span>;
  if (!url) return <span className="muted">Cargando…</span>;
  return isPdfPath(path)
    ? <a className="btn ghost sm" href={url} target="_blank" rel="noreferrer"><FileText size={14} />{label} (PDF)</a>
    : <a className="doclink" href={url} target="_blank" rel="noreferrer" title={label}><img src={url} alt={label} /><span>{label}</span></a>;
}
