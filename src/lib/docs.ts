import { useEffect, useState } from 'react';
import { supabase, uid } from './db';
import { blobToDataUrl } from './ui';

/** Archivo elegido por el usuario y listo para subir: foto (ya comprimida) o PDF. */
export interface Picked { name: string; blob: Blob; preview: string | null; isPdf: boolean }

/** Sube el archivo al almacenamiento privado de compras y devuelve su ruta. Sin Supabase (demo) lo guarda en línea como data URL. */
export async function uploadDoc(folder: string, p: Picked): Promise<string> {
  if (!supabase) return blobToDataUrl(p.blob);
  const path = `${folder}/${uid()}.${p.isPdf ? 'pdf' : 'jpg'}`;
  const { error } = await supabase.storage.from('compras-docs').upload(path, p.blob, { contentType: p.isPdf ? 'application/pdf' : 'image/jpeg' });
  if (error) throw error;
  return path;
}

/** Dirección temporal (1 hora) para ver un documento guardado. Las data URL y los enlaces se usan tal cual. */
export function useDocUrl(path?: string | null) {
  const direct = !!path && (path.startsWith('data:') || path.startsWith('http'));
  const [url, setUrl] = useState<string | null>(direct ? path! : null);
  useEffect(() => {
    if (!path) return setUrl(null);
    if (direct || !supabase) return setUrl(path);
    let alive = true;
    void supabase.storage.from('compras-docs').createSignedUrl(path, 3600).then(({ data }) => { if (alive) setUrl(data?.signedUrl ?? null); });
    return () => { alive = false; };
  }, [path, direct]);
  return url;
}
export const isPdfPath = (p?: string | null) => !!p && (p.startsWith('data:application/pdf') || p.toLowerCase().endsWith('.pdf'));
