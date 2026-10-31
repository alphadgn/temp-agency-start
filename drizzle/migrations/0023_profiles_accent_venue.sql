-- The venue the holder last selected in the Strategy menu: drives the app-wide accent colour. Null = the original lime accent.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS accent_venue text;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_accent_venue_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_accent_venue_check CHECK (accent_venue IS NULL OR accent_venue IN ('kraken', 'robinhood', 'kalshi', 'user-data'));