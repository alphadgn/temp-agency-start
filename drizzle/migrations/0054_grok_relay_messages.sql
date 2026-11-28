CREATE TABLE public.grok_relay_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  thread text NOT NULL DEFAULT 'main' CHECK (length(thread) BETWEEN 1 AND 80),
  sender text NOT NULL CHECK (sender IN ('muse', 'grok', 'chief_of_staff', 'user')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  kind text NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'positive_report', 'reply', 'failure')),
  request_id uuid UNIQUE,
  reply_to bigint UNIQUE REFERENCES public.grok_relay_messages(id),
  cycle_id uuid REFERENCES public.think_tank_cycles(id),
  approval_note text CHECK (approval_note IS NULL OR length(approval_note) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (sender <> 'muse' OR (request_id IS NOT NULL AND approval_note IS NOT NULL)),
  CHECK (kind <> 'positive_report' OR (sender = 'chief_of_staff' AND cycle_id IS NOT NULL))
);
GRANT SELECT, INSERT ON public.grok_relay_messages TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.grok_relay_messages_id_seq TO service_role;
REVOKE ALL ON public.grok_relay_messages FROM PUBLIC, anon, authenticated;
ALTER TABLE public.grok_relay_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY grok_relay_messages_server_only ON public.grok_relay_messages AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE INDEX grok_relay_messages_thread_id_idx ON public.grok_relay_messages(thread,id);
CREATE INDEX grok_relay_messages_cycle_idx ON public.grok_relay_messages(cycle_id);
CREATE UNIQUE INDEX grok_relay_positive_cycle_idx ON public.grok_relay_messages(cycle_id) WHERE kind = 'positive_report';