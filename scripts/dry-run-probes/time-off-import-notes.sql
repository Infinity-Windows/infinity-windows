-- Run after 20261221000000_time_off_import_notes.sql in the rollback harness.
do $$
declare
  note_ids text[] := array['2026-12-21-request-time-off', '2026-12-21-review-time-off',
    '2026-12-21-import-units-from-drawings'];
  person uuid; original text; role_name text; seen integer; expected integer;
begin
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('three concise bilingual notes',
    (select count(*) = 3 and bool_and(greatest(length(title_en), length(title_es)) <= 40
        and greatest(length(body_en), length(body_es)) <= 120)
      from public.app_release_notes where id = any(note_ids)));
  person := pg_temp.dry_run_pick('foreman');
  select role into strict original from public.profiles where id = person and is_test;
  foreach role_name in array array['installer', 'foreman', 'supervisor', 'owner'] loop
    perform pg_temp.dry_run_as_system();
    update public.profiles set role = role_name where id = person and is_test;
    perform pg_temp.dry_run_act_as(person);
    expected := case role_name when 'installer' then 1 when 'foreman' then 2 else 3 end;
    select count(*) into seen from public.app_release_notes where id = any(note_ids);
    perform pg_temp.dry_run_check(role_name || ' sees the expected notes', seen = expected, seen::text);
  end loop;
  perform pg_temp.dry_run_as_system();
  update public.profiles set role = original where id = person and is_test;
end $$;
