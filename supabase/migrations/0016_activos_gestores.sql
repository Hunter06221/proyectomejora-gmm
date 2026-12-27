-- Fase 2: activos editables solo por gestores (admin, gerencia_operaciones, jefe_mantencion, planificador).
-- Mantenimiento conserva un único flujo automático: al resolver una falla, la app deja el activo «operativo».
-- Idempotente.

drop policy if exists "gestion" on public.assets;
drop policy if exists "activos crear" on public.assets;
drop policy if exists "activos editar" on public.assets;
drop policy if exists "activos eliminar" on public.assets;

create policy "activos crear"    on public.assets for insert to authenticated with check (public.gmm_es_gestor());
create policy "activos editar"   on public.assets for update to authenticated using (public.gmm_es_mantencion()) with check (public.gmm_es_mantencion());
create policy "activos eliminar" on public.assets for delete to authenticated using (public.gmm_es_gestor());
-- "leer" (SELECT true) se mantiene intacta: todos los roles siguen viendo activos.

create or replace function public.gmm_assets_permisos() returns trigger
language plpgsql set search_path = public as $$
declare rol text := public.gmm_role();
begin
  if auth.uid() is null or rol is null then return coalesce(new, old); end if; -- SQL editor / service_role / migraciones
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
     or new.es_componente is distinct from old.es_componente then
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
