-- 0019: notificaciones push de los avisos preventivos quincenales, también cuando nadie abre la App.
--  * notifications.push_sent_at: cuándo se despachó por push cada aviso preventivo (null = pendiente).
--  * sync_preventive_notifications_internal(): misma generación idempotente de 0018, sin exigir sesión (para el trabajo programado).
--  * push_dispatch: secreto compartido solo entre la base de datos y la función send-push (sin acceso desde la App),
--    más la clave publicable para pasar la puerta de enlace de la función.
--  * pg_cron cada 15 min genera los avisos y, si hay pendientes de push, llama a send-push con pg_net usando un secreto
--    compartido (no la service role). send-push envía los pendientes y los marca. La service role nunca llega al cliente.

alter table public.notifications add column if not exists push_sent_at timestamptz;
-- Los avisos preventivos que ya estaban en la bandeja no se envían por push hacia atrás.
update public.notifications set push_sent_at = created where tag like 'prev:%' and push_sent_at is null;
create index if not exists notifications_prev_push_pending_idx on public.notifications (created) where push_sent_at is null and tag like 'prev:%';

-- Generación interna (copia de 0018 sin el requisito de sesión).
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
        where pr.rol in ('admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador', 'mantenimiento')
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

-- La función que llama la App delega en la interna (mismo resultado que antes).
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

-- Secreto de despacho.
create table if not exists public.push_dispatch (
  id int primary key default 1 check (id = 1),
  secret text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  apikey text not null default '', -- clave publicable de la App (pública); se carga fuera del repositorio
  created timestamptz not null default now()
);
alter table public.push_dispatch enable row level security;
revoke all on public.push_dispatch from anon, authenticated;
insert into public.push_dispatch (id) values (1) on conflict (id) do nothing;

-- pg_net: la base de datos llama a la función send-push (asíncrono).
create extension if not exists pg_net with schema extensions;

-- Trabajo programado: genera los avisos preventivos y, si hay pendientes de push, pide el despacho.
create or replace function public.schedule_preventive_push()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  nuevos integer;
  pendientes integer;
begin
  nuevos := public.sync_preventive_notifications_internal();
  select count(*) into pendientes from public.notifications where push_sent_at is null and tag like 'prev:%';
  if pendientes > 0 and coalesce((select apikey from public.push_dispatch where id = 1), '') <> '' then
    perform net.http_post(
      url := 'https://jeheppwpvlvlnxkqriez.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', (select apikey from public.push_dispatch where id = 1), 'x-dispatch-secret', (select secret from public.push_dispatch where id = 1)),
      body := jsonb_build_object('action', 'dispatch-preventive'),
      timeout_milliseconds := 20000
    );
  end if;
  return nuevos;
end $$;
revoke all on function public.schedule_preventive_push() from public, anon, authenticated;

-- Uso exclusivo de la función send-push (service role).
create or replace function public.push_dispatch_secret()
returns text language sql security definer set search_path = public as $$
  select secret from public.push_dispatch where id = 1
$$;
revoke all on function public.push_dispatch_secret() from public, anon, authenticated;
grant execute on function public.push_dispatch_secret() to service_role;

-- Toma los avisos preventivos pendientes de push y los marca como despachados en la misma operación (sin duplicados si coinciden dos despachos).
create or replace function public.claim_preventive_push(lim integer default 500)
returns table (id uuid, profile_id uuid, title text, body text, url text, tag text)
language sql security definer set search_path = public as $$
  update public.notifications n set push_sent_at = now()
  where n.id in (
    select x.id from public.notifications x
    where x.push_sent_at is null and x.tag like 'prev:%'
    order by x.created
    limit greatest(1, least(lim, 2000))
    for update skip locked
  )
  returning n.id, n.profile_id, n.title, n.body, n.url, n.tag
$$;
revoke all on function public.claim_preventive_push(integer) from public, anon, authenticated;
grant execute on function public.claim_preventive_push(integer) to service_role;

-- Cada 15 minutos.
create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'gmm-preventive-push') then
    perform cron.unschedule('gmm-preventive-push');
  end if;
  perform cron.schedule('gmm-preventive-push', '*/15 * * * *', 'select public.schedule_preventive_push()');
end $$;
