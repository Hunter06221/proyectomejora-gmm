import { useCallback, useEffect, useState } from 'react';
import { isDemo, supabase } from './db';
import { dispatchPreventivePush } from './push';

/** Aviso guardado en la bandeja de la App (tabla notifications; lo crea la función send-push). */
export interface Notice { id: string; title: string; body: string; url: string; created: string; read_at: string | null }

let ultimoSyncPreventivo = 0;
/**
 * Genera los avisos preventivos internos (bandeja de la App, sin push) como máximo una vez cada 10 minutos.
 * Si falta la migración 0018 o no hay red, no hace nada.
 */
export async function syncPreventiveAlerts(): Promise<number> {
  if (isDemo || !supabase) return 0;
  const ahora = Date.now();
  if (ahora - ultimoSyncPreventivo < 10 * 60_000) return 0;
  ultimoSyncPreventivo = ahora;
  try {
    const { data, error } = await supabase.rpc('sync_preventive_notifications');
    if (error) return 0;
    const n = typeof data === 'number' ? data : 0;
    dispatchPreventivePush(); // por si quedaron avisos preventivos sin push (p. ej. un despacho fallido); si no hay, no hace nada
    return n;
  } catch {
    return 0;
  }
}

export const unreadCount = (items: Notice[]) => items.filter((n) => !n.read_at).length;

/** «hace 5 min», «hace 3 h», «ayer» o la fecha. `now` se puede inyectar para probar. */
export function timeAgo(iso: string, now = Date.now()): string {
  const min = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'ayer';
  if (d < 7) return `hace ${d} días`;
  return new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' });
}

/**
 * Bandeja de avisos del usuario: se actualiza al abrir la App, cada minuto, al volver a ella y cuando llega un push.
 * Si la tabla aún no existe o no hay red, queda vacía sin molestar.
 */
export function useInbox(profileId: string | undefined) {
  const [items, setItems] = useState<Notice[]>([]);
  const enabled = !isDemo && !!profileId;

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const { data, error } = await supabase!.from('notifications').select('id, title, body, url, created, read_at').order('created', { ascending: false }).limit(50);
      if (!error && data) setItems(data as Notice[]);
    } catch { /* sin red */ }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) { setItems([]); return; }
    const syncAndRefresh = async () => { await syncPreventiveAlerts(); await refresh(); };
    void syncAndRefresh();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const onSw = (e: MessageEvent) => { if (e.data?.type === 'gmm-push') void refresh(); }; // el service worker avisa que llegó un push
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onSw);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); navigator.serviceWorker?.removeEventListener('message', onSw); };
  }, [enabled, refresh]);

  const markRead = useCallback(async (ids: string[]) => {
    if (!enabled || !ids.length) return;
    const at = new Date().toISOString();
    setItems((cur) => cur.map((n) => (ids.includes(n.id) && !n.read_at ? { ...n, read_at: at } : n)));
    try { await supabase!.from('notifications').update({ read_at: at }).in('id', ids); } catch { /* se reintenta al actualizar */ }
  }, [enabled]);

  return { items, unread: unreadCount(items), refresh, markRead, enabled };
}
