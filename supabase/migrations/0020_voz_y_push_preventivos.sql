-- 0020: Fase 7 · dictado por voz (frontend) y notificaciones push de los avisos preventivos.
--  * notifications.push_sent_at: cuándo se confirmó el envío push de cada aviso preventivo (null = pendiente).
--  * notifications.push_claimed_at: reserva temporal mientras un despacho está enviando (evita duplicados sin marcar antes de tiempo).
--  * sync_preventive_notifications_internal(): misma lógica de 0018 (excluye planes con OT en_espera), sin exigir sesión,
--    para el trabajo programado. Incluye a supervisor entre los destinatarios (decisión de Francisco).
--  * sync_preventive_notifications(): conserva la guarda de sesión y delega en la interna.
--  * push_dispatch: una fila con el secreto compartido entre la base y send-push, el JWT anon para pasar verify_jwt
--    y la URL de destino (endpoint_url). Todo se carga fuera del repositorio; aquí no hay URL ni secreto fijo.
--  * pg_cron cada 15 min: genera los avisos y, solo entre 07:00 y 20:00 hora de Chile (America/Santiago), pide el despacho.
--  * claim / finish / release: se reserva, y push_sent_at se marca solo cuando send-push confirma el envío.

alter table public.notifications add column if not exists push_sent_at timestamptz;
alter table public.notifications add column if not exists push_claimed_at timestamptz;
-- Los avisos preventivos que ya estaban en la bandeja no se envían por push hacia atrás.
update public.notifications set push_sent_at = created where tag like 'prev:%' and push_sent_at is null;
create index if not exists notifications_prev_push_pending_idx on public.notifications (created) where push_sent_at is null and tag like 'prev:%';

-- Generación interna: copia fiel de la función vigente de 0018, sin la guarda de sesión, sumando supervisor.
create or replace function public.sync_preventive_notifications_internal()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  hoy date := (now() at time zone 'America/Santiago')::date;
  rec record;
  dias integer;
  ciclo integer;
  avisos text[];
  aviso text;
  titulo text;
  cuerpo text;
  clave text;
  n integer;
  total integer := 0;
begin
  for rec in
    select p.id, p.nombre, p.frecuencia, p.proxima_fecha, p.responsable,
           a.tag as asset_tag, a.tipo as asset_tipo
    from public.plans p
    join public.assets a on a.id = p.asset_id
    where p.frecuencia <> 'imprevistos'
      and p.proxima_fecha is not null
      and not exists (select 1 from public.work_orders w where w.plan_id = p.id and w.estado = 'en_espera')
  loop
    dias := rec.proxima_fecha - hoy;
    avisos := array[]::text[];

    if dias <= 15 and dias >= 0 then
      avisos := array_append(avisos, 'amarillo_15');
      if dias <= 7 then
        avisos := array_append(avisos, 'amarillo_7');
      end if;
    elsif dias < 0 then
      ciclo := floor(((-dias) - 1) / 15.0)::integer + 1;
      avisos := array_append(avisos, 'rojo_' || ciclo::text);
    end if;

    foreach aviso in array avisos loop
      clave := 'prev:' || rec.id || ':' || to_char(rec.proxima_fecha, 'YYYY-MM-DD') || ':' || aviso;
      if aviso = 'amarillo_15' then
        titulo := 'Preventivo próximo: ' || rec.nombre;
        cuerpo := coalesce(nullif(rec.asset_tag, ''), 'S/TAG') || ' · ' || rec.asset_tipo
          || ' · Próxima fecha: ' || to_char(rec.proxima_fecha, 'DD-MM-YYYY')
          || case when dias = 0 then ' (vence hoy)' else ' (en ' || dias::text || ' día' || case when dias = 1 then '' else 's' end || ')' end;
      elsif aviso = 'amarillo_7' then
        titulo := 'Preventivo esta semana: ' || rec.nombre;
        cuerpo := coalesce(nullif(rec.asset_tag, ''), 'S/TAG') || ' · ' || rec.asset_tipo
          || ' · Próxima fecha: ' || to_char(rec.proxima_fecha, 'DD-MM-YYYY')
          || case when dias = 0 then ' (vence hoy)' else ' (en ' || dias::text || ' día' || case when dias = 1 then '' else 's' end || ')' end;
      else
        titulo := 'Preventivo vencido: ' || rec.nombre;
        cuerpo := coalesce(nullif(rec.asset_tag, ''), 'S/TAG') || ' · ' || rec.asset_tipo
          || ' · Venció el ' || to_char(rec.proxima_fecha, 'DD-MM-YYYY')
          || ' (hace ' || (-dias)::text || ' día' || case when -dias = 1 then '' else 's' end || ')';
      end if;

      insert into public.notifications (profile_id, title, body, url, tag)
      select dest.id, titulo, cuerpo, '/planes?plan=' || rec.id, clave
      from (
        select pr.id
        from public.profiles pr
        where pr.rol in ('admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador', 'mantenimiento', 'supervisor')
        union
        select rec.responsable
        where rec.responsable is not null
      ) dest
      on conflict (profile_id, tag) where tag like 'prev:%' do nothing;

      get diagnostics n = row_count;
      total := total + n;
    end loop;
  end loop;

  return total;
end $$;
revoke all on function public.sync_preventive_notifications_internal() from public, anon, authenticated;

-- La función que llama la App conserva la guarda de sesión de Fase 4 y delega en la interna.
create or replace function public.sync_preventive_notifications()
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return 0;
  end if;
  return public.sync_preventive_notifications_internal();
end $$;
revoke all on function public.sync_preventive_notifications() from public, anon;
grant execute on function public.sync_preventive_notifications() to authenticated;

-- Configuración del despacho (una sola fila). Sin acceso desde la App.
create table if not exists public.push_dispatch (
  id int primary key default 1 check (id = 1),
  dispatch_secret text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  anon_jwt text not null default '',      -- JWT anon (público) para pasar verify_jwt; se carga fuera del repositorio
  endpoint_url text not null default '',  -- URL de send-push de este proyecto; se carga fuera del repositorio
  hora_desde time not null default '07:00',
  hora_hasta time not null default '20:00',
  activo boolean not null default true,
  created timestamptz not null default now()
);
alter table public.push_dispatch enable row level security;
revoke all on public.push_dispatch from public, anon, authenticated;
insert into public.push_dispatch (id) values (1) on conflict (id) do nothing;

-- ¿Está abierta la ventana de envío? Se evalúa en hora de Chile, así respeta el cambio de horario de verano/invierno.
create or replace function public.preventive_push_window_open(at timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select d.activo
       and (at at time zone 'America/Santiago')::time >= d.hora_desde
       and (at at time zone 'America/Santiago')::time <= d.hora_hasta
    from public.push_dispatch d
    where d.id = 1
  ), false)
$$;
revoke all on function public.preventive_push_window_open(timestamptz) from public, anon, authenticated;
grant execute on function public.preventive_push_window_open(timestamptz) to service_role;

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- Trabajo programado: genera los avisos y, si hay pendientes dentro de la ventana, pide el despacho a send-push.
create or replace function public.schedule_preventive_push()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  nuevos integer;
  pendientes integer;
  cfg public.push_dispatch%rowtype;
begin
  nuevos := public.sync_preventive_notifications_internal();
  select * into cfg from public.push_dispatch where id = 1;
  select count(*) into pendientes
  from public.notifications
  where push_sent_at is null and tag like 'prev:%'
    and (push_claimed_at is null or push_claimed_at < now() - interval '10 minutes');
  if pendientes > 0
     and public.preventive_push_window_open(now())
     and coalesce(cfg.endpoint_url, '') <> ''
     and coalesce(cfg.anon_jwt, '') <> '' then
    perform net.http_post(
      url := cfg.endpoint_url,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', cfg.anon_jwt,
        'Authorization', 'Bearer ' || cfg.anon_jwt,
        'x-dispatch-secret', cfg.dispatch_secret
      ),
      body := jsonb_build_object('action', 'dispatch-preventive'),
      timeout_milliseconds := 20000
    );
  end if;
  return nuevos;
end $$;
revoke all on function public.schedule_preventive_push() from public, anon, authenticated;

-- Uso exclusivo de send-push (service role).
create or replace function public.push_dispatch_secret()
returns text
language sql
security definer
set search_path = public
as $$
  select dispatch_secret from public.push_dispatch where id = 1
$$;
revoke all on function public.push_dispatch_secret() from public, anon, authenticated;
grant execute on function public.push_dispatch_secret() to service_role;

-- Reserva los avisos preventivos pendientes SIN marcarlos como enviados.
-- Una reserva de más de 10 minutos se considera abandonada (la función se cortó) y puede volver a tomarse.
create or replace function public.claim_preventive_push(lim integer default 500)
returns table (id uuid, profile_id uuid, title text, body text, url text, tag text)
language sql
security definer
set search_path = public
as $$
  update public.notifications n
     set push_claimed_at = now()
   where n.id in (
     select x.id
     from public.notifications x
     where x.push_sent_at is null
       and x.tag like 'prev:%'
       and (x.push_claimed_at is null or x.push_claimed_at < now() - interval '10 minutes')
     order by x.created
     limit greatest(1, least(lim, 2000))
     for update skip locked
   )
  returning n.id, n.profile_id, n.title, n.body, n.url, n.tag
$$;
revoke all on function public.claim_preventive_push(integer) from public, anon, authenticated;
grant execute on function public.claim_preventive_push(integer) to service_role;

-- Confirma el envío: recién aquí se marca push_sent_at.
create or replace function public.finish_preventive_push(ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  update public.notifications
     set push_sent_at = now(), push_claimed_at = null
   where id = any(ids) and tag like 'prev:%' and push_sent_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.finish_preventive_push(uuid[]) from public, anon, authenticated;
grant execute on function public.finish_preventive_push(uuid[]) to service_role;

-- Envío fallido por causa transitoria: libera la reserva para reintentar en la próxima pasada.
create or replace function public.release_preventive_push(ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  update public.notifications
     set push_claimed_at = null
   where id = any(ids) and tag like 'prev:%' and push_sent_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.release_preventive_push(uuid[]) from public, anon, authenticated;
grant execute on function public.release_preventive_push(uuid[]) to service_role;

-- Poda de la bandeja: 30 días para avisos normales; los prev: pendientes de push nunca se borran y los prev: ya enviados se conservan 60 días.
create or replace function public.prune_notifications()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  delete from public.notifications
   where created < now() - interval '30 days'
     and not (coalesce(tag, '') like 'prev:%' and push_sent_at is null)
     and not (coalesce(tag, '') like 'prev:%' and created >= now() - interval '60 days');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.prune_notifications() from public, anon, authenticated;
grant execute on function public.prune_notifications() to service_role;

-- Cada 15 minutos, todo el día; la ventana 07:00–20:00 hora de Chile se decide dentro de schedule_preventive_push().
do $$ begin
  if exists (select 1 from cron.job where jobname = 'gmm-preventive-push') then
    perform cron.unschedule('gmm-preventive-push');
  end if;
  perform cron.schedule('gmm-preventive-push', '*/15 * * * *', 'select public.schedule_preventive_push()');
end $$;
