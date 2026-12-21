CREATE FUNCTION public.employee_card_doorbell() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE owner_id uuid;
BEGIN
IF TG_OP = 'INSERT' THEN
 FOR owner_id IN SELECT DISTINCT user_id FROM new_rows WHERE user_id IS NOT NULL LOOP
  PERFORM realtime.send('{}'::jsonb, 'changed', 'employee-cards:' || owner_id::text, true);
 END LOOP;
ELSIF TG_OP = 'DELETE' THEN
 FOR owner_id IN SELECT DISTINCT user_id FROM old_rows WHERE user_id IS NOT NULL LOOP
  PERFORM realtime.send('{}'::jsonb, 'changed', 'employee-cards:' || owner_id::text, true);
 END LOOP;
ELSE
 FOR owner_id IN SELECT DISTINCT user_id FROM (SELECT n.user_id FROM new_rows n JOIN old_rows o USING (id) WHERE to_jsonb(n) IS DISTINCT FROM to_jsonb(o) UNION SELECT o.user_id FROM old_rows o JOIN new_rows n USING (id) WHERE to_jsonb(n) IS DISTINCT FROM to_jsonb(o)) changed WHERE user_id IS NOT NULL LOOP
  PERFORM realtime.send('{}'::jsonb, 'changed', 'employee-cards:' || owner_id::text, true);
 END LOOP;
END IF;
RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.employee_card_doorbell() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.employee_card_doorbell() TO service_role;
CREATE POLICY employee_cards_private_updates ON realtime.messages FOR SELECT TO authenticated USING (realtime.topic() = 'employee-cards:' || (SELECT auth.uid())::text);
DO $$ DECLARE tbl text; BEGIN
FOREACH tbl IN ARRAY ARRAY['positions','employment_events','assignments','strategies','proposals','nft_agent_bindings','agent_holder_sessions'] LOOP
EXECUTE format('CREATE TRIGGER employee_cards_insert AFTER INSERT ON public.%I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.employee_card_doorbell()', tbl);
EXECUTE format('CREATE TRIGGER employee_cards_update AFTER UPDATE ON public.%I REFERENCING NEW TABLE AS new_rows OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.employee_card_doorbell()', tbl);
EXECUTE format('CREATE TRIGGER employee_cards_delete AFTER DELETE ON public.%I REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.employee_card_doorbell()', tbl);
END LOOP;
END $$;