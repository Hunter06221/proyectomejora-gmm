-- Fase 3 · Inventario de repuestos, insumos y herramientas (migración 0017).
-- Consolida el inventario base y su pulido de la referencia, ya con los 6 roles, y corrige sus defectos:
--   stock nunca negativo, kardex inmutable, ítems y fallas con movimientos no se pueden borrar (ON DELETE RESTRICT),
--   códigos normalizados a mayúsculas, ajustes/anulaciones solo mediante funciones, importación por código en BD con bloqueo.
-- Decisiones aprobadas por Francisco:
--   D1 Mantenimiento crea, edita e importa ítems; solo gestores eliminan ítems (sin movimientos) y tocan repuestos de fallas resueltas/cerradas.
--   D2 Supervisor no ve /inventario (UI), pero puede leer ítems y movimientos para ver los repuestos de una falla (solo lectura).
--   D3 Botón «Solicitar reposición» hacia SOLPED (solo frontend).
--   D4 No se puede eliminar una falla que tenga repuestos o herramientas registradas.
-- Sin CAPEX ni órdenes de trabajo (fases posteriores). Idempotente: se puede ejecutar más de una vez. No modifica datos existentes.

-- 1) Catálogo ------------------------------------------------------------------------------------------------------
create table if not exists public.inventory_items (
  id text primary key default gen_random_uuid()::text,
  codigo text not null unique,
  codigo_provisional boolean not null default false,
  tipo text not null check (tipo in ('Herramienta','Suministro/Repuesto','Insumo/Consumible','Instrumento de medición','EPP','Equipo/Máquina de taller')),
  categoria_general text not null default '', categoria_particular text not null default '',
  descripcion text not null default '', marca text not null default '', modelo text not null default '', serie_parte text not null default '',
  unidad text not null default 'un',
  lugar text not null default '', rack text not null default '', nivel text not null default '',
  area text not null default '', asset_tag text not null default '', estado text not null default '',
  requiere_calibracion boolean not null default false, fecha_calibracion date,
  foto text not null default '', proveedor text not null default '',
  valor_unitario numeric check (valor_unitario is null or valor_unitario >= 0),
  observaciones text not null default '',
  umbral_rojo numeric check (umbral_rojo is null or umbral_rojo >= 0),
  umbral_amarillo numeric check (umbral_amarillo is null or umbral_amarillo >= 0),
  stock numeric not null default 0,
  creado timestamptz not null default now(), actualizado timestamptz not null default now(),
  area_id text references public.areas(id) on delete set null,
  asset_id text references public.assets(id) on delete set null,
  check (umbral_rojo is null or umbral_amarillo is null or umbral_amarillo >= umbral_rojo)
);
alter table public.inventory_items add column if not exists area_id text references public.areas(id) on delete set null;
alter table public.inventory_items add column if not exists asset_id text references public.assets(id) on delete set null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'inventory_items_stock_no_negativo' and conrelid = 'public.inventory_items'::regclass) then
    alter table public.inventory_items add constraint inventory_items_stock_no_negativo check (stock >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'inventory_items_codigo_no_vacio' and conrelid = 'public.inventory_items'::regclass) then
    alter table public.inventory_items add constraint inventory_items_codigo_no_vacio check (btrim(codigo) <> '');
  end if;
end $$;
create index if not exists inventory_items_ubicacion_idx on public.inventory_items(lugar, rack, nivel);
create index if not exists inventory_items_area_idx on public.inventory_items(area_id);
create index if not exists inventory_items_asset_idx on public.inventory_items(asset_id);
-- Unicidad sin distinguir mayúsculas (el trigger normaliza igual; esto protege ante cualquier vía).
create unique index if not exists inventory_items_codigo_upper_idx on public.inventory_items (upper(btrim(codigo)));

-- 2) Kardex ---------------------------------------------------------------------------------------------------------
create table if not exists public.inventory_movements (
  id text primary key default gen_random_uuid()::text,
  item_id text not null references public.inventory_items(id) on delete restrict,
  tipo text not null check (tipo in ('importacion','ajuste','entrada','consumo','uso')),
  cantidad numeric not null,
  failure_id text references public.failures(id) on delete restrict,
  valor_unitario numeric,
  nota text not null default '',
  autor uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now(),
  anula_id text references public.inventory_movements(id) on delete restrict,
  check ((tipo = 'consumo' and cantidad < 0 and failure_id is not null) or (tipo = 'uso' and cantidad = 0 and failure_id is not null)
    or (tipo = 'entrada' and cantidad > 0) or tipo in ('importacion','ajuste'))
);
alter table public.inventory_movements add column if not exists anula_id text;

-- Si la tabla viniera de una versión con cascada, se pasa a RESTRICT (no borra datos).
do $$ declare c record;
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'public.inventory_movements'::regclass and contype = 'f'
      and (pg_get_constraintdef(oid) like 'FOREIGN KEY (item_id)%' or pg_get_constraintdef(oid) like 'FOREIGN KEY (failure_id)%' or pg_get_constraintdef(oid) like 'FOREIGN KEY (anula_id)%')
      and pg_get_constraintdef(oid) not like '%ON DELETE RESTRICT%'
  loop
    execute format('alter table public.inventory_movements drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.inventory_movements'::regclass and contype = 'f' and pg_get_constraintdef(oid) like 'FOREIGN KEY (item_id)%') then
    alter table public.inventory_movements add constraint inventory_movements_item_id_fkey foreign key (item_id) references public.inventory_items(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.inventory_movements'::regclass and contype = 'f' and pg_get_constraintdef(oid) like 'FOREIGN KEY (failure_id)%') then
    alter table public.inventory_movements add constraint inventory_movements_failure_id_fkey foreign key (failure_id) references public.failures(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.inventory_movements'::regclass and contype = 'f' and pg_get_constraintdef(oid) like 'FOREIGN KEY (anula_id)%') then
    alter table public.inventory_movements add constraint inventory_movements_anula_id_fkey foreign key (anula_id) references public.inventory_movements(id) on delete restrict;
  end if;
end $$;
create index if not exists inventory_movements_item_idx on public.inventory_movements(item_id, creado);
create index if not exists inventory_movements_failure_idx on public.inventory_movements(failure_id);
create unique index if not exists inventory_movements_anula_idx on public.inventory_movements(anula_id) where anula_id is not null;

-- 3) Triggers del catálogo ------------------------------------------------------------------------------------------
create or replace function public.inventario_normalizar_codigo() returns trigger
language plpgsql set search_path = public as $$
begin
  new.codigo := upper(btrim(coalesce(new.codigo, '')));
  if new.codigo = '' then raise exception 'El código del ítem no puede estar vacío'; end if;
  return new;
end $$;

create or replace function public.inventario_stock_inicial() returns trigger
language plpgsql set search_path = public as $$
begin new.stock := 0; return new; end $$;

create or replace function public.inventario_actualizado() returns trigger
language plpgsql set search_path = public as $$
begin new.actualizado := now(); return new; end $$;

drop trigger if exists inventario_normalizar_codigo on public.inventory_items;
create trigger inventario_normalizar_codigo before insert or update on public.inventory_items
  for each row execute function public.inventario_normalizar_codigo();
drop trigger if exists inventario_stock_inicial on public.inventory_items;
create trigger inventario_stock_inicial before insert on public.inventory_items
  for each row execute function public.inventario_stock_inicial();
drop trigger if exists inventario_actualizado on public.inventory_items;
create trigger inventario_actualizado before update on public.inventory_items
  for each row execute function public.inventario_actualizado();

-- 4) Validación de movimientos (antes de insertar) ------------------------------------------------------------------
-- SECURITY DEFINER: bloquea la fila del ítem (FOR UPDATE exige permiso UPDATE, que authenticated no tiene sobre stock)
-- y lee el estado de la falla sin depender de RLS. No es ejecutable por nadie (solo el trigger).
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

  if not v_rpc then
    if new.anula_id is not null then
      raise exception 'Para quitar un repuesto de una falla usa «Quitar» (queda registrado en el kardex)';
    end if;
    if new.tipo not in ('entrada', 'consumo', 'uso') then
      raise exception 'Los ajustes, conteos e importaciones solo se registran con las funciones del inventario';
    end if;
    if new.tipo = 'entrada' and new.failure_id is not null then
      raise exception 'Una entrada no se asocia a una falla';
    end if;
  end if;

  if new.failure_id is not null and new.tipo not in ('consumo', 'uso') and new.anula_id is null then
    raise exception 'Solo los consumos y usos (o su devolución) se asocian a una falla';
  end if;
  if new.tipo in ('consumo', 'uso') and new.failure_id is null then
    raise exception 'Un consumo o uso debe indicar la falla';
  end if;

  -- Devolución: mismo ítem, misma falla, cantidad opuesta, sobre un consumo/uso original no anulado.
  if new.anula_id is not null then
    select * into o from public.inventory_movements where id = new.anula_id;
    if not found or o.anula_id is not null or o.tipo not in ('consumo', 'uso') then
      raise exception 'Movimiento a anular no válido';
    end if;
    if o.item_id <> new.item_id or o.failure_id is distinct from new.failure_id or new.cantidad <> -o.cantidad then
      raise exception 'La devolución no coincide con el movimiento original';
    end if;
    if exists (select 1 from public.inventory_movements where anula_id = new.anula_id) then
      raise exception 'Ese ítem ya fue quitado de la falla';
    end if;
  end if;

  -- Falla resuelta o cerrada: solo gestores agregan o quitan repuestos (usuarios con sesión).
  if new.failure_id is not null and auth.uid() is not null then
    select estado into v_estado from public.failures where id = new.failure_id;
    if v_estado is null then raise exception 'Falla no encontrada'; end if;
    if v_estado in ('resuelto', 'cerrado') and not public.gmm_es_gestor() then
      raise exception 'La falla está %: solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden modificar sus repuestos', v_estado;
    end if;
  end if;

  if v_stock + new.cantidad < 0 then
    raise exception 'Stock insuficiente de %: hay % % y se intentan sacar %', v_codigo, trim_scale(v_stock), v_unidad, trim_scale(-new.cantidad);
  end if;
  return new;
end $$;
revoke all on function public.inventario_validar_movimiento() from public, anon, authenticated;

drop trigger if exists inventario_validar_movimiento on public.inventory_movements;
create trigger inventario_validar_movimiento before insert on public.inventory_movements
  for each row execute function public.inventario_validar_movimiento();

-- 5) El stock es la suma de los movimientos --------------------------------------------------------------------------
create or replace function public.inventario_aplicar_movimiento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') then update public.inventory_items set stock = stock - old.cantidad where id = old.item_id; end if;
  if tg_op in ('INSERT','UPDATE') then update public.inventory_items set stock = stock + new.cantidad where id = new.item_id; end if;
  return null;
end $$;
revoke all on function public.inventario_aplicar_movimiento() from public, anon, authenticated;
drop trigger if exists inventario_aplicar_movimiento on public.inventory_movements;
create trigger inventario_aplicar_movimiento after insert or update or delete on public.inventory_movements
  for each row execute function public.inventario_aplicar_movimiento();

-- 6) Permisos de tabla y RLS ------------------------------------------------------------------------------------------
alter table public.inventory_items enable row level security;
alter table public.inventory_movements enable row level security;

revoke all on public.inventory_items, public.inventory_movements from public, anon, authenticated;
grant select, insert, delete on public.inventory_items to authenticated;
-- El stock no se edita a mano: solo cambian los campos descriptivos.
grant update (codigo, codigo_provisional, tipo, categoria_general, categoria_particular, descripcion, marca, modelo, serie_parte, unidad,
  lugar, rack, nivel, area, asset_tag, estado, requiere_calibracion, fecha_calibracion, foto, proveedor, valor_unitario, observaciones,
  umbral_rojo, umbral_amarillo, area_id, asset_id) on public.inventory_items to authenticated;
-- Kardex inmutable: sin UPDATE ni DELETE.
grant select, insert on public.inventory_movements to authenticated;

-- Lectura: todos los roles con sesión (Supervisor la necesita para ver los repuestos dentro de una falla; la sección /inventario se oculta en la App).
drop policy if exists "leer" on public.inventory_items;
create policy "leer" on public.inventory_items for select to authenticated using (true);
drop policy if exists "leer" on public.inventory_movements;
create policy "leer" on public.inventory_movements for select to authenticated using (true);

drop policy if exists "crear items" on public.inventory_items;
create policy "crear items" on public.inventory_items for insert to authenticated
  with check (public.gmm_es_mantencion());
drop policy if exists "editar items" on public.inventory_items;
create policy "editar items" on public.inventory_items for update to authenticated
  using (public.gmm_es_mantencion()) with check (public.gmm_es_mantencion());
drop policy if exists "admin elimina items" on public.inventory_items;
drop policy if exists "gestores eliminan items" on public.inventory_items;
create policy "gestores eliminan items" on public.inventory_items for delete to authenticated
  using (public.gmm_es_gestor());

drop policy if exists "quitar movimientos" on public.inventory_movements;
drop policy if exists "registrar movimientos" on public.inventory_movements;
create policy "registrar movimientos" on public.inventory_movements for insert to authenticated
  with check (public.gmm_es_mantencion() and (autor is null or autor = auth.uid())
    and (failure_id is null or public.gmm_es_gestor()
      or exists (select 1 from public.failures f where f.id = failure_id and f.estado not in ('resuelto', 'cerrado'))));

-- 7) Crear ítem con cantidad inicial ----------------------------------------------------------------------------------
create or replace function public.inventario_crear(p_item jsonb, p_cantidad numeric default null) returns text
language plpgsql set search_path = public as $$
declare
  v_id text := coalesce(nullif(p_item->>'id', ''), gen_random_uuid()::text);
  v_tipo text := p_item->>'tipo';
  v_rojo numeric := nullif(p_item->>'umbral_rojo', '')::numeric;
  v_amarillo numeric := nullif(p_item->>'umbral_amarillo', '')::numeric;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para crear ítems'; end if;
  if p_cantidad is not null and p_cantidad < 0 then raise exception 'La cantidad inicial no es válida'; end if;
  if v_tipo is null or v_tipo not in ('Herramienta','Suministro/Repuesto','Insumo/Consumible','Instrumento de medición','EPP','Equipo/Máquina de taller') then
    raise exception 'Tipo de ítem no válido';
  end if;
  if (v_rojo is not null and v_rojo < 0) or (v_amarillo is not null and v_amarillo < 0) then raise exception 'Los umbrales no pueden ser negativos'; end if;
  if v_rojo is not null and v_amarillo is not null and v_amarillo < v_rojo then raise exception 'El umbral Amarillo debe ser mayor o igual al Rojo'; end if;

  insert into public.inventory_items (id, codigo, codigo_provisional, tipo, categoria_general, categoria_particular, descripcion, marca, modelo, serie_parte,
    unidad, lugar, rack, nivel, area, asset_tag, estado, requiere_calibracion, fecha_calibracion, foto, proveedor, valor_unitario, observaciones,
    umbral_rojo, umbral_amarillo, area_id, asset_id)
  values (v_id, coalesce(p_item->>'codigo', ''), coalesce((p_item->>'codigo_provisional')::boolean, false), v_tipo,
    coalesce(p_item->>'categoria_general', ''), coalesce(p_item->>'categoria_particular', ''), coalesce(p_item->>'descripcion', ''),
    coalesce(p_item->>'marca', ''), coalesce(p_item->>'modelo', ''), coalesce(p_item->>'serie_parte', ''),
    coalesce(nullif(p_item->>'unidad', ''), 'un'), coalesce(p_item->>'lugar', ''), coalesce(p_item->>'rack', ''), coalesce(p_item->>'nivel', ''),
    coalesce(p_item->>'area', ''), coalesce(p_item->>'asset_tag', ''), coalesce(p_item->>'estado', ''),
    coalesce((p_item->>'requiere_calibracion')::boolean, false), nullif(p_item->>'fecha_calibracion', '')::date,
    coalesce(p_item->>'foto', ''), coalesce(p_item->>'proveedor', ''), nullif(p_item->>'valor_unitario', '')::numeric,
    coalesce(p_item->>'observaciones', ''), v_rojo, v_amarillo, nullif(p_item->>'area_id', ''), nullif(p_item->>'asset_id', ''));

  if coalesce(p_cantidad, 0) <> 0 then
    perform set_config('gmm.inventario_rpc', '1', true);
    insert into public.inventory_movements (item_id, tipo, cantidad, nota, autor) values (v_id, 'ajuste', p_cantidad, 'Cantidad inicial', auth.uid());
    perform set_config('gmm.inventario_rpc', '0', true);
  end if;
  return v_id;
end $$;
revoke all on function public.inventario_crear(jsonb, numeric) from public, anon;
grant execute on function public.inventario_crear(jsonb, numeric) to authenticated;

-- 8) Importación desde el Excel de levantamiento (todo o nada) ---------------------------------------------------------
-- Resuelve cada ítem por código normalizado en BD (ignora el id del cliente). Si la fila trae código definitivo y no existe,
-- pero su código sugerido corresponde a un ítem provisional, actualiza ese ítem. Celdas vacías no borran datos existentes.
create or replace function public.inventario_importar(p_items jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  r jsonb; v_id text; v_stock numeric; v_cant numeric; v_new int := 0; v_upd int := 0;
  v_cod text; v_sug text; v_prov boolean; v_fila int := 0; v_otro text;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para importar inventario'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'La importación no trae una lista de ítems'; end if;
  perform set_config('gmm.inventario_rpc', '1', true);

  for r in select * from jsonb_array_elements(p_items) loop
    v_fila := v_fila + 1;
    v_cod := upper(btrim(coalesce(r->>'codigo', '')));
    v_sug := upper(btrim(coalesce(r->>'sugerido', '')));
    v_prov := coalesce((r->>'codigo_provisional')::boolean, false);
    if v_cod = '' then raise exception 'Fila %: sin código', v_fila; end if;
    if r->>'tipo' is null or (r->>'tipo') not in ('Herramienta','Suministro/Repuesto','Insumo/Consumible','Instrumento de medición','EPP','Equipo/Máquina de taller') then
      raise exception 'Fila % (%): tipo de ítem no válido', v_fila, v_cod;
    end if;
    v_cant := nullif(r->>'cantidad', '')::numeric;
    if v_cant is not null and v_cant < 0 then raise exception 'Fila % (%): la cantidad contada no puede ser negativa', v_fila, v_cod; end if;

    v_id := null;
    select id into v_id from public.inventory_items where upper(btrim(codigo)) = v_cod for update;
    if v_id is null and not v_prov and v_sug <> '' and v_sug <> v_cod then
      select id into v_id from public.inventory_items where upper(btrim(codigo)) = v_sug and codigo_provisional for update;
    end if;

    if v_id is not null then
      -- El código definitivo no puede pertenecer a otro ítem.
      select codigo into v_otro from public.inventory_items where upper(btrim(codigo)) = v_cod and id <> v_id;
      if found then raise exception 'Fila %: el código % ya pertenece a otro ítem', v_fila, v_cod; end if;
      update public.inventory_items set
        codigo = v_cod,
        codigo_provisional = v_prov,
        tipo = r->>'tipo',
        categoria_general = coalesce(nullif(r->>'categoria_general', ''), categoria_general),
        categoria_particular = coalesce(nullif(r->>'categoria_particular', ''), categoria_particular),
        descripcion = coalesce(nullif(r->>'descripcion', ''), descripcion),
        marca = coalesce(nullif(r->>'marca', ''), marca),
        modelo = coalesce(nullif(r->>'modelo', ''), modelo),
        serie_parte = coalesce(nullif(r->>'serie_parte', ''), serie_parte),
        unidad = coalesce(nullif(r->>'unidad', ''), unidad),
        lugar = coalesce(nullif(r->>'lugar', ''), lugar),
        rack = coalesce(nullif(r->>'rack', ''), rack),
        nivel = coalesce(nullif(r->>'nivel', ''), nivel),
        area = coalesce(nullif(r->>'area', ''), area),
        asset_tag = coalesce(nullif(r->>'asset_tag', ''), asset_tag),
        estado = coalesce(nullif(r->>'estado', ''), estado),
        requiere_calibracion = coalesce((r->>'requiere_calibracion')::boolean, requiere_calibracion),
        fecha_calibracion = coalesce(nullif(r->>'fecha_calibracion', '')::date, fecha_calibracion),
        foto = case when foto = '' or foto is null then coalesce(r->>'foto', '') else foto end,
        proveedor = coalesce(nullif(r->>'proveedor', ''), proveedor),
        valor_unitario = coalesce(nullif(r->>'valor_unitario', '')::numeric, valor_unitario),
        observaciones = coalesce(nullif(r->>'observaciones', ''), observaciones),
        umbral_rojo = coalesce(nullif(r->>'umbral_rojo', '')::numeric, umbral_rojo),
        umbral_amarillo = coalesce(nullif(r->>'umbral_amarillo', '')::numeric, umbral_amarillo),
        area_id = coalesce(nullif(r->>'area_id', ''), area_id),
        asset_id = coalesce(nullif(r->>'asset_id', ''), asset_id)
      where id = v_id;
      v_upd := v_upd + 1;
    else
      v_id := gen_random_uuid()::text;
      insert into public.inventory_items (id, codigo, codigo_provisional, tipo, categoria_general, categoria_particular, descripcion, marca, modelo, serie_parte,
        unidad, lugar, rack, nivel, area, asset_tag, estado, requiere_calibracion, fecha_calibracion, foto, proveedor, valor_unitario, observaciones,
        umbral_rojo, umbral_amarillo, area_id, asset_id)
      values (v_id, v_cod, v_prov, r->>'tipo', coalesce(r->>'categoria_general', ''), coalesce(r->>'categoria_particular', ''),
        coalesce(r->>'descripcion', ''), coalesce(r->>'marca', ''), coalesce(r->>'modelo', ''), coalesce(r->>'serie_parte', ''),
        coalesce(nullif(r->>'unidad', ''), 'un'), coalesce(r->>'lugar', ''), coalesce(r->>'rack', ''), coalesce(r->>'nivel', ''),
        coalesce(r->>'area', ''), coalesce(r->>'asset_tag', ''), coalesce(r->>'estado', ''),
        coalesce((r->>'requiere_calibracion')::boolean, false), nullif(r->>'fecha_calibracion', '')::date, coalesce(r->>'foto', ''),
        coalesce(r->>'proveedor', ''), nullif(r->>'valor_unitario', '')::numeric, coalesce(r->>'observaciones', ''),
        nullif(r->>'umbral_rojo', '')::numeric, nullif(r->>'umbral_amarillo', '')::numeric, nullif(r->>'area_id', ''), nullif(r->>'asset_id', ''));
      v_new := v_new + 1;
    end if;

    if v_cant is not null then
      select stock into v_stock from public.inventory_items where id = v_id for update;
      if v_cant - v_stock <> 0 then
        insert into public.inventory_movements (item_id, tipo, cantidad, nota, autor)
        values (v_id, 'importacion', v_cant - v_stock, 'Conteo del levantamiento (Excel): ' || trim_scale(v_cant), auth.uid());
      end if;
    end if;
  end loop;
  perform set_config('gmm.inventario_rpc', '0', true);
  return jsonb_build_object('creados', v_new, 'actualizados', v_upd);
end $$;
revoke all on function public.inventario_importar(jsonb) from public, anon;
grant execute on function public.inventario_importar(jsonb) to authenticated;

-- 9) Ajuste por conteo físico ------------------------------------------------------------------------------------------
create or replace function public.inventario_conteo(p_item text, p_contado numeric, p_nota text default '') returns numeric
language plpgsql security definer set search_path = public as $$
declare v_stock numeric; v_delta numeric;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para modificar el inventario'; end if;
  if p_contado is null or p_contado < 0 then raise exception 'Cantidad contada no válida'; end if;
  select stock into v_stock from public.inventory_items where id = p_item for update;
  if not found then raise exception 'Ítem no encontrado'; end if;
  v_delta := p_contado - v_stock;
  if v_delta <> 0 then
    perform set_config('gmm.inventario_rpc', '1', true);
    insert into public.inventory_movements (item_id, tipo, cantidad, nota, autor)
    values (p_item, 'ajuste', v_delta, coalesce(nullif(trim(p_nota), ''), 'Conteo: ' || trim_scale(p_contado)), auth.uid());
    perform set_config('gmm.inventario_rpc', '0', true);
  end if;
  return v_delta;
end $$;
revoke all on function public.inventario_conteo(text, numeric, text) from public, anon;
grant execute on function public.inventario_conteo(text, numeric, text) to authenticated;

-- 10) Quitar un repuesto/herramienta de una falla (movimiento inverso) ---------------------------------------------------
create or replace function public.inventario_devolver(p_mov text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.inventory_movements; v_estado text; v_num int;
begin
  if not public.gmm_es_mantencion() then raise exception 'Sin permiso para modificar el inventario'; end if;
  select * into m from public.inventory_movements where id = p_mov for update;
  if not found or m.tipo not in ('consumo', 'uso') or m.failure_id is null or m.anula_id is not null then
    raise exception 'Movimiento no válido';
  end if;
  if exists (select 1 from public.inventory_movements where anula_id = p_mov) then raise exception 'Ese ítem ya fue quitado de la falla'; end if;
  select estado, numero into v_estado, v_num from public.failures where id = m.failure_id for update;
  if v_estado is null then raise exception 'Falla no encontrada'; end if;
  if v_estado in ('resuelto', 'cerrado') and not public.gmm_es_gestor() then
    raise exception 'La falla está %: solo Administrador, Gerencia Operaciones, Jefe de Mantención o Planificador pueden modificar sus repuestos', v_estado;
  end if;
  perform set_config('gmm.inventario_rpc', '1', true);
  insert into public.inventory_movements (item_id, tipo, cantidad, failure_id, valor_unitario, nota, autor, anula_id)
  values (m.item_id, 'ajuste', -m.cantidad, m.failure_id, m.valor_unitario, 'Quitado de la falla #' || v_num, auth.uid(), m.id);
  perform set_config('gmm.inventario_rpc', '0', true);
end $$;
revoke all on function public.inventario_devolver(text) from public, anon;
grant execute on function public.inventario_devolver(text) to authenticated;

revoke all on function public.inventario_normalizar_codigo() from public, anon, authenticated;
revoke all on function public.inventario_stock_inicial() from public, anon, authenticated;
revoke all on function public.inventario_actualizado() from public, anon, authenticated;

-- 11) Valor de repuestos por falla ---------------------------------------------------------------------------------------
create or replace view public.inventario_valor_fallas with (security_invoker = true) as
  select failure_id, sum(-cantidad * coalesce(valor_unitario, 0)) as valor,
    bool_or(tipo = 'consumo' and valor_unitario is null) as sin_valor
  from public.inventory_movements
  where failure_id is not null and (tipo = 'consumo' or anula_id is not null)
  group by failure_id;
revoke all on public.inventario_valor_fallas from public, anon, authenticated;
grant select on public.inventario_valor_fallas to authenticated;

-- 12) Fotos de los ítems ------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('inventory-photos', 'inventory-photos', true) on conflict (id) do nothing;
drop policy if exists "inventario subir fotos" on storage.objects;
create policy "inventario subir fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'inventory-photos' and public.gmm_es_mantencion());
drop policy if exists "inventario ver fotos" on storage.objects;
create policy "inventario ver fotos" on storage.objects for select using (bucket_id = 'inventory-photos');
drop policy if exists "inventario borrar fotos" on storage.objects;
create policy "inventario borrar fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'inventory-photos' and public.gmm_es_mantencion());
