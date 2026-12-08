-- R2, step one: which phone number belongs to which login.
--
-- R2 answers a text as the person who sent it, with that person's own
-- permissions (docs/ai-field-operations.md, "R2: one assistant, two doors").
-- A caller ID proves nothing by itself, so a number only counts once its
-- owner, signed in to the app, typed in a code Forge texted to it. This table
-- is that proof, and the record that they agreed to be texted.
--
-- Every write goes through the phone-link edge function on the service role:
-- a client that could write here could claim someone else's number, or mark
-- its own as proven. The app reads its own row and nothing else.

create table if not exists public.phone_links (
  -- One number per login; the row goes when the login is deleted.
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  -- +E.164, the shape the texting provider reports a sender in.
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  -- When the person ticked "I agree to get texts from Forge at this number".
  -- Kept for as long as the row is: it is the answer to "who said you could
  -- text them".
  consent_at timestamptz not null,
  -- Null until the code is entered. Only a verified row lets a text act.
  verified_at timestamptz,
  -- sha256 of the login id and the six digits; cleared once used.
  code_hash text,
  code_expires_at timestamptz,
  -- Wrong guesses at the current code. Six digits fall to guessing without it.
  attempts int not null default 0,
  -- For the one-a-minute limit on sending codes: each one costs a text and
  -- lands on somebody's phone.
  last_sent_at timestamptz,
  -- Until when a text from this number may reach the guarded actions (other
  -- people's hours, targets, the schedule). Set only when the person opens
  -- the link R2 texts them while signed in to the app, which is the sign-in;
  -- null or past means the linked number alone, which is enough for the rest.
  session_until timestamptz,
  created_at timestamptz not null default now()
);
comment on table public.phone_links is
  'The phone number a login has proven is theirs, with their consent to be texted (R2). Written only by the phone-link edge function; a login reads its own row.';

-- A number answers for one person. Unverified rows are left out, so a typo of
-- someone else's number cannot block its real owner.
create unique index if not exists phone_links_verified_phone
  on public.phone_links (phone) where verified_at is not null;

alter table public.phone_links enable row level security;
revoke all on public.phone_links from public, anon, authenticated;
-- The code's hash and its counters stay with the service role.
grant select (profile_id, phone, consent_at, verified_at, session_until) on public.phone_links to authenticated;

drop policy if exists phone_links_own_read on public.phone_links;
create policy phone_links_own_read on public.phone_links
  for select to authenticated
  using (not public.is_partner_user() and profile_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Which texts have already been answered
-- ---------------------------------------------------------------------------
-- Twilio signs a webhook but puts no time in the signature, and it sends the
-- same message again if the first try got no answer in time. Without a memory
-- of message ids the same text would be answered (and, once texts can change
-- things, acted on) twice. The id is the provider's own; no number and no
-- words are kept here. Service role only: no grants, no policies.
create table if not exists public.sms_messages_seen (
  provider text not null,
  message_id text not null,
  received_at timestamptz not null default now(),
  primary key (provider, message_id)
);
comment on table public.sms_messages_seen is
  'Provider message ids the text door (sms-inbound) has already taken, so a resent or replayed webhook is not answered twice (R2). No phone numbers or message text.';
alter table public.sms_messages_seen enable row level security;
revoke all on public.sms_messages_seen from public, anon, authenticated;
