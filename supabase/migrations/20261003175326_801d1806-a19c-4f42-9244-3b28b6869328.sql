DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles','wallet_links','assignments','automation_settings','employment_events','proposals','strategies','user_roles','venue_nonces','trading_credentials','kraken_credentials','service_config','kraken_book_cache','market_snapshots','artwork_settings']
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated, PUBLIC', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

GRANT SELECT ON public.artwork_settings TO anon;
GRANT SELECT, UPDATE ON public.artwork_settings TO authenticated;
GRANT SELECT ON public.user_roles TO authenticated;
GRANT SELECT, INSERT ON public.employment_events TO authenticated;
GRANT SELECT, INSERT ON public.market_snapshots TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.proposals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.strategies, public.assignments, public.automation_settings, public.wallet_links TO authenticated;

-- profiles: read own row; only the email-notice preference is client-editable.
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (automatic_notices) ON public.profiles TO authenticated;
DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated
  USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.validate_profile_emails()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.approval_email <> '' AND NEW.approval_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'approval_email is not a valid address';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS profiles_validate_emails ON public.profiles;
CREATE TRIGGER profiles_validate_emails BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.validate_profile_emails();

REVOKE EXECUTE ON FUNCTION public.claim_kraken_read(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.next_venue_nonce(text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_kraken_read(text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.next_venue_nonce(text, numeric) TO service_role;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;