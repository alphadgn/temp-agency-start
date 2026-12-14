-- Additive. Same bell-lead job as drizzle/migrations/0074_offering_age_and_bell_schedule.sql.
-- Unschedule-then-schedule leaves one job. The age column is created if missing.

ALTER TABLE public.think_tank_offerings
  ADD COLUMN IF NOT EXISTS age_stamp text;

DO $$
BEGIN
  PERFORM cron.unschedule('temp-agency-chief-of-staff-relay');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

SELECT cron.schedule(
  'temp-agency-chief-of-staff-relay',
  '20,50 6,7,13,14 * * *',
  $$
  SELECT net.http_post(
    url := 'https://temp-agency-start.lovable.app/api/public/cron/chief-of-staff-relay',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM public.service_config WHERE key = 'cron_token')
    ),
    body := '{}'::jsonb
  );
  $$
);
