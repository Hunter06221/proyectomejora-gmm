import { useEffect, useState } from 'react';
import { enablePush, pushState, type PushState } from '../lib/push';

const KEY = 'gmm-push-nudge'; // se oculta solo durante esta sesión del navegador: si sigue sin activar, vuelve a aparecer
const stored = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };

/**
 * Aviso para quien debe recibir notificaciones pero aún no las activó en este dispositivo.
 * `needs`: el usuario es de Mantención/admin o tiene áreas o equipos asignados.
 */
export default function PushNudge({ needs }: { needs: boolean }) {
  const [st, setSt] = useState<PushState | null>(null);
  const [hidden, setHidden] = useState(stored);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { if (needs) void pushState().then(setSt); }, [needs]);
  if (!needs || hidden || !st || st === 'unsupported' || st === 'on') return null;
  const hide = () => { try { sessionStorage.setItem(KEY, '1'); } catch { /* ignorar */ } setHidden(true); };
  const activar = async () => { setBusy(true); setErr(''); const e = await enablePush(); setBusy(false); if (e) setErr(e); else setSt(await pushState()); };
  return (
    <div className="alert pushnudge" role="status">
      <b>Activa las notificaciones en este dispositivo.</b>{' '}
      {st === 'off' && 'Sin ellas no te enteras al instante de las fallas nuevas ni de los casos que te asignan.'}
      {st === 'denied' && 'Están bloqueadas: actívalas en los ajustes del navegador o de la App para este sitio.'}
      {st === 'ios-install' && 'En iPhone funcionan solo con la App instalada: toca Compartir → Agregar a la pantalla de inicio, ábrela desde el ícono y actívalas con la campana.'}
      {err && <div>{err}</div>}
      <div className="row" style={{ marginTop: 8 }}>
        {st === 'off' && <button type="button" className="btn sm" disabled={busy} onClick={activar}>Activar notificaciones</button>}
        <button type="button" className="btn ghost sm" onClick={hide}>Ahora no</button>
      </div>
    </div>
  );
}
