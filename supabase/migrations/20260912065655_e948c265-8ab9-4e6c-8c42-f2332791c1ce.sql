ALTER TABLE public.automation_settings ADD COLUMN IF NOT EXISTS venue text NOT NULL DEFAULT 'both';
DO $$ BEGIN
  ALTER TABLE public.automation_settings ADD CONSTRAINT automation_settings_venue_check CHECK (venue IN ('polymarket','kraken','both'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;