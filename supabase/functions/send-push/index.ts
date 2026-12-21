// Notificaciones push: registra los dispositivos y avisa según los eventos de la App. Solo usuarios con sesión.
// Las claves VAPID se generan la primera vez y se guardan en push_config (solo la service role las lee).
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { noticeAreaAssigned, noticeCaseAssigned, noticeFailureCreated, noticeStatusChanged, type Notice, ADMIN_ROLES, MANT_ROLES } from './recipients.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-dispatch-secret',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const SUBJECT = 'https://gmm-glasstech-operaciones.vercel.app';
const RECENT_MS = 10 * 60 * 1000;
const INBOX_DAYS = 30;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? '');

  // Despacho de avisos preventivos por push: lo pide el trabajo programado de la base de datos (pg_cron + pg_net)
  // con el secreto compartido, o un usuario con sesión después de generar los avisos al abrir la App.
  if (action === 'dispatch-preventive') {
    const given = req.headers.get('x-dispatch-secret') ?? '';
    let allowed = false;
    if (given) {
      const { data: secret } = await db.rpc('push_dispatch_secret');
      allowed = typeof secret === 'string' && secret.length > 0 && sameSecret(given, secret);
    } else {
      const t = (req.headers.get('Authorization') ?? '').replace(/^Bearer /i, '');
      const { data: u } = t ? await db.auth.getUser(t) : { data: null };
      if (u?.user) allowed = !!(await db.from('profiles').select('id').eq('id', u.user.id).maybeSingle()).data;
    }
    if (!allowed) return json({ error: 'No autorizado' }, 401);
    return json(await dispatchPreventive(db));
  }

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /i, '');
  const { data: caller } = await db.auth.getUser(token);
  if (!caller?.user) return json({ error: 'No autenticado' }, 401);
  const { data: me } = await db.from('profiles').select('id, rol').eq('id', caller.user.id).maybeSingle();
  if (!me) return json({ error: 'Sin perfil' }, 403);


  // Claves VAPID: se crean una vez.
  const keys = async () => {
    let { data } = await db.from('push_config').select('public_key, private_key').eq('id', 1).maybeSingle();
    if (!data) {
      const k = webpush.generateVAPIDKeys();
      await db.from('push_config').upsert({ id: 1, public_key: k.publicKey, private_key: k.privateKey }, { onConflict: 'id', ignoreDuplicates: true });
      ({ data } = await db.from('push_config').select('public_key, private_key').eq('id', 1).maybeSingle());
    }
    return data!;
  };

  if (action === 'public-key') return json({ ok: true, key: (await keys()).public_key });

  if (action === 'subscribe') {
    const s = body.subscription;
    if (!s?.endpoint || !s?.keys?.p256dh || !s?.keys?.auth) return json({ error: 'Suscripción inválida' }, 400);
    const { error } = await db.from('push_subscriptions').upsert({ endpoint: s.endpoint, profile_id: me.id, p256dh: s.keys.p256dh, auth: s.keys.auth, user_agent: String(body.user_agent ?? '').slice(0, 200) }, { onConflict: 'endpoint' });
    return error ? json({ error: error.message }, 400) : json({ ok: true });
  }
  if (action === 'unsubscribe') {
    if (typeof body.endpoint === 'string') await db.from('push_subscriptions').delete().eq('endpoint', body.endpoint).eq('profile_id', me.id);
    return json({ ok: true });
  }
  // Solo administradores: cuántos dispositivos con avisos activos tiene cada perfil (la tabla no se puede leer desde la App).
  if (action === 'devices') {
    if (!ADMIN_ROLES.includes(me.rol)) return json({ error: 'Solo administradores' }, 403);
    const { data: rows, error } = await db.from('push_subscriptions').select('profile_id');
    if (error) return json({ error: error.message }, 400);
    const devices: Record<string, number> = {};
    for (const r of rows ?? []) devices[r.profile_id] = (devices[r.profile_id] ?? 0) + 1;
    return json({ ok: true, devices });
  }
  if (action !== 'notify') return json({ error: 'Acción inválida' }, 400);

  // ── Avisos: los destinatarios y el texto salen de la base de datos, nunca del cliente ──
  const [{ data: profiles }, { data: assets }, { data: assignments }] = await Promise.all([
    db.from('profiles').select('id, nombre, rol'), db.from('assets').select('id, parent_id, area_id, tag, tipo, marca'), db.from('assignments').select('id, profile_id, asset_id, area_id'),
  ]);
  const c = { profiles: profiles ?? [], assets: assets ?? [], assignments: assignments ?? [], actor: me.id };
  const mant = MANT_ROLES.includes(me.rol);
  const recent = (iso: string) => Date.now() - new Date(iso).getTime() < RECENT_MS;
  const loadFailure = async (id: unknown) => (typeof id === 'string' ? (await db.from('failures').select('id, numero, tipo, asset_id, severidad, detiene_produccion, descripcion, encargado_id, reportado_por, creado').eq('id', id).maybeSingle()).data : null);

  let notice: Notice | null = null; let key = '';
  switch (body.event) {
    case 'failure_created': {
      const f = await loadFailure(body.failure_id);
      if (!f || f.reportado_por !== me.id || !recent(f.creado)) return json({ error: 'Evento no válido' }, 403);
      notice = noticeFailureCreated(f, c); key = `created:${f.id}`; break;
    }
    case 'status_changed': {
      const { data: fb } = typeof body.feedback_id === 'string' ? await db.from('feedback').select('id, failure_id, autor, estado, comentario, creado').eq('id', body.feedback_id).maybeSingle() : { data: null };
      if (!fb || fb.autor !== me.id || !fb.estado || !recent(fb.creado)) return json({ error: 'Evento no válido' }, 403);
      const f = await loadFailure(fb.failure_id); if (!f) return json({ error: 'Falla no encontrada' }, 404);
      notice = noticeStatusChanged(f, fb.estado, fb.comentario ?? '', c); key = `status:${fb.id}`; break;
    }
    case 'case_assigned': {
      const f = await loadFailure(body.failure_id);
      if (!mant || !f || !f.encargado_id) return json({ error: 'Evento no válido' }, 403);
      notice = noticeCaseAssigned(f, c); key = `assigned:${f.id}:${f.encargado_id}:${Math.floor(Date.now() / RECENT_MS)}`; break;
    }
    case 'area_assigned': {
      const { data: s } = typeof body.assignment_id === 'string' ? await db.from('assignments').select('id, profile_id, asset_id, area_id').eq('id', body.assignment_id).maybeSingle() : { data: null };
      if (!ADMIN_ROLES.includes(me.rol) || !s) return json({ error: 'Evento no válido' }, 403);
      const area = s.area_id ? (await db.from('areas').select('nombre').eq('id', s.area_id).maybeSingle()).data?.nombre : undefined;
      notice = noticeAreaAssigned(s, area, c); key = `asg:${s.id}`; break;
    }
    default: return json({ error: 'Evento desconocido' }, 400);
  }
  // Cada resultado queda en los logs de la función (Supabase → Edge Functions → send-push → Logs) para poder diagnosticar un aviso que no llegó.
  const recipients = notice.recipients;
  const finish = (r: Record<string, unknown>) => {
    console.log(JSON.stringify({ fn: 'send-push', event: body.event, key, actor: me.id, recipients: recipients.length, ...r }));
    return json({ ok: true, sent: r.sent, devices: r.devices, reason: r.reason, recipients: recipients.length }); // al cliente solo conteos; los ids quedan en los logs
  };
  if (!recipients.length) return finish({ sent: 0, reason: 'sin destinatarios' });

  // Un evento se envía una sola vez.
  const { error: dup } = await db.from('push_log').insert({ key });
  if (dup) return finish({ sent: 0, reason: 'ya enviado' });

  // Bandeja de la App: el aviso queda guardado para cada destinatario aunque no tenga dispositivo o el push falle.
  const { error: inboxErr } = await db.from('notifications').insert(recipients.map((profile_id) => ({ profile_id, title: notice!.title, body: notice!.body, url: notice!.url, tag: notice!.tag })));
  if (inboxErr) console.error('bandeja', inboxErr.message);
  await db.from('notifications').delete().lt('created', new Date(Date.now() - INBOX_DAYS * 86400000).toISOString()); // conserva solo los últimos días

  const { data: subs } = await db.from('push_subscriptions').select('endpoint, p256dh, auth, profile_id').in('profile_id', recipients);
  const withDevice = new Set((subs ?? []).map((s) => s.profile_id));
  const sinDispositivo = recipients.filter((id) => !withDevice.has(id)); // quienes no recibieron push porque nunca lo activaron
  if (!subs?.length) return finish({ sent: 0, devices: 0, reason: 'sin dispositivos', sin_dispositivo: sinDispositivo, bandeja: !inboxErr });
  const k = await keys();
  webpush.setVapidDetails(SUBJECT, k.public_key, k.private_key);
  const payload = JSON.stringify({ title: notice.title, body: notice.body, url: notice.url, tag: notice.tag });
  let sent = 0; const dead: string[] = []; const errors: (number | string)[] = [];
  await Promise.all(subs.map(async (s) => {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: notice!.urgent ? 'high' : 'normal' }); sent++; }
    catch (e) {
      const code = (e as { statusCode?: number }).statusCode; errors.push(code ?? 'sin código');
      if (code === 404 || code === 410) dead.push(s.endpoint); else console.error('push', code, (e as Error).message);
    }
  }));
  if (dead.length) await db.from('push_subscriptions').delete().in('endpoint', dead);
  return finish({ sent, devices: subs.length, failed: errors.length, errors, dead: dead.length, sin_dispositivo: sinDispositivo, bandeja: !inboxErr });
});

/** Comparación en tiempo constante del secreto de despacho. */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

type Db = ReturnType<typeof createClient>;

/**
 * Envía por push los avisos preventivos quincenales que están en la bandeja y aún no se despacharon.
 * claim_preventive_push los marca como despachados al tomarlos, así dos despachos simultáneos no duplican envíos.
 * Se agrupan por aviso (mismo plan, fecha y tipo): un push por dispositivo con la cantidad de avisos.
 */
async function dispatchPreventive(db: Db): Promise<Record<string, unknown>> {
  const { data: claimed, error } = await db.rpc('claim_preventive_push', { lim: 500 });
  if (error) { console.error('claim_preventive_push', error.message); return { ok: false, error: error.message }; }
  const rows = (claimed ?? []) as { id: string; profile_id: string; title: string; body: string; url: string; tag: string }[];
  const summary: Record<string, unknown> = { ok: true, claimed: rows.length, sent: 0, devices: 0 };
  if (rows.length) {
    const groups = new Map<string, { title: string; body: string; url: string; tag: string; recipients: Set<string> }>();
    for (const r of rows) {
      const g = groups.get(r.tag) ?? { title: r.title, body: r.body, url: r.url, tag: r.tag, recipients: new Set<string>() };
      g.recipients.add(r.profile_id); groups.set(r.tag, g);
    }
    const people = [...new Set(rows.map((r) => r.profile_id))];
    const { data: subs } = await db.from('push_subscriptions').select('endpoint, p256dh, auth, profile_id').in('profile_id', people);
    summary.groups = groups.size; summary.devices = subs?.length ?? 0;
    if (subs?.length) {
      let { data: k } = await db.from('push_config').select('public_key, private_key').eq('id', 1).maybeSingle();
      if (!k) {
        const nk = webpush.generateVAPIDKeys();
        await db.from('push_config').upsert({ id: 1, public_key: nk.publicKey, private_key: nk.privateKey }, { onConflict: 'id', ignoreDuplicates: true });
        ({ data: k } = await db.from('push_config').select('public_key, private_key').eq('id', 1).maybeSingle());
      }
      webpush.setVapidDetails(SUBJECT, k!.public_key, k!.private_key);
      let sent = 0; const dead: string[] = [];
      for (const g of groups.values()) {
        const payload = JSON.stringify({ title: g.title, body: g.body, url: g.url, tag: g.tag });
        await Promise.all(subs.filter((s) => g.recipients.has(s.profile_id)).map(async (s) => {
          try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: 'normal' }); sent++; }
          catch (e) { const code = (e as { statusCode?: number }).statusCode; if (code === 404 || code === 410) dead.push(s.endpoint); else console.error('push preventivo', code, (e as Error).message); }
        }));
      }
      if (dead.length) await db.from('push_subscriptions').delete().in('endpoint', dead);
      summary.sent = sent;
    }
  }
  // Si quedaron más pendientes que el límite, se pide otro despacho en la próxima pasada del trabajo programado.
  console.log(JSON.stringify({ fn: 'send-push', event: 'dispatch-preventive', ...summary }));
  return summary;
}
