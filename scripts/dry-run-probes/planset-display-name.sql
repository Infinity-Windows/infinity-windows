-- Probe for 20261201000000_planset_display_name.sql: a foreman names a
-- planset on the sandbox job the way the app does (a plain update), an
-- installer reads the name back, and the length rule refuses nonsense.
-- Everything here is rolled back by the batch.
do $$
declare
  v_foreman uuid;
  v_installer uuid;
  v_job uuid;
  v_planset uuid;
  v_name text;
begin
  perform pg_temp.dry_run_as_system();
  v_foreman := pg_temp.dry_run_pick('foreman');
  v_installer := pg_temp.dry_run_pick('installer');
  v_job := pg_temp.dry_run_sandbox_job();
  select id into v_planset from public.project_plansets where project_id = v_job order by created_at limit 1;
  if v_planset is null then
    raise exception 'dry run: the sandbox job has no planset to name; upload one to it';
  end if;
  perform pg_temp.dry_run_check('a planset starts with no name of its own',
    (select display_name is null from public.project_plansets where id = v_planset), v_planset::text);

  perform pg_temp.dry_run_act_as(v_foreman);
  update public.project_plansets set display_name = 'Dry run name' where id = v_planset;
  perform pg_temp.dry_run_check('a foreman can name a planset',
    (select display_name = 'Dry run name' from public.project_plansets where id = v_planset), v_planset::text);
  perform pg_temp.dry_run_expect_error('a blank name is refused',
    format('update public.project_plansets set display_name = %L where id = %L', '   ', v_planset),
    'project_plansets_display_name_ck');
  perform pg_temp.dry_run_expect_error('a name over 60 characters is refused',
    format('update public.project_plansets set display_name = %L where id = %L', repeat('x', 61), v_planset),
    'project_plansets_display_name_ck');
  update public.project_plansets set display_name = null where id = v_planset;
  perform pg_temp.dry_run_check('clearing the name goes back to the default',
    (select display_name is null from public.project_plansets where id = v_planset), v_planset::text);
  update public.project_plansets set display_name = 'Dry run name' where id = v_planset;

  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_act_as(v_installer);
  -- A testing job is hidden from installers by design, so read by id.
  select display_name into v_name from public.project_plansets where id = v_planset;
  perform pg_temp.dry_run_check('an installer reads the name', v_name = 'Dry run name', coalesce(v_name, 'null'));
  perform pg_temp.dry_run_as_system();
end $$;
