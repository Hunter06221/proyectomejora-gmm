-- Compras: SOLPED → aprobación (Jefe de Mantenimiento) → orden de compra → aprobación (Nicolás Schilling) → factura y recepción conforme.

-- Quién aprueba cada paso es una marca del perfil (la gestionan solo los administradores).
alter table public.profiles add column if not exists aprueba_solped boolean not null default false;
alter table public.profiles add column if not exists aprueba_oc boolean not null default false;
update public.profiles set aprueba_solped = true where lower(email) = 'r.vargas@glasstech.cl';   -- Roberth Vargas, Jefe de Mantenimiento
update public.profiles set aprueba_oc = true where lower(email) = 'n.schilling@glasstech.cl';    -- Nicolás Schilling

create sequence if not exists public.solped_numero_seq;
create table if not exists public.solpeds (
  id text primary key,
  numero int not null unique default nextval('public.solped_numero_seq'),
  tipo text not null check (tipo in ('repuestos','servicios','insumos')),
  origen text not null check (origen in ('falla','preventivo','stock')),
  failure_id text references public.failures(id) on delete set null,
  plan_id text references public.plans(id) on delete set null,
  asset_id text references public.assets(id) on delete set null,
  titulo text not null, descripcion text not null default '',
  items jsonb not null default '[]', cotizaciones jsonb not null default '[]', cotizacion_elegida text,
  solicitante uuid not null references public.profiles(id) on update cascade,
  creado timestamptz not null default now(),
  estado text not null default 'pendiente_aprobacion' check (estado in ('pendiente_aprobacion','rechazada','espera_oc','oc_por_aprobar','oc_aprobada','cerrada','anulada')),
  aprobado_por uuid references public.profiles(id) on update cascade, fecha_aprobacion timestamptz, nota_rechazo text not null default '',
  oc_numero text not null default '', oc_fecha date, oc_monto numeric, oc_archivo text, oc_registrada_por uuid references public.profiles(id) on update cascade,
  oc_aprobado_por uuid references public.profiles(id) on update cascade, oc_fecha_aprobacion timestamptz,
  factura_numero text not null default '', factura_fecha date, factura_monto numeric, factura_archivo text,
  recepcion_por uuid references public.profiles(id) on update cascade, recepcion_fecha timestamptz, recepcion_nota text not null default '',
  historial jsonb not null default '[]',
  -- Toda SOLPED que avanza de la aprobación lleva al menos una cotización.
  check (estado = 'anulada' or jsonb_array_length(cotizaciones) >= 1)
);
create index if not exists solpeds_estado_idx on public.solpeds(estado, creado desc);
alter table public.solpeds enable row level security;
revoke all on public.solpeds from anon;
drop policy if exists "ver compras" on public.solpeds;
create policy "ver compras" on public.solpeds for select to authenticated using (public.gmm_role() in ('admin','mantenimiento','consulta'));
drop policy if exists "crear solped" on public.solpeds;
create policy "crear solped" on public.solpeds for insert to authenticated
  with check (public.gmm_role() in ('admin','mantenimiento') and solicitante = auth.uid() and estado = 'pendiente_aprobacion');
drop policy if exists "gestionar solped" on public.solpeds;
create policy "gestionar solped" on public.solpeds for update to authenticated
  using (public.gmm_role() in ('admin','mantenimiento')) with check (public.gmm_role() in ('admin','mantenimiento'));
drop policy if exists "admin borra solped" on public.solpeds;
create policy "admin borra solped" on public.solpeds for delete to authenticated using (public.gmm_role() = 'admin');

-- Candado en la base: las etapas van en orden y solo quien tiene la marca de aprobador puede aprobar o rechazar.
create or replace function public.solped_guard() returns trigger language plpgsql security definer set search_path = public as $$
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
drop trigger if exists solped_guard on public.solpeds;
create trigger solped_guard before update on public.solpeds for each row execute function public.solped_guard();

-- Documentos (cotizaciones, OC, facturas): almacenamiento privado, solo Mantención, administradores y consulta.
insert into storage.buckets (id, name, public) values ('compras-docs', 'compras-docs', false) on conflict do nothing;
drop policy if exists "subir docs compras" on storage.objects;
create policy "subir docs compras" on storage.objects for insert to authenticated with check (bucket_id = 'compras-docs' and public.gmm_role() in ('admin','mantenimiento'));
drop policy if exists "ver docs compras" on storage.objects;
create policy "ver docs compras" on storage.objects for select to authenticated using (bucket_id = 'compras-docs' and public.gmm_role() in ('admin','mantenimiento','consulta'));
