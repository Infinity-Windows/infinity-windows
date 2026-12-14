-- The app's location ping and a timer start deadlocked (forge-dev, 2026-12-10).
-- custom_work_command takes the person's advisory lock, then the shift row.
-- touch_shift_location updated the shift row first, and the row's
-- service_follow_shift trigger then asked for the same advisory lock. A timer
-- started right after a clock-in or job switch met the ping and was refused.
-- Fix: the ping takes the advisory lock first, the same order as every timer.
create or replace function public.touch_shift_location(
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m double precision default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in before the app can save where you are.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text,7281));

  update time_shifts
     set last_seen_at = now(),
         -- A fix we do not have must not erase the one we do.
         last_seen_lat = coalesce(p_lat, last_seen_lat),
         last_seen_lng = coalesce(p_lng, last_seen_lng),
         -- The accuracy moves WITH the point, and only with it.
         last_seen_accuracy_m = case
           when p_lat is not null and p_lng is not null then p_accuracy_m
           else last_seen_accuracy_m
         end
   where profile_id = v_uid
     and status = 'open'
     and clock_out_at is null
  returning id into v_id;

  return v_id;
end;
$function$;
