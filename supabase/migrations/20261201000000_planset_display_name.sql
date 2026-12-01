-- Give a planset a name people can read.
--
-- The crew can now open a job's plansets from the Workday, and what they saw
-- as each one's name was its file path: an upload timestamp, the supplier's
-- file name, the extension (Ammon, 2026-12-01). The app now shows a short
-- default ("Window specs", "Building plans") and lets a foreman or the office
-- give a planset its own name. This column holds that name; null means the
-- default.
--
-- No new policy: project_plansets is already readable and writable by every
-- signed-in person who is not a partner (20260950000000), and the app only
-- offers the rename to foreman and above.
alter table public.project_plansets
  add column if not exists display_name text
  constraint project_plansets_display_name_ck
    check (display_name is null or char_length(btrim(display_name)) between 1 and 60);
