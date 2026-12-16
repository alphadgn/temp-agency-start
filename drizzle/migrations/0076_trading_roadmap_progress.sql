CREATE TABLE public.roadmap_progress (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_key text NOT NULL CHECK (item_key ~ '^s(0[1-9]|1[0-5])\.[a-z0-9_]{1,40}$'),
  done boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_key)
);
GRANT SELECT ON public.roadmap_progress TO authenticated;
GRANT ALL ON public.roadmap_progress TO service_role;
ALTER TABLE public.roadmap_progress ENABLE ROW LEVEL SECURITY;
CREATE POLICY roadmap_progress_owner_read ON public.roadmap_progress FOR SELECT TO authenticated USING (auth.uid() = user_id);