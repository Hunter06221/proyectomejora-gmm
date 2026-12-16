-- 0016 Roles nuevos: Gerencia Operaciones, Jefe de Mantención y Planificador de Mantención; se elimina Consulta.
-- * Administrador, Gerencia Operaciones y Jefe de Mantención: mismo poder total (gmm_is_admin()).
-- * Planificador de Mantención: como administrador, salvo Usuarios/asignaciones (gmm_es_gestor()).
-- * Mantenimiento: equipo de Mantención (gmm_es_mantencion()); Proyecciones CAPEX pasa a solo lectura.
-- * Supervisor (se muestra como "Supervisor área"): sin cambios.

create or replace function public.gmm_is_admin() returns boolean language sql stable security definer set search_path = public
  as $$ select coalesce(gmm_role() in ('admin','gerencia_operaciones','jefe_mantencion'), false) $$;
create or replace function public.gmm_es_gestor() returns boolean language sql stable security definer set search_path = public
  as $$ select coalesce(gmm_role() in ('admin','gerencia_operaciones','jefe_mantencion','planificador'), false) $$;
create or replace function public.gmm_es_mantencion() returns boolean language sql stable security definer set search_path = public
  as $$ select coalesce(gmm_role() in ('admin','gerencia_operaciones','jefe_mantencion','planificador','mantenimiento'), false) $$;

do $$ begin
  if exists (select 1 from public.profiles where rol = 'consulta') then raise exception 'Hay perfiles con rol consulta: reasígnalos antes de aplicar 0016'; end if;
end $$;
alter table public.profiles alter column rol set default 'supervisor';
alter table public.profiles drop constraint profiles_rol_check;
alter table public.profiles add constraint profiles_rol_check check (rol in ('admin','gerencia_operaciones','jefe_mantencion','planificador','mantenimiento','supervisor'));

-- Políticas: mismas reglas, con los nuevos niveles de rol.
drop policy "gestion" on public.areas;
create policy "gestion" on public.areas as PERMISSIVE for ALL to authenticated using (gmm_es_mantencion()) with check (gmm_es_mantencion());
drop policy "gestion" on public.assets;
create policy "gestion" on public.assets as PERMISSIVE for ALL to authenticated using (gmm_es_mantencion()) with check (gmm_es_mantencion());
drop policy "gestion" on public.plans;
create policy "gestion" on public.plans as PERMISSIVE for ALL to authenticated using (gmm_es_mantencion()) with check (gmm_es_mantencion());
drop policy "gestion" on public.work_orders;
create policy "gestion" on public.work_orders as PERMISSIVE for ALL to authenticated using (gmm_es_mantencion()) with check (gmm_es_mantencion());
drop policy "gestion" on public.cost_docs;
create policy "gestion" on public.cost_docs as PERMISSIVE for ALL to authenticated using (gmm_es_mantencion()) with check (gmm_es_mantencion());
drop policy "admin perfiles" on public.profiles;
create policy "admin perfiles" on public.profiles as PERMISSIVE for ALL to authenticated using (gmm_is_admin()) with check (gmm_is_admin());
drop policy "admin asignaciones" on public.assignments;
create policy "admin asignaciones" on public.assignments as PERMISSIVE for ALL to authenticated using (gmm_is_admin()) with check (gmm_is_admin());
drop policy "reportar" on public.failures;
create policy "reportar" on public.failures as PERMISSIVE for INSERT to authenticated with check (((gmm_es_mantencion() OR gmm_role() = 'supervisor'::text) AND (reportado_por = auth.uid())));
drop policy "gestionar fallas" on public.failures;
create policy "gestionar fallas" on public.failures as PERMISSIVE for UPDATE to authenticated using (gmm_es_mantencion()) with check (true);
drop policy "feedback" on public.feedback;
create policy "feedback" on public.feedback as PERMISSIVE for INSERT to authenticated with check (((autor = auth.uid()) AND (gmm_es_mantencion() OR gmm_role() = 'supervisor'::text)));
drop policy "validar fallas" on public.failures;
create policy "validar fallas" on public.failures as PERMISSIVE for UPDATE to authenticated using (((gmm_role() = 'supervisor'::text) AND (estado = 'resuelto'::text) AND es_responsable_de(asset_id))) with check ((estado = ANY (ARRAY['cerrado'::text, 'en_revision'::text])));
drop policy "admin elimina fallas" on public.failures;
create policy "admin elimina fallas" on public.failures as PERMISSIVE for DELETE to authenticated using (gmm_es_gestor());
drop policy "admin borra fotos" on storage.objects;
create policy "admin borra fotos" on storage.objects as PERMISSIVE for DELETE to authenticated using (((bucket_id = 'failure-photos'::text) AND gmm_es_gestor()));
drop policy "crear items" on public.inventory_items;
create policy "crear items" on public.inventory_items as PERMISSIVE for INSERT to authenticated with check (gmm_es_mantencion());
drop policy "editar items" on public.inventory_items;
create policy "editar items" on public.inventory_items as PERMISSIVE for UPDATE to authenticated using (gmm_es_mantencion()) with check (gmm_es_mantencion());
drop policy "admin elimina items" on public.inventory_items;
create policy "admin elimina items" on public.inventory_items as PERMISSIVE for DELETE to authenticated using (gmm_es_gestor());
drop policy "quitar movimientos" on public.inventory_movements;
create policy "quitar movimientos" on public.inventory_movements as PERMISSIVE for DELETE to authenticated using ((gmm_es_mantencion() AND (tipo = ANY (ARRAY['consumo'::text, 'uso'::text]))));
drop policy "registrar movimientos" on public.inventory_movements;
create policy "registrar movimientos" on public.inventory_movements as PERMISSIVE for INSERT to authenticated with check ((gmm_es_mantencion() AND (autor = auth.uid()) AND ((failure_id IS NULL) OR gmm_es_gestor() OR (EXISTS ( SELECT 1
   FROM failures f
  WHERE ((f.id = inventory_movements.failure_id) AND (f.estado <> ALL (ARRAY['resuelto'::text, 'cerrado'::text]))))))));
drop policy "inventario subir fotos" on storage.objects;
create policy "inventario subir fotos" on storage.objects as PERMISSIVE for INSERT to authenticated with check (((bucket_id = 'inventory-photos'::text) AND gmm_es_mantencion()));
drop policy "inventario borrar fotos" on storage.objects;
create policy "inventario borrar fotos" on storage.objects as PERMISSIVE for DELETE to authenticated using (((bucket_id = 'inventory-photos'::text) AND gmm_es_mantencion()));
drop policy "crear" on public.capex_projects;
create policy "crear" on public.capex_projects as PERMISSIVE for INSERT to authenticated with check (gmm_es_gestor());
drop policy "editar" on public.capex_projects;
create policy "editar" on public.capex_projects as PERMISSIVE for UPDATE to authenticated using (gmm_es_gestor()) with check (gmm_es_gestor());
drop policy "eliminar" on public.capex_projects;
create policy "eliminar" on public.capex_projects as PERMISSIVE for DELETE to authenticated using (gmm_es_gestor());
drop policy "crear" on public.capex_tasks;
create policy "crear" on public.capex_tasks as PERMISSIVE for INSERT to authenticated with check (gmm_es_gestor());
drop policy "editar" on public.capex_tasks;
create policy "editar" on public.capex_tasks as PERMISSIVE for UPDATE to authenticated using (gmm_es_gestor()) with check (gmm_es_gestor());
drop policy "eliminar" on public.capex_tasks;
create policy "eliminar" on public.capex_tasks as PERMISSIVE for DELETE to authenticated using (gmm_es_gestor());
drop policy "crear" on public.capex_resources;
create policy "crear" on public.capex_resources as PERMISSIVE for INSERT to authenticated with check (gmm_es_gestor());
drop policy "editar" on public.capex_resources;
create policy "editar" on public.capex_resources as PERMISSIVE for UPDATE to authenticated using (gmm_es_gestor()) with check (gmm_es_gestor());
drop policy "eliminar" on public.capex_resources;
create policy "eliminar" on public.capex_resources as PERMISSIVE for DELETE to authenticated using (gmm_es_gestor());
drop policy "crear" on public.capex_docs;
create policy "crear" on public.capex_docs as PERMISSIVE for INSERT to authenticated with check (gmm_es_gestor());
drop policy "editar" on public.capex_docs;
create policy "editar" on public.capex_docs as PERMISSIVE for UPDATE to authenticated using (gmm_es_gestor()) with check (gmm_es_gestor());
drop policy "eliminar" on public.capex_docs;
create policy "eliminar" on public.capex_docs as PERMISSIVE for DELETE to authenticated using (gmm_es_gestor());
drop policy "crear" on public.capex_photos;
create policy "crear" on public.capex_photos as PERMISSIVE for INSERT to authenticated with check (gmm_es_gestor());
drop policy "editar" on public.capex_photos;
create policy "editar" on public.capex_photos as PERMISSIVE for UPDATE to authenticated using (gmm_es_gestor()) with check (gmm_es_gestor());
drop policy "eliminar" on public.capex_photos;
create policy "eliminar" on public.capex_photos as PERMISSIVE for DELETE to authenticated using (gmm_es_gestor());
drop policy "crear" on public.capex_notes;
create policy "crear" on public.capex_notes as PERMISSIVE for INSERT to authenticated with check (gmm_es_gestor());
drop policy "editar" on public.capex_notes;
create policy "editar" on public.capex_notes as PERMISSIVE for UPDATE to authenticated using (gmm_es_gestor()) with check (gmm_es_gestor());
drop policy "eliminar" on public.capex_notes;
create policy "eliminar" on public.capex_notes as PERMISSIVE for DELETE to authenticated using (gmm_es_gestor());
drop policy "capex subir fotos" on storage.objects;
create policy "capex subir fotos" on storage.objects as PERMISSIVE for INSERT to authenticated with check (((bucket_id = 'capex-photos'::text) AND gmm_es_gestor()));
drop policy "capex borrar fotos" on storage.objects;
create policy "capex borrar fotos" on storage.objects as PERMISSIVE for DELETE to authenticated using (((bucket_id = 'capex-photos'::text) AND gmm_es_gestor()));
drop policy "capex subir documentos" on storage.objects;
create policy "capex subir documentos" on storage.objects as PERMISSIVE for INSERT to authenticated with check (((bucket_id = 'capex-docs'::text) AND gmm_es_gestor()));
drop policy "capex borrar documentos" on storage.objects;
create policy "capex borrar documentos" on storage.objects as PERMISSIVE for DELETE to authenticated using (((bucket_id = 'capex-docs'::text) AND gmm_es_gestor()));

-- Funciones de inventario y CAPEX con los nuevos niveles de rol.
CREATE OR REPLACE FUNCTION public.inventario_devolver(p_mov text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare m inventory_movements; v_estado text; v_num int;
begin
  if not gmm_es_mantencion() then raise exception 'Sin permiso para modificar el inventario'; end if;
  select * into m from inventory_movements where id = p_mov for update;
  if m.id is null or m.tipo not in ('consumo','uso') or m.failure_id is null then raise exception 'Movimiento no válido'; end if;
  if exists (select 1 from inventory_movements where anula_id = p_mov) then raise exception 'Ese ítem ya fue quitado de la falla'; end if;
  select estado, numero into v_estado, v_num from failures where id = m.failure_id;
  if v_estado in ('resuelto','cerrado') and not gmm_es_gestor() then raise exception 'La falla está %: solo un administrador o el Planificador puede modificar sus repuestos', v_estado; end if;
  insert into inventory_movements (item_id, tipo, cantidad, failure_id, valor_unitario, nota, autor, anula_id)
  values (m.item_id, 'ajuste', -m.cantidad, m.failure_id, m.valor_unitario, 'Quitado de la falla #' || v_num, auth.uid(), m.id);
end $function$;

CREATE OR REPLACE FUNCTION public.inventario_conteo(p_item text, p_contado numeric, p_nota text DEFAULT ''::text)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare v_stock numeric; v_delta numeric;
begin
  if not gmm_es_mantencion() then raise exception 'Sin permiso para modificar el inventario'; end if;
  if p_contado is null or p_contado < 0 then raise exception 'Cantidad contada no válida'; end if;
  select stock into v_stock from inventory_items where id = p_item for update;
  if not found then raise exception 'Ítem no encontrado'; end if;
  v_delta := p_contado - v_stock;
  if v_delta <> 0 then
    insert into inventory_movements (item_id, tipo, cantidad, nota, autor)
    values (p_item, 'ajuste', v_delta, coalesce(nullif(trim(p_nota), ''), 'Conteo: ' || p_contado), auth.uid());
  end if;
  return v_delta;
end $function$;

CREATE OR REPLACE FUNCTION public.inventario_crear(p_item jsonb, p_cantidad numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$ declare v inventory_items;
begin
  if not gmm_es_mantencion() then raise exception 'Sin permiso para crear ítems'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.inventario_importar(p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$ declare
  r jsonb; v_id text; v_stock numeric; v_cant numeric; v_new int := 0; v_upd int := 0;
begin
  if not gmm_es_mantencion() then raise exception 'Sin permiso para importar inventario'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.capex_retirar_recurso(p_resource_id text, p_cantidad numeric, p_nota text DEFAULT ''::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare r capex_resources; it inventory_items; p capex_projects; v_mov text; v_cons boolean; v_cant numeric;
begin
  if not gmm_es_gestor() then raise exception 'Sin permiso para modificar el inventario'; end if;
  select * into r from capex_resources where id = p_resource_id for update;
  if r.id is null then raise exception 'Recurso no encontrado'; end if;
  if r.origen <> 'bodega' or r.item_id is null then raise exception 'Solo los recursos de bodega se retiran del inventario'; end if;
  if r.estado <> 'planificado' then raise exception 'Este recurso ya fue retirado o usado: devuélvelo primero para registrarlo de nuevo'; end if;
  select * into p from capex_projects where id = r.project_id;
  select * into it from inventory_items where id = r.item_id for update;
  if it.id is null then raise exception 'El ítem de bodega ya no existe'; end if;
  v_cons := it.tipo in ('Suministro/Repuesto','Insumo/Consumible');
  v_cant := coalesce(p_cantidad, r.cantidad_planificada);
  if v_cons and (v_cant is null or v_cant <= 0) then raise exception 'Indica una cantidad mayor que cero'; end if;
  insert into inventory_movements (item_id, tipo, cantidad, failure_id, capex_project_id, valor_unitario, nota, autor)
  values (it.id, case when v_cons then 'consumo' else 'uso' end, case when v_cons then -v_cant else 0 end, null, r.project_id,
    case when v_cons then it.valor_unitario else null end,
    coalesce(nullif(trim(p_nota), ''), 'CAPEX ' || p.anio || ' · ' || p.titulo), auth.uid())
  returning id into v_mov;
  update capex_resources set estado = case when v_cons then 'retirado' else 'usado' end,
    cantidad_consumida = case when v_cons then v_cant else 0 end, movement_id = v_mov,
    costo_unitario_real = case when v_cons then coalesce(costo_unitario_real, it.valor_unitario) else costo_unitario_real end
  where id = r.id;
  return v_mov;
end $function$;

CREATE OR REPLACE FUNCTION public.capex_devolver_recurso(p_resource_id text, p_nota text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare r capex_resources; m inventory_movements; p capex_projects;
begin
  if not gmm_es_gestor() then raise exception 'Sin permiso para modificar el inventario'; end if;
  select * into r from capex_resources where id = p_resource_id for update;
  if r.id is null then raise exception 'Recurso no encontrado'; end if;
  if r.estado = 'planificado' or r.movement_id is null then raise exception 'Este recurso no está retirado de bodega'; end if;
  select * into m from inventory_movements where id = r.movement_id for update;
  if m.id is null then raise exception 'No se encontró el movimiento original en el kardex'; end if;
  select * into p from capex_projects where id = r.project_id;
  if not exists (select 1 from inventory_movements where anula_id = m.id) then
    insert into inventory_movements (item_id, tipo, cantidad, failure_id, capex_project_id, valor_unitario, nota, autor, anula_id)
    values (m.item_id, 'ajuste', -m.cantidad, null, r.project_id, m.valor_unitario,
      coalesce(nullif(trim(p_nota), ''), 'Devuelto desde CAPEX ' || coalesce(p.anio::text, '') || ' · ' || coalesce(p.titulo, '')), auth.uid(), m.id);
  end if;
  update capex_resources set estado = 'planificado', cantidad_consumida = 0, movement_id = null where id = r.id;
end $function$;

CREATE OR REPLACE FUNCTION public.capex_ejecutar_reemplazo(p_project_id text, p_old_status text, p_new_asset_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare p capex_projects;
begin
  if not gmm_es_gestor() then raise exception 'Sin permiso para ejecutar el reemplazo'; end if;
  if p_old_status not in ('desincorporado','fuera_servicio') then raise exception 'El equipo antiguo debe quedar desincorporado o fuera de servicio'; end if;
  select * into p from capex_projects where id = p_project_id for update;
  if p.id is null then raise exception 'Proyecto no encontrado'; end if;
  if p.asset_id is null then raise exception 'El proyecto no tiene un activo antiguo asociado'; end if;
  if p_new_asset_id is null or p_new_asset_id = p.asset_id then raise exception 'Elige un activo nuevo distinto del antiguo'; end if;
  if not exists (select 1 from assets where id = p_new_asset_id) then raise exception 'El activo nuevo no existe'; end if;
  update assets set estado = p_old_status, replaced_by_asset_id = p_new_asset_id where id = p.asset_id;
  update assets set replaces_asset_id = p.asset_id, qr_pendiente = true where id = p_new_asset_id;
  update capex_projects set replacement_asset_id = p_new_asset_id where id = p.id;
end $function$;
