-- 0017 Activos editables solo por gestores: Administrador, Gerencia Operaciones, Jefe de Mantención y Planificador de Mantención.
-- Mantenimiento deja de crear, editar y eliminar activos (lista y árbol), incluido el cambio manual de estado en la ficha.
-- Flujos automáticos que siguen escribiendo en assets desde Mantenimiento:
--   * al resolver una falla, la app deja el activo «operativo» (solo la columna estado, y solo hacia 'operativo');
--   * «Marcar como etiquetado» de la alerta Tag/QR pendiente (solo la columna qr_pendiente, y solo a false).
-- El reemplazo CAPEX (capex_ejecutar_reemplazo) ya exige gmm_es_gestor() y corre como SECURITY DEFINER.

drop policy if exists "gestion" on public.assets;
drop policy if exists "activos crear" on public.assets;
drop policy if exists "activos editar" on public.assets;
drop policy if exists "activos eliminar" on public.assets;
create policy "activos crear" on public.assets as permissive for insert to authenticated with check (gmm_es_gestor());
create policy "activos editar" on public.assets as permissive for update to authenticated using (gmm_es_mantencion()) with check (gmm_es_mantencion());
create policy "activos eliminar" on public.assets as permissive for delete to authenticated using (gmm_es_gestor());

create or replace function public.gmm_assets_permisos() returns trigger
language plpgsql set search_path = public as $$
declare
  rol text := public.gmm_role();
begin
  -- Sin sesión de usuario (SQL editor, migraciones, service_role): sin restricción.
  if auth.uid() is null or rol is null then
    return coalesce(new, old);
  end if;
  if public.gmm_es_gestor() then
    return coalesce(new, old);
  end if;
  if tg_op in ('INSERT', 'DELETE') then
    raise exception 'Solo Administrador, Gerencia Operaciones, Jefe de Mantención y Planificador de Mantención pueden crear o eliminar activos';
  end if;
  if rol <> 'mantenimiento' then
    raise exception 'Sin permiso para modificar activos';
  end if;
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
     or new.replaced_by_asset_id is distinct from old.replaced_by_asset_id
     or new.replaces_asset_id is distinct from old.replaces_asset_id then
    raise exception 'Mantenimiento no puede modificar los datos de un activo';
  end if;
  if new.estado is distinct from old.estado and new.estado <> 'operativo' then
    raise exception 'Mantenimiento no puede cambiar el estado de un activo (solo queda operativo al resolver una falla)';
  end if;
  if new.qr_pendiente is distinct from old.qr_pendiente and new.qr_pendiente then
    raise exception 'Mantenimiento no puede marcar un activo con Tag/QR pendiente';
  end if;
  return new;
end $$;

drop trigger if exists gmm_assets_permisos on public.assets;
create trigger gmm_assets_permisos before insert or update or delete on public.assets
  for each row execute function public.gmm_assets_permisos();
