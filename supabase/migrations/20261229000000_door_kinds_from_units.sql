-- The job header says which doors a job has: "8 doors (5 sliders, 3 swing)".
-- It read that only from the mark's spec, and a door built or imported with its
-- configuration on the unit feeds a spec that says 'other', so the header said
-- "not stated" over doors whose card names them (Watts and Richardson,
-- 2026-12-29). The unit's own configuration now answers first, as its kind
-- already does. Overhead doors get their own count.
--
-- doors_overhead is LAST. Do not reorder the columns or insert one in the
-- middle; the replace would be refused.
create or replace view public.project_scope_counts
  with (security_invoker = true)
as
select
  p.id                                                                  as project_id,
  count(o.id)                                                           as openings,
  count(o.id) filter (where o.status = 'installed')                     as installed,
  count(o.id) filter (where k.kind = 'window')                          as windows,
  count(o.id) filter (where k.kind = 'door')                            as doors,
  count(o.id) filter (where k.kind = 'door' and d.kind = 'slider') as door_sliders,
  count(o.id) filter (where k.kind = 'door' and d.kind = 'french') as door_french,
  count(o.id) filter (where k.kind = 'door' and d.kind = 'bifold') as door_bifold,
  count(o.id) filter (where k.kind = 'door' and d.kind = 'swing')  as door_swing,
  count(o.id) filter (where k.kind = 'door' and d.kind = 'other')  as door_other,
  count(o.id) filter (
    where k.kind is null
       or k.kind not in ('window', 'door', 'curtain_wall', 'storefront'))             as unknown_units,
  count(o.id) filter (where k.kind = 'curtain_wall')                    as curtain_walls,
  count(o.id) filter (where k.kind = 'storefront')                      as storefronts,
  count(o.id) filter (where k.kind = 'door' and d.kind = 'overhead')    as doors_overhead
from public.projects p
left join public.project_openings o
  on o.project_id = p.id
left join lateral (
  select ms.unit_kind, ms.door_kind
    from public.project_mark_specs ms
   where ms.project_id = p.id
     and upper(ms.mark_code) = upper(public.mark_base(coalesce(
           nullif(btrim(o.unit_details ->> 'sourceMark'), ''),
           o.opening_code)))
   order by ms.confirmed desc, ms.updated_at desc
   limit 1
) s on true
-- Always exactly one row, so it never drops a job or an opening.
cross join lateral (
  select coalesce(nullif(o.unit_details ->> 'kind', ''), s.unit_kind) as kind
) k
-- What the unit itself says it is, in the words the card and the import save;
-- then its mark's spec. A door neither of them describes stays 'other'.
cross join lateral (
  select case
    when o.unit_details ->> 'configuration' ~* 'overhead'        then 'overhead'
    when o.unit_details ->> 'configuration' ~* 'french'          then 'french'
    when o.unit_details ->> 'configuration' ~* 'bi-?fold|folding' then 'bifold'
    when o.unit_details ->> 'configuration' ~* 'slid'            then 'slider'
    when o.unit_details ->> 'configuration' ~* 'swing'           then 'swing'
    else coalesce(s.door_kind, 'other')
  end as kind
) d
group by p.id;

comment on view public.project_scope_counts is
  'One row per job: openings, installed, windows, doors, doors by kind, units of unknown kind, curtain walls and storefronts. A unit''s own kind (unit_details.kind) wins over its mark''s spec; so does the door kind its configuration names, and door kinds count only for a unit that is a door. SECURITY INVOKER - counts are computed under the reader''s own RLS, so a hidden job cannot show up as a number.';

-- A replaced view keeps its grants; restated so this file says who reads it.
revoke all on public.project_scope_counts from public, anon;
grant select on public.project_scope_counts to authenticated, service_role;
