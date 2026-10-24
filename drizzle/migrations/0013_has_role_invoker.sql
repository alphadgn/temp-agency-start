-- Callers only ever ask about their own roles (RLS lets them read their own user_roles rows),
-- so the check no longer needs to bypass RLS. The service role still sees every row.
ALTER FUNCTION public.has_role(uuid, public.app_role) SECURITY INVOKER;