import { puedeRol } from './roles';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { isDemo, list, supabase, uid } from './db';
import { LIVE_TABLES, MIN_REFRESH_MS, REFRESH_EVERY_MS, debeRefrescar } from './refresh';
import type { Profile, Tables, TableName } from './types';

type Data = { [K in TableName]: Tables[K][] };
const empty: Data = { profiles: [], areas: [], assets: [], assignments: [], failures: [], feedback: [], plans: [], work_orders: [], cost_docs: [], solpeds: [], inventory_items: [], inventory_movements: [], work_order_comments: [], preventive_interventions: [], capex_projects: [], capex_tasks: [], capex_resources: [], capex_docs: [], capex_photos: [], capex_notes: [] };
/** Tablas que se cargan completas. Los movimientos del inventario (kardex) crecen sin límite: se leen al abrir un ítem o una falla (useMovimientos). */
const NAMES = (Object.keys(empty) as TableName[]).filter((n) => n !== 'inventory_movements');

interface Ctx {
  data: Data; me: Profile | null; loading: boolean; reload: () => Promise<void>;
  /** Recarga solo las tablas indicadas (más liviano que reload() en el teléfono). */
  reloadTables: (names: TableName[]) => Promise<void>;
  signIn: (idOrEmail: string, password?: string) => Promise<string | null>; resetPassword: (email: string) => Promise<string | null>; signOut: () => Promise<void>;
  can: (...roles: Profile['rol'][]) => boolean;
}
const C = createContext<Ctx>(null!);
export const useApp = () => useContext(C);

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data>(empty);
  const [me, setMe] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  /** Vuelve a leer las tablas indicadas y deja intactas las demás. */
  const reloadTables = useCallback(async (names: TableName[]) => {
    const res = await Promise.all(names.map((n) => list(n)));
    setData((cur) => ({ ...cur, ...Object.fromEntries(names.map((n, i) => [n, res[i]])) }) as Data);
  }, []);
  const reload = useCallback(() => reloadTables(NAMES), [reloadTables]);

  const resolveSupabaseUser = useCallback(async () => {
    if (!supabase) return;
    const { data: s } = await supabase.auth.getSession();
    const email = s.session?.user.email;
    if (!email) return setMe(null);
    await supabase.rpc('claim_profile'); // enlaza el perfil precargado con este usuario M365
    const profiles = await list('profiles');
    const p = profiles.find((x) => x.email.toLowerCase() === email.toLowerCase());
    // Sin auto-registro: si el correo no tiene perfil, no hay acceso.
    if (!p) { await supabase.auth.signOut({ scope: 'local' }); return setMe(null); }
    setMe(p);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        if (isDemo) {
          const id = localStorage.getItem('gmm-demo-user');
          await reload();
          if (id) setMe((await list('profiles')).find((p) => p.id === id) ?? null);
        } else {
          await resolveSupabaseUser();
          await reload();
          supabase!.auth.onAuthStateChange(() => { void resolveSupabaseUser().then(reload); });
        }
      } finally { setLoading(false); }
    })();
  }, [reload, resolveSupabaseUser]);

  // Datos al día sin tener que recargar: al volver a la App, cada minuto mientras está visible y apenas llega un push.
  const refreshing = useRef(false); const lastRefresh = useRef(0); const pending = useRef(false);
  const meId = me?.id;
  useEffect(() => {
    if (isDemo || !meId) return;
    lastRefresh.current = Date.now();
    let alive = true;
    const run = async (force: boolean) => {
      if (refreshing.current) { if (force) pending.current = true; return; } // un push llegado en pleno refresco se reintenta al terminar
      if (!force && !debeRefrescar(lastRefresh.current, Date.now(), MIN_REFRESH_MS, false)) return;
      refreshing.current = true; lastRefresh.current = Date.now();
      try { await reloadTables(LIVE_TABLES); } catch { /* sin red: se conservan los datos actuales */ } finally { refreshing.current = false; }
      if (alive && pending.current) { pending.current = false; void run(true); }
    };
    const whenVisible = () => { if (document.visibilityState === 'visible') void run(false); };
    const onSw = (e: MessageEvent) => { if (e.data?.type === 'gmm-push') void run(true); }; // el service worker avisa que llegó un push
    const timer = setInterval(whenVisible, REFRESH_EVERY_MS);
    document.addEventListener('visibilitychange', whenVisible);
    window.addEventListener('focus', whenVisible);
    window.addEventListener('online', whenVisible);
    navigator.serviceWorker?.addEventListener('message', onSw);
    return () => {
      alive = false; clearInterval(timer);
      document.removeEventListener('visibilitychange', whenVisible); window.removeEventListener('focus', whenVisible); window.removeEventListener('online', whenVisible);
      navigator.serviceWorker?.removeEventListener('message', onSw);
    };
  }, [meId, reloadTables]);

  const signIn = async (idOrEmail: string, password?: string): Promise<string | null> => {
    if (isDemo) {
      localStorage.setItem('gmm-demo-user', idOrEmail);
      setMe(data.profiles.find((p) => p.id === idOrEmail) ?? null);
      return null;
    }
    const email = idOrEmail.trim(); const pass = password ?? '';
    let { error } = await supabase!.auth.signInWithPassword({ email, password: pass });
    // Algunos teclados agregan un espacio al final al elegir una sugerencia: se reintenta sin espacios en los extremos.
    if (error && pass !== pass.trim()) ({ error } = await supabase!.auth.signInWithPassword({ email, password: pass.trim() }));
    if (error) return 'Correo o contraseña incorrectos.';
    await resolveSupabaseUser();
    await reload();
    return null;
  };
  const resetPassword = async (email: string): Promise<string | null> => {
    if (isDemo) return null;
    const { error } = await supabase!.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin });
    return error ? 'No se pudo enviar el correo.' : null;
  };
  const signOut = async () => {
    // El dispositivo sigue asociado a la cuenta: así los avisos llegan aunque se cierre la sesión o la App.
    // Si otra persona ingresa en este dispositivo, syncPush lo reasocia a su cuenta.
    if (isDemo) localStorage.removeItem('gmm-demo-user'); else await supabase!.auth.signOut({ scope: 'local' });
    setMe(null);
  };
  const can = (...roles: Profile['rol'][]) => puedeRol(me?.rol, ...roles);

  return <C.Provider value={{ data, me, loading, reload, reloadTables, signIn, resetPassword, signOut, can }}>{children}</C.Provider>;
}
export { uid };
