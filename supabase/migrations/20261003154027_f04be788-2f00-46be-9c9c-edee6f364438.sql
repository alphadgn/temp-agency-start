CREATE TYPE public.app_role AS ENUM ('admin', 'moderator', 'user');
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "user_roles_read_own" ON public.user_roles FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE TRIGGER user_roles_updated_at BEFORE UPDATE ON public.user_roles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated;
CREATE TABLE public.artwork_settings (
  key text PRIMARY KEY DEFAULT 'page' CHECK (key = 'page'),
  enabled boolean NOT NULL DEFAULT true,
  visibility integer NOT NULL DEFAULT 10 CHECK (visibility BETWEEN 0 AND 30),
  size integer NOT NULL DEFAULT 100 CHECK (size BETWEEN 60 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.artwork_settings TO anon, authenticated;
GRANT UPDATE ON public.artwork_settings TO authenticated;
GRANT ALL ON public.artwork_settings TO service_role;
ALTER TABLE public.artwork_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "artwork_settings_public_read" ON public.artwork_settings FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "artwork_settings_admin_update" ON public.artwork_settings FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER artwork_settings_updated_at BEFORE UPDATE ON public.artwork_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
INSERT INTO public.artwork_settings (key, enabled, visibility, size) VALUES ('page', true, 10, 100);
INSERT INTO public.user_roles (user_id, role)
SELECT user_id, 'admin'::public.app_role FROM public.wallet_links
WHERE lower(address) = '0xd796bd30280ac676a1a2f01b3c0279f786ed33c0'
ON CONFLICT (user_id, role) DO NOTHING;