-- lovable-cron-fallback-reviewed: 96 runs/day; holders configure a 30-minute proposing cadence, so the dispatcher must check at least twice per interval; no row change or external webhook marks "time has passed".
CREATE TABLE IF NOT EXISTS public.service_config (
  key text PRIMARY KEY,
  value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.service_config TO service_role;
ALTER TABLE public.service_config ENABLE ROW LEVEL SECURITY;

INSERT INTO public.service_config (key, value)
VALUES ('cron_token', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (key) DO NOTHING;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

SELECT cron.schedule(
  'temp-agency-desk-runs',
  '*/15 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://temp-agency-start.lovable.app/api/public/cron/run-desks',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM public.service_config WHERE key = 'cron_token')
    ),
    body := '{}'::jsonb
  );
  $$
);