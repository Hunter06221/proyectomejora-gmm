-- Bandeja de avisos dentro de la App: cada aviso queda guardado por destinatario, aunque el push no llegue.
-- Solo la función send-push (service role) inserta; cada persona lee y marca como leídos sus propios avisos.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade on update cascade,
  title text not null, body text not null default '', url text not null default '/', tag text not null default '',
  created timestamptz not null default now(), read_at timestamptz);
create index if not exists notifications_profile_idx on public.notifications(profile_id, created desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon;
revoke insert, update, delete on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;
drop policy if exists "ver propios avisos" on public.notifications;
create policy "ver propios avisos" on public.notifications for select to authenticated using (profile_id = auth.uid());
drop policy if exists "marcar propios avisos" on public.notifications;
create policy "marcar propios avisos" on public.notifications for update to authenticated using (profile_id = auth.uid()) with check (profile_id = auth.uid());
