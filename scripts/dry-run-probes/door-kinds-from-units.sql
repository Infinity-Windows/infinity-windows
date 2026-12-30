-- Probe for 20261229000000_door_kinds_from_units.sql (docs/db-dry-run.md).
--
-- On the sandbox job the QA foreman builds four doors whose configuration says
-- what they are and one that says nothing. Each lands in its own count, the
-- last stays "not stated", and the kinds still add up to the doors.
do $$
declare
  v_foreman uuid;
  v_job uuid;
  v_role text;
  -- A digit in every tag, so mark_base() does not read it as one title mark.
  v_tag text := 'QA9' || upper(left(replace(gen_random_uuid()::text, '-', ''), 6));
  v_words text;
  v_n int := 0;
  b record;
  a record;
begin
  perform pg_temp.dry_run_as_system();
  v_foreman := pg_temp.dry_run_pick('foreman');
  v_job := pg_temp.dry_run_sandbox_job();
  select * into b from public.project_scope_counts where project_id = v_job;
  if not found then
    raise exception 'dry run: project_scope_counts has no row for the sandbox job, so there is nothing to compare the counts against';
  end if;

  v_role := pg_temp.dry_run_act_as(v_foreman);
  perform pg_temp.dry_run_check('acting as the QA foreman with their own id',
    current_user = 'authenticated' and auth.uid() = v_foreman and v_role = 'foreman', current_user::text);
  foreach v_words in array array['Sliding door with fixed sidelight and transom', 'Swing door', 'Five-panel bifold door', 'Overhead door', '']
  loop
    v_n := v_n + 1;
    perform pg_temp.dry_run_check('a foreman builds a door: ' || coalesce(nullif(v_words, ''), 'nothing stated'),
      public.save_unit_details(v_job, gen_random_uuid(), true, v_tag || 'D' || v_n || '-1',
        jsonb_strip_nulls(jsonb_build_object('placeholder', false, 'kind', 'door', 'configuration', nullif(v_words, ''))),
        null, '{}'::jsonb, gen_random_uuid()), v_n::text);
  end loop;

  select * into a from public.project_scope_counts where project_id = v_job;
  perform pg_temp.dry_run_check('each door is counted as what its unit says',
    a.door_sliders = b.door_sliders + 1 and a.door_swing = b.door_swing + 1
      and a.door_bifold = b.door_bifold + 1 and a.doors_overhead = b.doors_overhead + 1,
    format('sliders %s to %s, swing %s to %s, bifold %s to %s, overhead %s to %s', b.door_sliders, a.door_sliders,
      b.door_swing, a.door_swing, b.door_bifold, a.door_bifold, b.doors_overhead, a.doors_overhead));
  perform pg_temp.dry_run_check('only the door that says nothing is not stated',
    a.door_other = b.door_other + 1, format('%s to %s', b.door_other, a.door_other));
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('on every job the kinds add up to the doors', not exists (
    select 1 from public.project_scope_counts c
     where c.doors <> c.door_sliders + c.door_french + c.door_bifold + c.door_swing + c.door_other + c.doors_overhead), 'sums');
end $$;
