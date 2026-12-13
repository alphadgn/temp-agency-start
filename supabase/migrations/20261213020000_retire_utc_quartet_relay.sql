-- Retire the four UTC Chief of Staff relay slots. The listener now wakes only
-- in the five minutes before each bell scan, from the existing desk cron and
-- from this route when that wake is open. The one-minute reconcile job stays.
DO $$
BEGIN
  PERFORM cron.unschedule('temp-agency-chief-of-staff-relay');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
