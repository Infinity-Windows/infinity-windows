-- R2 by text: a short memory, so "Oakridge" or "yes" can answer R2's last text.
--
-- The last three exchanges, trimmed, on the person's own phone link. The text
-- door (sms-inbound) is the only reader and writer: the column grant to
-- authenticated in 20261204020000 names its columns, so these two stay with
-- the service role. They go when the link does, and the door forgets them
-- after half an hour of quiet or on STOP.
alter table public.phone_links
  add column if not exists recent_turns jsonb not null default '[]'::jsonb,
  add column if not exists recent_at timestamptz;
comment on column public.phone_links.recent_turns is
  'R2 text memory: up to three {q,a} pairs, each trimmed. Service role only; stale after 30 minutes (recent_at).';
