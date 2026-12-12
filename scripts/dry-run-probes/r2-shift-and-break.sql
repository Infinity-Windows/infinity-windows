-- Run only through db-dry-run.yml. Both callers are QA profiles and all work
-- is on the selected sandbox job. The harness discards the entire timeline.
do $$
declare
  worker uuid := pg_temp.dry_run_pick('installer');
  lead_id uuid := pg_temp.dry_run_pick('foreman');
  job uuid := pg_temp.dry_run_sandbox_job();
  cost uuid;
  punch uuid;
  unit_key uuid := gen_random_uuid();
  activity uuid := gen_random_uuid();
  end_key uuid := gen_random_uuid();
  pause_at timestamptz := now() - interval '25 minutes';
  resume_at timestamptz := now() - interval '10 minutes';
  result text;
  rev int;
begin
  perform pg_temp.dry_run_as_system();
  if exists (select 1 from public.time_shifts where profile_id = worker
             and status = 'open' and clock_out_at is null) then
    raise exception 'dry run: QA installer already has an open shift';
  end if;
  select id into cost from public.cost_codes where is_general and active limit 1;
  if cost is null then raise exception 'dry run: no active general cost code'; end if;
  select coalesce(max(revision), 0) into rev from public.project_labor_targets where project_id = job;

  perform pg_temp.dry_run_act_as(lead_id);
  perform pg_temp.dry_run_check('foreman saves labor targets',
    (public.set_project_labor_targets(job, 10, 9, null, rev, 'QA rehearsal')).revision = rev + 1);
  perform pg_temp.dry_run_expect_error('crew clock requires toolbox confirmation',
    format('select * from public.clock_in_many(array[%L::uuid], %L, %L)', worker, job, cost), 'toolbox');
  -- QA installers can be marked Off today. Exercise that refusal first, then
  -- simulate On site for the remainder of this transaction only.
  perform pg_temp.dry_run_as_system();
  if exists (select 1 from public.profiles where id = worker and is_test and not coalesce(active, false)) then
    perform pg_temp.dry_run_act_as(lead_id);
    perform pg_temp.dry_run_expect_error('foreman cannot clock in an off-duty installer',
      format('select public.clock_in_for(%L, %L, %L, null, null, true)', worker, job, cost), 'active crew member');
    perform pg_temp.dry_run_as_system();
    update public.profiles set active = true where id = worker and is_test and role = 'installer';
  end if;
  perform pg_temp.dry_run_act_as(lead_id);
  select outcome into result from public.clock_in_many(array[worker], job, cost, 'QA rehearsal', null, true);
  perform pg_temp.dry_run_check('foreman clocks in an installer', result = 'clocked_in', result);
  perform pg_temp.dry_run_as_system();
  select id into punch from public.time_shifts where profile_id = worker and project_id = job
    and status = 'open' and clock_out_at is null and clocked_in_by = lead_id;
  perform pg_temp.dry_run_check('new punch records the correct foreman and job', punch is not null);
  if punch is null then return; end if;

  -- Backdate this new test punch so both break taps precede their arrival.
  update public.time_shifts set clock_in_at = now() - interval '1 hour',
    last_punch_at = now() - interval '1 hour' where id = punch;
  insert into public.custom_work_units(id, project_id, created_by, label, facts)
    values (unit_key, job, worker, 'QA break ' || unit_key, '{}');
  insert into public.custom_work_sessions(id, profile_id, shift_id, project_id, unit_id, kind, stage, started_at)
    values (activity, worker, punch, job, unit_key, 'unit', 'Flashing', now() - interval '45 minutes');
  perform pg_temp.dry_run_act_as(worker);
  perform pg_temp.dry_run_check('location ping finds the open shift',
    public.touch_shift_location(40, -110, 8) = punch);
  perform public.touch_shift_location(null, null, null);
  perform public.start_break(punch, 'lunch', gen_random_uuid(), pause_at, now(), 0);
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('missing location preserves previous fix',
    exists (select 1 from public.time_shifts where id = punch and last_seen_lat = 40
      and last_seen_lng = -110 and last_seen_accuracy_m = 8));
  perform pg_temp.dry_run_check('break stops flashing at the original tap',
    exists (select 1 from public.custom_work_sessions where id = activity
      and ended_at = pause_at and end_reason = 'break'));
  perform pg_temp.dry_run_act_as(worker);
  perform pg_temp.dry_run_check('installer ends a break',
    public.end_break(punch, end_key, resume_at, now(), 0)->>'outcome' = 'ended');
  perform public.end_break(punch, end_key, resume_at, now(), 0);
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('replay deducts exactly one fifteen minute break',
    (select break_seconds = 900 from public.time_shifts where id = punch));
  perform pg_temp.dry_run_check('replay leaves one timer running on the same unit at the return tap',
    (select count(*) = 1 and bool_and(shift_id = punch and unit_id = unit_key
       and stage = 'Flashing' and started_at = resume_at and not review_required)
     from public.custom_work_sessions where profile_id = worker and ended_at is null));

  perform pg_temp.dry_run_act_as(lead_id);
  select outcome into result from public.clock_out_many(array[worker]);
  perform pg_temp.dry_run_check('foreman clocks out the installer', result = 'clocked_out', result);
  perform pg_temp.dry_run_act_as(worker);
  perform pg_temp.dry_run_expect_error('installer cannot void own time',
    format('select public.void_shift(%L, %L)', punch, 'QA rehearsal'), 'foreman');
  perform pg_temp.dry_run_act_as(lead_id);
  perform pg_temp.dry_run_check('foreman can void the test punch',
    (public.void_shift(punch, 'QA rehearsal')).status = 'voided');
  perform pg_temp.dry_run_act_as(worker);
  perform pg_temp.dry_run_expect_error('installer cannot restore own time',
    format('select public.restore_shift(%L)', punch), 'foreman');
  perform pg_temp.dry_run_act_as(lead_id);
  perform pg_temp.dry_run_check('foreman restores the closed punch',
    (public.restore_shift(punch)).status = 'submitted');
  perform pg_temp.dry_run_act_as(worker);
  perform pg_temp.dry_run_check('no open shift after clock out', public.touch_shift_location() is null);
  begin
    perform pg_temp.dry_run_check('installer may finalize job materials',
      (public.finalize_job_materials(job)).materials_finalized_at is not null);
  exception when raise_exception then
    if sqlerrm not like '%still in the warehouse%' then raise; end if;
    perform pg_temp.dry_run_check('installer reaches the remaining materials check', true);
  end;
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('both status changes have the foreman audit trail',
    (select count(*) = 2 from public.time_shift_edits where shift_id = punch and edited_by = lead_id
      and field = 'status' and (old_value = 'voided' or new_value = 'voided')));
  perform pg_temp.dry_run_check('clock out stops the resumed timer',
    exists (select 1 from public.custom_work_sessions where shift_id = punch
      and started_at = resume_at and ended_at = now() and end_reason = 'clock_out'));
end $$;
