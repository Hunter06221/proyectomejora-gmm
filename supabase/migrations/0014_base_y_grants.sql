-- Fase 0 · permisos de tabla explícitos e idempotentes para usuarios con sesión.
-- No crea, borra ni modifica políticas RLS: lo que cada rol puede hacer lo siguen decidiendo las políticas de 0001–0013.

grant usage on schema public to authenticated;

-- Tablas operativas (las 9 base + Compras/SOLPED de 0013).
grant select, insert, update, delete on
  public.profiles, public.areas, public.assets, public.assignments, public.failures,
  public.feedback, public.plans, public.work_orders, public.cost_docs, public.solpeds
  to authenticated;

-- Bandeja de avisos: solo lectura y marcar leído (columna read_at). Nunca UPDATE de tabla completa.
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Secuencia del número de SOLPED (default nextval de solpeds.numero; hoy la app envía el número explícito).
grant usage, select on sequence public.solped_numero_seq to authenticated;

-- Funciones usadas por la app y por las políticas RLS.
grant execute on function public.claim_profile() to authenticated;
grant execute on function public.gmm_role() to authenticated;
grant execute on function public.es_responsable_de(text) to authenticated;

-- anon no debe leer Compras.
revoke all on public.solpeds from anon;
revoke all on sequence public.solped_numero_seq from anon;
