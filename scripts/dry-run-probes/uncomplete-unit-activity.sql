-- Probe for 20261201010000_uncomplete_unit_activity.sql, on the designated
-- training job only: a foreman marks a unit activity done in the Plan and
-- then not done; an installer who did not finish it is refused the undo; and
-- a second "done" after the undo stands. Everything is rolled back.
do $$
declare
  job uuid;
  installer uuid;
  foreman uuid;
  opening uuid := gen_random_uuid();
  done_id uuid := gen_random_uuid();
  undo_id uuid := gen_random_uuid();
  again_id uuid := gen_random_uuid();
  block jsonb;
  body jsonb;
  latest jsonb;
begin
  perform pg_temp.dry_run_as_system();
  job := pg_temp.dry_run_job('FORGE-TRAIN-1103');
  if not public.is_sandbox_project(job)
      or not exists (select 1 from public.projects where id = job and is_test) then
    raise exception 'dry run: FORGE-TRAIN-1103 must be a testing project on the sandbox allowlist';
  end if;
  installer := pg_temp.dry_run_pick('installer');
  foreman := pg_temp.dry_run_pick('foreman');
  insert into public.project_openings (id, project_id, opening_code)
  values (opening, job, 'Undo probe ' || opening::text);
  block := jsonb_build_object('id', gen_random_uuid(), 'kind', 'unit', 'activity', 'Flashing',
    'start', current_date, 'end', current_date, 'startMinute', 780, 'endMinute', 1020,
    'openingIds', jsonb_build_array(opening), 'installerIds', jsonb_build_array(installer));
  insert into public.installer_job_plans (project_id, published) values (job, jsonb_build_array(block))
    on conflict (project_id) do update set published = excluded.published;
  body := jsonb_build_object('project_id', job, 'opening_id', opening, 'activity', 'Flashing');

  perform pg_temp.dry_run_act_as(foreman);
  perform public.mark_plan_activity_done(done_id, body);
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('marked done reads as done',
    public._plan_activity_is_done(job, opening, 'Flashing'), opening::text);

  perform pg_temp.dry_run_act_as(installer);
  perform pg_temp.dry_run_expect_error('an installer who did not finish it cannot mark it not done',
    format('select public.mark_plan_activity_done(%L, %L)', undo_id, body || '{"done": false}'::jsonb), 'Only the person who finished');

  perform pg_temp.dry_run_act_as(foreman);
  perform public.mark_plan_activity_done(undo_id, body || '{"done": false}'::jsonb);
  -- A retry of the same undo is the same receipt, not a second mark.
  perform public.mark_plan_activity_done(undo_id, body || '{"done": false}'::jsonb);
  select item into latest from jsonb_array_elements(public.get_plan_activity_done(job)) item
    where item->>'opening_id' = opening::text and item->>'activity' = 'Flashing';
  perform pg_temp.dry_run_check('the latest mark the app reads says not done',
    latest->>'done' = 'false', coalesce(latest::text, 'no mark'));
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('after the undo it reads as not done',
    not public._plan_activity_is_done(job, opening, 'Flashing'), opening::text);
  perform pg_temp.dry_run_check('the undo kept the first mark and added one',
    (select count(*) = 2 from public.plan_activity_done_marks where opening_id = opening),
    (select count(*)::text from public.plan_activity_done_marks where opening_id = opening));

  perform pg_temp.dry_run_act_as(foreman);
  perform public.mark_plan_activity_done(again_id, body);
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('marking it done again after an undo stands',
    public._plan_activity_is_done(job, opening, 'Flashing'), opening::text);
end $$;
