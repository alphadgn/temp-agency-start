-- Additive. Minute wakes during the 10-minute bell lead so batches of three
-- cover the 20-pair watchlist before the bell. Does not reschedule the desk
-- cron. Does not place an order. Does not read a credential.

DO $$
BEGIN
  PERFORM cron.unschedule('temp-agency-bell-lead-london');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

DO $$
BEGIN
  PERFORM cron.unschedule('temp-agency-bell-lead-new-york');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

SELECT cron.schedule(
  'temp-agency-bell-lead-london',
  '50-59 6,7 * * *',
  $$
  SELECT net.http_post(
    url := 'https://temp-agency-start.lovable.app/api/public/cron/bell-scans',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM public.service_config WHERE key = 'cron_token')
    ),
    body := '{}'::jsonb
  );
  $$
);

SELECT cron.schedule(
  'temp-agency-bell-lead-new-york',
  '20-29 13,14 * * *',
  $$
  SELECT net.http_post(
    url := 'https://temp-agency-start.lovable.app/api/public/cron/bell-scans',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM public.service_config WHERE key = 'cron_token')
    ),
    body := '{}'::jsonb
  );
  $$
);
