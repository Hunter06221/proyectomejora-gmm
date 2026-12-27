-- Fase 5 · Proyecciones CAPEX (inversiones de capital) y reemplazo de activos (migración 0019).
-- Adapta M3 de la referencia a gmm-v2 con los 6 roles, conviviendo con Activos (Fase 2), Inventario (Fase 3) y Preventivo/OT (Fase 4).
-- Decisiones aprobadas por Francisco:
--   D1 Mantenimiento registra ejecución en proyectos activos (no completados ni cancelados): tareas, fotos, bitácora y recursos de bodega
--      (planificar, retirar y devolver). No crea/edita/cancela proyectos, no toca presupuesto/aprobación, documentos financieros ni reemplazo.
--   D2 Supervisor ve Proyecciones CAPEX en solo lectura (lectura de tablas, vista y buckets; ninguna escritura).
--   D3 «Marcar como etiquetado» (qr_pendiente true → false): solo los 4 gestores.
--   D4 No se permite eliminar proyectos CAPEX (sin política DELETE ni GRANT DELETE); solo los gestores los pasan a «cancelado».
-- Sin Reportes Excel nuevos (Fase 6) ni voz/push preventivo (Fase 7). Idempotente: se puede ejecutar más de una vez. No modifica datos existentes.

-- 1) Columnas nuevas en assets ---------------------------------------------------------------------------------------
alter table public.assets add column if not exists qr_pendiente boolean not null default false;
alter table public.assets add column if not exists replaced_by_asset_id text;
alter table public.assets add column if not exists replaces_asset_id text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'assets_replaced_by_asset_id_fkey' and conrelid = 'public.assets'::regclass) then
    alter table public.assets add constraint assets_replaced_by_asset_id_fkey foreign key (replaced_by_asset_id) references public.assets(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'assets_replaces_asset_id_fkey' and conrelid = 'public.assets'::regclass) then
    alter table public.assets add constraint assets_replaces_asset_id_fkey foreign key (replaces_asset_id) references public.assets(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'assets_reemplazo_no_propio' and conrelid = 'public.assets'::regclass) then
    alter table public.assets add constraint assets_reemplazo_no_propio check (
      (replaced_by_asset_id is null or replaced_by_asset_id <> id) and (replaces_asset_id is null or replaces_asset_id <> id));
  end if;
end $$;
create index if not exists assets_qr_pendiente_idx on public.assets (qr_pendiente) where qr_pendiente;

-- 2) Permisos de activos (recrea la versión de 0016 agregando las columnas CAPEX) ---------------------------------------
-- Los enlaces de reemplazo y «qr_pendiente = true» solo los escribe capex_ejecutar_reemplazo (marca gmm.capex_rpc).
-- «Marcar como etiquetado» (qr_pendiente true → false) solo gestores. Mantenimiento sigue pudiendo solo dejar «operativo».
create or replace function public.gmm_assets_permisos() returns trigger
language plpgsql set search_path = public as $$
declare
  rol text := public.gmm_role();
  v_rpc boolean := coalesce(current_setting('gmm.capex_rpc', true), '') = '1';
begin
  if auth.uid() is null or rol is null then return coalesce(new, old); end if; -- SQL editor / service_role / migraciones
  if tg_op = 'INSERT' then
    if not v_rpc and (coalesce(new.qr_pendiente, false)
        or new.replaced_by_asset_id is not null or new.replaces_asset_id is not null) then
      raise exception 'Los vínculos de reemplazo y «Tag/QR pendiente» solo se registran al ejecutar el reemplazo desde el proyecto CAPEX';
    end if;
  elsif tg_op = 'UPDATE' then
    if not v_rpc and (new.replaced_by_asset_id is distinct from old.replaced_by_asset_id
        or new.replaces_asset_id is distinct from old.replaces_asset_id) then
      raise exception 'Los vínculos de reemplazo solo se registran al ejecutar el reemplazo desde el proyecto CAPEX';
    end if;
    if new.qr_pendiente is distinct from old.qr_pendiente then
      if new.qr_pendiente and not v_rpc then
        raise exception '«Tag/QR pendiente» solo se marca al ejecutar el reemplazo desde el proyecto CAPEX';
      end if;
      if not new.qr_pendiente and not public.gmm_es_gestor() then
        raise exception 'Solo Administrador, Gerencia Operaciones, Jefe de Mantención y Planificador de Mantención pueden marcar un activo como etiquetado';
      end if;
    end if;
  end if;
  if public.gmm_es_gestor() then return coalesce(new, old); end if;
  if tg_op in ('INSERT', 'DELETE') then
    raise exception 'Solo Administrador, Gerencia Operaciones, Jefe de Mantención y Planificador de Mantención pueden crear o eliminar activos';
  end if;
  if rol <> 'mantenimiento' then raise exception 'Sin permiso para modificar activos'; end if;
  if new.id is distinct from old.id
     or new.parent_id is distinct from old.parent_id
     or new.area_id is distinct from old.area_id
     or new.tag is distinct from old.tag
     or new.tipo is distinct from old.tipo
     or new.marca is distinct from old.marca
     or new.modelo is distinct from old.modelo
     or new.serie is distinct from old.serie
     or new.anio_fab is distinct from old.anio_fab
     or new.criticidad is distinct from old.criticidad
     or new.diagnostico is distinct from old.diagnostico
     or new.es_componente is distinct from old.es_componente
     or new.qr_pendiente is distinct from old.qr_pendiente
     or new.replaced_by_asset_id is distinct from old.replaced_by_asset_id
     or new.replaces_asset_id is distinct from old.replaces_asset_id then
    raise exception 'Mantenimiento no puede modificar los datos de un activo';
  end if;
  if new.estado is distinct from old.estado and new.estado <> 'operativo' then
    raise exception 'Mantenimiento no puede cambiar el estado de un activo (solo queda operativo al resolver una falla)';
  end if;
  return new;
end $$;
revoke all on function public.gmm_assets_permisos() from public, anon;
drop trigger if exists gmm_assets_permisos on public.assets;
create trigger gmm_assets_permisos before insert or update or delete on public.assets
  for each row execute function public.gmm_assets_permisos();

-- 3) Tablas CAPEX ----------------------------------------------------------------------------------------------------
create table if not exists public.capex_projects (
  id text primary key default gen_random_uuid()::text,
  anio int not null check (anio between 2000 and 2100),
  titulo text not null check (length(trim(titulo)) > 0),
  tipo text not null default 'overhaul' check (tipo in ('overhaul','reemplazo','mejora','activo_nuevo','infraestructura')),
  estado text not null default 'propuesto' check (estado in ('propuesto','aprobado','en_ejecucion','completado','postergado','cancelado')),
  prioridad text not null default 'media' check (prioridad in ('alta','media','baja')),
  area_id text references public.areas(id) on delete set null,
  asset_id text references public.assets(id) on delete restrict,
  replacement_asset_id text references public.assets(id) on delete restrict,
  responsable_id uuid references public.profiles(id) on update cascade on delete set null,
  justificacion text not null default '', alcance text not null default '',
  presupuesto_estimado numeric not null default 0 check (presupuesto_estimado >= 0),
  presupuesto_aprobado numeric check (presupuesto_aprobado is null or presupuesto_aprobado >= 0),
  fecha_inicio_plan date, fecha_fin_plan date, fecha_inicio_real date, fecha_fin_real date,
  creado_por uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now(), actualizado timestamptz not null default now());
create index if not exists capex_projects_anio_idx on public.capex_projects(anio);
create index if not exists capex_projects_asset_idx on public.capex_projects(asset_id);
create index if not exists capex_projects_repl_idx on public.capex_projects(replacement_asset_id);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'capex_projects_fechas_plan' and conrelid = 'public.capex_projects'::regclass) then
    alter table public.capex_projects add constraint capex_projects_fechas_plan check (fecha_inicio_plan is null or fecha_fin_plan is null or fecha_fin_plan >= fecha_inicio_plan);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'capex_projects_fechas_real' and conrelid = 'public.capex_projects'::regclass) then
    alter table public.capex_projects add constraint capex_projects_fechas_real check (fecha_inicio_real is null or fecha_fin_real is null or fecha_fin_real >= fecha_inicio_real);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'capex_projects_aprobado_con_monto' and conrelid = 'public.capex_projects'::regclass) then
    alter table public.capex_projects add constraint capex_projects_aprobado_con_monto check (estado not in ('aprobado','en_ejecucion','completado') or presupuesto_aprobado is not null);
  end if;
end $$;

create table if not exists public.capex_tasks (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  titulo text not null check (length(trim(titulo)) > 0),
  responsable_id uuid references public.profiles(id) on update cascade on delete set null,
  fecha_plan date, fecha_real date,
  estado text not null default 'pendiente' check (estado in ('pendiente','en_curso','completada')),
  orden int not null default 0, nota text not null default '',
  creado timestamptz not null default now());
create index if not exists capex_tasks_project_idx on public.capex_tasks(project_id);

create table if not exists public.capex_resources (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  origen text not null default 'bodega' check (origen in ('bodega','compra_directa')),
  item_id text references public.inventory_items(id) on delete restrict,
  descripcion text not null default '', categoria text not null default '', unidad text not null default 'un',
  cantidad_planificada numeric not null default 1 check (cantidad_planificada >= 0),
  cantidad_consumida numeric not null default 0 check (cantidad_consumida >= 0),
  estado text not null default 'planificado' check (estado in ('planificado','retirado','usado')),
  costo_unitario_est numeric check (costo_unitario_est is null or costo_unitario_est >= 0),
  costo_unitario_real numeric check (costo_unitario_real is null or costo_unitario_real >= 0),
  proveedor text not null default '',
  movement_id text references public.inventory_movements(id) on delete restrict,
  nota text not null default '',
  creado timestamptz not null default now());
create index if not exists capex_resources_project_idx on public.capex_resources(project_id);
create index if not exists capex_resources_item_idx on public.capex_resources(item_id);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'capex_resources_bodega_item' and conrelid = 'public.capex_resources'::regclass) then
    alter table public.capex_resources add constraint capex_resources_bodega_item check (
      (origen <> 'bodega' or item_id is not null) and (origen <> 'compra_directa' or item_id is null));
  end if;
end $$;

create table if not exists public.capex_docs (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  tipo text not null check (tipo in ('cotizacion','orden_compra','factura','gasto')),
  numero text not null default '', proveedor text not null default '', descripcion text not null default '',
  monto numeric not null default 0 check (monto >= 0),
  fecha date not null default (now() at time zone 'America/Santiago')::date,
  archivo text,
  creado_por uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now());
create index if not exists capex_docs_project_idx on public.capex_docs(project_id);

create table if not exists public.capex_photos (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  etapa text not null check (etapa in ('antes','durante','despues')),
  url text not null, nota text not null default '',
  autor_id uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now());
create index if not exists capex_photos_project_idx on public.capex_photos(project_id);

create table if not exists public.capex_notes (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  contenido text not null check (length(trim(contenido)) > 0),
  autor_id uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now());
create index if not exists capex_notes_project_idx on public.capex_notes(project_id);

-- 4) Triggers de proyectos, autoría y recursos -----------------------------------------------------------------------
create or replace function public.capex_actualizado() returns trigger language plpgsql set search_path = public as
$$ begin new.actualizado := now(); return new; end $$;
drop trigger if exists capex_actualizado on public.capex_projects;
create trigger capex_actualizado before update on public.capex_projects for each row execute function public.capex_actualizado();

-- Autoría fijada en BD desde la sesión (no falsificable desde el navegador).
create or replace function public.capex_autoria() returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null then
    if tg_table_name in ('capex_projects', 'capex_docs') then new.creado_por := auth.uid();
    else new.autor_id := auth.uid();
    end if;
  end if;
  new.creado := now();
  return new;
end $$;
revoke all on function public.capex_autoria() from public, anon, authenticated;
do $$ declare t text;
begin
  foreach t in array array['capex_projects','capex_docs','capex_photos','capex_notes'] loop
    execute format('drop trigger if exists capex_autoria on public.%I', t);
    execute format('create trigger capex_autoria before insert on public.%I for each row execute function public.capex_autoria()', t);
  end loop;
end $$;

-- Proyectos: nunca se eliminan (D4); el activo de reemplazo solo lo escribe la RPC; autor y fecha de creación inmutables.
create or replace function public.capex_projects_guard() returns trigger language plpgsql set search_path = public as $$
declare v_rpc boolean := coalesce(current_setting('gmm.capex_rpc', true), '') = '1';
begin
  if tg_op = 'DELETE' then
    if auth.uid() is not null then
      raise exception 'Los proyectos CAPEX no se eliminan: pásalo a «Cancelado» para conservar el historial';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.replacement_asset_id is not null and not v_rpc and auth.uid() is not null then
      raise exception 'El activo de reemplazo solo se registra al ejecutar el reemplazo';
    end if;
    return new;
  end if;
  if new.replacement_asset_id is distinct from old.replacement_asset_id and not v_rpc and auth.uid() is not null then
    raise exception 'El activo de reemplazo solo se registra al ejecutar el reemplazo';
  end if;
  new.creado_por := old.creado_por;
  new.creado := old.creado;
  return new;
end $$;
revoke all on function public.capex_projects_guard() from public, anon, authenticated;
drop trigger if exists capex_projects_guard on public.capex_projects;
create trigger capex_projects_guard before insert or update or delete on public.capex_projects
  for each row execute function public.capex_projects_guard();

-- ¿Puede el usuario registrar ejecución en el proyecto? Gestores siempre; Mantenimiento solo en proyectos activos.
create or replace function public.capex_puede_ejecutar(p_project text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.gmm_es_gestor() or (
    public.gmm_role() = 'mantenimiento'
    and exists (select 1 from public.capex_projects p where p.id = p_project and p.estado not in ('completado', 'cancelado')))
$$;
revoke all on function public.capex_puede_ejecutar(text) from public, anon;
grant execute on function public.capex_puede_ejecutar(text) to authenticated;

-- Recursos: estado, cantidad consumida y movimiento solo cambian por capex_retirar_recurso / capex_devolver_recurso;
-- proyecto, origen e ítem inmutables; no se borra un recurso ya retirado o usado; ejecución solo en proyectos activos (Mantenimiento).
create or replace function public.capex_resources_guard() returns trigger language plpgsql set search_path = public as $$
declare
  v_rpc boolean := coalesce(current_setting('gmm.capex_rpc', true), '') = '1';
  v_proj text := case when tg_op = 'DELETE' then old.project_id else new.project_id end;
  v_estado text;
begin
  if tg_op = 'INSERT' then
    if not v_rpc and (new.estado <> 'planificado' or new.cantidad_consumida <> 0 or new.movement_id is not null) then
      raise exception 'Un recurso parte «Planificado»: el retiro se registra con «Retirar de bodega»';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.project_id is distinct from old.project_id or new.origen is distinct from old.origen or new.item_id is distinct from old.item_id then
      raise exception 'No se puede cambiar el proyecto, el origen ni el ítem de un recurso';
    end if;
    if not v_rpc and (new.estado is distinct from old.estado or new.cantidad_consumida is distinct from old.cantidad_consumida
        or new.movement_id is distinct from old.movement_id) then
      raise exception 'El estado del recurso solo cambia al retirarlo o devolverlo desde el proyecto';
    end if;
  else
    if old.estado <> 'planificado' or old.movement_id is not null then
      raise exception 'No se puede quitar un recurso ya retirado o usado: devuélvelo primero a bodega';
    end if;
  end if;
  if auth.uid() is not null and not public.capex_puede_ejecutar(v_proj) then
    select estado into v_estado from public.capex_projects where id = v_proj;
    if public.gmm_role() = 'mantenimiento' then
      raise exception 'El proyecto está %: Mantenimiento no puede modificar sus recursos', coalesce(v_estado, 'cerrado');
    end if;
    raise exception 'Sin permiso para modificar los recursos CAPEX';
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.capex_resources_guard() from public, anon, authenticated;
drop trigger if exists capex_resources_guard on public.capex_resources;
create trigger capex_resources_guard before insert or update or delete on public.capex_resources
  for each row execute function public.capex_resources_guard();

-- 5) Inventario ↔ CAPEX ----------------------------------------------------------------------------------------------
alter table public.inventory_movements add column if not exists capex_project_id text;
do $$ declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.inventory_movements'::regclass and contype = 'f'
      and pg_get_constraintdef(oid) like 'FOREIGN KEY (capex_project_id)%'
      and pg_get_constraintdef(oid) not like '%ON DELETE RESTRICT%'
  loop
    execute format('alter table public.inventory_movements drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.inventory_movements'::regclass and contype = 'f' and pg_get_constraintdef(oid) like 'FOREIGN KEY (capex_project_id)%') then
    alter table public.inventory_movements add constraint inventory_movements_capex_project_id_fkey
      foreign key (capex_project_id) references public.capex_projects(id) on delete restrict;
  end if;
end $$;
create index if not exists inventory_movements_capex_idx on public.inventory_movements (capex_project_id) where capex_project_id is not null;

-- Exactamente una referencia (falla, OT o CAPEX) en consumos, usos y sus devoluciones; ninguna en entradas, importaciones y ajustes.
alter table public.inventory_movements drop constraint if exists inventory_movements_check;
alter table public.inventory_movements drop constraint if exists inventory_movements_origen_check;
alter table public.inventory_movements add constraint inventory_movements_origen_check check (
  (tipo = 'consumo' and cantidad < 0 and num_nonnulls(failure_id, work_order_id, capex_project_id) = 1)
  or (tipo = 'uso' and cantidad = 0 and num_nonnulls(failure_id, work_order_id, capex_project_id) = 1)
  or (tipo = 'entrada' and cantidad > 0 and num_nonnulls(failure_id, work_order_id, capex_project_id) = 0)
  or (tipo = 'ajuste' and anula_id is not null and num_nonnulls(failure_id, work_order_id, capex_project_id) = 1)
  or (tipo in ('importacion', 'ajuste') and anula_id is null and num_nonnulls(failure_id, work_order_id, capex_project_id) = 0)
);

-- Validación de movimientos: parte de la versión de 0018 (bloqueo FOR UPDATE del ítem, gmm.inventario_rpc, reglas de falla/OT,
-- stock no negativo) y agrega el origen CAPEX, que solo escriben las funciones CAPEX (marca gmm.capex_rpc).
create or replace function public.inventario_validar_movimiento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_stock numeric; v_codigo text; v_unidad text;
  v_rpc boolean := coalesce(current_setting('gmm.inventario_rpc', true), '') = '1';
  v_capex boolean := coalesce(current_setting('gmm.capex_rpc', true), '') = '1';
  v_estado text; o public.inventory_movements;
begin
  if new.autor is null then new.autor := auth.uid(); end if;
  if new.creado is null then new.creado := now(); end if;

  -- Bloquea el ítem: serializa los movimientos del mismo ítem (consumos simultáneos).
  select stock, codigo, unidad into v_stock, v_codigo, v_unidad from public.inventory_items where id = new.item_id for update;
  if not found then raise exception 'Ítem de inventario no encontrado'; end if;

  if num_nonnulls(new.failure_id, new.work_order_id, new.capex_project_id) > 1 then
    raise exception 'Un movimiento se asocia a una falla, a una orden de trabajo o a un proyecto CAPEX, nunca a más de uno';
  end if;

  if new.capex_project_id is not null and not v_capex then
    raise exception 'Los movimientos de un proyecto CAPEX solo se registran desde el proyecto (retirar o devolver recurso)';
  end if;

  if not v_rpc then
    if new.anula_id is not null then
      raise exception 'Para quitar un repuesto usa «Quitar» (queda registrado en el kardex)';
    end if;
    if new.tipo not in ('entrada', 'consumo', 'uso') then
      raise exception 'Los ajustes, conteos e importaciones solo se registran con las funciones del inventario';
    end if;
    if new.tipo = 'entrada' and (new.failure_id is not null or new.work_order_id is not null or new.capex_project_id is not null) then
      raise exception 'Una entrada no se asocia a una falla, a una orden de trabajo ni a un proyecto CAPEX';
    end if;
  end if;

  if (new.failure_id is not null or new.work_order_id is not null or new.capex_project_id is not null)
     and new.tipo not in ('consumo', 'uso') and new.anula_id is null then
    raise exception 'Solo los consumos y usos (o su devolución) se asocian a una falla, a una orden de trabajo o a un proyecto CAPEX';
  end if;
  if new.tipo in ('consumo', 'uso') and new.failure_id is null and new.work_order_id is null and new.capex_project_id is null then
    raise exception 'Un consumo o uso debe indicar la falla, la orden de trabajo o el proyecto CAPEX';
  end if;

  -- Devolución: mismo ítem, misma falla, OT o CAPEX, cantidad opuesta, sobre un consumo/uso original no anulado.
  if new.anula_id is not null then
    select * into o from public.inventory_movements where id = new.anula_id;
    if not found or o.anula_id is not null or o.tipo not in ('consumo', 'uso') then
      raise exception 'Movimiento a anular no válido';
    end if;
    if o.item_id <> new.item_id or o.failure_id is distinct from new.failure_id or o.work_order_id is distinct from new.work_order_id
       or o.capex_project_id is distinct from new.capex_project_id or new.cantidad <> -o.cantidad then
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

  -- Proyecto CAPEX: debe existir. Retiros solo en proyectos activos; devoluciones en proyecto cerrado solo gestores.
  if new.capex_project_id is not null then
    select estado into v_estado from public.capex_projects where id = new.capex_project_id for update;
    if v_estado is null then raise exception 'Proyecto CAPEX no encontrado'; end if;
    if v_estado in ('completado', 'cancelado') and auth.uid() is not null then
      if new.anula_id is null then
        raise exception 'El proyecto CAPEX está %: no se puede retirar bodega', v_estado;
      elsif not public.gmm_es_gestor() then
        raise exception 'El proyecto CAPEX está %: solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden devolver bodega', v_estado;
      end if;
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
    and capex_project_id is null
    and (failure_id is null or public.gmm_es_gestor()
      or exists (select 1 from public.failures f where f.id = failure_id and f.estado not in ('resuelto', 'cerrado')))
    and (work_order_id is null or public.gmm_es_gestor()
      or exists (select 1 from public.work_orders w where w.id = work_order_id and w.estado <> 'completada')));

-- Quitar un repuesto/herramienta de una falla o de una OT. Los movimientos CAPEX se devuelven desde el proyecto.
create or replace function public.inventario_devolver(p_mov text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.inventory_movements; v_estado text; v_num int;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para modificar el inventario'; end if;
  select * into m from public.inventory_movements where id = p_mov for update;
  if found and m.capex_project_id is not null then
    raise exception 'Este movimiento es de un proyecto CAPEX: devuélvelo desde el proyecto (queda registrado en el kardex)';
  end if;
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

create or replace view public.inventario_valor_capex with (security_invoker = true) as
  select capex_project_id, sum(-cantidad * coalesce(valor_unitario, 0)) as valor,
    bool_or(tipo = 'consumo' and valor_unitario is null) as sin_valor
  from public.inventory_movements
  where capex_project_id is not null and (tipo = 'consumo' or anula_id is not null)
  group by capex_project_id;
revoke all on public.inventario_valor_capex from public, anon, authenticated;
grant select on public.inventario_valor_capex to authenticated;

-- 6) Funciones CAPEX -------------------------------------------------------------------------------------------------
-- Retirar de bodega (repuestos/insumos: consumo que descuenta stock) o registrar uso (herramientas, instrumentos, EPP, equipos).
create or replace function public.capex_retirar_recurso(p_resource_id text, p_cantidad numeric, p_nota text default '') returns text
language plpgsql security definer set search_path = public as $$
declare r public.capex_resources; it public.inventory_items; p public.capex_projects; v_mov text; v_cons boolean; v_cant numeric; v_proj text;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para retirar recursos de bodega en CAPEX'; end if;
  select project_id into v_proj from public.capex_resources where id = p_resource_id;
  if v_proj is null then raise exception 'Recurso no encontrado'; end if;
  -- Orden de bloqueo fijo: proyecto → recurso → ítem.
  select * into p from public.capex_projects where id = v_proj for update;
  if p.id is null then raise exception 'Proyecto no encontrado'; end if;
  if p.estado in ('completado', 'cancelado') then
    raise exception 'El proyecto CAPEX está %: no se puede retirar bodega', p.estado;
  end if;
  select * into r from public.capex_resources where id = p_resource_id for update;
  if r.id is null then raise exception 'Recurso no encontrado'; end if;
  if r.origen <> 'bodega' or r.item_id is null then raise exception 'Solo los recursos de bodega se retiran del inventario'; end if;
  if r.estado <> 'planificado' then raise exception 'Este recurso ya fue retirado o usado: devuélvelo primero para registrarlo de nuevo'; end if;
  select * into it from public.inventory_items where id = r.item_id for update;
  if it.id is null then raise exception 'El ítem de bodega ya no existe'; end if;
  v_cons := it.tipo in ('Suministro/Repuesto', 'Insumo/Consumible');
  v_cant := coalesce(p_cantidad, r.cantidad_planificada);
  if v_cons and (v_cant is null or v_cant <= 0) then raise exception 'Indica una cantidad mayor que cero'; end if;
  perform set_config('gmm.inventario_rpc', '1', true);
  perform set_config('gmm.capex_rpc', '1', true);
  insert into public.inventory_movements (item_id, tipo, cantidad, failure_id, work_order_id, capex_project_id, valor_unitario, nota, autor)
  values (it.id, case when v_cons then 'consumo' else 'uso' end, case when v_cons then -v_cant else 0 end, null, null, r.project_id,
    case when v_cons then it.valor_unitario else null end,
    coalesce(nullif(trim(p_nota), ''), 'CAPEX ' || p.anio || ' · ' || p.titulo), auth.uid())
  returning id into v_mov;
  update public.capex_resources set estado = case when v_cons then 'retirado' else 'usado' end,
    cantidad_consumida = case when v_cons then v_cant else 0 end, movement_id = v_mov,
    costo_unitario_real = case when v_cons then coalesce(costo_unitario_real, it.valor_unitario) else costo_unitario_real end
  where id = r.id;
  perform set_config('gmm.capex_rpc', '0', true);
  perform set_config('gmm.inventario_rpc', '0', true);
  return v_mov;
end $$;
revoke all on function public.capex_retirar_recurso(text, numeric, text) from public, anon;
grant execute on function public.capex_retirar_recurso(text, numeric, text) to authenticated;

-- Devolver a bodega: movimiento inverso (el stock vuelve y queda la huella; nada se borra) y el recurso vuelve a «Planificado».
-- Proyecto activo: gestores y Mantenimiento. Proyecto completado o cancelado: solo gestores.
create or replace function public.capex_devolver_recurso(p_resource_id text, p_nota text default '') returns void
language plpgsql security definer set search_path = public as $$
declare r public.capex_resources; m public.inventory_movements; p public.capex_projects; v_proj text;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para devolver recursos de bodega en CAPEX'; end if;
  select project_id into v_proj from public.capex_resources where id = p_resource_id;
  if v_proj is null then raise exception 'Recurso no encontrado'; end if;
  select * into p from public.capex_projects where id = v_proj for update;
  if p.id is null then raise exception 'Proyecto no encontrado'; end if;
  if p.estado in ('completado', 'cancelado') and not public.gmm_es_gestor() then
    raise exception 'El proyecto CAPEX está %: solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden devolver bodega', p.estado;
  end if;
  select * into r from public.capex_resources where id = p_resource_id for update;
  if r.id is null then raise exception 'Recurso no encontrado'; end if;
  if r.estado = 'planificado' or r.movement_id is null then raise exception 'Este recurso no está retirado de bodega'; end if;
  select * into m from public.inventory_movements where id = r.movement_id for update;
  if m.id is null then raise exception 'No se encontró el movimiento original en el kardex'; end if;
  if m.capex_project_id is distinct from r.project_id then raise exception 'El movimiento original no corresponde a este proyecto'; end if;
  perform set_config('gmm.inventario_rpc', '1', true);
  perform set_config('gmm.capex_rpc', '1', true);
  if not exists (select 1 from public.inventory_movements where anula_id = m.id) then
    insert into public.inventory_movements (item_id, tipo, cantidad, capex_project_id, valor_unitario, nota, autor, anula_id)
    values (m.item_id, 'ajuste', -m.cantidad, r.project_id, m.valor_unitario,
      coalesce(nullif(trim(p_nota), ''), 'Devuelto desde CAPEX ' || coalesce(p.anio::text, '') || ' · ' || coalesce(p.titulo, '')), auth.uid(), m.id);
  end if;
  update public.capex_resources set estado = 'planificado', cantidad_consumida = 0, movement_id = null where id = r.id;
  perform set_config('gmm.capex_rpc', '0', true);
  perform set_config('gmm.inventario_rpc', '0', true);
end $$;
revoke all on function public.capex_devolver_recurso(text, text) from public, anon;
grant execute on function public.capex_devolver_recurso(text, text) to authenticated;

-- Reemplazo de activo, solo gestores y 100 % atómico: si p_new_asset viene, el activo nuevo se crea dentro de la misma transacción.
-- El antiguo queda desincorporado o fuera de servicio, ambos quedan enlazados y el nuevo queda con Tag/QR pendiente.
drop function if exists public.capex_ejecutar_reemplazo(text, text, text);
create or replace function public.capex_ejecutar_reemplazo(p_project_id text, p_old_status text, p_new_asset_id text, p_new_asset jsonb default null)
returns text
language plpgsql security definer set search_path = public as $$
declare p public.capex_projects; v_old public.assets; v_new public.assets; v_id text; v_area text; v_area_nombre text;
begin
  if not public.gmm_es_gestor() then
    raise exception 'Solo Administrador, Gerencia Operaciones, Jefe de Mantención y Planificador de Mantención pueden ejecutar el reemplazo';
  end if;
  if p_old_status is null or p_old_status not in ('desincorporado', 'fuera_servicio') then
    raise exception 'El equipo antiguo debe quedar desincorporado o fuera de servicio';
  end if;
  select * into p from public.capex_projects where id = p_project_id for update;
  if p.id is null then raise exception 'Proyecto no encontrado'; end if;
  if p.tipo <> 'reemplazo' then raise exception 'Solo los proyectos de tipo «Reemplazo de activo» reemplazan equipos'; end if;
  if p.estado = 'cancelado' then raise exception 'El proyecto está cancelado: no se puede ejecutar el reemplazo'; end if;
  if p.replacement_asset_id is not null then raise exception 'Este proyecto ya ejecutó el reemplazo'; end if;
  if p.asset_id is null then raise exception 'El proyecto no tiene un activo antiguo asociado'; end if;
  v_id := coalesce(nullif(p_new_asset_id, ''), nullif(p_new_asset->>'id', ''), gen_random_uuid()::text);
  if v_id = p.asset_id then raise exception 'Elige un activo nuevo distinto del antiguo'; end if;

  -- Bloquea los activos en orden por id para evitar interbloqueos.
  perform 1 from public.assets where id in (p.asset_id, v_id) order by id for update;
  select * into v_old from public.assets where id = p.asset_id;
  if v_old.id is null then raise exception 'El activo antiguo no existe'; end if;
  if v_old.replaced_by_asset_id is not null then raise exception 'El equipo antiguo ya fue reemplazado por otro activo'; end if;

  if p_new_asset is not null then
    if exists (select 1 from public.assets where id = v_id) then raise exception 'Ya existe un activo con ese identificador'; end if;
    if btrim(coalesce(p_new_asset->>'tag', '')) = '' or btrim(coalesce(p_new_asset->>'tipo', '')) = '' then
      raise exception 'Indica al menos TAG y tipo del activo nuevo';
    end if;
    v_area := nullif(p_new_asset->>'area_id', '');
  else
    select * into v_new from public.assets where id = v_id;
    if v_new.id is null then raise exception 'El activo nuevo no existe'; end if;
    if v_new.estado = 'desincorporado' then raise exception 'El activo nuevo está desincorporado'; end if;
    if v_new.replaces_asset_id is not null then raise exception 'El activo nuevo ya reemplaza a otro equipo'; end if;
    if v_new.replaced_by_asset_id is not null then raise exception 'El activo nuevo ya fue reemplazado por otro equipo'; end if;
    v_area := v_new.area_id;
  end if;
  if v_area is not null and exists (select 1 from public.areas where parent_id = v_area) then
    select nombre into v_area_nombre from public.areas where id = v_area;
    raise exception 'El área «%» agrupa subáreas; elige una subárea para el activo nuevo', coalesce(v_area_nombre, v_area);
  end if;
  if v_area is not null and not exists (select 1 from public.areas where id = v_area) then raise exception 'El área del activo nuevo no existe'; end if;

  perform set_config('gmm.capex_rpc', '1', true);
  if p_new_asset is not null then
    insert into public.assets (id, parent_id, area_id, tag, tipo, marca, modelo, serie, anio_fab, estado, criticidad, diagnostico, es_componente,
      qr_pendiente, replaces_asset_id, replaced_by_asset_id)
    values (v_id, nullif(p_new_asset->>'parent_id', ''), v_area, btrim(p_new_asset->>'tag'), btrim(p_new_asset->>'tipo'),
      coalesce(p_new_asset->>'marca', ''), coalesce(p_new_asset->>'modelo', ''), coalesce(p_new_asset->>'serie', ''),
      nullif(p_new_asset->>'anio_fab', '')::int, 'operativo', coalesce(p_new_asset->>'criticidad', ''), coalesce(p_new_asset->>'diagnostico', ''),
      coalesce((p_new_asset->>'es_componente')::boolean, false), true, p.asset_id, null);
  else
    update public.assets set replaces_asset_id = p.asset_id, qr_pendiente = true where id = v_id;
  end if;
  update public.assets set estado = p_old_status, replaced_by_asset_id = v_id where id = p.asset_id;
  update public.capex_projects set replacement_asset_id = v_id where id = p.id;
  perform set_config('gmm.capex_rpc', '0', true);
  return v_id;
end $$;
revoke all on function public.capex_ejecutar_reemplazo(text, text, text, jsonb) from public, anon;
grant execute on function public.capex_ejecutar_reemplazo(text, text, text, jsonb) to authenticated;

-- 7) RLS y grants de las tablas CAPEX --------------------------------------------------------------------------------
do $$ declare t text;
begin
  foreach t in array array['capex_projects','capex_tasks','capex_resources','capex_docs','capex_photos','capex_notes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists "leer" on public.%I', t);
    execute format('drop policy if exists "crear" on public.%I', t);
    execute format('drop policy if exists "editar" on public.%I', t);
    execute format('drop policy if exists "eliminar" on public.%I', t);
    execute format('create policy "leer" on public.%I for select to authenticated using (true)', t);
  end loop;
end $$;

-- Proyectos: solo gestores crean y editan (incluye cancelar). Sin DELETE para nadie (D4).
grant insert, update on public.capex_projects to authenticated;
create policy "crear" on public.capex_projects for insert to authenticated with check (public.gmm_es_gestor());
create policy "editar" on public.capex_projects for update to authenticated using (public.gmm_es_gestor()) with check (public.gmm_es_gestor());

-- Documentos financieros: solo gestores.
grant insert, update, delete on public.capex_docs to authenticated;
create policy "crear" on public.capex_docs for insert to authenticated with check (public.gmm_es_gestor());
create policy "editar" on public.capex_docs for update to authenticated using (public.gmm_es_gestor()) with check (public.gmm_es_gestor());
create policy "eliminar" on public.capex_docs for delete to authenticated using (public.gmm_es_gestor());

-- Ejecución (tareas, fotos, bitácora): gestores siempre; Mantenimiento en proyectos activos.
do $$ declare t text;
begin
  foreach t in array array['capex_tasks','capex_photos','capex_notes'] loop
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format($f$create policy "crear" on public.%I for insert to authenticated with check (public.capex_puede_ejecutar(project_id))$f$, t);
    execute format($f$create policy "editar" on public.%I for update to authenticated using (public.capex_puede_ejecutar(project_id)) with check (public.capex_puede_ejecutar(project_id))$f$, t);
    execute format($f$create policy "eliminar" on public.%I for delete to authenticated using (public.capex_puede_ejecutar(project_id))$f$, t);
  end loop;
end $$;

-- Recursos: igual que la ejecución; el trigger impide borrar retirados y cambiar estado a mano.
grant insert, delete on public.capex_resources to authenticated;
grant update (descripcion, categoria, unidad, cantidad_planificada, costo_unitario_est, costo_unitario_real, proveedor, nota) on public.capex_resources to authenticated;
create policy "crear" on public.capex_resources for insert to authenticated with check (public.capex_puede_ejecutar(project_id));
create policy "editar" on public.capex_resources for update to authenticated using (public.capex_puede_ejecutar(project_id)) with check (public.capex_puede_ejecutar(project_id));
create policy "eliminar" on public.capex_resources for delete to authenticated using (public.capex_puede_ejecutar(project_id));

-- 8) Archivos: buckets privados, lectura para cualquier usuario con sesión (incluido Supervisor) ------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('capex-photos', 'capex-photos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','image/heif'];
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('capex-docs', 'capex-docs', false, 10485760,
  array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel',
        'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel',
        'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

drop policy if exists "capex ver fotos" on storage.objects;
create policy "capex ver fotos" on storage.objects for select to authenticated using (bucket_id = 'capex-photos');
drop policy if exists "capex subir fotos" on storage.objects;
create policy "capex subir fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'capex-photos' and public.gmm_es_mantencion());
drop policy if exists "capex actualizar fotos" on storage.objects;
create policy "capex actualizar fotos" on storage.objects for update to authenticated
  using (bucket_id = 'capex-photos' and public.gmm_es_mantencion())
  with check (bucket_id = 'capex-photos' and public.gmm_es_mantencion());
drop policy if exists "capex borrar fotos" on storage.objects;
create policy "capex borrar fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'capex-photos' and public.gmm_es_mantencion());

drop policy if exists "capex ver documentos" on storage.objects;
create policy "capex ver documentos" on storage.objects for select to authenticated using (bucket_id = 'capex-docs');
drop policy if exists "capex subir documentos" on storage.objects;
create policy "capex subir documentos" on storage.objects for insert to authenticated
  with check (bucket_id = 'capex-docs' and public.gmm_es_gestor());
drop policy if exists "capex actualizar documentos" on storage.objects;
create policy "capex actualizar documentos" on storage.objects for update to authenticated
  using (bucket_id = 'capex-docs' and public.gmm_es_gestor())
  with check (bucket_id = 'capex-docs' and public.gmm_es_gestor());
drop policy if exists "capex borrar documentos" on storage.objects;
create policy "capex borrar documentos" on storage.objects for delete to authenticated
  using (bucket_id = 'capex-docs' and public.gmm_es_gestor());
