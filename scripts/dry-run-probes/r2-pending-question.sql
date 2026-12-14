-- Run after r2_phone_links and r2_text_relays, inside the rollback harness.
do $$
declare
  a uuid; b uuid; n int;
begin
  perform pg_temp.dry_run_as_system();
  a := pg_temp.dry_run_pick('installer');
  b := pg_temp.dry_run_pick('foreman');
  insert into public.phone_links(profile_id, phone, consent_at, verified_at)
    values (a, '+14355550151', now(), now()), (b, '+14355550152', now(), now())
    on conflict (profile_id) do nothing;
  insert into public.sms_relays(sender_id, recipient_id, request_id, sender_verified_at, recipient_verified_at)
    values (a, b, 'probe', now(), now());
  update public.sms_relays set accepted_at = now(), pending_question = 'Which unit first?' where sender_id = a and request_id = 'probe';
  select count(*) into n from public.sms_relays where recipient_id = b and sender_id = a and request_id = 'probe' and accepted_at > now() - interval '1 hour';
  perform pg_temp.dry_run_check('only accepted relays open the return path', n = 1, n || ' row(s)');
  update public.sms_relays set closed_at=now(),pending_question=null where sender_id=a and request_id='probe' and closed_at is null;
  get diagnostics n = row_count;
  perform pg_temp.dry_run_check('first answer wins', n=1, n || ' row(s)');
  update public.sms_relays set closed_at=now() where sender_id=a and request_id='probe' and closed_at is null;
  get diagnostics n = row_count;
  perform pg_temp.dry_run_check('second answer blocked', n=0, n || ' row(s)');
  perform pg_temp.dry_run_act_as(b);
  perform pg_temp.dry_run_expect_error('the inbox stays private', 'select * from public.sms_relays', 'permission denied');
  perform pg_temp.dry_run_expect_error('a client cannot forge a reply address', 'update public.sms_relays set accepted_at = now()', 'permission denied');
  perform pg_temp.dry_run_expect_error('a client cannot override an opt-out', 'update public.phone_links set relay_stopped_at = null', 'permission denied');
  perform pg_temp.dry_run_as_system();
end $$;
