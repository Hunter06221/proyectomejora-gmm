-- Proyecciones CAPEX (solo agrega; compatible con la versión anterior de la App).
-- Cartera anual de inversiones de capital de Mantención (overhaul, reemplazo, mejora, activo nuevo, infraestructura), separada del OPEX de fallas.
-- Los ids siguen la convención de GMM (text con uuid por defecto); las personas son uuid de profiles.

-- 1) Proyectos CAPEX
create table if not exists public.capex_projects (
  id text primary key default gen_random_uuid()::text,
  anio int not null check (anio between 2000 and 2100),
  titulo text not null check (length(trim(titulo)) > 0),
  tipo text not null default 'overhaul' check (tipo in ('overhaul','reemplazo','mejora','activo_nuevo','infraestructura')),
  estado text not null default 'propuesto' check (estado in ('propuesto','aprobado','en_ejecucion','completado','postergado','cancelado')),
  prioridad text not null default 'media' check (prioridad in ('alta','media','baja')),
  area_id text references public.areas(id) on delete set null,
  asset_id text references public.assets(id) on delete set null,
  replacement_asset_id text references public.assets(id) on delete set null,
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

create or replace function public.capex_actualizado() returns trigger language plpgsql set search_path = public as
$$ begin new.actualizado := now(); return new; end $$;
drop trigger if exists capex_actualizado on public.capex_projects;
create trigger capex_actualizado before update on public.capex_projects for each row execute function public.capex_actualizado();

-- 2) Plan de tareas / hitos
create table if not exists public.capex_tasks (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  titulo text not null,
  responsable_id uuid references public.profiles(id) on update cascade on delete set null,
  fecha_plan date, fecha_real date,
  estado text not null default 'pendiente' check (estado in ('pendiente','en_curso','completada')),
  orden int not null default 0, nota text not null default '',
  creado timestamptz not null default now());
create index if not exists capex_tasks_project_idx on public.capex_tasks(project_id);

-- 3) Recursos: ítems de bodega (inventario) o compras directas del proyecto
create table if not exists public.capex_resources (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  origen text not null default 'bodega' check (origen in ('bodega','compra_directa')),
  item_id text references public.inventory_items(id) on delete set null,
  descripcion text not null default '', categoria text not null default '', unidad text not null default 'un',
  cantidad_planificada numeric not null default 1 check (cantidad_planificada >= 0),
  cantidad_consumida numeric not null default 0 check (cantidad_consumida >= 0),
  estado text not null default 'planificado' check (estado in ('planificado','retirado','usado')),
  costo_unitario_est numeric check (costo_unitario_est is null or costo_unitario_est >= 0),
  costo_unitario_real numeric check (costo_unitario_real is null or costo_unitario_real >= 0),
  proveedor text not null default '',
  movement_id text references public.inventory_movements(id) on delete set null,
  nota text not null default '',
  creado timestamptz not null default now());
create index if not exists capex_resources_project_idx on public.capex_resources(project_id);
create index if not exists capex_resources_item_idx on public.capex_resources(item_id);

-- 4) Documentos CAPEX (cotización, orden de compra, factura, gasto): independientes de cost_docs (OPEX)
create table if not exists public.capex_docs (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  tipo text not null check (tipo in ('cotizacion','orden_compra','factura','gasto')),
  numero text not null default '', proveedor text not null default '', descripcion text not null default '',
  monto numeric not null default 0 check (monto >= 0),
  fecha date not null default current_date,
  archivo text,
  creado_por uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now());
create index if not exists capex_docs_project_idx on public.capex_docs(project_id);

-- 5) Fotos Antes / Durante / Después
create table if not exists public.capex_photos (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  etapa text not null check (etapa in ('antes','durante','despues')),
  url text not null, nota text not null default '',
  autor_id uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now());
create index if not exists capex_photos_project_idx on public.capex_photos(project_id);

-- 6) Bitácora de notas de intervención
create table if not exists public.capex_notes (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references public.capex_projects(id) on delete cascade,
  contenido text not null check (length(trim(contenido)) > 0),
  autor_id uuid references public.profiles(id) on update cascade on delete set null,
  creado timestamptz not null default now());
create index if not exists capex_notes_project_idx on public.capex_notes(project_id);

-- 7) Columnas nuevas en tablas existentes (con valor por defecto: la versión anterior de la App las ignora)
alter table public.inventory_movements add column if not exists capex_project_id text references public.capex_projects(id) on delete set null;
create index if not exists inventory_movements_capex_idx on public.inventory_movements(capex_project_id);
alter table public.assets add column if not exists replaced_by_asset_id text references public.assets(id) on delete set null;
alter table public.assets add column if not exists replaces_asset_id text references public.assets(id) on delete set null;
alter table public.assets add column if not exists qr_pendiente boolean not null default false;

-- Un consumo o uso puede venir de una falla o de un proyecto CAPEX (antes solo de fallas). Solo amplía lo permitido: todo lo existente sigue siendo válido.
alter table public.inventory_movements drop constraint if exists inventory_movements_check;
alter table public.inventory_movements add constraint inventory_movements_check check (
  (tipo = 'consumo' and cantidad < 0 and (failure_id is not null or capex_project_id is not null))
  or (tipo = 'uso' and cantidad = 0 and (failure_id is not null or capex_project_id is not null))
  or (tipo = 'entrada' and cantidad > 0) or tipo in ('importacion','ajuste'));

-- 8) Permisos: todos los usuarios con sesión leen; Administradores y Mantención crean, editan y eliminan por igual.
do $$ declare t text;
begin
  foreach t in array array['capex_projects','capex_tasks','capex_resources','capex_docs','capex_photos','capex_notes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists "leer" on public.%I', t);
    execute format('create policy "leer" on public.%I for select to authenticated using (true)', t);
    execute format('drop policy if exists "crear" on public.%I', t);
    execute format($f$create policy "crear" on public.%I for insert to authenticated with check (gmm_role() in ('admin','mantenimiento'))$f$, t);
    execute format('drop policy if exists "editar" on public.%I', t);
    execute format($f$create policy "editar" on public.%I for update to authenticated using (gmm_role() in ('admin','mantenimiento')) with check (gmm_role() in ('admin','mantenimiento'))$f$, t);
    execute format('drop policy if exists "eliminar" on public.%I', t);
    execute format($f$create policy "eliminar" on public.%I for delete to authenticated using (gmm_role() in ('admin','mantenimiento'))$f$, t);
  end loop;
end $$;
-- Un recurso ya retirado de bodega no cambia de estado a mano: se usa capex_retirar_recurso / capex_devolver_recurso.
revoke update on public.capex_resources from authenticated;
grant update (descripcion, categoria, unidad, cantidad_planificada, costo_unitario_est, costo_unitario_real, proveedor, nota) on public.capex_resources to authenticated;

-- 9) Retirar de bodega (repuestos/insumos: consumo que descuenta stock) o registrar uso (herramientas, instrumentos, EPP, equipos: sin descuento).
create or replace function public.capex_retirar_recurso(p_resource_id text, p_cantidad numeric, p_nota text default '') returns text
language plpgsql security definer set search_path = public as
$$ declare r capex_resources; it inventory_items; p capex_projects; v_mov text; v_cons boolean; v_cant numeric;
begin
  if coalesce(gmm_role(), '') not in ('admin','mantenimiento') then raise exception 'Sin permiso para modificar el inventario'; end if;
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
end $$;
revoke execute on function public.capex_retirar_recurso(text, numeric, text) from public, anon;
grant execute on function public.capex_retirar_recurso(text, numeric, text) to authenticated;

-- 10) Devolver a bodega: movimiento inverso (el stock vuelve y queda la huella en el kardex; nada se borra).
create or replace function public.capex_devolver_recurso(p_resource_id text, p_nota text default '') returns void
language plpgsql security definer set search_path = public as
$$ declare r capex_resources; m inventory_movements; p capex_projects;
begin
  if coalesce(gmm_role(), '') not in ('admin','mantenimiento') then raise exception 'Sin permiso para modificar el inventario'; end if;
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
end $$;
revoke execute on function public.capex_devolver_recurso(text, text) from public, anon;
grant execute on function public.capex_devolver_recurso(text, text) to authenticated;

-- 11) Reemplazo de activo: el antiguo queda desincorporado o fuera de servicio, ambos quedan enlazados y el nuevo queda con Tag/QR pendiente.
create or replace function public.capex_ejecutar_reemplazo(p_project_id text, p_old_status text, p_new_asset_id text) returns void
language plpgsql security definer set search_path = public as
$$ declare p capex_projects;
begin
  if coalesce(gmm_role(), '') not in ('admin','mantenimiento') then raise exception 'Sin permiso para ejecutar el reemplazo'; end if;
  if p_old_status not in ('desincorporado','fuera_servicio') then raise exception 'El equipo antiguo debe quedar desincorporado o fuera de servicio'; end if;
  select * into p from capex_projects where id = p_project_id for update;
  if p.id is null then raise exception 'Proyecto no encontrado'; end if;
  if p.asset_id is null then raise exception 'El proyecto no tiene un activo antiguo asociado'; end if;
  if p_new_asset_id is null or p_new_asset_id = p.asset_id then raise exception 'Elige un activo nuevo distinto del antiguo'; end if;
  if not exists (select 1 from assets where id = p_new_asset_id) then raise exception 'El activo nuevo no existe'; end if;
  update assets set estado = p_old_status, replaced_by_asset_id = p_new_asset_id where id = p.asset_id;
  update assets set replaces_asset_id = p.asset_id, qr_pendiente = true where id = p_new_asset_id;
  update capex_projects set replacement_asset_id = p_new_asset_id where id = p.id;
end $$;
revoke execute on function public.capex_ejecutar_reemplazo(text, text, text) from public, anon;
grant execute on function public.capex_ejecutar_reemplazo(text, text, text) to authenticated;

-- 12) Archivos: fotos (bucket público, como las fotos del inventario) y documentos (bucket privado: se abren con enlace firmado).
insert into storage.buckets (id, name, public) values ('capex-photos', 'capex-photos', true) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('capex-docs', 'capex-docs', false) on conflict (id) do nothing;
drop policy if exists "capex ver fotos" on storage.objects;
create policy "capex ver fotos" on storage.objects for select using (bucket_id = 'capex-photos');
drop policy if exists "capex subir fotos" on storage.objects;
create policy "capex subir fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'capex-photos' and gmm_role() in ('admin','mantenimiento'));
drop policy if exists "capex borrar fotos" on storage.objects;
create policy "capex borrar fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'capex-photos' and gmm_role() in ('admin','mantenimiento'));
drop policy if exists "capex ver documentos" on storage.objects;
create policy "capex ver documentos" on storage.objects for select to authenticated using (bucket_id = 'capex-docs');
drop policy if exists "capex subir documentos" on storage.objects;
create policy "capex subir documentos" on storage.objects for insert to authenticated
  with check (bucket_id = 'capex-docs' and gmm_role() in ('admin','mantenimiento'));
drop policy if exists "capex borrar documentos" on storage.objects;
create policy "capex borrar documentos" on storage.objects for delete to authenticated
  using (bucket_id = 'capex-docs' and gmm_role() in ('admin','mantenimiento'));
