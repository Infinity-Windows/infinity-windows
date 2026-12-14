-- Coming back from a break restarts the activity the break stopped (Matt,
-- 2026-12-10). Until now custom work waited for a tap on Current Work, so a
-- break ended by R2, by text or on a second device left the timer stopped.
-- Done here, on the shift itself, so every way of ending a break behaves alike.
create or replace function public.custom_work_follow_shift()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  finish_at timestamptz;
  back_at timestamptz;
  clock_gap constant interval := interval '2 minutes';
begin
  update public.custom_work_sessions set shift_status=new.status,
    review_required=review_required or new.status in ('needs_finish','rejected','voided') or project_id is distinct from new.project_id
      or started_at<new.clock_in_at-clock_gap
      or (ended_at is not null and new.clock_out_at is not null and ended_at>new.clock_out_at+clock_gap)
    where shift_id=new.id;
  finish_at:=coalesce(new.clock_out_at,new.break_started_at);
  if finish_at is null and new.status<>'open' then finish_at:=now(); end if;
  if finish_at is not null then
    update public.custom_work_sessions set review_required=review_required or started_at>finish_at+clock_gap,ended_at=greatest(started_at,finish_at),end_reason=case when new.break_started_at is not null and new.clock_out_at is null then 'break' when new.status in ('needs_finish','rejected','voided') then 'needs_review' else 'clock_out' end,revision=revision+1 where shift_id=new.id and ended_at is null;
  end if;
  if old.break_started_at is not null and new.break_started_at is null and new.clock_out_at is null and new.status='open' then
    -- The same per-person lock every timer start takes: never two running timers.
    perform pg_advisory_xact_lock(hashtextextended(new.profile_id::text,7281));
    -- The break's recorded length says when they came back; fall back to now.
    back_at:=case when new.break_seconds>coalesce(old.break_seconds,0)
      then least(now(),old.break_started_at+make_interval(secs=>new.break_seconds-coalesce(old.break_seconds,0))) else now() end;
    insert into public.custom_work_sessions(id,profile_id,shift_id,project_id,unit_id,kind,participation,stage,description,started_at,shift_status)
    select gen_random_uuid(),s.profile_id,s.shift_id,s.project_id,s.unit_id,s.kind,s.participation,s.stage,s.description,greatest(back_at,s.ended_at),new.status
    from public.custom_work_sessions s
    where s.shift_id=new.id and s.end_reason='break' and s.ended_at>=old.break_started_at
      and s.workday_done_at is null and s.archived_at is null
      and not exists(select 1 from public.custom_work_sessions o where o.profile_id=new.profile_id and o.ended_at is null)
    order by s.ended_at desc limit 1;
  end if;
  return new;
end; $function$;
