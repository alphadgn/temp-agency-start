CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  severity text NOT NULL CHECK (severity IN ('paper','live_low','live_severe','critical')),
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link text,
  dedupe_key text NOT NULL,
  read_at timestamptz,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX notifications_user_unread ON public.notifications (user_id, created_at DESC) WHERE read_at IS NULL;
GRANT ALL ON public.notifications TO service_role;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY notifications_server_only ON public.notifications AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
COMMENT ON TABLE public.notifications IS 'In-app notification feed. Server-only: written by trading paths, read and marked read through owner-checked server functions.';

CREATE TABLE public.notification_prefs (
  user_id uuid PRIMARY KEY,
  proposals_email boolean NOT NULL DEFAULT true,
  proposals_push boolean NOT NULL DEFAULT true,
  show_floating_button boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.notification_prefs TO service_role;
ALTER TABLE public.notification_prefs ENABLE ROW LEVEL SECURITY;
CREATE POLICY notification_prefs_server_only ON public.notification_prefs AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
COMMENT ON TABLE public.notification_prefs IS 'Per-holder notification channels. Server-only: read and written through owner-checked server functions.';