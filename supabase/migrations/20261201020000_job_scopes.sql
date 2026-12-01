-- Job scopes: a foreman's standing notes on a job, for the whole crew.
--
-- Ammon's name for the critical items and announcements a job carries: what
-- the builder insists on, where to park, which elevation is on hold. They sat
-- in group texts and were lost by the next day. A scope is a piece of text a
-- foreman or above writes on a job; it stays on the job's Workday for
-- everyone on the crew to read until a foreman removes it, and each person
-- sees how many they have not read yet (Matt, 2026-12-01).
--
-- Different from job_notes, which anyone writes and which scroll by as a
-- history: a scope is authored by a lead and is meant to stay put.

create table public.job_scopes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  -- Unlinked, not blocked, if the author's account is ever deleted, as
  -- job_notes.author_id is; the name below stays on the row.
  created_by uuid references public.profiles(id) on delete set null,
  -- Kept on the row, as job_notes does: the crew may not read each other's profiles.
  author_name text,
  created_at timestamptz not null default now(),
  -- Removed scopes are kept, not deleted: what the crew was told is a record.
  removed_at timestamptz,
  removed_by uuid references public.profiles(id) on delete set null
);
create index job_scopes_job on public.job_scopes (project_id, created_at desc) where removed_at is null;

-- When each person last opened a job's scopes. Unread = written since then, by someone else.
create table public.job_scope_reads (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (profile_id, project_id)
);

-- A flag on a unit is a scope that names the unit. The reason is written once,
-- in the scope, where the whole crew already reads; the unit's tile only shows
-- that it is flagged. One scope can name several units, so the same problem
-- on a second unit joins the first flag instead of repeating it (Matt,
-- 2026-12-01). Removing the scope lifts the flag from all of them.
create table public.job_scope_units (
  scope_id uuid not null references public.job_scopes(id) on delete cascade,
  opening_id uuid not null references public.project_openings(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  primary key (scope_id, opening_id)
);
create index job_scope_units_job on public.job_scope_units (project_id);

alter table public.job_scopes enable row level security;
alter table public.job_scope_units enable row level security;
revoke all on public.job_scope_units from public, anon, authenticated;
grant select on public.job_scope_units to authenticated;
create policy job_scope_units_crew_read on public.job_scope_units
  for select to authenticated using (not public.is_partner_user());
alter table public.job_scope_reads enable row level security;
revoke all on public.job_scopes from public, anon, authenticated;
revoke all on public.job_scope_reads from public, anon, authenticated;
-- Reading is direct; every write goes through the functions below.
grant select on public.job_scopes, public.job_scope_reads to authenticated;
create policy job_scopes_crew_read on public.job_scopes
  for select to authenticated using (not public.is_partner_user());
create policy job_scope_reads_own on public.job_scope_reads
  for select to authenticated using (not public.is_partner_user() and profile_id = auth.uid());

-- search_path is public here, not empty: _is_lead() is a plain SQL function
-- that names `profiles` unqualified, and an empty path under these definers
-- fails it ("relation profiles does not exist", practice run of 2026-12-01).
create function public.add_job_scope(p_project_id uuid, p_body text, p_opening_ids uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor uuid := auth.uid();
  made uuid;
begin
  if actor is null or public.is_partner_user() or not public._is_lead(actor) then
    raise exception 'Only a foreman or above can add a job scope.' using errcode = '42501';
  end if;
  if nullif(btrim(p_body), '') is null then
    raise exception 'Write the scope before saving it.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.projects where id = p_project_id and deleted_at is null) then
    raise exception 'That job is unavailable.' using errcode = '22023';
  end if;
  insert into public.job_scopes (project_id, body, created_by, author_name)
  values (p_project_id, btrim(p_body), actor, (select display_name from public.profiles where id = actor))
  returning id into made;
  -- The units this scope flags, when it is written from a unit.
  insert into public.job_scope_units (scope_id, opening_id, project_id)
  select made, o.id, p_project_id from public.project_openings o
  where o.id = any(coalesce(p_opening_ids, '{}')) and o.project_id = p_project_id and o.removed_at is null;
  if (select count(*) from public.job_scope_units where scope_id = made)
      <> (select count(distinct x) from unnest(coalesce(p_opening_ids, '{}')) x) then
    raise exception 'That unit is no longer on the job.' using errcode = '22023';
  end if;
  return made;
end;
$$;

create function public.remove_job_scope(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or public.is_partner_user() or not public._is_lead(actor) then
    raise exception 'Only a foreman or above can remove a job scope.' using errcode = '42501';
  end if;
  update public.job_scopes set removed_at = now(), removed_by = actor where id = p_id and removed_at is null;
end;
$$;

-- Add a unit to a flag that already exists, or take it off.
create function public.set_job_scope_unit(p_scope_id uuid, p_opening_id uuid, p_flagged boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor uuid := auth.uid();
  job uuid;
begin
  if actor is null or public.is_partner_user() or not public._is_lead(actor) then
    raise exception 'Only a foreman or above can flag a unit.' using errcode = '42501';
  end if;
  if not p_flagged then
    delete from public.job_scope_units where scope_id = p_scope_id and opening_id = p_opening_id;
    return;
  end if;
  select project_id into job from public.job_scopes where id = p_scope_id and removed_at is null;
  if job is null or not exists (select 1 from public.project_openings
      where id = p_opening_id and project_id = job and removed_at is null) then
    raise exception 'That flag or unit is no longer on the job.' using errcode = '22023';
  end if;
  insert into public.job_scope_units (scope_id, opening_id, project_id) values (p_scope_id, p_opening_id, job)
  on conflict do nothing;
end;
$$;

-- Stamped by the server's clock, so a phone running ahead cannot hide tomorrow's scope.
create function public.mark_job_scopes_seen(p_project_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or public.is_partner_user() then
    raise exception 'Sign in to read job scopes.' using errcode = '42501';
  end if;
  insert into public.job_scope_reads (profile_id, project_id) values (actor, p_project_id)
  on conflict (profile_id, project_id) do update set seen_at = now();
end;
$$;

revoke all on function public.add_job_scope(uuid, text, uuid[]), public.remove_job_scope(uuid), public.set_job_scope_unit(uuid, uuid, boolean), public.mark_job_scopes_seen(uuid) from public, anon;
grant execute on function public.add_job_scope(uuid, text, uuid[]), public.remove_job_scope(uuid), public.set_job_scope_unit(uuid, uuid, boolean), public.mark_job_scopes_seen(uuid) to authenticated;

-- A QA test login may only write on a sandbox job; arm that fence for the
-- tables this file adds (scripts/test_sandbox_guard.py requires it here).
select public.attach_sandbox_guards();
