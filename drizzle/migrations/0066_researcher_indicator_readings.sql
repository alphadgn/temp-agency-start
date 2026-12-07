-- Researcher packet fields. Additive columns on the existing server-only
-- scan packets. Value, source, timestamp and interpretation live in the
-- JSON. No order path, no holder grant.

ALTER TABLE public.scan_research_packets
  ADD COLUMN IF NOT EXISTS indicator_readings jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.scan_research_packets
  ADD COLUMN IF NOT EXISTS setup_report jsonb NOT NULL DEFAULT '{}'::jsonb;
