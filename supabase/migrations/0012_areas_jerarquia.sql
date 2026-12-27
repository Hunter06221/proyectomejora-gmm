-- Áreas anidadas: "Cristales" agrupa Corte, Pulido, Destaje, Impresión y Horno.
alter table public.areas add column if not exists parent_id text references public.areas(id) on delete set null;
insert into public.areas (id, nombre) values ('area-cristales', 'Cristales') on conflict (id) do nothing;
update public.areas set parent_id = 'area-cristales'
  where id in ('area-corte', 'area-pulido', 'area-destaje', 'area-impresion', 'area-horno');
