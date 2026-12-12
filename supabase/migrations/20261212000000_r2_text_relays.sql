-- The relay keeps routing evidence only. Phone numbers stay in phone_links.
-- Changing either verified link invalidates the return address.
alter table public.phone_links add column if not exists relay_stopped_at timestamptz;

create table if not exists public.sms_relays (
  sender_id uuid not null references public.phone_links(profile_id) on delete cascade,
  request_id text not null check (length(request_id) between 1 and 200),
  recipient_id uuid not null references public.phone_links(profile_id) on delete cascade,
  sender_verified_at timestamptz not null,
  recipient_verified_at timestamptz not null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (sender_id, request_id),
  check (sender_id <> recipient_id)
);
alter table public.sms_relays enable row level security;
revoke all on public.sms_relays from public, anon, authenticated;
grant select, insert, update, delete on public.sms_relays to service_role;
create index if not exists sms_relays_inbox on public.sms_relays(recipient_id, accepted_at desc);
-- Serialize concurrent sends even if different app requests arrive at once.
create unique index if not exists sms_relays_throttle on public.sms_relays
  (sender_id, date_bin('10 seconds', created_at, timestamptz '2000-01-01 00:00:00+00'));
