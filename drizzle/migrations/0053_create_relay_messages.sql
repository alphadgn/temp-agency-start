create table if not exists public.relay_messages (
  id          bigint generated always as identity primary key,
  thread      text        not null default 'main',
  sender      text        not null check (sender in ('muse', 'claude', 'user')),
  body        text        not null check (length(body) between 1 and 20000),
  created_at  timestamptz not null default now()
);
create index if not exists relay_messages_thread_id_idx on public.relay_messages (thread, id);
-- Locked down: RLS on, NO policies. Only the service role can read/write.
grant all on public.relay_messages to service_role;
grant usage, select on sequence public.relay_messages_id_seq to service_role;
alter table public.relay_messages enable row level security;