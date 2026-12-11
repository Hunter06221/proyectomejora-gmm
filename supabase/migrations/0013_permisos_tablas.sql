-- Permisos de tabla para el rol "authenticated" (usuarios con sesión).
-- Algunos proyectos nuevos de Supabase no los dan por defecto y la App responde "permission denied" al ingresar.
-- Lo que cada persona puede hacer lo siguen decidiendo las políticas RLS de cada migración; esto solo abre la puerta a la tabla.
-- Idempotente: se puede aplicar en un proyecto que ya los tiene.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles, public.areas, public.assets, public.assignments, public.failures,
  public.feedback, public.plans, public.work_orders, public.cost_docs to authenticated;
-- Bandeja de avisos: leer los propios y marcarlos como leídos (solo la columna read_at, ver 0011).
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
-- Inventario: sin UPDATE de tabla completa, para que el stock no se edite a mano (los campos editables se otorgan por columna en 0012 y 0014).
grant select, insert, delete on public.inventory_items, public.inventory_movements to authenticated;
-- Las tablas de notificaciones push (push_config, push_subscriptions, push_log) las usa solo la función send-push con la service role.
