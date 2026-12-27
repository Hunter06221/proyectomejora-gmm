-- Ajustes tras la prueba de fuego [SIM] (migración 0021). Corrige 3 hallazgos aprobados por Francisco:
--   1 Fecha programada congelada en work_orders.fecha_programada (el PDF de OT históricas ya no muestra la próxima fecha actual del plan).
--   2 Frecuencia «bimensual» (+2 meses) en planes preventivos.
--   3 Trigger inventario_aplicar_movimiento: en UPDATE aplica solo el delta neto (editar la nota de una devolución con stock 0 ya no falla).
-- Idempotente: se puede ejecutar más de una vez. No borra datos; el backfill solo completa fecha_programada donde está NULL.

-- 1) Fecha programada congelada en la OT ---------------------------------------------------------------------------
alter table public.work_orders add column if not exists fecha_programada date;
comment on column public.work_orders.fecha_programada is
  'Fecha programada del plan al momento de crear la OT (congelada). El informe PDF la usa como fuente principal.';

-- Al insertar una OT ligada a un plan, si no viene fecha_programada se copia plans.proxima_fecha en ese instante
-- (antes de que el plan avance al completar la OT). Una fecha enviada explícitamente se respeta.
create or replace function public.work_orders_congelar_fecha_programada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.plan_id is not null and new.fecha_programada is null then
    select p.proxima_fecha into new.fecha_programada from public.plans p where p.id = new.plan_id;
  end if;
  return new;
end $$;
revoke all on function public.work_orders_congelar_fecha_programada() from public, anon, authenticated;
drop trigger if exists work_orders_congelar_fecha_programada on public.work_orders;
create trigger work_orders_congelar_fecha_programada before insert on public.work_orders
  for each row execute function public.work_orders_congelar_fecha_programada();

-- Backfill de OT existentes ligadas a un plan y sin fecha congelada:
--   · OT aún abiertas (pendiente, en_curso, en_espera): el plan no avanzó desde que se generó la OT, así que su
--     proxima_fecha actual es la fecha para la que se programó la OT.
--   · OT completadas: la fecha original no quedó registrada; se usa el día de creación de la OT en hora de Chile
--     (la OT se genera cuando corresponde ejecutar el plan), nunca la próxima fecha futura del plan.
update public.work_orders w
set fecha_programada = case
  when w.estado <> 'completada' and p.proxima_fecha is not null then p.proxima_fecha
  else (w.creado at time zone 'America/Santiago')::date
end
from public.plans p
where w.plan_id = p.id
  and w.fecha_programada is null;

-- 2) Frecuencia bimensual (+2 meses) ---------------------------------------------------------------------------------
alter table public.plans drop constraint if exists plans_frecuencia_check;
alter table public.plans add constraint plans_frecuencia_check
  check (frecuencia in ('semanal', 'mensual', 'bimensual', 'trimestral', 'semestral', 'anual', 'imprevistos'));

create or replace function public.preventivo_proxima_fecha(p_base date, p_frecuencia text) returns date
language sql immutable set search_path = public as $$
  select case p_frecuencia
    when 'imprevistos' then null
    when 'semanal' then p_base + 7
    when 'mensual' then (p_base + interval '1 month')::date
    when 'bimensual' then (p_base + interval '2 months')::date
    when 'trimestral' then (p_base + interval '3 months')::date
    when 'semestral' then (p_base + interval '6 months')::date
    when 'anual' then (p_base + interval '12 months')::date
    else (p_base + interval '1 month')::date
  end
$$;
revoke all on function public.preventivo_proxima_fecha(date, text) from public, anon;
grant execute on function public.preventivo_proxima_fecha(date, text) to authenticated;

-- Importación desde Excel: acepta «bimensual» y registra frecuencia_dias = 60 (misma definición que 0018, más bimensual).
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
    if v_freq not in ('semanal', 'mensual', 'bimensual', 'trimestral', 'semestral', 'anual', 'imprevistos') then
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
        frecuencia_dias = case v_freq when 'semanal' then 7 when 'mensual' then 30 when 'bimensual' then 60 when 'trimestral' then 90 when 'semestral' then 180 when 'anual' then 365 else 0 end,
        proxima_fecha = v_fecha, responsable = v_resp, observaciones = coalesce(r->>'observaciones', '')
      where id = v_id;
      v_upd := v_upd + 1;
    else
      insert into public.plans (id, codigo, asset_id, nombre, tareas, frecuencia, frecuencia_dias, proxima_fecha, responsable, observaciones)
      values (coalesce(nullif(r->>'id', ''), gen_random_uuid()::text), v_cod, v_asset, v_nombre, coalesce(r->'tareas', '[]'::jsonb), v_freq,
        case v_freq when 'semanal' then 7 when 'mensual' then 30 when 'bimensual' then 60 when 'trimestral' then 90 when 'semestral' then 180 when 'anual' then 365 else 0 end,
        v_fecha, v_resp, coalesce(r->>'observaciones', ''));
      v_new := v_new + 1;
    end if;
  end loop;
  return jsonb_build_object('creados', v_new, 'actualizados', v_upd);
end $$;
revoke all on function public.planes_importar(jsonb) from public, anon;
grant execute on function public.planes_importar(jsonb) to authenticated;

-- 3) Kardex: delta neto en UPDATE ------------------------------------------------------------------------------------
-- cantidad es el efecto firmado del movimiento sobre el stock.
--   INSERT: suma new.cantidad. DELETE: resta old.cantidad.
--   UPDATE mismo ítem: si el efecto no cambia (p. ej. solo cambió la nota) no toca el stock; si cambia,
--     aplica (new.cantidad - old.cantidad) en una sola operación.
--   UPDATE con cambio de ítem: bloquea ambos ítems en orden determinístico y revierte el efecto antiguo en el
--     ítem anterior y aplica el nuevo en el ítem nuevo.
create or replace function public.inventario_aplicar_movimiento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_delta numeric;
  v_primero text;
  v_segundo text;
begin
  if tg_op = 'INSERT' then
    update public.inventory_items set stock = stock + new.cantidad where id = new.item_id;
    return null;
  end if;

  if tg_op = 'DELETE' then
    update public.inventory_items set stock = stock - old.cantidad where id = old.item_id;
    return null;
  end if;

  -- UPDATE
  if new.item_id = old.item_id then
    v_delta := new.cantidad - old.cantidad;
    if v_delta <> 0 then
      update public.inventory_items set stock = stock + v_delta where id = new.item_id;
    end if;
    return null;
  end if;

  if old.item_id < new.item_id then
    v_primero := old.item_id; v_segundo := new.item_id;
  else
    v_primero := new.item_id; v_segundo := old.item_id;
  end if;
  perform 1 from public.inventory_items where id = v_primero for update;
  perform 1 from public.inventory_items where id = v_segundo for update;

  if old.cantidad <> 0 then
    update public.inventory_items set stock = stock - old.cantidad where id = old.item_id;
  end if;
  if new.cantidad <> 0 then
    update public.inventory_items set stock = stock + new.cantidad where id = new.item_id;
  end if;
  return null;
end $$;
revoke all on function public.inventario_aplicar_movimiento() from public, anon, authenticated;
