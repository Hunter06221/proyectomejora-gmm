-- Inventario de repuestos, insumos y herramientas del área de Mantención (solo agrega objetos nuevos; no modifica datos existentes).
-- Ubicación en 3 campos: Lugar (Taller / Bodega) · Rack · Nivel. Clave de importación: código (Código definitivo del Excel).
-- El stock nunca se escribe directo: es la suma de los movimientos (kardex) y lo mantiene un trigger.
create table if not exists public.inventory_items (
  id text primary key default gen_random_uuid()::text,
  codigo text not null unique,
  codigo_provisional boolean not null default false, -- importado con el Código sugerido (sin código definitivo)
  tipo text not null check (tipo in ('Herramienta','Suministro/Repuesto','Insumo/Consumible','Instrumento de medición','EPP','Equipo/Máquina de taller')),
  categoria_general text not null default '', categoria_particular text not null default '',
  descripcion text not null default '', marca text not null default '', modelo text not null default '', serie_parte text not null default '',
  unidad text not null default 'un',
  lugar text not null default '', rack text not null default '', nivel text not null default '',
  area text not null default '', asset_tag text not null default '', estado text not null default '',
  requiere_calibracion boolean not null default false, fecha_calibracion date,
  foto text not null default '', proveedor text not null default '', valor_unitario numeric check (valor_unitario is null or valor_unitario >= 0),
  observaciones text not null default '',
  -- Semáforo: stock <= umbral_rojo → Rojo; <= umbral_amarillo → Amarillo; sobre él → Verde; sin umbrales → Sin definir.
  umbral_rojo numeric check (umbral_rojo is null or umbral_rojo >= 0),
  umbral_amarillo numeric check (umbral_amarillo is null or umbral_amarillo >= 0),
  stock numeric not null default 0,
  creado timestamptz not null default now(), actualizado timestamptz not null default now(),
  check (umbral_rojo is null or umbral_amarillo is null or umbral_amarillo >= umbral_rojo));
create index if not exists inventory_items_ubicacion_idx on public.inventory_items(lugar, rack, nivel);

-- Movimientos (kardex). cantidad = variación del stock (+ entra, − sale).
-- 'uso' = herramienta / EPP / instrumento / equipo mencionado en una falla: no mueve stock (cantidad 0).
create table if not exists public.inventory_movements (
  id text primary key default gen_random_uuid()::text,
  item_id text not null references public.inventory_items(id) on delete cascade,
  tipo text not null check (tipo in ('importacion','ajuste','entrada','consumo','uso')),
  cantidad numeric not null,
  failure_id text references public.failures(id) on delete cascade, -- al eliminar la falla, sus consumos se borran y el stock vuelve
  valor_unitario numeric, -- valor al momento del consumo (para el valor de repuestos de la falla)
  nota text not null default '',
  autor uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now(),
  check ((tipo = 'consumo' and cantidad < 0 and failure_id is not null) or (tipo = 'uso' and cantidad = 0 and failure_id is not null)
    or (tipo = 'entrada' and cantidad > 0) or tipo in ('importacion','ajuste')));
create index if not exists inventory_movements_item_idx on public.inventory_movements(item_id, creado);
create index if not exists inventory_movements_failure_idx on public.inventory_movements(failure_id);

-- Stock = suma de movimientos. Al crear un ítem parte en 0; cada movimiento suma/resta y al borrarlo se revierte.
create or replace function public.inventario_stock_inicial() returns trigger language plpgsql set search_path = public as
$$ begin new.stock := 0; return new; end $$;
drop trigger if exists inventario_stock_inicial on public.inventory_items;
create trigger inventario_stock_inicial before insert on public.inventory_items for each row execute function public.inventario_stock_inicial();

create or replace function public.inventario_actualizado() returns trigger language plpgsql set search_path = public as
$$ begin new.actualizado := now(); return new; end $$;
drop trigger if exists inventario_actualizado on public.inventory_items;
create trigger inventario_actualizado before update on public.inventory_items for each row execute function public.inventario_actualizado();

create or replace function public.inventario_aplicar_movimiento() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if tg_op in ('UPDATE','DELETE') then update inventory_items set stock = stock - old.cantidad where id = old.item_id; end if;
  if tg_op in ('INSERT','UPDATE') then update inventory_items set stock = stock + new.cantidad where id = new.item_id; end if;
  return null;
end $$;
revoke execute on function public.inventario_aplicar_movimiento() from public, anon, authenticated;
drop trigger if exists inventario_aplicar_movimiento on public.inventory_movements;
create trigger inventario_aplicar_movimiento after insert or update or delete on public.inventory_movements
  for each row execute function public.inventario_aplicar_movimiento();

-- Permisos: todos los usuarios con sesión leen; Mantención y administradores gestionan; solo administradores eliminan ítems.
alter table public.inventory_items enable row level security;
alter table public.inventory_movements enable row level security;
revoke all on public.inventory_items, public.inventory_movements from anon;
-- El stock no se edita a mano: solo cambia con movimientos (trigger).
revoke update on public.inventory_items from authenticated;
grant update (codigo, codigo_provisional, tipo, categoria_general, categoria_particular, descripcion, marca, modelo, serie_parte, unidad,
  lugar, rack, nivel, area, asset_tag, estado, requiere_calibracion, fecha_calibracion, foto, proveedor, valor_unitario, observaciones,
  umbral_rojo, umbral_amarillo) on public.inventory_items to authenticated;
revoke update on public.inventory_movements from authenticated; -- un movimiento se corrige borrándolo y registrando otro

drop policy if exists "leer" on public.inventory_items;
create policy "leer" on public.inventory_items for select to authenticated using (true);
drop policy if exists "crear items" on public.inventory_items;
create policy "crear items" on public.inventory_items for insert to authenticated with check (gmm_role() in ('admin','mantenimiento'));
drop policy if exists "editar items" on public.inventory_items;
create policy "editar items" on public.inventory_items for update to authenticated using (gmm_role() in ('admin','mantenimiento')) with check (gmm_role() in ('admin','mantenimiento'));
drop policy if exists "admin elimina items" on public.inventory_items;
create policy "admin elimina items" on public.inventory_items for delete to authenticated using (gmm_role() = 'admin');

drop policy if exists "leer" on public.inventory_movements;
create policy "leer" on public.inventory_movements for select to authenticated using (true);
drop policy if exists "registrar movimientos" on public.inventory_movements;
create policy "registrar movimientos" on public.inventory_movements for insert to authenticated
  with check (gmm_role() in ('admin','mantenimiento') and autor = auth.uid());
drop policy if exists "quitar movimientos" on public.inventory_movements;
create policy "quitar movimientos" on public.inventory_movements for delete to authenticated using (gmm_role() in ('admin','mantenimiento'));

-- Importación desde el Excel de levantamiento en una sola transacción (todo o nada).
-- p_items: [{ id, codigo, codigo_provisional, tipo, ..., cantidad }]. Si el id existe se actualiza; si no, se crea.
-- cantidad (opcional) = conteo físico: se registra un movimiento 'importacion' por la diferencia con el stock actual.
-- Umbrales vacíos en el archivo no borran los ya definidos en la App.
create or replace function public.inventario_importar(p_items jsonb) returns jsonb language plpgsql set search_path = public as
$$ declare
  r jsonb; v_id text; v_stock numeric; v_cant numeric; v_new int := 0; v_upd int := 0;
begin
  if coalesce(gmm_role(), '') not in ('admin','mantenimiento') then raise exception 'Sin permiso para importar inventario'; end if;
  for r in select * from jsonb_array_elements(p_items) loop
    v_id := r->>'id';
    if exists (select 1 from inventory_items where id = v_id) then
      update inventory_items set codigo = r->>'codigo', codigo_provisional = coalesce((r->>'codigo_provisional')::boolean, false), tipo = r->>'tipo',
        categoria_general = coalesce(r->>'categoria_general', ''), categoria_particular = coalesce(r->>'categoria_particular', ''),
        descripcion = coalesce(r->>'descripcion', ''), marca = coalesce(r->>'marca', ''), modelo = coalesce(r->>'modelo', ''),
        serie_parte = coalesce(r->>'serie_parte', ''), unidad = coalesce(nullif(r->>'unidad', ''), 'un'),
        lugar = coalesce(r->>'lugar', ''), rack = coalesce(r->>'rack', ''), nivel = coalesce(r->>'nivel', ''),
        area = coalesce(r->>'area', ''), asset_tag = coalesce(r->>'asset_tag', ''), estado = coalesce(r->>'estado', ''),
        requiere_calibracion = coalesce((r->>'requiere_calibracion')::boolean, false), fecha_calibracion = (r->>'fecha_calibracion')::date,
        foto = coalesce(r->>'foto', ''), proveedor = coalesce(r->>'proveedor', ''), valor_unitario = (r->>'valor_unitario')::numeric,
        observaciones = coalesce(r->>'observaciones', ''),
        umbral_rojo = coalesce((r->>'umbral_rojo')::numeric, umbral_rojo), umbral_amarillo = coalesce((r->>'umbral_amarillo')::numeric, umbral_amarillo)
      where id = v_id;
      v_upd := v_upd + 1;
    else
      insert into inventory_items (id, codigo, codigo_provisional, tipo, categoria_general, categoria_particular, descripcion, marca, modelo, serie_parte,
        unidad, lugar, rack, nivel, area, asset_tag, estado, requiere_calibracion, fecha_calibracion, foto, proveedor, valor_unitario, observaciones,
        umbral_rojo, umbral_amarillo)
      values (v_id, r->>'codigo', coalesce((r->>'codigo_provisional')::boolean, false), r->>'tipo', coalesce(r->>'categoria_general', ''),
        coalesce(r->>'categoria_particular', ''), coalesce(r->>'descripcion', ''), coalesce(r->>'marca', ''), coalesce(r->>'modelo', ''),
        coalesce(r->>'serie_parte', ''), coalesce(nullif(r->>'unidad', ''), 'un'), coalesce(r->>'lugar', ''), coalesce(r->>'rack', ''),
        coalesce(r->>'nivel', ''), coalesce(r->>'area', ''), coalesce(r->>'asset_tag', ''), coalesce(r->>'estado', ''),
        coalesce((r->>'requiere_calibracion')::boolean, false), (r->>'fecha_calibracion')::date, coalesce(r->>'foto', ''),
        coalesce(r->>'proveedor', ''), (r->>'valor_unitario')::numeric, coalesce(r->>'observaciones', ''),
        (r->>'umbral_rojo')::numeric, (r->>'umbral_amarillo')::numeric);
      v_new := v_new + 1;
    end if;
    v_cant := (r->>'cantidad')::numeric;
    if v_cant is not null then
      select stock into v_stock from inventory_items where id = v_id;
      if v_cant - v_stock <> 0 then
        insert into inventory_movements (item_id, tipo, cantidad, nota, autor)
        values (v_id, 'importacion', v_cant - v_stock, 'Conteo del levantamiento (Excel): ' || v_cant, auth.uid());
      end if;
    end if;
  end loop;
  return jsonb_build_object('creados', v_new, 'actualizados', v_upd);
end $$;
revoke execute on function public.inventario_importar(jsonb) from public, anon;
grant execute on function public.inventario_importar(jsonb) to authenticated;
