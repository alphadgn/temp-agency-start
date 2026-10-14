-- lovable-cron-fallback-reviewed: 1440 runs/day; open live Kraken/Robinhood orders and Pullback exits are time-based venue reads with no row change to trigger them.
DO $$
BEGIN
  PERFORM cron.unschedule('temp-agency-reconcile-orders');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
SELECT cron.schedule(
  'temp-agency-reconcile-orders',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := 'https://temp-agency-start.lovable.app/api/public/cron/reconcile-orders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM public.service_config WHERE key = 'cron_token')
    ),
    body := '{}'::jsonb
  );
  $$
);
