// Edita, elimina o cambia la contraseña de un perfil (y su usuario de acceso). Solo puede invocarlo un administrador de GMM.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const ROLES = ['admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador', 'mantenimiento', 'supervisor'];
const ADMIN_ROLES = ['admin', 'gerencia_operaciones', 'jefe_mantencion'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /i, '');
  const { data: caller } = await admin.auth.getUser(token);
  if (!caller?.user) return json({ error: 'No autenticado' }, 401);
  const { data: me } = await admin.from('profiles').select('rol').eq('id', caller.user.id).maybeSingle();
  if (!me || !ADMIN_ROLES.includes(me.rol)) return json({ error: 'Solo administradores' }, 403);

  const { action, id, nombre, email, rol, password, aprueba_solped, aprueba_oc } = await req.json().catch(() => ({}));
  if (!['update', 'delete', 'set-password'].includes(action) || typeof id !== 'string') return json({ error: 'Solicitud inválida' }, 400);
  const { data: target } = await admin.from('profiles').select('id, nombre, email, rol').eq('id', id).maybeSingle();
  if (!target) return json({ error: 'Perfil no encontrado' }, 404);

  const otherAdmins = async () =>
    (await admin.from('profiles').select('id', { count: 'exact', head: true }).in('rol', ADMIN_ROLES).neq('id', id)).count ?? 0;
  const noAuthUser = (e: { status?: number; code?: string } | null) => !!e && (e.status === 404 || e.code === 'user_not_found');

  if (action === 'set-password') {
    if (typeof password !== 'string' || password.length < 8) return json({ error: 'La contraseña debe tener 8 o más caracteres.' }, 400);
    const { error } = await admin.auth.admin.updateUserById(id, { password });
    if (noAuthUser(error)) return json({ error: 'Este perfil aún no tiene acceso; créalo con "Crear usuario" usando su correo.' }, 404);
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true });
  }

  if (action === 'delete') {
    if (id === caller.user.id) return json({ error: 'No puedes eliminar tu propio perfil.' }, 400);
    if (ADMIN_ROLES.includes(target.rol) && (await otherAdmins()) === 0) return json({ error: 'Debe quedar al menos un administrador.' }, 400);
    const reports = (await admin.from('failures').select('id', { count: 'exact', head: true }).eq('reportado_por', id)).count ?? 0;
    const comments = (await admin.from('feedback').select('id', { count: 'exact', head: true }).eq('autor', id)).count ?? 0;
    const solpeds = (await admin.from('solpeds').select('id', { count: 'exact', head: true })
      .or(`solicitante.eq.${id},aprobado_por.eq.${id},oc_registrada_por.eq.${id},oc_aprobado_por.eq.${id},recepcion_por.eq.${id}`)).count ?? 0;
    if (reports + comments + solpeds > 0)
      return json({ error: `Tiene ${reports} reporte(s), ${comments} comentario(s) y ${solpeds} SOLPED(s) asociadas; eliminarlo rompería ese historial. Cámbiale el rol o quítale sus asignaciones en su lugar.` }, 409);
    const { error: de } = await admin.auth.admin.deleteUser(id);
    if (de && !noAuthUser(de)) return json({ error: de.message }, 400);
    const { error } = await admin.from('profiles').delete().eq('id', id); // sus asignaciones se eliminan en cascada
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true });
  }

  // update
  const nuevoNombre = String(nombre ?? '').trim();
  const nuevoEmail = String(email ?? '').trim();
  if (!nuevoNombre || !EMAIL.test(nuevoEmail) || !ROLES.includes(rol)) return json({ error: 'Datos inválidos (nombre, correo y rol).' }, 400);
  if (ADMIN_ROLES.includes(target.rol) && !ADMIN_ROLES.includes(rol) && (await otherAdmins()) === 0) return json({ error: 'Debe quedar al menos un administrador.' }, 400);

  if (nuevoEmail.toLowerCase() !== target.email.toLowerCase()) {
    const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).ilike('email', nuevoEmail).neq('id', id);
    if (count) return json({ error: 'Ese correo ya pertenece a otro perfil.' }, 409);
    const { error: ue } = await admin.auth.admin.updateUserById(id, { email: nuevoEmail, email_confirm: true });
    if (ue && !noAuthUser(ue)) return json({ error: ue.message }, 400);
  }
  const patch: Record<string, unknown> = { nombre: nuevoNombre, email: nuevoEmail, rol };
  if (typeof aprueba_solped === 'boolean') patch.aprueba_solped = aprueba_solped;
  if (typeof aprueba_oc === 'boolean') patch.aprueba_oc = aprueba_oc;
  const { error } = await admin.from('profiles').update(patch).eq('id', id);
  if (error) return json({ error: error.message }, 400);
  return json({ ok: true });
});
