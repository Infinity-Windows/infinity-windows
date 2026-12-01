// Job scopes: a foreman's standing notes on a job, read by the whole crew
// (supabase/migrations/20261201020000_job_scopes.sql).
import { isMissingFunction, isMissingTable } from "./schemaErrors";
import { supabase } from "./supabase";

export interface JobScope {
  id: string;
  body: string;
  created_by: string | null;
  author_name: string | null;
  created_at: string;
}

/** The job's scopes, newest first. Empty while the table has not reached this database. */
export async function listJobScopes(projectId: string): Promise<JobScope[]> {
  const { data, error } = await supabase.from("job_scopes")
    .select("id, body, created_by, author_name, created_at")
    .eq("project_id", projectId).is("removed_at", null)
    .order("created_at", { ascending: false }).limit(100);
  if (isMissingTable(error, "job_scopes")) return [];
  if (error) throw error;
  return data as JobScope[];
}

/** When this person last opened the job's scopes, or null if never. */
export async function jobScopesSeenAt(projectId: string, profileId: string): Promise<string | null> {
  const { data, error } = await supabase.from("job_scope_reads").select("seen_at")
    .eq("project_id", projectId).eq("profile_id", profileId).maybeSingle();
  if (isMissingTable(error, "job_scope_reads")) return null;
  if (error) throw error;
  return data?.seen_at ?? null;
}

/** Scopes written by someone else since this person last looked. */
export const unreadJobScopes = (scopes: readonly JobScope[], seenAt: string | null | undefined, profileId: string) =>
  scopes.filter(scope => scope.created_by !== profileId && (!seenAt || scope.created_at > seenAt)).length;

async function call(name: string, args: Record<string, unknown>) {
  const { error } = await supabase.rpc(name, args);
  if (isMissingFunction(error)) throw new Error("Job scopes are not switched on yet. Try again in a little while.");
  if (error) throw error;
}
export const addJobScope = (projectId: string, body: string) => call("add_job_scope", { p_project_id: projectId, p_body: body });
export const removeJobScope = (id: string) => call("remove_job_scope", { p_id: id });
export const markJobScopesSeen = (projectId: string) => call("mark_job_scopes_seen", { p_project_id: projectId });
