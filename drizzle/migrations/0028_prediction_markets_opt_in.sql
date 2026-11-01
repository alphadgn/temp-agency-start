-- Holder opt-in to prediction-market betting. Off by default: Kalshi / prediction-market
-- research agents and Playbook entries stay greyed out and never trade (not even paper).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS prediction_markets_on boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS prediction_markets_changed_at timestamptz;

-- Research-agent log: renames and opt-in pauses/resumes are logged too.
ALTER TABLE public.paper_tournament_log DROP CONSTRAINT IF EXISTS paper_tournament_log_kind_check;
ALTER TABLE public.paper_tournament_log ADD CONSTRAINT paper_tournament_log_kind_check
  CHECK (kind = ANY (ARRAY['started','allocated','retired','replaced','challenger','retuned','promoted','returned','note','renamed','paused','resumed']::text[]));