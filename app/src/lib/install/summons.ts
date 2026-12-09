// Summon (owner, 2026-08-14): call up to 8 helpers onto a heavy window.
// Calling and answering are retired from the app (owner's feature review,
// 2026-12-02), so nothing here writes any more. What is left is what other
// screens still read: the Dispatch board's strip of calls still open on the
// server, and the "who is on the clock" reads that Need-a-job and the
// missed-unit ring borrow for their audiences.

import { supabase } from "../supabase";
import { filterToLiveProjects } from "../liveProjects";

export interface Summon {
  id: string;
  project_id: string;
  /** The window this call for hands hangs off — or null for a JOB-level call
   * for hands (job-level-summons slice 4, 2026-09-03): a tracking job has no
   * openings, so "come help me carry this" attaches to the job itself, with
   * `where_note` standing in for the window. */
  opening_id: string | null;
  requested_by: string;
  needed: number;
  status: "open" | "covered" | "closed";
  created_at: string;
  closed_at: string | null;
  /** When the hands are needed. Null = "now" (pre-ETA summons). */
  needed_at?: string | null;
  /** Optional plain-words why ("second story, no elevator"). */
  note?: string | null;
  /** "Where I am on the job" — a job-level call for hands has no window, so
   * this says where to walk to ("north side, second floor"). Null on a window
   * summon: the opening already says where (job-level-summons slice 4). */
  where_note?: string | null;
  requester?: { display_name: string | null } | null;
  /** Embedded for the landing strip — absent on older reads, so optional. */
  project?: { job_code: string | null } | null;
  opening?: { opening_code: string | null } | null;
  helpers?: Pick<SummonHelper, "profile_id" | "completed_at" | "canceled_at">[] | null;
  /** Who said they can't come — read so a decline can take the row off
   * their own screen. Absent on older reads, so optional. */
  declines?: Pick<SummonDecline, "profile_id">[] | null;
}

export interface SummonHelper {
  id: string;
  summon_id: string;
  profile_id: string;
  joined_at: string;
  completed_at: string | null;
  /** Backed out ("Can't make it") — seat reopened, points reversed. */
  canceled_at?: string | null;
  minutes: number | null;
  helper?: { display_name: string | null } | null;
}

/** Said "can't help" — informational only, no points, no seat effects. */
export interface SummonDecline {
  summon_id: string;
  profile_id: string;
  created_at: string;
  decliner?: { display_name: string | null } | null;
}

function isMissingTableError(e: { code?: string; message?: string } | null): boolean {
  return Boolean(
    e && (e.code === "42P01" || /relation .* does not exist/i.test(e.message ?? "")),
  );
}

const SUMMON_SELECT =
  "*, requester:profiles!summons_requested_by_fkey(display_name), project:projects(job_code), opening:project_openings(opening_code), helpers:summon_helpers(profile_id, completed_at, canceled_at), declines:summon_declines(profile_id)";

/** Live (open/covered) summons on a job — the Dispatch board's indicator. */
export async function listLiveSummons(projectId: string): Promise<Summon[]> {
  const { data, error } = await supabase
    .from("summons")
    .select(SUMMON_SELECT)
    .eq("project_id", projectId)
    .in("status", ["open", "covered"])
    .order("created_at");
  if (isMissingTableError(error)) return [];
  if (error) throw error;
  return filterToLiveProjects((data ?? []) as unknown as Summon[]);
}

/** One person on the clock (job-level-summons slice 4). `jobCode` is null on
 * the same-job read — everyone is on the one job — and carries the job code on
 * the anywhere read, where it says where a person is. */
export interface ClockedInPerson {
  profileId: string;
  displayName: string | null;
  jobCode: string | null;
}

interface OpenShiftRow {
  profile_id: string;
  worker?: { display_name: string | null } | null;
  project?: { job_code: string | null } | null;
}

/**
 * Everyone with an OPEN shift on THIS job right now — written as the audience
 * of a job-level call for hands (job-level-summons slice 4), read today by the
 * missed-unit ring (missedUnit.ts). This is NOT listRoster — that is the
 * SCHEDULED crew, which is the wrong set: someone scheduled but not yet on the
 * clock is not on site, and someone clocked into a DIFFERENT job is not here
 * to look. The `status = 'open'` + `clock_out_at is null` pair is the same
 * "genuinely on the clock" test getOpenShift uses.
 */
export async function listClockedInOnJob(projectId: string): Promise<ClockedInPerson[]> {
  const { data, error } = await supabase
    .from("time_shifts")
    .select("profile_id, worker:profiles!profile_id(display_name)")
    .eq("project_id", projectId)
    .eq("status", "open")
    .is("clock_out_at", null);
  if (isMissingTableError(error)) return [];
  if (error) throw error;
  return dedupeClockedIn((data ?? []) as unknown as OpenShiftRow[]);
}

/**
 * Everyone clocked in ANYWHERE right now, each with the job they are on —
 * written for the call-for-hands reach-further picker (job-level-summons
 * slice 4), read today by "Need a job for this?" (needJob.ts) to find the
 * leads who are actually working.
 */
export async function listClockedInAnywhere(): Promise<ClockedInPerson[]> {
  const { data, error } = await supabase
    .from("time_shifts")
    .select("profile_id, worker:profiles!profile_id(display_name), project:projects(job_code)")
    .eq("status", "open")
    .is("clock_out_at", null);
  if (isMissingTableError(error)) return [];
  if (error) throw error;
  return dedupeClockedIn((data ?? []) as unknown as OpenShiftRow[]);
}

/** One row per person, not per shift — the audience is a set of people. A
 * person should never hold two open shifts, but the read must be a set even
 * if the data ever isn't. `jobCode` rides along when the row carries a project
 * embed (the anywhere read); the same-job read leaves it null. */
function dedupeClockedIn(rows: readonly OpenShiftRow[]): ClockedInPerson[] {
  const seen = new Map<string, ClockedInPerson>();
  for (const r of rows) {
    if (!r.profile_id || seen.has(r.profile_id)) continue;
    seen.set(r.profile_id, {
      profileId: r.profile_id,
      displayName: r.worker?.display_name ?? null,
      jobCode: r.project?.job_code ?? null,
    });
  }
  return [...seen.values()];
}
