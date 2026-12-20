-- 0018 Mejora de Mantención preventiva: frecuencias nominales, código opcional, observaciones,
-- detalle de cierre en órdenes preventivas, intervenciones imprevistas y avisos quincenales sin duplicados.

-- 1. Planes preventivos: frecuencia nominal, código opcional para importación Excel y observaciones.
alter table public.plans add column if not exists codigo text;
alter table public.plans add column if not exists frecuencia text not null default 'mensual';
alter table public.plans add column if not exists observaciones text not null default '';
alter table public.plans alter column proxima_fecha drop not null;

-- Migrar cualquier plan previo desde frecuencia_dias a frecuencia nominal.
update public.plans
set frecuencia = case
  when frecuencia_dias <= 0 then 'imprevistos'
  when frecuencia_dias <= 10 then 'semanal'
  when frecuencia_dias <= 45 then 'mensual'
  when frecuencia_dias <= 120 then 'trimestral'
  when frecuencia_dias <= 240 then 'semestral'
  else 'anual'
end
where frecuencia is null or frecuencia not in ('semanal', 'mensual', 'trimestral', 'semestral', 'anual', 'imprevistos');

alter table public.plans drop constraint if exists plans_frecuencia_check;
alter table public.plans add constraint plans_frecuencia_check
  check (frecuencia in ('semanal', 'mensual', 'trimestral', 'semestral', 'anual', 'imprevistos'));

alter table public.plans drop constraint if exists plans_proxima_fecha_check;
alter table public.plans add constraint plans_proxima_fecha_check
  check (frecuencia = 'imprevistos' or proxima_fecha is not null);

create unique index if not exists plans_codigo_unique_idx
  on public.plans (lower(btrim(codigo)))
  where codigo is not null and btrim(codigo) <> '';

create index if not exists plans_asset_idx on public.plans (asset_id);
create index if not exists plans_responsable_idx on public.plans (responsable) where responsable is not null;

-- 2. Órdenes de trabajo: registrar quién realizó la intervención y qué se hizo al completarla.
alter table public.work_orders add column if not exists completado_por uuid references public.profiles(id) on delete set null;
alter table public.work_orders add column if not exists resultado text not null default '';

create index if not exists work_orders_plan_idx on public.work_orders (plan_id) where plan_id is not null;

-- 3. Intervenciones preventivas imprevistas (acciones preventivas no planificadas del activo).
create table if not exists public.preventive_interventions (
  id text primary key,
  asset_id text not null references public.assets(id) on delete cascade,
  plan_id text references public.plans(id) on delete set null,
  tipo text not null default 'imprevisto' check (tipo in ('imprevisto')),
  actividad text not null,
  descripcion text not null default '',
  responsable uuid references public.profiles(id) on delete set null,
  realizado_en timestamptz not null default now(),
  creado_por uuid references public.profiles(id) on delete set null,
  creado timestamptz not null default now()
);

create index if not exists preventive_interventions_asset_idx
  on public.preventive_interventions (asset_id, realizado_en desc);
create index if not exists preventive_interventions_plan_idx
  on public.preventive_interventions (plan_id) where plan_id is not null;

alter table public.preventive_interventions enable row level security;
revoke all on public.preventive_interventions from anon;
grant select, insert, update, delete on public.preventive_interventions to authenticated;

drop policy if exists "leer" on public.preventive_interventions;
create policy "leer" on public.preventive_interventions
  for select to authenticated using (true);

drop policy if exists "gestion" on public.preventive_interventions;
create policy "gestion" on public.preventive_interventions
  for all to authenticated
  using (public.gmm_es_mantencion())
  with check (public.gmm_es_mantencion());

-- 4. Bandeja de avisos: unicidad de avisos preventivos por destinatario y clave (plan + fecha + tipo).
create unique index if not exists notifications_prev_unique_idx
  on public.notifications (profile_id, tag)
  where tag like 'prev:%';

-- 5. Generación idempotente de avisos quincenales de mantenimiento preventivo.
-- Reglas:
--   * Verde (> 15 días): sin aviso.
--   * Amarillo (0 a 15 días): aviso al entrar en quincena (amarillo_15) y a mitad de quincena (<= 7 días, amarillo_7).
--   * Rojo (< 0 días, vencido): un aviso cada quincena (ciclo 1: días 1..15, ciclo 2: 16..30, ...) hasta completarse.
--   * Imprevistos: sin próxima fecha ni avisos.
-- Destinatarios: responsable del plan + equipo de Mantención (admin, gerencia_operaciones, jefe_mantencion, planificador, mantenimiento).
create or replace function public.sync_preventive_notifications()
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
  if auth.uid() is null then
    return 0;
  end if;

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

revoke all on function public.sync_preventive_notifications() from public, anon;
grant execute on function public.sync_preventive_notifications() to authenticated;
