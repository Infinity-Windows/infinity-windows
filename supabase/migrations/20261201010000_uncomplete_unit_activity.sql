-- Let an activity on a unit be marked NOT done again.
--
-- "Done" for an activity on a unit is the latest word among its timers and
-- its Plan marks (20261130080000). A wrong tap had no way back: the only
-- event that says "not done" was a timer ended as rework (Matt, 2026-12-01:
-- "we need controls to uncomplete an activity on a unit"). Unit completion as
-- a whole already has its way back (the unit's installation_complete fact)
-- and needs nothing here.
--
-- The undo is one more mark, with done = false, stamped after everything
-- else known about that activity on that unit, so it is the latest word. A
-- later timer or mark finishes it again in the ordinary way.
--
-- Who may undo: a foreman and above on any unit activity of a job they can
-- plan; anyone else only where their own timer finished it. That is the same
-- line the unit's own details draw ("the author or a foreman").

alter table public.plan_activity_done_marks
  add column if not exists done boolean not null default true;

-- The latest mark per unit activity, now saying which way it points.
create or replace function public.get_plan_activity_done(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public._installer_plan_access(p_project_id, false), false) then
    raise exception 'You cannot view this job plan.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(latest))
    from (
      select distinct on (mark.opening_id, mark.activity) mark.opening_id, mark.activity, mark.done_at, mark.done
      from public.plan_activity_done_marks mark
      where mark.project_id = p_project_id
      order by mark.opening_id, mark.activity, mark.done_at desc
    ) latest
  ), '[]'::jsonb);
end;
$$;

-- Unchanged but for `mark.done` where it said `true`.
create or replace function public._plan_activity_is_done(p_project uuid, p_opening uuid, p_stage text)
returns boolean language sql stable set search_path = ''
as $$
  select coalesce((
    select done from (
      select mark.done_at as happened, mark.done as done
      from public.plan_activity_done_marks mark
      where mark.project_id = p_project and mark.opening_id = p_opening and mark.activity = p_stage
      union all
      select coalesce(s.ended_at, s.workday_done_at), s.outcome is distinct from 'rework'
      from public.custom_work_units u
      join public.custom_work_sessions s on s.unit_id = u.id and s.project_id = p_project
      where u.project_id = p_project and u.opening_id = p_opening and s.stage = p_stage
        and (s.workday_done_at is not null or (s.ended_at is not null and s.outcome in ('finished', 'rework')))
    ) events order by happened desc, done asc limit 1
  ), false);
$$;
revoke all on function public._plan_activity_is_done(uuid, uuid, text) from public, anon, authenticated;

-- The done path is as it was. `"done": false` in p_data is the undo.
create or replace function public.mark_plan_activity_done(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
-- `stage` is a variable here and a column of the timers the undo reads. A bare
-- name means the variable; the column is always written s.stage. (Without
-- this line the practice run stopped on "stage is ambiguous".)
#variable_conflict use_variable
declare
  job uuid := (p_data->>'project_id')::uuid;
  opening uuid := (p_data->>'opening_id')::uuid;
  stage text := p_data->>'activity';
  is_done boolean := coalesce((p_data->>'done')::boolean, true);
  actor uuid := auth.uid();
  schedule jsonb;
  prior public.plan_activity_done_marks%rowtype;
  latest timestamptz;
begin
  if not coalesce(public._installer_plan_access(job, is_done), false) then
    raise exception 'You cannot manage this job plan.' using errcode = '42501';
  end if;
  if p_id is null or opening is null or nullif(btrim(stage), '') is null then
    raise exception 'Choose a scheduled unit activity.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 7282));
  select * into prior from public.plan_activity_done_marks where id = p_id;
  if found then
    if (prior.marked_by, prior.project_id, prior.opening_id, prior.activity, prior.done)
        is distinct from (actor, job, opening, stage, is_done) then
      raise exception 'This retry belongs to a different activity.' using errcode = '22023';
    end if;
    return p_id;
  end if;

  if not is_done then
    if not exists (select 1 from public.project_openings
        where id = opening and project_id = job and removed_at is null) then
      raise exception 'This unit is no longer on the job.' using errcode = '22023';
    end if;
    if not coalesce(public._installer_plan_access(job, true), false) and not exists (
        select 1 from public.custom_work_units u
        join public.custom_work_sessions s on s.unit_id = u.id and s.project_id = job
        where u.project_id = job and u.opening_id = opening and s.stage = stage and s.profile_id = actor
          and (s.workday_done_at is not null or s.outcome = 'finished')) then
      raise exception 'Only the person who finished this activity or a foreman can mark it not done.' using errcode = '42501';
    end if;
    -- A timer still running that was already marked done would finish the
    -- activity again the moment it stops. Take its mark off.
    update public.custom_work_sessions s set workday_done_at = null
      from public.custom_work_units u
      where s.unit_id = u.id and u.project_id = job and u.opening_id = opening
        and s.project_id = job and s.stage = stage and s.ended_at is null and s.workday_done_at is not null;
    -- Timers carry the phone's clock, and a phone running ahead ends a timer
    -- "after" now. The undo has to be the latest word whatever the clocks say.
    select max(happened) into latest from (
      select mark.done_at as happened from public.plan_activity_done_marks mark
        where mark.project_id = job and mark.opening_id = opening and mark.activity = stage
      union all
      select coalesce(s.ended_at, s.workday_done_at) from public.custom_work_units u
        join public.custom_work_sessions s on s.unit_id = u.id and s.project_id = job
        where u.project_id = job and u.opening_id = opening and s.stage = stage
    ) events;
    insert into public.plan_activity_done_marks (id, project_id, opening_id, activity, marked_by, done, done_at)
    values (p_id, job, opening, stage, actor, false,
      greatest(clock_timestamp(), coalesce(latest, '-infinity') + interval '1 millisecond'));
    return p_id;
  end if;

  select published into schedule from public.installer_job_plans where project_id = job for share;
  if not exists (select 1 from jsonb_array_elements(schedule) as blocks(block)
      where block->>'kind' = 'unit' and block->>'activity' = stage and block->'openingIds' ? opening::text)
      or not exists (select 1 from public.project_openings
        where id = opening and project_id = job and removed_at is null) then
    raise exception 'This unit activity is no longer scheduled.' using errcode = '22023';
  end if;
  insert into public.plan_activity_done_marks (id, project_id, opening_id, activity, marked_by)
  values (p_id, job, opening, stage, actor);
  return p_id;
end;
$$;
revoke all on function public.mark_plan_activity_done(uuid, jsonb) from public, anon;
grant execute on function public.mark_plan_activity_done(uuid, jsonb) to authenticated;

-- Workday's own tap on a running timer: `"done": false` takes the done mark
-- back off it, so the phone and the server agree before the timer stops.
-- Everything else is 20261130120000's function unchanged.
create or replace function public.save_workday_activity(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  actor uuid := auth.uid();
  entry public.custom_work_sessions;
  target uuid := (p_data->>'id')::uuid;
  tap timestamptz := (p_data->>'at')::timestamptz;
  elapsed bigint;
  running_since timestamptz;
begin
  if not coalesce(public.custom_work_internal(), false) or actor is null then
    raise exception 'Sign in to update your work.' using errcode = '42501';
  end if;
  select * into entry from public.custom_work_sessions where id = target and profile_id = actor for update;
  if not found or (entry.project_id is not null and not coalesce(public._installer_plan_access(entry.project_id, false), false)) then
    raise exception 'That work session is unavailable.' using errcode = '42501';
  end if;
  if tap is null or tap < entry.started_at or tap > now() + interval '2 minutes' then
    raise exception 'Check the device clock before updating work.';
  end if;

  if p_data ? 'machinery_running' and (entry.ended_at is null or tap <= entry.ended_at) and
     (entry.workday_machinery_changed_at is null or tap > entry.workday_machinery_changed_at) then
    elapsed := greatest(0, least((p_data->>'machinery_ms')::bigint,
      floor(extract(epoch from least(tap, coalesce(entry.ended_at, tap)) - entry.started_at) * 1000)::bigint));
    running_since := case when (p_data->>'machinery_running')::boolean
      and (entry.ended_at is null or tap < entry.ended_at) then tap end;
    update public.custom_work_sessions set workday_machinery_ms = elapsed,
      workday_machinery_started_at = running_since, workday_machinery_changed_at = tap
      where id = target;
  elsif p_data->>'done' = 'true' and entry.unit_id is not null and entry.workday_done_at is null then
    update public.custom_work_sessions set workday_done_at = least(tap, coalesce(entry.ended_at, tap))
      where id = target;
  elsif p_data->>'done' = 'false' and entry.ended_at is null and entry.workday_done_at is not null then
    update public.custom_work_sessions set workday_done_at = null where id = target;
  end if;
  if p_data ? 'note' and (entry.workday_note_changed_at is null or tap > entry.workday_note_changed_at) then
    update public.custom_work_sessions set
      description = case when entry.unit_id is not null then left(p_data->>'note', 8000)
        else split_part(entry.description, ' — ', 1) || ' — ' || left(p_data->>'note', 8000) end,
      workday_note_changed_at = tap
      where id = target;
  end if;
  return target;
end;
$$;
revoke all on function public.save_workday_activity(uuid, jsonb) from public, anon;
grant execute on function public.save_workday_activity(uuid, jsonb) to authenticated;
