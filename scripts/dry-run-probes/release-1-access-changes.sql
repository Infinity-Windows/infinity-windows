-- Release 1 access changes (20261204000000_release_1_access_changes.sql) and
-- their announcements (20261204010000). Calls each changed RPC as the role
-- that gained or lost it. Everything is rolled back by the harness.
do $$
declare
  v_installer uuid; v_foreman uuid; v_owner uuid;
  v_job uuid; v_opening uuid; v_needs boolean; v_state text; v_n int; v_role text;
begin
  perform pg_temp.dry_run_as_system();
  v_installer := pg_temp.dry_run_pick('installer');
  v_foreman := pg_temp.dry_run_pick('foreman');
  -- The company has no supervisor on the roster; an owner proves the same
  -- fence (a foreman reaches installers and themselves, nobody above).
  v_owner := pg_temp.dry_run_pick('owner');
  v_job := pg_temp.dry_run_sandbox_job();
  select id, needs_flashing into v_opening, v_needs from public.project_openings
   where project_id = v_job order by opening_code limit 1;
  if v_opening is null then
    raise exception 'dry run: the sandbox job has no unit to try the flashing switch on';
  end if;
  select coalesce((select ready_state from public.project_pipeline where project_id = v_job), 'ready') into v_state;

  -- ---- an installer: what they gained
  v_role := pg_temp.dry_run_act_as(v_installer);
  perform public.set_opening_needs_flashing(v_opening, true);
  perform public.set_opening_needs_flashing(v_opening, false);
  perform pg_temp.dry_run_check('installer sets and clears needs flashing on one unit',
    (select needs_flashing from public.project_openings where id = v_opening) = false, 'unit ' || v_opening);
  perform public.set_project_readiness(v_job, v_state);
  perform pg_temp.dry_run_check('installer says whether a site is ready', true, v_state);
  select count(*) into v_n from public.project_stage_progress where project_id = v_job;
  perform pg_temp.dry_run_check('installer can read job stages without an error', v_n >= 0, v_n || ' row(s)');

  -- ---- an installer: what they lost or never had
  perform pg_temp.dry_run_expect_error('installer cannot add a container',
    $q$select public.save_storage_container(null, 'dry run box')$q$, 'foreman');
  perform pg_temp.dry_run_expect_error('installer cannot switch flashing for a whole job',
    format('select public.set_project_needs_flashing(%L::uuid, true)', v_job), 'lead');
  perform pg_temp.dry_run_expect_error('installer cannot clock a foreman out',
    format('select public.clock_out_for(%L::uuid)', v_foreman), 'foreman');
  perform pg_temp.dry_run_expect_error('installer cannot set labor targets',
    format('select public.set_project_labor_targets(%L::uuid, 10, 9, null, 0, %L)', v_job, 'dry run'), 'foreman');

  -- ---- a foreman: gained and lost
  v_role := pg_temp.dry_run_act_as(v_foreman);
  perform pg_temp.dry_run_check('foreman clocks an installer out (or finds them already out)',
    (public.clock_out_for(v_installer)).outcome is not null, 'installer ' || v_installer);
  perform pg_temp.dry_run_expect_error('foreman cannot clock an owner out',
    format('select public.clock_out_for(%L::uuid)', v_owner), 'installers only');
  perform pg_temp.dry_run_expect_error('foreman cannot choose the name the GC sees',
    format('select public.set_project_gc_brand(%L::uuid, %L)', v_job, 'forge'), 'supervisor');
  -- A QA login may only write on the sandbox job, and a container belongs to
  -- no job, so the insert itself is fenced off. Being stopped by THAT fence,
  -- not by the foreman rule, is the proof the rank check let a foreman through.
  perform pg_temp.dry_run_expect_error('foreman gets past the rank check to add a container (stopped only by the test-login fence)',
    $q$select public.save_storage_container(null, 'dry run box')$q$, 'test login');

  -- ---- the announcements
  perform pg_temp.dry_run_as_system();
  select count(*) into v_n from public.app_release_notes
   where id in ('2026-12-04-workday-for-everyone', '2026-12-04-foreman-crew-time', '2026-12-04-installer-access');
  perform pg_temp.dry_run_check('three announcements are published', v_n = 3, v_n || ' row(s)');
  select count(*) into v_n from public.app_release_notes
   where id like '2026-12-04-%' and 0 = any(audience);
  perform pg_temp.dry_run_check('installers are told one of them', v_n = 1, v_n || ' row(s)');
end $$;
