-- Fase 1: 6 roles (sin 'consulta'), helpers SQL, RLS actualizada (incluyendo Compras/SOLPED) y actualización de roles iniciales.
-- Idempotente: segura de ejecutar más de una vez.

-- 1) Helpers de rol (SECURITY DEFINER con search_path fijo y EXECUTE solo para authenticated)
create or replace function public.gmm_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.gmm_role() in ('admin', 'gerencia_operaciones', 'jefe_mantencion'), false)
$$;

create or replace function public.gmm_es_gestor() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.gmm_role() in ('admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador'), false)
$$;

create or replace function public.gmm_es_mantencion() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.gmm_role() in ('admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador', 'mantenimiento'), false)
$$;

revoke all on function public.gmm_is_admin() from public, anon;
revoke all on function public.gmm_es_gestor() from public, anon;
revoke all on function public.gmm_es_mantencion() from public, anon;
grant execute on function public.gmm_is_admin() to authenticated;
grant execute on function public.gmm_es_gestor() to authenticated;
grant execute on function public.gmm_es_mantencion() to authenticated;

-- 2) Validación defensiva y restricción de 6 roles en profiles.rol
do $$
begin
  if exists (select 1 from public.profiles where rol = 'consulta') then
    raise exception 'Existen perfiles con rol consulta; reasígnalos antes de aplicar 0015.';
  end if;
end $$;

alter table public.profiles alter column rol set default 'supervisor';
alter table public.profiles drop constraint if exists profiles_rol_check;
alter table public.profiles add constraint profiles_rol_check
  check (rol in ('admin', 'gerencia_operaciones', 'jefe_mantencion', 'planificador', 'mantenimiento', 'supervisor'));

-- 3) Roles iniciales aprobados por Francisco (preservando aprueba_solped y aprueba_oc)
update public.profiles set rol = 'gerencia_operaciones' where lower(email) = 'n.schilling@glasstech.cl';
update public.profiles set rol = 'jefe_mantencion' where lower(email) = 'r.vargas@glasstech.cl';

-- 4) Políticas RLS actualizadas para tablas existentes

-- areas
drop policy if exists "gestion" on public.areas;
create policy "gestion" on public.areas for all to authenticated
  using (public.gmm_es_mantencion())
  with check (public.gmm_es_mantencion());

-- assets (en Fase 2 la edición pasa a solo gestores)
drop policy if exists "gestion" on public.assets;
create policy "gestion" on public.assets for all to authenticated
  using (public.gmm_es_mantencion())
  with check (public.gmm_es_mantencion());

-- plans (SELECT authenticated para supervisor visual; escritura gmm_es_mantencion)
drop policy if exists "gestion" on public.plans;
create policy "gestion" on public.plans for all to authenticated
  using (public.gmm_es_mantencion())
  with check (public.gmm_es_mantencion());

-- work_orders (SELECT authenticated para supervisor visual; escritura gmm_es_mantencion)
drop policy if exists "gestion" on public.work_orders;
create policy "gestion" on public.work_orders for all to authenticated
  using (public.gmm_es_mantencion())
  with check (public.gmm_es_mantencion());

-- profiles (gestión solo administradores)
drop policy if exists "admin perfiles" on public.profiles;
create policy "admin perfiles" on public.profiles for all to authenticated
  using (public.gmm_is_admin())
  with check (public.gmm_is_admin());

-- assignments (gestión solo administradores)
drop policy if exists "admin asignaciones" on public.assignments;
create policy "admin asignaciones" on public.assignments for all to authenticated
  using (public.gmm_is_admin())
  with check (public.gmm_is_admin());

-- failures
drop policy if exists "reportar" on public.failures;
create policy "reportar" on public.failures for insert to authenticated
  with check ((public.gmm_es_mantencion() or public.gmm_role() = 'supervisor') and reportado_por = auth.uid());

drop policy if exists "gestionar fallas" on public.failures;
create policy "gestionar fallas" on public.failures for update to authenticated
  using (public.gmm_es_mantencion())
  with check (public.gmm_es_mantencion());

drop policy if exists "validar fallas" on public.failures;
create policy "validar fallas" on public.failures for update to authenticated
  using (public.gmm_role() = 'supervisor' and estado = 'resuelto' and public.es_responsable_de(asset_id))
  with check (estado in ('cerrado', 'en_revision'));

drop policy if exists "admin elimina fallas" on public.failures;
create policy "admin elimina fallas" on public.failures for delete to authenticated
  using (public.gmm_es_mantencion());

-- feedback
drop policy if exists "feedback" on public.feedback;
create policy "feedback" on public.feedback for insert to authenticated
  with check (autor = auth.uid() and (public.gmm_es_mantencion() or public.gmm_role() = 'supervisor'));

-- cost_docs (OPEX: lectura authenticated para supervisor visual; escritura total gmm_es_mantencion)
drop policy if exists "leer" on public.cost_docs;
create policy "leer" on public.cost_docs for select to authenticated
  using (true);

drop policy if exists "gestion" on public.cost_docs;
create policy "gestion" on public.cost_docs for all to authenticated
  using (public.gmm_es_mantencion())
  with check (public.gmm_es_mantencion());

-- solpeds (sin acceso para supervisor; anulación ajena solo gmm_is_admin via solped_guard; borrado solo gmm_is_admin)
drop policy if exists "ver compras" on public.solpeds;
create policy "ver compras" on public.solpeds for select to authenticated
  using (public.gmm_es_mantencion());

drop policy if exists "crear solped" on public.solpeds;
create policy "crear solped" on public.solpeds for insert to authenticated
  with check (public.gmm_es_mantencion() and solicitante = auth.uid() and estado = 'pendiente_aprobacion');

drop policy if exists "gestionar solped" on public.solpeds;
create policy "gestionar solped" on public.solpeds for update to authenticated
  using (public.gmm_es_mantencion())
  with check (public.gmm_es_mantencion());

drop policy if exists "admin borra solped" on public.solpeds;
create policy "admin borra solped" on public.solpeds for delete to authenticated
  using (public.gmm_is_admin());

-- solped_guard: conserva validaciones de aprueba_solped / aprueba_oc y exige gmm_is_admin() o solicitante para anular
create or replace function public.solped_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare ap_solped boolean; ap_oc boolean;
begin
  if auth.uid() is null then return new; end if;  -- mantención directa de la base (service role / SQL)
  select coalesce(aprueba_solped, false), coalesce(aprueba_oc, false) into ap_solped, ap_oc from profiles where id = auth.uid();
  if new.estado is distinct from old.estado then
    if not ((old.estado = 'pendiente_aprobacion' and new.estado in ('espera_oc','rechazada','anulada'))
         or (old.estado = 'espera_oc' and new.estado in ('oc_por_aprobar','anulada'))
         or (old.estado = 'oc_por_aprobar' and new.estado in ('oc_aprobada','espera_oc','anulada'))
         or (old.estado = 'oc_aprobada' and new.estado in ('cerrada','anulada'))) then
      raise exception 'Transición no permitida: % → %', old.estado, new.estado;
    end if;
    if new.estado = 'anulada' and not (public.gmm_is_admin() or old.solicitante = auth.uid()) then
      raise exception 'Solo administradores o el solicitante original pueden anular una SOLPED';
    end if;
    if old.estado = 'pendiente_aprobacion' and new.estado in ('espera_oc','rechazada') and not ap_solped then
      raise exception 'Solo quien aprueba SOLPED puede aprobarla o rechazarla';
    end if;
    if old.estado = 'oc_por_aprobar' and new.estado in ('oc_aprobada','espera_oc') and not ap_oc then
      raise exception 'Solo quien aprueba órdenes de compra puede aprobarla o devolverla';
    end if;
    if new.estado = 'espera_oc' and old.estado = 'pendiente_aprobacion' then new.aprobado_por := auth.uid(); end if;
    if new.estado = 'oc_aprobada' then new.oc_aprobado_por := auth.uid(); end if;
  else
    -- Sin cambio de etapa no se puede tocar quién aprobó.
    new.aprobado_por := old.aprobado_por; new.fecha_aprobacion := old.fecha_aprobacion;
    new.oc_aprobado_por := old.oc_aprobado_por; new.oc_fecha_aprobacion := old.oc_fecha_aprobacion;
  end if;
  return new;
end $$;

-- 5) Storage: buckets failure-photos y compras-docs
drop policy if exists "admin borra fotos" on storage.objects;
create policy "admin borra fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'failure-photos' and public.gmm_es_mantencion());

drop policy if exists "subir docs compras" on storage.objects;
create policy "subir docs compras" on storage.objects for insert to authenticated
  with check (bucket_id = 'compras-docs' and public.gmm_es_mantencion());

drop policy if exists "ver docs compras" on storage.objects;
create policy "ver docs compras" on storage.objects for select to authenticated
  using (bucket_id = 'compras-docs' and public.gmm_es_mantencion());

revoke all on function public.solped_guard() from public, anon;
