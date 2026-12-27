-- Fase 4 · Mantención preventiva, detalle de Órdenes de Trabajo e informe PDF (migración 0018).
-- Consolida los planes preventivos (frecuencia nominal, código, observaciones, intervenciones imprevistas, avisos internos)
-- y el detalle de OT (en espera, comentarios con fotos/videos, repuestos por OT, cierre con resultado) de la referencia,
-- corrigiendo sus defectos: OT duplicadas, fecha que avanzaba al generar, cierre no atómico, kardex borrable por cascada,
-- consumo ligado a falla y OT a la vez, devolución sin gmm.inventario_rpc y fechas en UTC.
-- Decisiones aprobadas por Francisco:
--   1 Informe PDF de la OT completada, archivado en el bucket privado work-order-reports (informe_pdf_path / informe_pdf_generado).
--   2 Imprevistos: los planes de frecuencia Imprevistos conservan «Generar OT»; la insignia suma planes + intervenciones (frontend).
--   3 Mantenimiento puede crear, importar y eliminar planes e intervenciones imprevistas.
--   4 La próxima fecha del plan se calcula desde el día (hora de Chile) en que se completa la OT.
--   5 Mantenimiento también agrega o edita costos (cost_docs) de una OT ya completada: las políticas de cost_docs NO cambian.
-- Integridad: plan con OT y OT con repuestos no se pueden borrar (ON DELETE RESTRICT); una OT completada no se reabre;
--   en OT completada solo gestores corrigen comentarios/repuestos; Mantenimiento solo actualiza el informe PDF.
-- Sin CAPEX (Fase 5), sin reportes Excel (Fase 6) y sin voz/push programado (Fase 7).
-- Idempotente: se puede ejecutar más de una vez. No modifica datos existentes.

-- 1) Planes preventivos ---------------------------------------------------------------------------------------------
alter table public.plans add column if not exists codigo text;
alter table public.plans add column if not exists observaciones text not null default '';

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'plans' and column_name = 'frecuencia') then
    alter table public.plans add column frecuencia text;
    -- Planes previos (si los hubiera): frecuencia nominal inferida desde frecuencia_dias.
    update public.plans set frecuencia = case
      when frecuencia_dias <= 0 then 'imprevistos'
      when frecuencia_dias <= 10 then 'semanal'
      when frecuencia_dias <= 45 then 'mensual'
      when frecuencia_dias <= 120 then 'trimestral'
      when frecuencia_dias <= 240 then 'semestral'
      else 'anual' end;
    alter table public.plans alter column frecuencia set default 'mensual';
    alter table public.plans alter column frecuencia set not null;
  end if;
end $$;
update public.plans set frecuencia = case
  when frecuencia_dias <= 0 then 'imprevistos'
  when frecuencia_dias <= 10 then 'semanal'
  when frecuencia_dias <= 45 then 'mensual'
  when frecuencia_dias <= 120 then 'trimestral'
  when frecuencia_dias <= 240 then 'semestral'
  else 'anual' end
where frecuencia is null or frecuencia not in ('semanal', 'mensual', 'trimestral', 'semestral', 'anual', 'imprevistos');

alter table public.plans alter column proxima_fecha drop not null;
-- Planes de frecuencia imprevistos no tienen próxima fecha.
update public.plans set proxima_fecha = null where frecuencia = 'imprevistos' and proxima_fecha is not null;

alter table public.plans drop constraint if exists plans_frecuencia_check;
alter table public.plans add constraint plans_frecuencia_check
  check (frecuencia in ('semanal', 'mensual', 'trimestral', 'semestral', 'anual', 'imprevistos'));
alter table public.plans drop constraint if exists plans_proxima_fecha_check;
alter table public.plans add constraint plans_proxima_fecha_check
  check (frecuencia = 'imprevistos' or proxima_fecha is not null);

-- Código normalizado: sin espacios en los extremos y único sin distinguir mayúsculas.
update public.plans set codigo = nullif(btrim(codigo), '') where codigo is distinct from nullif(btrim(codigo), '');
create unique index if not exists plans_codigo_unique_idx
  on public.plans (lower(btrim(codigo)))
  where codigo is not null and btrim(codigo) <> '';
create index if not exists plans_asset_idx on public.plans (asset_id);
create index if not exists plans_responsable_idx on public.plans (responsable) where responsable is not null;

create or replace function public.planes_normalizar() returns trigger
language plpgsql set search_path = public as $$
begin
  new.codigo := nullif(btrim(coalesce(new.codigo, '')), '');
  if new.frecuencia = 'imprevistos' then new.proxima_fecha := null; end if;
  new.observaciones := coalesce(new.observaciones, '');
  return new;
end $$;
revoke all on function public.planes_normalizar() from public, anon, authenticated;
drop trigger if exists planes_normalizar on public.plans;
create trigger planes_normalizar before insert or update on public.plans
  for each row execute function public.planes_normalizar();

-- 2) Órdenes de trabajo ---------------------------------------------------------------------------------------------
alter table public.work_orders add column if not exists completado_por uuid references public.profiles(id) on delete set null;
alter table public.work_orders add column if not exists resultado text not null default '';
alter table public.work_orders add column if not exists motivo_espera text not null default '';
alter table public.work_orders add column if not exists espera_desde timestamptz;
alter table public.work_orders add column if not exists informe_pdf_path text;
alter table public.work_orders add column if not exists informe_pdf_generado timestamptz;

alter table public.work_orders drop constraint if exists work_orders_estado_check;
alter table public.work_orders add constraint work_orders_estado_check
  check (estado in ('pendiente', 'en_curso', 'en_espera', 'completada'));

-- Un plan con OT no se puede borrar: el historial del plan se conserva.
do $$ declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.work_orders'::regclass and contype = 'f'
      and pg_get_constraintdef(oid) like 'FOREIGN KEY (plan_id)%'
      and pg_get_constraintdef(oid) not like '%ON DELETE RESTRICT%'
  loop
    execute format('alter table public.work_orders drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.work_orders'::regclass and contype = 'f' and pg_get_constraintdef(oid) like 'FOREIGN KEY (plan_id)%') then
    alter table public.work_orders add constraint work_orders_plan_id_fkey foreign key (plan_id) references public.plans(id) on delete restrict;
  end if;
end $$;

create index if not exists work_orders_plan_idx on public.work_orders (plan_id) where plan_id is not null;
-- Un plan nunca tiene dos OT abiertas (pendiente, en curso o en espera).
create unique index if not exists work_orders_plan_abierta_idx
  on public.work_orders (plan_id)
  where plan_id is not null and estado <> 'completada';

-- 3) Intervenciones preventivas imprevistas -------------------------------------------------------------------------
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
create index if not exists preventive_interventions_asset_idx on public.preventive_interventions (asset_id, realizado_en desc);
create index if not exists preventive_interventions_plan_idx on public.preventive_interventions (plan_id) where plan_id is not null;

alter table public.preventive_interventions enable row level security;
revoke all on public.preventive_interventions from public, anon, authenticated;
grant select, insert, update, delete on public.preventive_interventions to authenticated;

drop policy if exists "leer" on public.preventive_interventions;
create policy "leer" on public.preventive_interventions for select to authenticated using (true);
-- Decisión 3: Mantenimiento (y los gestores) registran, corrigen y eliminan intervenciones imprevistas.
drop policy if exists "gestion" on public.preventive_interventions;
create policy "gestion" on public.preventive_interventions for all to authenticated
  using (public.gmm_es_mantencion()) with check (public.gmm_es_mantencion());

-- 4) Comentarios de OT (hasta 3 fotos y 2 videos, en el bucket failure-photos bajo wo/<ot>/) ---------------------------
create table if not exists public.work_order_comments (
  id text primary key,
  work_order_id text not null references public.work_orders(id) on delete cascade,
  autor uuid references public.profiles(id) on update cascade on delete set null,
  comentario text not null default '',
  estado text check (estado is null or estado in ('pendiente', 'en_curso', 'en_espera', 'completada')),
  fotos text[] not null default '{}',
  videos text[] not null default '{}',
  creado timestamptz not null default now(),
  check (coalesce(array_length(fotos, 1), 0) <= 3),
  check (coalesce(array_length(videos, 1), 0) <= 2)
);
create index if not exists work_order_comments_wo_idx on public.work_order_comments (work_order_id, creado);

alter table public.work_order_comments enable row level security;
revoke all on public.work_order_comments from public, anon, authenticated;
grant select, insert, delete on public.work_order_comments to authenticated;

drop policy if exists "leer" on public.work_order_comments;
create policy "leer" on public.work_order_comments for select to authenticated using (true);
-- Comentar: Mantención mientras la OT no esté completada; en OT completada solo gestores.
drop policy if exists "comentar" on public.work_order_comments;
create policy "comentar" on public.work_order_comments for insert to authenticated
  with check (
    autor = auth.uid()
    and public.gmm_es_mantencion()
    and (
      public.gmm_es_gestor()
      or exists (select 1 from public.work_orders w where w.id = work_order_comments.work_order_id and w.estado <> 'completada')
    )
  );
drop policy if exists "eliminar" on public.work_order_comments;
create policy "eliminar" on public.work_order_comments for delete to authenticated using (public.gmm_es_gestor());

-- 5) Guardia de órdenes de trabajo ----------------------------------------------------------------------------------
-- Transiciones: pendiente→en_curso, en_curso→en_espera, en_espera→en_curso, en_curso→completada.
-- Una OT completada no se reabre. En completada, Mantenimiento solo actualiza informe_pdf_path / informe_pdf_generado;
-- los gestores pueden corregir otros datos (resultado, etc.) sin cambiar el estado ni recalcular la fecha.
create or replace function public.work_orders_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_sesion boolean := auth.uid() is not null;
begin
  if tg_op = 'DELETE' then
    if v_sesion and not public.gmm_es_gestor() then
      raise exception 'Solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden eliminar una orden de trabajo';
    end if;
    if exists (select 1 from public.inventory_movements m where m.work_order_id = old.id) then
      raise exception 'No se puede eliminar esta orden de trabajo porque tiene repuestos o herramientas registrados en el inventario. El historial del kardex se conserva.';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if v_sesion and new.estado = 'completada' then
      raise exception 'Una orden de trabajo no se puede crear ya completada';
    end if;
    if new.estado = 'en_espera' and btrim(coalesce(new.motivo_espera, '')) = '' then
      raise exception 'Indica el motivo de la espera';
    end if;
    if new.estado = 'en_curso' and new.inicio is null then new.inicio := now(); end if;
    if new.estado = 'en_espera' and new.espera_desde is null then new.espera_desde := now(); end if;
    return new;
  end if;

  -- UPDATE
  if new.plan_id is distinct from old.plan_id or new.asset_id is distinct from old.asset_id
     or new.tipo is distinct from old.tipo or new.failure_id is distinct from old.failure_id then
    raise exception 'No se puede cambiar el plan, el activo, el tipo ni la falla de una orden de trabajo';
  end if;

  if old.estado = 'completada' then
    if new.estado <> 'completada' then
      raise exception 'Una orden de trabajo completada no se puede reabrir';
    end if;
    if v_sesion and not public.gmm_es_gestor()
       and (to_jsonb(new) - 'informe_pdf_path' - 'informe_pdf_generado') is distinct from (to_jsonb(old) - 'informe_pdf_path' - 'informe_pdf_generado') then
      raise exception 'La orden de trabajo está completada: solo un gestor puede corregir sus datos; Mantenimiento solo puede actualizar el informe PDF';
    end if;
    return new;
  end if;

  if new.estado <> old.estado then
    if not (
      (old.estado = 'pendiente' and new.estado = 'en_curso')
      or (old.estado = 'en_curso' and new.estado in ('en_espera', 'completada'))
      or (old.estado = 'en_espera' and new.estado = 'en_curso')
    ) then
      raise exception 'Cambio de estado no permitido: de % a %', old.estado, new.estado;
    end if;
    if new.estado = 'en_curso' and new.inicio is null then new.inicio := now(); end if;
    if new.estado = 'en_espera' then
      if btrim(coalesce(new.motivo_espera, '')) = '' then raise exception 'Indica el motivo de la espera'; end if;
      new.espera_desde := now();
    end if;
    if new.estado = 'completada' then
      if new.fin is null then new.fin := now(); end if;
      if new.completado_por is null then new.completado_por := auth.uid(); end if;
    end if;
  elsif new.estado = 'en_espera' and btrim(coalesce(new.motivo_espera, '')) = '' then
    raise exception 'Indica el motivo de la espera';
  end if;
  return new;
end $$;
revoke all on function public.work_orders_guard() from public, anon, authenticated;
drop trigger if exists work_orders_guard on public.work_orders;
create trigger work_orders_guard before insert or update or delete on public.work_orders
  for each row execute function public.work_orders_guard();

-- Mensaje claro al intentar borrar un plan que tiene OT (además del ON DELETE RESTRICT).
create or replace function public.plans_guard_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.work_orders w where w.plan_id = old.id) then
    raise exception 'No se puede eliminar este plan porque tiene órdenes de trabajo asociadas. El historial del plan se conserva.';
  end if;
  return old;
end $$;
revoke all on function public.plans_guard_delete() from public, anon, authenticated;
drop trigger if exists plans_guard_delete on public.plans;
create trigger plans_guard_delete before delete on public.plans
  for each row execute function public.plans_guard_delete();

-- 6) Próxima fecha por calendario ------------------------------------------------------------------------------------
create or replace function public.preventivo_proxima_fecha(p_base date, p_frecuencia text) returns date
language sql immutable set search_path = public as $$
  select case p_frecuencia
    when 'imprevistos' then null
    when 'semanal' then p_base + 7
    when 'mensual' then (p_base + interval '1 month')::date
    when 'trimestral' then (p_base + interval '3 months')::date
    when 'semestral' then (p_base + interval '6 months')::date
    when 'anual' then (p_base + interval '12 months')::date
    else (p_base + interval '1 month')::date
  end
$$;
revoke all on function public.preventivo_proxima_fecha(date, text) from public, anon;
grant execute on function public.preventivo_proxima_fecha(date, text) to authenticated;

-- 7) Generar OT desde un plan (atómico; no adelanta la próxima fecha) -------------------------------------------------
create or replace function public.preventivo_generar_ot(p_plan text) returns text
language plpgsql security definer set search_path = public as $$
declare p public.plans; v_id text; v_desc text;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para generar órdenes de trabajo'; end if;
  select * into p from public.plans where id = p_plan for update;
  if not found then raise exception 'Plan no encontrado'; end if;
  if exists (select 1 from public.work_orders w where w.plan_id = p.id and w.estado <> 'completada') then
    raise exception 'Este plan ya tiene una orden de trabajo abierta';
  end if;
  v_id := gen_random_uuid()::text;
  select p.nombre || coalesce((select string_agg(chr(10) || '☐ ' || t, '' order by o) from jsonb_array_elements_text(coalesce(p.tareas, '[]'::jsonb)) with ordinality as x(t, o)), '')
    into v_desc;
  insert into public.work_orders (id, failure_id, plan_id, asset_id, tipo, asignado_a, estado, descripcion, creado, inicio, fin)
  values (v_id, null, p.id, p.asset_id, 'preventivo', p.responsable, 'pendiente', v_desc, now(), null, null);
  return v_id;
exception when unique_violation then
  raise exception 'Este plan ya tiene una orden de trabajo abierta';
end $$;
revoke all on function public.preventivo_generar_ot(text) from public, anon;
grant execute on function public.preventivo_generar_ot(text) to authenticated;

-- 8) Completar OT (atómico; próxima fecha desde el día de hoy en hora de Chile) ---------------------------------------
create or replace function public.ot_completar(p_ot text, p_por uuid, p_resultado text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w public.work_orders; p public.plans;
  v_hoy date := (now() at time zone 'America/Santiago')::date;
  v_prox date; v_por uuid := coalesce(p_por, auth.uid()); v_res text := btrim(coalesce(p_resultado, ''));
  v_nombre text;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para completar órdenes de trabajo'; end if;
  select * into w from public.work_orders where id = p_ot for update;
  if not found then raise exception 'Orden de trabajo no encontrada'; end if;
  if w.estado = 'completada' then raise exception 'La orden de trabajo ya está completada'; end if;
  if w.estado <> 'en_curso' then raise exception 'Solo se puede completar una orden de trabajo en curso (estado actual: %)', w.estado; end if;
  if v_res = '' then raise exception 'Describe lo realizado antes de completar la orden'; end if;
  if v_por is null or not exists (select 1 from public.profiles where id = v_por) then raise exception 'Indica quién realizó el trabajo'; end if;

  update public.work_orders set estado = 'completada', fin = now(), completado_por = v_por, resultado = v_res where id = w.id;

  select nombre into v_nombre from public.profiles where id = v_por;
  insert into public.work_order_comments (id, work_order_id, autor, comentario, estado)
  values (gen_random_uuid()::text, w.id, auth.uid(), 'OT completada por ' || coalesce(v_nombre, 'Mantención') || '.' || chr(10) || v_res, 'completada');

  if w.plan_id is not null then
    select * into p from public.plans where id = w.plan_id for update;
    if found and p.frecuencia <> 'imprevistos' then
      v_prox := public.preventivo_proxima_fecha(v_hoy, p.frecuencia);
      update public.plans set proxima_fecha = v_prox where id = p.id;
    end if;
  end if;
  return jsonb_build_object('id', w.id, 'proxima_fecha', v_prox);
end $$;
revoke all on function public.ot_completar(text, uuid, text) from public, anon;
grant execute on function public.ot_completar(text, uuid, text) to authenticated;

-- 9) Importar planes desde Excel (todo o nada) -----------------------------------------------------------------------
-- Cada elemento: fila, id (para nuevos), codigo, asset_id, nombre, tareas (arreglo), frecuencia, proxima_fecha, responsable, observaciones.
-- Si el código (normalizado) ya existe, actualiza ese plan; si no, crea uno. No borra planes ausentes.
create or replace function public.planes_importar(p_planes jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; v_fila int; v_cod text; v_id text; v_freq text; v_fecha date; v_asset text; v_resp uuid; v_nombre text;
  v_new int := 0; v_upd int := 0; v_vistos text[] := '{}';
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para importar planes preventivos'; end if;
  if p_planes is null or jsonb_typeof(p_planes) <> 'array' then raise exception 'La importación no trae una lista de planes'; end if;

  for r in select * from jsonb_array_elements(p_planes) loop
    v_fila := coalesce(nullif(r->>'fila', '')::int, 0);
    v_cod := nullif(btrim(coalesce(r->>'codigo', '')), '');
    v_nombre := btrim(coalesce(r->>'nombre', ''));
    v_freq := coalesce(nullif(r->>'frecuencia', ''), 'mensual');
    v_asset := nullif(r->>'asset_id', '');
    v_resp := nullif(r->>'responsable', '')::uuid;
    if v_nombre = '' then raise exception 'Fila %: falta el nombre del plan', v_fila; end if;
    if v_freq not in ('semanal', 'mensual', 'trimestral', 'semestral', 'anual', 'imprevistos') then
      raise exception 'Fila %: frecuencia «%» no válida', v_fila, v_freq;
    end if;
    if v_asset is null or not exists (select 1 from public.assets where id = v_asset) then raise exception 'Fila %: activo no encontrado', v_fila; end if;
    if v_resp is not null and not exists (select 1 from public.profiles where id = v_resp) then raise exception 'Fila %: responsable no encontrado', v_fila; end if;
    if jsonb_typeof(coalesce(r->'tareas', '[]'::jsonb)) <> 'array' then raise exception 'Fila %: las tareas deben ser una lista', v_fila; end if;
    v_fecha := case when v_freq = 'imprevistos' then null else nullif(r->>'proxima_fecha', '')::date end;
    if v_freq <> 'imprevistos' and v_fecha is null then raise exception 'Fila %: falta la próxima fecha', v_fila; end if;

    v_id := null;
    if v_cod is not null then
      if lower(v_cod) = any (v_vistos) then raise exception 'Fila %: el código «%» está repetido en el archivo', v_fila, v_cod; end if;
      v_vistos := array_append(v_vistos, lower(v_cod));
      select id into v_id from public.plans where lower(btrim(codigo)) = lower(v_cod) for update;
    end if;

    if v_id is not null then
      update public.plans set
        codigo = v_cod, asset_id = v_asset, nombre = v_nombre,
        tareas = coalesce(r->'tareas', tareas), frecuencia = v_freq,
        frecuencia_dias = case v_freq when 'semanal' then 7 when 'mensual' then 30 when 'trimestral' then 90 when 'semestral' then 180 when 'anual' then 365 else 0 end,
        proxima_fecha = v_fecha, responsable = v_resp, observaciones = coalesce(r->>'observaciones', '')
      where id = v_id;
      v_upd := v_upd + 1;
    else
      insert into public.plans (id, codigo, asset_id, nombre, tareas, frecuencia, frecuencia_dias, proxima_fecha, responsable, observaciones)
      values (coalesce(nullif(r->>'id', ''), gen_random_uuid()::text), v_cod, v_asset, v_nombre, coalesce(r->'tareas', '[]'::jsonb), v_freq,
        case v_freq when 'semanal' then 7 when 'mensual' then 30 when 'trimestral' then 90 when 'semestral' then 180 when 'anual' then 365 else 0 end,
        v_fecha, v_resp, coalesce(r->>'observaciones', ''));
      v_new := v_new + 1;
    end if;
  end loop;
  return jsonb_build_object('creados', v_new, 'actualizados', v_upd);
end $$;
revoke all on function public.planes_importar(jsonb) from public, anon;
grant execute on function public.planes_importar(jsonb) to authenticated;

-- 10) Inventario ↔ OT -----------------------------------------------------------------------------------------------
alter table public.inventory_movements add column if not exists work_order_id text;
do $$ declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.inventory_movements'::regclass and contype = 'f'
      and pg_get_constraintdef(oid) like 'FOREIGN KEY (work_order_id)%'
      and pg_get_constraintdef(oid) not like '%ON DELETE RESTRICT%'
  loop
    execute format('alter table public.inventory_movements drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.inventory_movements'::regclass and contype = 'f' and pg_get_constraintdef(oid) like 'FOREIGN KEY (work_order_id)%') then
    alter table public.inventory_movements add constraint inventory_movements_work_order_id_fkey
      foreign key (work_order_id) references public.work_orders(id) on delete restrict;
  end if;
end $$;
create index if not exists inventory_movements_wo_idx on public.inventory_movements (work_order_id) where work_order_id is not null;

-- Exactamente una referencia (falla O OT) en consumos, usos y sus devoluciones; ninguna en entradas, importaciones y ajustes.
alter table public.inventory_movements drop constraint if exists inventory_movements_check;
alter table public.inventory_movements drop constraint if exists inventory_movements_origen_check;
alter table public.inventory_movements add constraint inventory_movements_origen_check check (
  (tipo = 'consumo' and cantidad < 0 and ((failure_id is not null) <> (work_order_id is not null)))
  or (tipo = 'uso' and cantidad = 0 and ((failure_id is not null) <> (work_order_id is not null)))
  or (tipo = 'entrada' and cantidad > 0 and failure_id is null and work_order_id is null)
  or (tipo = 'ajuste' and anula_id is not null and ((failure_id is not null) <> (work_order_id is not null)))
  or (tipo in ('importacion', 'ajuste') and anula_id is null and failure_id is null and work_order_id is null)
);

-- Validación de movimientos: conserva todo lo de 0017 (bloqueo FOR UPDATE del ítem, gmm.inventario_rpc, stock no negativo)
-- y agrega el origen OT con exclusión mutua y la regla de OT completada.
create or replace function public.inventario_validar_movimiento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_stock numeric; v_codigo text; v_unidad text;
  v_rpc boolean := coalesce(current_setting('gmm.inventario_rpc', true), '') = '1';
  v_estado text; o public.inventory_movements;
begin
  if new.autor is null then new.autor := auth.uid(); end if;
  if new.creado is null then new.creado := now(); end if;

  -- Bloquea el ítem: serializa los movimientos del mismo ítem (consumos simultáneos).
  select stock, codigo, unidad into v_stock, v_codigo, v_unidad from public.inventory_items where id = new.item_id for update;
  if not found then raise exception 'Ítem de inventario no encontrado'; end if;

  if new.failure_id is not null and new.work_order_id is not null then
    raise exception 'Un movimiento se asocia a una falla o a una orden de trabajo, nunca a ambas';
  end if;

  if not v_rpc then
    if new.anula_id is not null then
      raise exception 'Para quitar un repuesto usa «Quitar» (queda registrado en el kardex)';
    end if;
    if new.tipo not in ('entrada', 'consumo', 'uso') then
      raise exception 'Los ajustes, conteos e importaciones solo se registran con las funciones del inventario';
    end if;
    if new.tipo = 'entrada' and (new.failure_id is not null or new.work_order_id is not null) then
      raise exception 'Una entrada no se asocia a una falla ni a una orden de trabajo';
    end if;
  end if;

  if (new.failure_id is not null or new.work_order_id is not null) and new.tipo not in ('consumo', 'uso') and new.anula_id is null then
    raise exception 'Solo los consumos y usos (o su devolución) se asocian a una falla o a una orden de trabajo';
  end if;
  if new.tipo in ('consumo', 'uso') and new.failure_id is null and new.work_order_id is null then
    raise exception 'Un consumo o uso debe indicar la falla o la orden de trabajo';
  end if;

  -- Devolución: mismo ítem, misma falla u OT, cantidad opuesta, sobre un consumo/uso original no anulado.
  if new.anula_id is not null then
    select * into o from public.inventory_movements where id = new.anula_id;
    if not found or o.anula_id is not null or o.tipo not in ('consumo', 'uso') then
      raise exception 'Movimiento a anular no válido';
    end if;
    if o.item_id <> new.item_id or o.failure_id is distinct from new.failure_id or o.work_order_id is distinct from new.work_order_id or new.cantidad <> -o.cantidad then
      raise exception 'La devolución no coincide con el movimiento original';
    end if;
    if exists (select 1 from public.inventory_movements where anula_id = new.anula_id) then
      raise exception 'Ese ítem ya fue quitado';
    end if;
  end if;

  -- Falla resuelta o cerrada: solo gestores agregan o quitan repuestos (usuarios con sesión).
  if new.failure_id is not null and auth.uid() is not null then
    select estado into v_estado from public.failures where id = new.failure_id for update;
    if v_estado is null then raise exception 'Falla no encontrada'; end if;
    if v_estado in ('resuelto', 'cerrado') and not public.gmm_es_gestor() then
      raise exception 'La falla está %: solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden modificar sus repuestos', v_estado;
    end if;
  end if;

  -- OT completada: solo gestores. El bloqueo evita que la OT se complete mientras se registra un repuesto.
  if new.work_order_id is not null then
    select estado into v_estado from public.work_orders where id = new.work_order_id for update;
    if v_estado is null then raise exception 'Orden de trabajo no encontrada'; end if;
    if v_estado = 'completada' and auth.uid() is not null and not public.gmm_es_gestor() then
      raise exception 'La orden de trabajo está completada: solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden modificar sus repuestos';
    end if;
  end if;

  if v_stock + new.cantidad < 0 then
    raise exception 'Stock insuficiente de %: hay % % y se intentan sacar %', v_codigo, trim_scale(v_stock), v_unidad, trim_scale(-new.cantidad);
  end if;
  return new;
end $$;
revoke all on function public.inventario_validar_movimiento() from public, anon, authenticated;

drop policy if exists "registrar movimientos" on public.inventory_movements;
create policy "registrar movimientos" on public.inventory_movements for insert to authenticated
  with check (public.gmm_es_mantencion() and (autor is null or autor = auth.uid())
    and (failure_id is null or public.gmm_es_gestor()
      or exists (select 1 from public.failures f where f.id = failure_id and f.estado not in ('resuelto', 'cerrado')))
    and (work_order_id is null or public.gmm_es_gestor()
      or exists (select 1 from public.work_orders w where w.id = work_order_id and w.estado <> 'completada')));

-- Quitar un repuesto/herramienta de una falla o de una OT (movimiento inverso), conservando gmm.inventario_rpc.
create or replace function public.inventario_devolver(p_mov text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.inventory_movements; v_estado text; v_num int;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para modificar el inventario'; end if;
  select * into m from public.inventory_movements where id = p_mov for update;
  if not found or m.tipo not in ('consumo', 'uso') or (m.failure_id is null and m.work_order_id is null) or m.anula_id is not null then
    raise exception 'Movimiento no válido';
  end if;
  if exists (select 1 from public.inventory_movements where anula_id = p_mov) then
    raise exception 'Ese ítem ya fue quitado';
  end if;

  if m.failure_id is not null then
    select estado, numero into v_estado, v_num from public.failures where id = m.failure_id for update;
    if v_estado is null then raise exception 'Falla no encontrada'; end if;
    if v_estado in ('resuelto', 'cerrado') and not public.gmm_es_gestor() then
      raise exception 'La falla está %: solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden modificar sus repuestos', v_estado;
    end if;
    perform set_config('gmm.inventario_rpc', '1', true);
    insert into public.inventory_movements (item_id, tipo, cantidad, failure_id, valor_unitario, nota, autor, anula_id)
    values (m.item_id, 'ajuste', -m.cantidad, m.failure_id, m.valor_unitario, 'Quitado de la falla #' || v_num, auth.uid(), m.id);
    perform set_config('gmm.inventario_rpc', '0', true);
  else
    select estado into v_estado from public.work_orders where id = m.work_order_id for update;
    if v_estado is null then raise exception 'Orden de trabajo no encontrada'; end if;
    if v_estado = 'completada' and not public.gmm_es_gestor() then
      raise exception 'La orden de trabajo está completada: solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden modificar sus repuestos';
    end if;
    perform set_config('gmm.inventario_rpc', '1', true);
    insert into public.inventory_movements (item_id, tipo, cantidad, work_order_id, valor_unitario, nota, autor, anula_id)
    values (m.item_id, 'ajuste', -m.cantidad, m.work_order_id, m.valor_unitario, 'Quitado de la OT', auth.uid(), m.id);
    perform set_config('gmm.inventario_rpc', '0', true);
  end if;
end $$;
revoke all on function public.inventario_devolver(text) from public, anon;
grant execute on function public.inventario_devolver(text) to authenticated;

create or replace view public.inventario_valor_ordenes with (security_invoker = true) as
  select work_order_id, sum(-cantidad * coalesce(valor_unitario, 0)) as valor,
    bool_or(tipo = 'consumo' and valor_unitario is null) as sin_valor
  from public.inventory_movements
  where work_order_id is not null and (tipo = 'consumo' or anula_id is not null)
  group by work_order_id;
revoke all on public.inventario_valor_ordenes from public, anon, authenticated;
grant select on public.inventario_valor_ordenes to authenticated;

-- 11) Avisos preventivos internos (sin push) -------------------------------------------------------------------------
create unique index if not exists notifications_prev_unique_idx
  on public.notifications (profile_id, tag)
  where tag like 'prev:%';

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

-- 12) Informes PDF de OT (bucket privado) ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, allowed_mime_types)
values ('work-order-reports', 'work-order-reports', false, array['application/pdf'])
on conflict (id) do update set public = false, allowed_mime_types = array['application/pdf'];

drop policy if exists "informes ot ver" on storage.objects;
create policy "informes ot ver" on storage.objects for select to authenticated
  using (bucket_id = 'work-order-reports');
drop policy if exists "informes ot subir" on storage.objects;
create policy "informes ot subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'work-order-reports' and public.gmm_es_mantencion() and lower(name) like '%.pdf');
drop policy if exists "informes ot actualizar" on storage.objects;
create policy "informes ot actualizar" on storage.objects for update to authenticated
  using (bucket_id = 'work-order-reports' and public.gmm_es_mantencion() and lower(name) like '%.pdf')
  with check (bucket_id = 'work-order-reports' and public.gmm_es_mantencion() and lower(name) like '%.pdf');
-- Sin política DELETE: los informes archivados no se borran desde la App.
