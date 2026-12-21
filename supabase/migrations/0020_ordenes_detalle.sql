-- 0020 Detalle de Órdenes de Trabajo preventivas:
-- 1) Estado 'en_espera' con motivo y marca de tiempo en work_orders.
-- 2) Tabla work_order_comments para comentarios con fotos (máx. 3) y videos (máx. 2).
-- 3) Vínculo work_order_id en inventory_movements + devolución en inventario_devolver + vista inventario_valor_ordenes.
-- 4) Políticas RLS de cost_docs coherentes con OT completadas (solo lectura salvo gestores).
-- 5) Pausar avisos preventivos en sync_preventive_notifications mientras la OT del plan esté en espera.

-- 1. work_orders: estado 'en_espera' + motivo_espera + espera_desde
alter table public.work_orders add column if not exists motivo_espera text not null default '';
alter table public.work_orders add column if not exists espera_desde timestamptz;

alter table public.work_orders drop constraint if exists work_orders_estado_check;
alter table public.work_orders add constraint work_orders_estado_check
  check (estado in ('pendiente', 'en_curso', 'en_espera', 'completada'));

-- 2. work_order_comments: comentarios de OT con fotos y videos (mismos límites que fallas)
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

create index if not exists work_order_comments_wo_idx
  on public.work_order_comments (work_order_id, creado);

alter table public.work_order_comments enable row level security;
revoke all on public.work_order_comments from anon;
grant select, insert, delete on public.work_order_comments to authenticated;

drop policy if exists "leer" on public.work_order_comments;
create policy "leer" on public.work_order_comments
  for select to authenticated using (true);

drop policy if exists "comentar" on public.work_order_comments;
create policy "comentar" on public.work_order_comments
  for insert to authenticated
  with check (
    autor = auth.uid()
    and gmm_es_mantencion()
    and (
      gmm_es_gestor()
      or exists (
        select 1 from public.work_orders w
        where w.id = work_order_comments.work_order_id
          and w.estado <> 'completada'
      )
    )
  );

drop policy if exists "eliminar" on public.work_order_comments;
create policy "eliminar" on public.work_order_comments
  for delete to authenticated using (gmm_es_gestor());

-- 3. inventory_movements: vínculo a órdenes de trabajo (work_order_id)
alter table public.inventory_movements
  add column if not exists work_order_id text references public.work_orders(id) on delete cascade;

create index if not exists inventory_movements_wo_idx
  on public.inventory_movements (work_order_id) where work_order_id is not null;

alter table public.inventory_movements drop constraint if exists inventory_movements_check;
alter table public.inventory_movements add constraint inventory_movements_check check (
  (tipo = 'consumo' and cantidad < 0 and (failure_id is not null or capex_project_id is not null or work_order_id is not null))
  or (tipo = 'uso' and cantidad = 0 and (failure_id is not null or capex_project_id is not null or work_order_id is not null))
  or (tipo = 'entrada' and cantidad > 0)
  or tipo in ('importacion', 'ajuste')
);

drop policy if exists "registrar movimientos" on public.inventory_movements;
create policy "registrar movimientos" on public.inventory_movements
  for insert to authenticated
  with check (
    gmm_es_mantencion()
    and autor = auth.uid()
    and (
      failure_id is null
      or gmm_es_gestor()
      or exists (
        select 1 from public.failures f
        where f.id = inventory_movements.failure_id
          and f.estado not in ('resuelto', 'cerrado')
      )
    )
    and (
      work_order_id is null
      or gmm_es_gestor()
      or exists (
        select 1 from public.work_orders w
        where w.id = inventory_movements.work_order_id
          and w.estado <> 'completada'
      )
    )
  );

-- Devolver repuesto/herramienta desde una falla o desde una OT sin borrar el kardex.
create or replace function public.inventario_devolver(p_mov text)
returns void language plpgsql security definer set search_path = public as $$
declare
  m inventory_movements;
  v_estado text;
  v_num int;
begin
  if not gmm_es_mantencion() then
    raise exception 'Sin permiso para modificar el inventario';
  end if;

  select * into m from inventory_movements where id = p_mov for update;
  if m.id is null or m.tipo not in ('consumo', 'uso') or (m.failure_id is null and m.work_order_id is null) then
    raise exception 'Movimiento no válido';
  end if;

  if exists (select 1 from inventory_movements where anula_id = p_mov) then
    raise exception 'Ese ítem ya fue quitado';
  end if;

  if m.failure_id is not null then
    select estado, numero into v_estado, v_num from failures where id = m.failure_id;
    if v_estado in ('resuelto', 'cerrado') and not gmm_es_gestor() then
      raise exception 'La falla está %: solo un administrador o el Planificador puede modificar sus repuestos', v_estado;
    end if;
    insert into inventory_movements (item_id, tipo, cantidad, failure_id, valor_unitario, nota, autor, anula_id)
    values (m.item_id, 'ajuste', -m.cantidad, m.failure_id, m.valor_unitario, 'Quitado de la falla #' || v_num, auth.uid(), m.id);
  else
    select estado into v_estado from work_orders where id = m.work_order_id;
    if v_estado = 'completada' and not gmm_es_gestor() then
      raise exception 'La orden de trabajo está completada: solo un administrador o el Planificador puede modificar sus repuestos';
    end if;
    insert into inventory_movements (item_id, tipo, cantidad, work_order_id, valor_unitario, nota, autor, anula_id)
    values (m.item_id, 'ajuste', -m.cantidad, m.work_order_id, m.valor_unitario, 'Quitado de la OT', auth.uid(), m.id);
  end if;
end $$;

-- Vista de valor de repuestos consumidos por OT (análogo a inventario_valor_fallas, con security_invoker).
create or replace view public.inventario_valor_ordenes with (security_invoker = true) as
select work_order_id,
       sum((-cantidad) * coalesce(valor_unitario, 0::numeric)) as valor,
       bool_or(tipo = 'consumo'::text and valor_unitario is null) as sin_valor
from public.inventory_movements
where work_order_id is not null and (tipo = 'consumo'::text or anula_id is not null)
group by work_order_id;

grant select on public.inventario_valor_ordenes to authenticated;

-- 4. cost_docs: solo lectura en OT completada salvo gestores (mantiene el resto intacto).
drop policy if exists "gestion" on public.cost_docs;
drop policy if exists "crear costos" on public.cost_docs;
drop policy if exists "actualizar costos" on public.cost_docs;
drop policy if exists "eliminar costos" on public.cost_docs;

create policy "crear costos" on public.cost_docs
  for insert to authenticated
  with check (
    gmm_es_mantencion()
    and (
      work_order_id is null
      or gmm_es_gestor()
      or exists (
        select 1 from public.work_orders w
        where w.id = cost_docs.work_order_id and w.estado <> 'completada'
      )
    )
  );

create policy "actualizar costos" on public.cost_docs
  for update to authenticated
  using (
    gmm_es_mantencion()
    and (
      work_order_id is null
      or gmm_es_gestor()
      or exists (
        select 1 from public.work_orders w
        where w.id = cost_docs.work_order_id and w.estado <> 'completada'
      )
    )
  )
  with check (
    gmm_es_mantencion()
    and (
      work_order_id is null
      or gmm_es_gestor()
      or exists (
        select 1 from public.work_orders w
        where w.id = cost_docs.work_order_id and w.estado <> 'completada'
      )
    )
  );

create policy "eliminar costos" on public.cost_docs
  for delete to authenticated
  using (
    gmm_es_mantencion()
    and (
      work_order_id is null
      or gmm_es_gestor()
      or exists (
        select 1 from public.work_orders w
        where w.id = cost_docs.work_order_id and w.estado <> 'completada'
      )
    )
  );

-- 5. Avisos preventivos: no enviar avisos de vencimiento mientras el plan tenga una OT en espera.
create or replace function public.sync_preventive_notifications()
returns integer language plpgsql security definer set search_path = public as $$
declare
  hoy date := (now() at time zone 'America/Santiago')::date;
  rec record;
  dias integer;
  ciclo integer;
  avisos text[];
  aviso text;
  clave text;
  titulo text;
  cuerpo text;
  total integer := 0;
  n integer := 0;
begin
  for rec in
    select p.id, p.nombre, p.frecuencia, p.proxima_fecha, p.responsable,
           a.tag as asset_tag, a.tipo as asset_tipo
    from public.plans p
    join public.assets a on a.id = p.asset_id
    where p.frecuencia <> 'imprevistos'
      and p.proxima_fecha is not null
      and not exists (
        select 1 from public.work_orders w
        where w.plan_id = p.id and w.estado = 'en_espera'
      )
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
