// Job scopes: a foreman's standing notes on a job, read by the whole crew
// (supabase/migrations/20261201020000_job_scopes.sql).
import { useQuery } from "@tanstack/react-query";
import { isMissingFunction, isMissingTable } from "./schemaErrors";
import { supabase } from "./supabase";

export interface JobScope {
  id: string;
  body: string;
  created_by: string | null;
  author_name: string | null;
  created_at: string;
  /** The units this scope flags. Empty for an ordinary scope. */
  unit_ids: string[];
}

/** The job's scopes, newest first. Empty while the table has not reached this database. */
export async function listJobScopes(projectId: string): Promise<JobScope[]> {
  const { data, error } = await supabase.from("job_scopes")
    .select("id, body, created_by, author_name, created_at, job_scope_units(opening_id)")
    .eq("project_id", projectId).is("removed_at", null)
    .order("created_at", { ascending: false }).limit(100);
  if (isMissingTable(error, "job_scopes")) return [];
  if (error) throw error;
  return (data ?? []).map(({ job_scope_units, ...scope }) => ({ ...scope, unit_ids: (job_scope_units ?? []).map(unit => unit.opening_id as string) }));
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
/** `unitIds` makes the scope a flag on those units. */
export const addJobScope = (projectId: string, body: string, unitIds: string[] = []) =>
  call("add_job_scope", { p_project_id: projectId, p_body: body, p_opening_ids: unitIds });
export const setJobScopeUnit = (scopeId: string, unitId: string, flagged: boolean) =>
  call("set_job_scope_unit", { p_scope_id: scopeId, p_opening_id: unitId, p_flagged: flagged });
export const removeJobScope = (id: string) => call("remove_job_scope", { p_id: id });
export const markJobScopesSeen = (projectId: string) => call("mark_job_scopes_seen", { p_project_id: projectId });

/** The ids of the job's flagged units, for the flag on a tile. */
export function useFlaggedUnits(projectId: string, enabled = true) {
  const scopes = useQuery({ enabled: enabled && !!projectId, queryKey: ["jobScopes", projectId], queryFn: () => listJobScopes(projectId), refetchInterval: 60_000 });
  return new Set((scopes.data ?? []).flatMap(scope => scope.unit_ids));
}
