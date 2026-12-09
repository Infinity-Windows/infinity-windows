-- R2 phone links (20261204020000_r2_phone_links.sql). The table is written
-- only by the phone-link edge function on the service role, so the proof here
-- is what a signed-in login can and cannot do to it directly. Everything is
-- rolled back by the harness.
do $$
declare
  v_installer uuid; v_foreman uuid; v_n int; v_role text;
begin
  perform pg_temp.dry_run_as_system();
  v_installer := pg_temp.dry_run_pick('installer');
  v_foreman := pg_temp.dry_run_pick('foreman');
  -- What the edge function would have written: one proven number each.
  insert into public.phone_links (profile_id, phone, consent_at, verified_at, code_hash)
  values (v_installer, '+14355550101', now(), now(), null), (v_foreman, '+14355550102', now(), null, 'dry-run-hash');

  v_role := pg_temp.dry_run_act_as(v_installer);
  select count(*) into v_n from public.phone_links;
  perform pg_temp.dry_run_check('an installer reads their own number and nobody else''s', v_n = 1, v_n || ' row(s)');
  perform pg_temp.dry_run_expect_error('a login cannot read the code''s hash',
    $q$select code_hash from public.phone_links$q$, 'permission denied');
  perform pg_temp.dry_run_expect_error('a login cannot claim a number for itself',
    format('insert into public.phone_links (profile_id, phone, consent_at, verified_at) values (%L::uuid, %L, now(), now())', v_installer, '+14355550103'), 'permission denied');
  perform pg_temp.dry_run_expect_error('a login cannot mark its own number proven',
    $q$update public.phone_links set verified_at = now()$q$, 'permission denied');
  perform pg_temp.dry_run_expect_error('a login cannot open its own text session',
    $q$update public.phone_links set session_until = now() + interval '1 day'$q$, 'permission denied');

  perform pg_temp.dry_run_expect_error('a login cannot read which texts were answered',
    $q$select count(*) from public.sms_messages_seen$q$, 'permission denied');

  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_expect_error('one proven number answers for one person',
    format('update public.phone_links set phone = %L, verified_at = now() where profile_id = %L::uuid', '+14355550101', v_foreman), 'phone_links_verified_phone');
  insert into public.sms_messages_seen (provider, message_id) values ('twilio', 'dry-run-SM1');
  perform pg_temp.dry_run_expect_error('the same message id is taken once',
    $q$insert into public.sms_messages_seen (provider, message_id) values ('twilio', 'dry-run-SM1')$q$, 'sms_messages_seen_pkey');
end $$;

-- 20261209000000_r2_text_memory.sql: the memory columns exist and a login
-- cannot read them.
do $$
begin
  perform pg_temp.dry_run_check('text memory columns exist',
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'phone_links' and column_name in ('recent_turns', 'recent_at')) = 2);
  perform pg_temp.dry_run_check('a login cannot read text memory',
    not has_column_privilege('authenticated', 'public.phone_links', 'recent_turns', 'select'));
end $$;
