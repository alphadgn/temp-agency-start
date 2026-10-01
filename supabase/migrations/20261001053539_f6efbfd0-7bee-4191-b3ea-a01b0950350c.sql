-- lovable-cron-fallback-reviewed: 288 runs/day; the owner set a 5-minute minimum desk interval and desks are time-based market reads with no row change to trigger them.
DROP TABLE IF EXISTS public.account_entries;
DROP TABLE IF EXISTS public.trading_accounts;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS trading_state text NOT NULL DEFAULT 'running',
  ADD COLUMN IF NOT EXISTS trading_state_changed_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS automatic boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS automatic_notices boolean NOT NULL DEFAULT true;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_trading_state_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_trading_state_check CHECK (trading_state IN ('running','paused','stopped'));
ALTER TABLE public.profiles DROP COLUMN IF EXISTS trading_enabled;

ALTER TABLE public.strategies ALTER COLUMN mode SET DEFAULT 'live';
ALTER TABLE public.proposals ALTER COLUMN mode SET DEFAULT 'live';
ALTER TABLE public.assignments ALTER COLUMN mode SET DEFAULT 'live';
ALTER TABLE public.automation_settings ALTER COLUMN mode SET DEFAULT 'live';
ALTER TABLE public.automation_settings ALTER COLUMN interval_minutes SET DEFAULT 15;

SELECT cron.unschedule('temp-agency-desk-runs');
SELECT cron.schedule(
  'temp-agency-desk-runs',
  '*/5 * * * *',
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