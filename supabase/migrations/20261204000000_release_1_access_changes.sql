-- Release 1 clean-up: who may do what (owner's capability map, read with
-- Matthew 2026-12-04).
--
-- Each function below is the body it had in the migration named above it,
-- copied by script, with ONLY its permission check changed. Nothing else in
-- any body moved. `create or replace` keeps each function's grants.
--
--   Installers gain:  finalize a job's material; say a site is ready or not;
--                     set and clear "needs flashing" on one unit.
--   Installers lose:  adding a container; archiving one or turning off a bay.
--   Foremen gain:     labour targets; clocking installers in and out (with
--                     the group toolbox talk box, which is the same call);
--                     deleting and restoring a punch for installers and
--                     themselves.
--   Foremen lose:     choosing which name the GC sees.
--   Installers also get to READ a job's stage checklist (last section).
--
-- A foreman's reach over other people's time is the reach they already had
-- for editing a timecard (app: canEditTimecard): installers, and themselves.

create or replace function public._may_manage_time_for(p_actor uuid, p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public._is_supervisor(p_actor)
      or (public._is_lead(p_actor)
          and (p_actor = p_target
               or exists (select 1 from public.profiles t
                           where t.id = p_target and public.role_rank(t.role) = 0)));
$$;

revoke all on function public._may_manage_time_for(uuid, uuid) from public;
revoke all on function public._may_manage_time_for(uuid, uuid) from anon;
grant execute on function public._may_manage_time_for(uuid, uuid) to authenticated;

-- ---- Containers: an installer edits, a foreman adds and archives
-- (from 20260986000000_warehouse_is_crew_work.sql)
create or replace function save_storage_container(
  p_id uuid,
  p_name text,
  p_address text default null,
  p_access_code text default null,
  p_notes text default null,
  p_active boolean default true,
  p_kind text default null,
  p_length_cm numeric default null,
  p_width_cm numeric default null,
  p_height_cm numeric default null,
  p_weight_kg numeric default null
)
returns storage_containers
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row storage_containers;
  v_old_address text;
begin
  -- Warehouse work is crew work (ADR-0007, owner call 2026-09-04). The rank
  -- check that stood here is gone; signed in, and not a builder login, is
  -- the whole door now. Every other line of this function is byte-for-byte
  -- what it was.
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  if public.is_partner_user() then
    raise exception 'Only a crew member can do warehouse work.'
      using errcode = '42501';
  end if;
  -- 2026-12-04: warehouse work is still crew work, but the yard's shape is a
  -- foreman's call. An installer keeps editing a container's details; adding
  -- one, archiving one and turning a bay off or back on need a foreman.
  if not public.is_foreman_plus(auth.uid()) then
    if p_id is null then
      raise exception 'Only a foreman or above can add a container.'
        using errcode = '42501';
    end if;
    if exists (select 1 from storage_containers c
                where c.id = p_id and c.active is distinct from coalesce(p_active, true)) then
      raise exception 'Only a foreman or above can archive a container or turn a bay off.'
        using errcode = '42501';
    end if;
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'a container needs a name';
  end if;

  if p_id is null then
    if coalesce(p_kind, 'conex') = 'building'
       and exists (select 1 from storage_containers where kind = 'building') then
      raise exception 'there is already a building — the main warehouse is one of a kind';
    end if;
    insert into storage_containers
      (name, address, access_code, notes, active, kind,
       length_cm, width_cm, height_cm, weight_kg)
    values
      (trim(p_name), p_address, p_access_code, p_notes, coalesce(p_active, true),
       coalesce(p_kind, 'conex'),
       p_length_cm, p_width_cm, p_height_cm, p_weight_kg)
    returning * into v_row;
  else
    select address into v_old_address from storage_containers where id = p_id;
    if not found then
      raise exception 'container not found';
    end if;

    update storage_containers
    set name = trim(p_name), address = p_address, access_code = p_access_code,
        notes = p_notes, active = coalesce(p_active, true),
        length_cm = p_length_cm, width_cm = p_width_cm,
        height_cm = p_height_cm, weight_kg = p_weight_kg
    where id = p_id
    returning * into v_row;

    -- The trail. Whitespace-insensitive so a stray space is not a "move", and
    -- written AFTER the update so a failed update writes no phantom line.
    if nullif(trim(coalesce(v_old_address, '')), '')
       is distinct from nullif(trim(coalesce(p_address, '')), '') then
      insert into movements (container_id, event, actor, reason)
      values (
        p_id,
        'moved',
        auth.uid()::text,
        case
          when nullif(trim(coalesce(v_old_address, '')), '') is null
            then 'address set: ' || trim(p_address)
          when nullif(trim(coalesce(p_address, '')), '') is null
            then 'address cleared — was ' || trim(v_old_address)
          else 'address changed: ' || trim(v_old_address) || ' → ' || trim(p_address)
        end
      );
    end if;
  end if;
  return v_row;
end;
$$;
-- ---- Finalize a job's material: any crew member
-- (from 20260999000000_send_to_site_and_finalize.sql)
create or replace function finalize_job_materials(p_project uuid)
returns projects
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row projects;
  v_left int;
  v_line text;
begin
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  if public.is_partner_user() then
    raise exception 'Only a crew member can do warehouse work.'
      using errcode = '42501';
  end if;
  -- 2026-12-04: the foreman-and-up check that stood here is gone. Whoever
  -- sends the last package out is the one standing there to say it is done.

  select * into v_row from projects where id = p_project and deleted_at is null;
  if not found then
    raise exception 'that job does not exist';
  end if;
  if v_row.materials_finalized_at is not null then
    return v_row;
  end if;

  select count(*) into v_left
  from packages
  where project_id = p_project and status in ('received', 'stored');
  if v_left > 0 then
    v_line := public.job_leftovers_line(p_project);
    raise exception '% package% still in the warehouse (%). Send them to the job site or move them to the Boneyard first.',
      v_left, case when v_left = 1 then ' is' else 's are' end, v_line;
  end if;

  update projects
  set materials_finalized_at = now(), materials_finalized_by = auth.uid()
  where id = p_project
  returning * into v_row;

  -- The job's bay has nothing in it (checked above); it goes quiet with the
  -- job. A fresh one is made if anything is ever set aside for it again.
  update storage_containers
  set active = false
  where project_id = p_project and kind = 'bay' and active;

  insert into movements (project_id, event, actor, reason)
  values (p_project, 'finalized', auth.uid()::text, 'unit movement finalized');

  return v_row;
end;
$$;
-- ---- Needs flashing on one unit: any crew member, set and clear
-- (from 20260811000000_opening_phases.sql)
create or replace function set_opening_needs_flashing(p_opening_id uuid, p_needs boolean)
returns project_openings
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_opening project_openings;
begin
  -- 2026-12-04: one unit's flag is the installer's to set and clear (they
  -- are the one looking at the opening). The whole-job switch,
  -- set_project_needs_flashing, stays a foreman's.
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  if public.is_partner_user() then
    raise exception 'Only a crew member can change flashing requirements.'
      using errcode = '42501';
  end if;
  update project_openings set needs_flashing = p_needs
  where id = p_opening_id returning * into v_opening;
  if v_opening is null then raise exception 'unknown opening %', p_opening_id; end if;
  return v_opening;
end;
$$;
-- ---- Site ready / not ready: any crew member
-- (from 20261126000000_site_readiness_warnings.sql)
create or replace function public.set_project_readiness(
  p_project_id uuid,
  p_ready_state text
)
returns project_pipeline
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row project_pipeline;
begin
  -- 2026-12-04: whoever is on site says so, installers included.
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  if public.is_partner_user() then
    raise exception 'Only a crew member can say whether a job is ready.'
      using errcode = '42501';
  end if;
  if p_ready_state is null or p_ready_state not in ('not_ready', 'ready') then
    raise exception 'A job is either ready or not ready — nothing else.';
  end if;
  if not exists (select 1 from projects where id = p_project_id) then
    raise exception 'That job does not exist.';
  end if;

  insert into project_pipeline (project_id, ready_state, updated_at, updated_by)
  values (p_project_id, p_ready_state, now(), auth.uid())
  on conflict (project_id) do update
    set ready_state = excluded.ready_state,
        updated_at = now(),
        updated_by = auth.uid()
  returning * into v_row;

  return v_row;
end;
$$;
-- ---- The name the GC sees: supervisors and up
-- (from 20260981000000_gc_handshake.sql)
create or replace function public.set_project_gc_brand(
  p_project_id uuid,
  p_brand text
)
returns projects
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row projects;
begin
  if not _is_supervisor(auth.uid()) then
    raise exception 'Only a supervisor or above can choose which name the GC sees.';
  end if;
  if coalesce(p_brand, '') not in ('stg', 'forge') then
    raise exception 'The GC sees us as STG Windows & Doors or as Forge Windows and Doors — nothing else.';
  end if;

  update projects set gc_brand = p_brand where id = p_project_id
  returning * into v_row;

  if not found then
    raise exception 'That job does not exist.';
  end if;

  return v_row;
end;
$$;
-- ---- Labour targets: foremen and up
-- (from 20261009000000_job_labor_and_stages.sql)
create or replace function public.set_project_labor_targets(
  p_project_id uuid, p_projected_hours numeric, p_goal_hours numeric,
  p_square_feet numeric, p_revision integer, p_reason text
) returns public.project_labor_targets
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old public.project_labor_targets; v_new public.project_labor_targets;
begin
  if auth.uid() is null or public.is_partner_user() or not exists (
    select 1 from public.profiles where id = auth.uid() and role in ('foreman','lead','supervisor','owner','admin','big_boss')
  ) then raise exception 'Only a foreman or above can edit labor targets.'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(p_reason) > 2000 then
    raise exception 'Please give a short reason for this change.';
  end if;
  -- Lock the parent even on the first save, so two new-target forms cannot both win.
  perform 1 from public.projects where id = p_project_id and deleted_at is null for update;
  if not found then raise exception 'That job is unavailable.'; end if;
  select * into v_old from public.project_labor_targets where project_id = p_project_id;
  if p_revision is null or p_revision <> coalesce(v_old.revision, 0) then
    raise exception 'Labor targets changed. Refresh before saving.';
  end if;
  insert into public.project_labor_targets(project_id, projected_hours, goal_hours, square_feet, revision, updated_by)
  values (p_project_id, p_projected_hours, p_goal_hours, p_square_feet, p_revision + 1, auth.uid())
  on conflict (project_id) do update set projected_hours = excluded.projected_hours,
    goal_hours = excluded.goal_hours, square_feet = excluded.square_feet,
    revision = excluded.revision, updated_at = now(), updated_by = auth.uid()
  returning * into v_new;
  insert into public.project_execution_history(project_id,event_kind,before_value,after_value,reason,actor_id)
  values (p_project_id,'labor_targets',to_jsonb(v_old),to_jsonb(v_new),btrim(p_reason),auth.uid());
  return v_new;
end; $$;
-- ---- Delete / restore a punch: foremen for installers and themselves
-- (from 20260944000000_time_void_restore.sql)
create or replace function void_shift(p_shift_id uuid, p_reason text)
returns time_shifts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old time_shifts;
  v_shift time_shifts;
begin
  if not _is_lead(auth.uid()) then
    raise exception 'only a foreman or above can delete crew time';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'deleting a punch needs a reason';
  end if;

  select * into v_old from time_shifts where id = p_shift_id for update;
  if v_old is null then raise exception 'no shift %', p_shift_id; end if;
  if not public._may_manage_time_for(auth.uid(), v_old.profile_id) then
    raise exception 'a foreman can delete time for installers and themselves only';
  end if;
  if v_old.status = 'voided' then
    raise exception 'this punch is already deleted';
  end if;

  update time_shifts
     set status        = 'voided',
         voided_at     = now(),
         voided_by     = auth.uid(),
         voided_reason = btrim(p_reason),
         approved_by   = null,
         approved_at   = null
   where id = p_shift_id
   returning * into v_shift;

  -- The Horizon fake-success lesson, cited per the spec: an UPDATE that
  -- matches nothing (RLS silently excluded the row, or it moved under us)
  -- must never be reported back as though the void happened. Belt-and-
  -- suspenders alongside the `for update` row lock above, which already
  -- makes this unreachable today — kept explicit so a future refactor that
  -- drops the lock still fails loudly instead of lying. (This exact phrase
  -- isn't written down anywhere else in this repo that a search could find;
  -- recording the reasoning here rather than a citation I can't verify.)
  if v_shift.id is null then
    raise exception 'void did not apply to shift % — no row was updated', p_shift_id;
  end if;

  insert into time_shift_edits (shift_id, edited_by, field, old_value, new_value, reason)
  values (p_shift_id, auth.uid(), 'status', v_old.status, 'voided', btrim(p_reason));

  return v_shift;
end;
$$;
create or replace function restore_shift(p_shift_id uuid)
returns time_shifts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old time_shifts;
  v_shift time_shifts;
  v_restored_status text;
begin
  if not _is_lead(auth.uid()) then
    raise exception 'only a foreman or above can restore crew time';
  end if;

  select * into v_old from time_shifts where id = p_shift_id for update;
  if v_old is null then raise exception 'no shift %', p_shift_id; end if;
  if not public._may_manage_time_for(auth.uid(), v_old.profile_id) then
    raise exception 'a foreman can restore time for installers and themselves only';
  end if;
  if v_old.status <> 'voided' then
    raise exception 'this punch is not deleted';
  end if;

  v_restored_status := case when v_old.clock_out_at is not null then 'submitted' else 'open' end;

  update time_shifts
     set status        = v_restored_status,
         voided_at     = null,
         voided_by     = null,
         voided_reason = null,
         approved_by   = null,
         approved_at   = null
   where id = p_shift_id
   returning * into v_shift;

  if v_shift.id is null then
    raise exception 'restore did not apply to shift % — no row was updated', p_shift_id;
  end if;

  insert into time_shift_edits (shift_id, edited_by, field, old_value, new_value, reason)
  values (p_shift_id, auth.uid(), 'status', 'voided', v_restored_status, 'restored');

  return v_shift;
end;
$$;
-- ---- Clock the crew: foremen for installers and themselves
-- (from 20260985000000_clock_the_crew.sql)
create or replace function public.clock_in_for(
  p_profile_id uuid,
  p_project_id uuid,
  p_cost_code_id uuid,
  p_note text default null,
  p_mode text default null,
  p_talk_attested boolean default false,
  p_move_if_elsewhere boolean default false
)
returns crew_clock_result
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_name text;
  v_person profiles;
  v_project projects;
  v_open time_shifts;
  v_shift time_shifts;
  v_mode text;
  v_outcome text := 'clocked_in';
  v_moved_from text;
begin
  -- ---- who is asking ------------------------------------------------------
  if v_actor is null then
    raise exception 'Sign in before clocking anybody in.' using hint = 'crew-clock';
  end if;
  -- A builder/GC login is pinned to 'installer' (20260950000000), so the rank
  -- check below already refuses it. Said out loud anyway: this function is
  -- SECURITY DEFINER and writes straight past every policy on time_shifts, so
  -- the wall has to stand in the body, not only on the table.
  if public.is_partner_user() then
    raise exception 'Not available for your account.' using errcode = '42501', hint = 'crew-clock';
  end if;
  if not _is_lead(v_actor) then
    raise exception 'Only a foreman or above can clock somebody else in.' using hint = 'crew-clock';
  end if;
  if not public._may_manage_time_for(v_actor, p_profile_id) then
    raise exception 'A foreman can clock in installers only. Ask a supervisor for this person.' using hint = 'crew-clock';
  end if;
  if not coalesce(p_talk_attested, false) then
    raise exception 'Give today''s toolbox talk first, then tick the box to say you did.' using hint = 'crew-clock';
  end if;

  -- ---- who is being clocked in -------------------------------------------
  select * into v_person from profiles where id = p_profile_id;
  if not found then
    raise exception 'That person is not on the crew list.' using hint = 'crew-clock';
  end if;
  if not coalesce(v_person.active, false) then
    raise exception 'They are not an active crew member.' using hint = 'crew-clock';
  end if;
  if coalesce(v_person.is_partner, false) then
    raise exception 'That is a builder login, not a crew member.' using hint = 'crew-clock';
  end if;

  -- ---- the job ------------------------------------------------------------
  select * into v_project from projects where id = p_project_id;
  if not found or v_project.deleted_at is not null then
    raise exception 'That job is not there any more.' using hint = 'crew-clock';
  end if;
  if v_project.status is distinct from 'active' then
    raise exception '% is not an active job, so nobody can put time on it.', v_project.job_code
      using hint = 'crew-clock';
  end if;

  -- ---- the cost code ------------------------------------------------------
  if p_cost_code_id is null then
    raise exception 'Pick a cost code before clocking anybody in.' using hint = 'crew-clock';
  end if;
  if not exists (
    select 1 from cost_codes cc where cc.id = p_cost_code_id and cc.active
  ) then
    raise exception 'That cost code is not in use any more.' using hint = 'crew-clock';
  end if;
  -- The same rule resolveClockCostCodes plays by on the phone (20260973000000):
  -- a job with its own subset allows only those codes, a job without one allows
  -- the whole active library, and the general catch-all is allowed either way
  -- so nobody is ever left with nothing valid to charge to.
  if exists (
        select 1 from project_cost_codes pcc where pcc.project_id = p_project_id
      )
     and not exists (
        select 1 from project_cost_codes pcc
         where pcc.project_id = p_project_id and pcc.cost_code_id = p_cost_code_id
      )
     and not exists (
        select 1 from cost_codes cc where cc.id = p_cost_code_id and cc.is_general
      )
  then
    raise exception 'That cost code is not one % uses.', v_project.job_code using hint = 'crew-clock';
  end if;

  -- ---- the mode -----------------------------------------------------------
  v_mode := case when p_mode in ('data', 'tracking') then p_mode else null end;
  if v_mode is not null and not (v_mode = any (v_project.allowed_modes)) then
    raise exception '% is not set up for % work.', v_project.job_code, v_mode
      using hint = 'crew-clock';
  end if;

  -- ---- are they already on the clock? -------------------------------------
  select * into v_open
    from time_shifts ts
   where ts.profile_id = p_profile_id
     and ts.status = 'open'
     and ts.clock_out_at is null
   order by ts.clock_in_at desc
   limit 1;

  if found then
    if v_open.project_id is not distinct from p_project_id then
      -- Already exactly where this call wanted them. Opening a second punch
      -- would split one day into two and double nothing but the paperwork.
      return (p_profile_id, 'already_on_this_job')::crew_clock_result;
    end if;
    select pj.job_code into v_moved_from from projects pj where pj.id = v_open.project_id;
    if not coalesce(p_move_if_elsewhere, false) then
      raise exception 'Already on %. Tick "Move anyone already on another job here" to bring them over.',
        coalesce(v_moved_from, 'another job') using hint = 'crew-clock';
    end if;
    v_outcome := 'moved_from_other_job';
  end if;

  select p.display_name into v_actor_name from profiles p where p.id = v_actor;
  v_actor_name := coalesce(v_actor_name, 'a supervisor');

  -- ---- the safety talk ----------------------------------------------------
  -- Files a group sign-in for anybody not already covered today, which is what
  -- makes the gate below pass honestly rather than being bypassed.
  perform public._file_group_toolbox_signin(p_profile_id, v_actor);

  -- ---- close whatever was running ----------------------------------------
  -- The shared close every clock_in overload calls (20260945000000): a
  -- believable punch is closed at now() and marked auto-closed; one that ran
  -- past the cap is put into needs_finish rather than given a made-up end.
  perform _close_dangling_shift(p_profile_id);

  if v_open.id is not null then
    -- Say who ended it, and log it, for the same reason the new punch does:
    -- a move is a clock-out somebody else performed.
    update time_shifts ts
       set clocked_out_by = v_actor
     where ts.id = v_open.id
       and ts.clock_out_at is not null
       and ts.clocked_out_by is null;

    insert into time_shift_edits (shift_id, edited_by, field, old_value, new_value, reason)
    select v_open.id, v_actor, 'clock_out', null, ts.clock_out_at::text,
           'clocked out by ' || v_actor_name || ' from the roster, moving them to '
             || v_project.job_code
      from time_shifts ts
     where ts.id = v_open.id
       and ts.clock_out_at is not null;
  end if;

  -- ---- the punch ----------------------------------------------------------
  insert into time_shifts
    (profile_id, project_id, cost_code_id, note, job_mode, clocked_in_by)
  values
    (p_profile_id, p_project_id, p_cost_code_id,
     nullif(btrim(p_note), ''), v_mode, v_actor)
  returning * into v_shift;

  -- ---- the audit trail, and with it the worker's own notice ---------------
  insert into time_shift_edits (shift_id, edited_by, field, old_value, new_value, reason)
  values (v_shift.id, v_actor, 'clock_in', null, v_shift.clock_in_at::text,
          'clocked in by ' || v_actor_name || ' from the roster');

  return (p_profile_id, v_outcome)::crew_clock_result;
end;
$$;
create or replace function public.clock_out_for(p_profile_id uuid)
returns crew_clock_result
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_name text;
  v_open time_shifts;
  v_shift time_shifts;
begin
  if v_actor is null then
    raise exception 'Sign in before clocking anybody out.' using hint = 'crew-clock';
  end if;
  if public.is_partner_user() then
    raise exception 'Not available for your account.' using errcode = '42501', hint = 'crew-clock';
  end if;
  if not _is_lead(v_actor) then
    raise exception 'Only a foreman or above can clock somebody else out.' using hint = 'crew-clock';
  end if;
  if not public._may_manage_time_for(v_actor, p_profile_id) then
    raise exception 'A foreman can clock out installers only. Ask a supervisor for this person.' using hint = 'crew-clock';
  end if;

  select * into v_open
    from time_shifts ts
   where ts.profile_id = p_profile_id
     and ts.clock_out_at is null
     and ts.status in ('open', 'needs_finish')
   order by ts.clock_in_at desc
   limit 1;

  if not found then
    -- Not an error and not a refusal: a bulk call sweeps up whoever is on the
    -- clock, and "they were already off" is a perfectly good thing to report.
    return (p_profile_id, 'already_out')::crew_clock_result;
  end if;

  if v_open.status = 'needs_finish' then
    -- The app already refused to guess an end for this one. Stamping now()
    -- here would be that same guess, made by somebody who was not there.
    raise exception 'Their punch ran too long to guess an end for. Set the real finish time on "Still on the clock".'
      using hint = 'crew-clock';
  end if;

  select p.display_name into v_actor_name from profiles p where p.id = v_actor;
  v_actor_name := coalesce(v_actor_name, 'a supervisor');

  update time_shifts ts
     set clock_out_at = now(),
         break_seconds = ts.break_seconds + case
           when ts.break_started_at is not null
             then greatest(0, floor(extract(epoch from (now() - ts.break_started_at)))::int)
           else 0
         end,
         break_started_at = null,
         break_type = null,
         signed_at = now(),
         status = 'submitted',
         clocked_out_by = v_actor
   where ts.id = v_open.id
  returning * into v_shift;

  insert into time_shift_edits (shift_id, edited_by, field, old_value, new_value, reason)
  values (v_shift.id, v_actor, 'clock_out', null, v_shift.clock_out_at::text,
          'clocked out by ' || v_actor_name || ' from the roster');

  return (p_profile_id, 'clocked_out')::crew_clock_result;
end;
$$;
create or replace function public.clock_in_many(
  p_profile_ids uuid[],
  p_project_id uuid,
  p_cost_code_id uuid,
  p_note text default null,
  p_mode text default null,
  p_talk_attested boolean default false,
  p_move_if_elsewhere boolean default false
)
returns setof crew_clock_result
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_hint text;
begin
  -- The whole-call refusals are checked ONCE, up front, and thrown rather than
  -- returned: "you are not allowed to do this" and "you have not said you gave
  -- the talk" are facts about the request, not fourteen separate outcomes.
  if auth.uid() is null then
    raise exception 'Sign in before clocking anybody in.' using hint = 'crew-clock';
  end if;
  if public.is_partner_user() then
    raise exception 'Not available for your account.' using errcode = '42501', hint = 'crew-clock';
  end if;
  if not _is_lead(auth.uid()) then
    raise exception 'Only a foreman or above can clock somebody else in.' using hint = 'crew-clock';
  end if;
  if not coalesce(p_talk_attested, false) then
    raise exception 'Give today''s toolbox talk first, then tick the box to say you did.' using hint = 'crew-clock';
  end if;

  for v_id in
    select distinct u from unnest(coalesce(p_profile_ids, '{}'::uuid[])) as u
  loop
    begin
      return next public.clock_in_for(
        v_id, p_project_id, p_cost_code_id, p_note, p_mode,
        p_talk_attested, p_move_if_elsewhere);
    exception when others then
      -- Only a refusal this file WROTE is repeated to a supervisor. Everything
      -- else caught here is an accident — a check constraint, a trigger, a
      -- deadlock — and sqlerrm for those is raw Postgres wording, which is the
      -- one thing an installer-facing app must never put on a screen. It is
      -- logged instead, where whoever is fixing it can read it.
      get stacked diagnostics v_hint = pg_exception_hint;
      if v_hint is distinct from 'crew-clock' then
        raise warning 'clock_in_many: unexpected error for %: % (%)',
          v_id, sqlerrm, sqlstate;
        return next (
          v_id,
          'refused:Something went wrong for this person. Try again, or clock them in from their own phone.'
        )::crew_clock_result;
      else
        return next (v_id, 'refused:' || sqlerrm)::crew_clock_result;
      end if;
    end;
  end loop;
end;
$$;
create or replace function public.clock_out_many(p_profile_ids uuid[])
returns setof crew_clock_result
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_hint text;
begin
  if auth.uid() is null then
    raise exception 'Sign in before clocking anybody out.' using hint = 'crew-clock';
  end if;
  if public.is_partner_user() then
    raise exception 'Not available for your account.' using errcode = '42501', hint = 'crew-clock';
  end if;
  if not _is_lead(auth.uid()) then
    raise exception 'Only a foreman or above can clock somebody else out.' using hint = 'crew-clock';
  end if;

  for v_id in
    select distinct u from unnest(coalesce(p_profile_ids, '{}'::uuid[])) as u
  loop
    begin
      return next public.clock_out_for(v_id);
    exception when others then
      -- Same rule as clock_in_many: our own sentence, or one generic line.
      get stacked diagnostics v_hint = pg_exception_hint;
      if v_hint is distinct from 'crew-clock' then
        raise warning 'clock_out_many: unexpected error for %: % (%)',
          v_id, sqlerrm, sqlstate;
        return next (
          v_id,
          'refused:Something went wrong for this person. Try again, or clock them out from their own phone.'
        )::crew_clock_result;
      else
        return next (v_id, 'refused:' || sqlerrm)::crew_clock_result;
      end if;
    end;
  end loop;
end;
$$;

-- ---- Job stages: readable by the whole crew
-- An installer's job summary shows how far along the job is. Labour targets
-- and the change history stay foreman and up (their policies are untouched).
drop policy if exists stage_progress_read on public.project_stage_progress;
create policy stage_progress_read on public.project_stage_progress for select to authenticated
using (not public.is_partner_user() and exists (select 1 from public.projects p where p.id = project_id and p.deleted_at is null));
