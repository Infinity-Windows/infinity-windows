-- Run after 20261214000000_december_crew_copy.sql in the rollback harness.
do $$
declare
  note_ids text[] := array[
    '2026-12-04-foreman-crew-time', '2026-12-04-installer-access',
    '2026-12-04-workday-for-everyone', '2026-12-01-workday-plans-company-work',
    '2026-12-01-foreman-scopes-and-flags', '2026-12-01-unit-sizes-from-own-plans'
  ];
  person uuid;
  original text;
  role_name text;
  seen integer;
  expected integer;
begin
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('crew clock announcement withdrawn',
    exists(select 1 from public.app_release_notes
      where id = note_ids[1] and withdrawn_at is not null));
  perform pg_temp.dry_run_check('five concise bilingual December notes',
    (select count(*) = 5 and bool_and(
        greatest(length(title_en), length(title_es)) <= 40
        and greatest(length(body_en), length(body_es)) <= 120)
      from public.app_release_notes where id = any(note_ids) and withdrawn_at is null));

  person := pg_temp.dry_run_pick('foreman');
  select role into strict original from public.profiles where id = person and is_test;
  foreach role_name in array array['installer', 'foreman', 'supervisor', 'owner'] loop
    perform pg_temp.dry_run_as_system();
    update public.profiles set role = role_name where id = person and is_test;
    perform pg_temp.dry_run_act_as(person);
    expected := case role_name when 'installer' then 3 when 'foreman' then 4 else 5 end;
    select count(*) into seen from public.app_release_notes where id = any(note_ids);
    perform pg_temp.dry_run_check(role_name || ' sees the expected notes without crew clock',
      seen = expected and not exists (
        select 1 from public.app_release_notes where id = note_ids[1]),
      seen::text);
  end loop;
  perform pg_temp.dry_run_as_system();
  update public.profiles set role = original where id = person and is_test;
end $$;
