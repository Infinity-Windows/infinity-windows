-- The 2026-12-01 Workday announcements (20261201030000_workday_december_release_notes.sql).
-- QA profiles only, no business job writes; the harness always rolls this back.
do $$
declare
  person uuid;
  original text;
  role_name text;
  seen integer;
  notes jsonb;
begin
  perform pg_temp.dry_run_as_system();
  person := pg_temp.dry_run_pick('foreman');
  select role into original from public.profiles where id = person and is_test is true;
  if original is null then
    raise exception 'dry run: refuses a profile that is not a QA profile';
  end if;
  select jsonb_agg(to_jsonb(n) order by n.id) into notes from public.app_release_notes n
    where n.id in ('2026-12-01-workday-plans-company-work', '2026-12-01-foreman-scopes-and-flags');
  perform pg_temp.dry_run_check('both notes are published in both languages',
    jsonb_array_length(notes) = 2
    and notes->0->>'published_on' = '2026-12-01' and notes->1->>'published_on' = '2026-12-01'
    and length(notes->0->>'body_es') > 0 and length(notes->1->>'body_es') > 0, coalesce(jsonb_array_length(notes), 0)::text);

  foreach role_name in array array['installer', 'foreman', 'supervisor', 'owner'] loop
    perform pg_temp.dry_run_as_system();
    update public.profiles set role = role_name where id = person and is_test is true;
    perform pg_temp.dry_run_act_as(person);
    select count(*) into seen from public.app_release_notes
      where id in ('2026-12-01-workday-plans-company-work', '2026-12-01-foreman-scopes-and-flags');
    -- An installer is told about the Workday only; writing scopes and flags is for foremen and above.
    perform pg_temp.dry_run_check(role_name || ' sees the notes meant for them',
      seen = case when role_name = 'installer' then 1 else 2 end, seen::text);
  end loop;

  perform pg_temp.dry_run_as_system();
  update public.profiles set role = original where id = person and is_test is true;
  perform pg_temp.dry_run_check('the QA profile has its own role back',
    (select role = original from public.profiles where id = person));
end $$;
