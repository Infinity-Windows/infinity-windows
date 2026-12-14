-- Only service_role can read this table. A pending question is isolated
-- from personal assistant history. Never store the responder's text here.
alter table public.sms_relays
  add column pending_question text check (length(pending_question) between 1 and 600),
  add column closed_at timestamptz;
create index sms_relays_pending_expiry on public.sms_relays(accepted_at)
  where pending_question is not null;

-- Also clear on answer and opt-out. Lookup enforces expiry independently.
select cron.schedule('r2-clear-pending-questions', '* * * * *', $cleanup$
  update public.sms_relays set pending_question=null, closed_at=now()
  where pending_question is not null and accepted_at <= now() - interval '1 hour'
$cleanup$);
