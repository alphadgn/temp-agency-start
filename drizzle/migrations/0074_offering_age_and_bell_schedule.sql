-- Additive. Age stamp on archived offerings, and the bell-lead Chief relay job.
-- Does not delete rows. Does not place an order. Does not change a trading gate.

ALTER TABLE public.think_tank_offerings
  ADD COLUMN IF NOT EXISTS age_stamp text;

-- Replaces the previous temp-agency-chief-of-staff-relay job with the bell-lead wakes.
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
