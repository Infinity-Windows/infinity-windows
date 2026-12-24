-- Run after 20261223000000_update_units_note.sql in the rollback harness.
do $$
declare
  note_ids text[] := array['2026-12-23-update-units-from-drawings'];
  person uuid; original text; role_name text; seen integer; expected integer;
begin
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('one concise bilingual note',
    (select count(*) = 1 and bool_and(greatest(length(title_en), length(title_es)) <= 40
        and greatest(length(body_en), length(body_es)) <= 120)
      from public.app_release_notes where id = any(note_ids)));
  person := pg_temp.dry_run_pick('foreman');
  select role into strict original from public.profiles where id = person and is_test;
  foreach role_name in array array['installer', 'foreman', 'supervisor', 'owner'] loop
    perform pg_temp.dry_run_as_system();
    update public.profiles set role = role_name where id = person and is_test;
    perform pg_temp.dry_run_act_as(person);
    expected := case when role_name in ('supervisor', 'owner') then 1 else 0 end;
    select count(*) into seen from public.app_release_notes where id = any(note_ids);
    perform pg_temp.dry_run_check(role_name || ' sees the expected notes', seen = expected, seen::text);
  end loop;
  perform pg_temp.dry_run_as_system();
  update public.profiles set role = original where id = person and is_test;
end $$;
