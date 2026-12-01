-- Probe for 20261201020000_job_scopes.sql, on the sandbox job: a foreman adds
-- a scope, an installer reads it and cannot add or remove one, reading it
-- clears the installer's unread, and a removed scope leaves the list.
-- Everything is rolled back by the batch.
do $$
declare
  v_foreman uuid;
  v_installer uuid;
  v_job uuid;
  v_scope uuid;
  v_n int;
begin
  perform pg_temp.dry_run_as_system();
  v_foreman := pg_temp.dry_run_pick('foreman');
  v_installer := pg_temp.dry_run_pick('installer');
  v_job := pg_temp.dry_run_sandbox_job();

  perform pg_temp.dry_run_act_as(v_installer);
  perform pg_temp.dry_run_expect_error('an installer cannot add a scope',
    format('select public.add_job_scope(%L, %L)', v_job, 'Dry run scope'), 'Only a foreman');
  perform pg_temp.dry_run_expect_error('an installer cannot insert a scope directly',
    format('insert into public.job_scopes (project_id, body, created_by) values (%L, %L, %L)', v_job, 'Dry run scope', v_installer), '');

  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_act_as(v_foreman);
  perform pg_temp.dry_run_expect_error('an empty scope is refused',
    format('select public.add_job_scope(%L, %L)', v_job, '   '), 'Write the scope');
  v_scope := public.add_job_scope(v_job, '  Dry run scope  ');

  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('the scope is saved trimmed, with its author',
    (select body = 'Dry run scope' and created_by = v_foreman from public.job_scopes where id = v_scope), v_scope::text);

  perform pg_temp.dry_run_act_as(v_installer);
  -- A testing job is hidden from installers by design, so read by id.
  select count(*) into v_n from public.job_scopes where id = v_scope and removed_at is null;
  perform pg_temp.dry_run_check('an installer reads the scope', v_n = 1, v_n::text);
  select count(*) into v_n from public.job_scopes s where s.id = v_scope and s.created_at > coalesce(
    (select seen_at from public.job_scope_reads r where r.project_id = v_job and r.profile_id = v_installer), '-infinity');
  perform pg_temp.dry_run_check('it is unread before the installer opens the scopes', v_n = 1, v_n::text);
  perform public.mark_job_scopes_seen(v_job);
  perform public.mark_job_scopes_seen(v_job);
  select count(*) into v_n from public.job_scope_reads where project_id = v_job;
  perform pg_temp.dry_run_check('the installer sees one read row, their own', v_n = 1, v_n::text);
  select count(*) into v_n from public.job_scopes s where s.id = v_scope and s.created_at > (
    select seen_at from public.job_scope_reads r where r.project_id = v_job and r.profile_id = v_installer);
  perform pg_temp.dry_run_check('opening the scopes clears the unread', v_n = 0, v_n::text);
  perform pg_temp.dry_run_expect_error('an installer cannot remove a scope',
    format('select public.remove_job_scope(%L)', v_scope), 'Only a foreman');

  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_act_as(v_foreman);
  perform public.remove_job_scope(v_scope);
  perform pg_temp.dry_run_as_system();
  perform pg_temp.dry_run_check('a removed scope is kept and marked, not deleted',
    (select removed_at is not null and removed_by = v_foreman from public.job_scopes where id = v_scope), v_scope::text);
end $$;
