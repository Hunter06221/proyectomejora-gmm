-- Inventario · pulido (solo agrega; compatible con la versión anterior de la App).
-- 1) Vínculo de cada ítem con un área y un activo (como el resto de GMM). Los textos «area» y «asset_tag» del Excel se conservan.
alter table public.inventory_items add column if not exists area_id text references public.areas(id) on delete set null;
alter table public.inventory_items add column if not exists asset_id text references public.assets(id) on delete set null;
create index if not exists inventory_items_area_idx on public.inventory_items(area_id);
create index if not exists inventory_items_asset_idx on public.inventory_items(asset_id);
grant update (area_id, asset_id) on public.inventory_items to authenticated;
-- Completa el vínculo de los ítems ya cargados: área por nombre y activo por TAG (solo si el TAG es único).
update public.inventory_items i set area_id = a.id from public.areas a
  where i.area_id is null and i.area <> '' and lower(trim(a.nombre)) = lower(trim(i.area));
update public.inventory_items i set asset_id = s.id from public.assets s
  where i.asset_id is null and i.asset_tag <> '' and lower(trim(s.tag)) = lower(trim(i.asset_tag))
    and (select count(*) from public.assets x where lower(trim(x.tag)) = lower(trim(i.asset_tag))) = 1;

-- 2) Kardex sin borrados: quitar un repuesto de una falla registra un movimiento inverso (tipo 'ajuste' con anula_id) en vez de borrar.
--    Se usa 'ajuste' para que la versión anterior de la App lo siga mostrando sin errores.
alter table public.inventory_movements add column if not exists anula_id text references public.inventory_movements(id) on delete cascade;
create unique index if not exists inventory_movements_anula_idx on public.inventory_movements(anula_id) where anula_id is not null;

-- Borrar movimientos: solo consumos/usos de fallas (lo único que la versión anterior borraba). Entradas, conteos e importaciones ya no se pueden borrar.
drop policy if exists "quitar movimientos" on public.inventory_movements;
create policy "quitar movimientos" on public.inventory_movements for delete to authenticated
  using (gmm_role() in ('admin','mantenimiento') and tipo in ('consumo','uso'));
-- Registrar: en fallas resueltas o cerradas solo un administrador puede agregar repuestos.
drop policy if exists "registrar movimientos" on public.inventory_movements;
create policy "registrar movimientos" on public.inventory_movements for insert to authenticated
  with check (gmm_role() in ('admin','mantenimiento') and autor = auth.uid()
    and (failure_id is null or gmm_role() = 'admin'
      or exists (select 1 from public.failures f where f.id = failure_id and f.estado not in ('resuelto','cerrado'))));

-- Quitar un repuesto/herramienta de una falla: movimiento inverso, el stock vuelve y queda la huella en el kardex.
create or replace function public.inventario_devolver(p_mov text) returns void language plpgsql security definer set search_path = public as
$$ declare m inventory_movements; v_estado text; v_num int;
begin
  if coalesce(gmm_role(), '') not in ('admin','mantenimiento') then raise exception 'Sin permiso para modificar el inventario'; end if;
  select * into m from inventory_movements where id = p_mov for update;
  if m.id is null or m.tipo not in ('consumo','uso') or m.failure_id is null then raise exception 'Movimiento no válido'; end if;
  if exists (select 1 from inventory_movements where anula_id = p_mov) then raise exception 'Ese ítem ya fue quitado de la falla'; end if;
  select estado, numero into v_estado, v_num from failures where id = m.failure_id;
  if v_estado in ('resuelto','cerrado') and gmm_role() <> 'admin' then raise exception 'La falla está %: solo un administrador puede modificar sus repuestos', v_estado; end if;
  insert into inventory_movements (item_id, tipo, cantidad, failure_id, valor_unitario, nota, autor, anula_id)
  values (m.item_id, 'ajuste', -m.cantidad, m.failure_id, m.valor_unitario, 'Quitado de la falla #' || v_num, auth.uid(), m.id);
end $$;
revoke execute on function public.inventario_devolver(text) from public, anon;
grant execute on function public.inventario_devolver(text) to authenticated;

-- 3) Ajuste por conteo físico calculado en la base de datos (con el stock real del momento, no el que tenía el teléfono).
create or replace function public.inventario_conteo(p_item text, p_contado numeric, p_nota text default '') returns numeric
language plpgsql security definer set search_path = public as
$$ declare v_stock numeric; v_delta numeric;
begin
  if coalesce(gmm_role(), '') not in ('admin','mantenimiento') then raise exception 'Sin permiso para modificar el inventario'; end if;
  if p_contado is null or p_contado < 0 then raise exception 'Cantidad contada no válida'; end if;
  select stock into v_stock from inventory_items where id = p_item for update;
  if not found then raise exception 'Ítem no encontrado'; end if;
  v_delta := p_contado - v_stock;
  if v_delta <> 0 then
    insert into inventory_movements (item_id, tipo, cantidad, nota, autor)
    values (p_item, 'ajuste', v_delta, coalesce(nullif(trim(p_nota), ''), 'Conteo: ' || p_contado), auth.uid());
  end if;
  return v_delta;
end $$;
revoke execute on function public.inventario_conteo(text, numeric, text) from public, anon;
grant execute on function public.inventario_conteo(text, numeric, text) to authenticated;

-- 4) Crear un ítem con su cantidad inicial en una sola transacción (antes eran dos pasos).
create or replace function public.inventario_crear(p_item jsonb, p_cantidad numeric default null) returns void
language plpgsql set search_path = public as
$$ declare v inventory_items;
begin
  if coalesce(gmm_role(), '') not in ('admin','mantenimiento') then raise exception 'Sin permiso para crear ítems'; end if;
  if p_cantidad is not null and p_cantidad < 0 then raise exception 'La cantidad inicial no es válida'; end if;
  v := jsonb_populate_record(null::inventory_items, jsonb_build_object('codigo_provisional', false, 'categoria_general', '', 'categoria_particular', '',
    'descripcion', '', 'marca', '', 'modelo', '', 'serie_parte', '', 'unidad', 'un', 'lugar', '', 'rack', '', 'nivel', '', 'area', '', 'asset_tag', '',
    'estado', '', 'requiere_calibracion', false, 'foto', '', 'proveedor', '', 'observaciones', '') || jsonb_strip_nulls(p_item));
  if v.id is null then v.id := gen_random_uuid()::text; end if;
  v.stock := 0; v.creado := now(); v.actualizado := now();
  insert into inventory_items values (v.*);
  if coalesce(p_cantidad, 0) <> 0 then
    insert into inventory_movements (item_id, tipo, cantidad, nota, autor) values (v.id, 'ajuste', p_cantidad, 'Cantidad inicial', auth.uid());
  end if;
end $$;
revoke execute on function public.inventario_crear(jsonb, numeric) from public, anon;
grant execute on function public.inventario_crear(jsonb, numeric) to authenticated;

-- 5) Importación desde Excel: igual que en 0012, y además guarda area_id / asset_id cuando vienen en el archivo procesado.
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
        umbral_rojo = coalesce((r->>'umbral_rojo')::numeric, umbral_rojo), umbral_amarillo = coalesce((r->>'umbral_amarillo')::numeric, umbral_amarillo),
        area_id = case when r ? 'area_id' then r->>'area_id' else area_id end,
        asset_id = case when r ? 'asset_id' then r->>'asset_id' else asset_id end
      where id = v_id;
      v_upd := v_upd + 1;
    else
      insert into inventory_items (id, codigo, codigo_provisional, tipo, categoria_general, categoria_particular, descripcion, marca, modelo, serie_parte,
        unidad, lugar, rack, nivel, area, asset_tag, estado, requiere_calibracion, fecha_calibracion, foto, proveedor, valor_unitario, observaciones,
        umbral_rojo, umbral_amarillo, area_id, asset_id)
      values (v_id, r->>'codigo', coalesce((r->>'codigo_provisional')::boolean, false), r->>'tipo', coalesce(r->>'categoria_general', ''),
        coalesce(r->>'categoria_particular', ''), coalesce(r->>'descripcion', ''), coalesce(r->>'marca', ''), coalesce(r->>'modelo', ''),
        coalesce(r->>'serie_parte', ''), coalesce(nullif(r->>'unidad', ''), 'un'), coalesce(r->>'lugar', ''), coalesce(r->>'rack', ''),
        coalesce(r->>'nivel', ''), coalesce(r->>'area', ''), coalesce(r->>'asset_tag', ''), coalesce(r->>'estado', ''),
        coalesce((r->>'requiere_calibracion')::boolean, false), (r->>'fecha_calibracion')::date, coalesce(r->>'foto', ''),
        coalesce(r->>'proveedor', ''), (r->>'valor_unitario')::numeric, coalesce(r->>'observaciones', ''),
        (r->>'umbral_rojo')::numeric, (r->>'umbral_amarillo')::numeric, r->>'area_id', r->>'asset_id');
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

-- 6) Valor de repuestos e insumos consumidos por falla (neto de lo quitado). Se muestra aparte: no se suma a «Costos asociados».
create or replace view public.inventario_valor_fallas with (security_invoker = true) as
  select failure_id, sum(-cantidad * coalesce(valor_unitario, 0)) as valor,
    bool_or(tipo = 'consumo' and valor_unitario is null) as sin_valor
  from public.inventory_movements
  where failure_id is not null and (tipo = 'consumo' or anula_id is not null)
  group by failure_id;
grant select on public.inventario_valor_fallas to authenticated;

-- 7) Fotos de los ítems: bucket público aparte (lectura libre como las fotos de fallas; suben y borran Mantención y administradores).
insert into storage.buckets (id, name, public) values ('inventory-photos', 'inventory-photos', true) on conflict (id) do nothing;
drop policy if exists "inventario subir fotos" on storage.objects;
create policy "inventario subir fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'inventory-photos' and gmm_role() in ('admin','mantenimiento'));
drop policy if exists "inventario ver fotos" on storage.objects;
create policy "inventario ver fotos" on storage.objects for select using (bucket_id = 'inventory-photos');
drop policy if exists "inventario borrar fotos" on storage.objects;
create policy "inventario borrar fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'inventory-photos' and gmm_role() in ('admin','mantenimiento'));
