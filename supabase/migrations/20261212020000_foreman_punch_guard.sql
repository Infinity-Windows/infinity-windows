-- The timecard trigger still refused the void_shift and restore_shift calls
-- allowed by 20261204000000. Keep the 20261012000000 guard, with one
-- exception for those audited transitions on a foreman's editable punches.
-- Hard deletes, direct writes and approval rules retain their prior checks.
create or replace function public.guard_timecard_role_boundary()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
declare v_target uuid; v_approval_only boolean;
begin
  if auth.uid() is null then
    if current_user in ('authenticated','anon') then raise exception 'Sign in to change time.'; end if;
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  if public.is_partner_user() then raise exception 'A crew login is required.'; end if;
  if tg_op='DELETE' then
    if not _is_supervisor(auth.uid()) then raise exception 'Only supervisors may remove time.'; end if;
    return old;
  end if;
  v_target := new.profile_id;
  if tg_op='UPDATE' then
    if new.profile_id is distinct from old.profile_id then raise exception 'A punch cannot be moved to another person.'; end if;
    if (new.status='voided' or old.status='voided') and not _is_supervisor(auth.uid()) then
      -- The two SECURITY DEFINER functions record the reason and audit trail.
      -- A direct edit by a foreman must still fail, even on their own time.
      if current_user in ('authenticated','anon')
         or public.can_edit_timecard(v_target) is not true
         or ((
           old.status <> 'voided' and new.status = 'voided'
           and new.voided_by = auth.uid() and new.voided_at is not null
           and btrim(new.voided_reason) <> ''
         ) or (
           old.status = 'voided'
           and new.status = case when old.clock_out_at is null then 'open' else 'submitted' end
           and new.voided_by is null and new.voided_at is null and new.voided_reason is null
         )) is not true then
        raise exception 'Use the timecard editor to remove or restore eligible punches.';
      end if;
    end if;
    v_approval_only := (to_jsonb(new)-array['status','approved_by','approved_at','rejected_by','rejected_at','reject_reason'])
      is not distinct from (to_jsonb(old)-array['status','approved_by','approved_at','rejected_by','rejected_at','reject_reason']);
    if v_approval_only and new.status in ('approved','rejected') then
      if current_user in ('authenticated','anon') or not public.can_approve_timecard(v_target) then
        raise exception 'Use weekly review to approve time.';
      end if;
      return new;
    end if;
    -- A direct REST edit cannot keep an old approval on changed hours or
    -- forge an approver. The reviewed RPCs own approval transitions.
    if current_user in ('authenticated','anon') and
      (new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at
        or new.status='approved') then raise exception 'Use the timecard editor to change approved time.'; end if;
  elsif new.status='approved' and current_user in ('authenticated','anon') then
    raise exception 'Use weekly review to approve time.';
  end if;
  if v_target<>auth.uid() and not public.can_edit_timecard(v_target) then
    raise exception 'Foremen may edit their own time and installers; supervisor time requires a supervisor.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_timecard_role_boundary() from public, anon, authenticated;
