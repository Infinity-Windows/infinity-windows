// The Data page organizes clocked labor by activity timer, not by the cost
// code picked at clock-in (Ammon, 2026-12-09): the Workday clocks people in
// with no cost code, so that grouping had gone to one "No cost code" row.
//
// The job tables group clock records, so each timer is handed to them shaped
// as one, keyed by its activity. Clocked time stays the total: whatever a
// job's clock holds beyond its timers is one "no timer running" row.
import type { TimeShift } from "../../lib/timeclock";
import { ACTIVITY_SPANISH } from "../../../../supabase/functions/_shared/activityNames";
import type { ActivityRow } from "./activityRows";

const CURRENT = new Set(Object.keys(ACTIVITY_SPANISH));
export const UNTIMED = "untimed";
/** Tracked before the Workday's activity timers: the unit sheet's sessions and
 * phases, and stage names the Workday no longer offers. Shown in its own
 * colour, and it falls out of view as the date range moves on. */
export const isOldTracking = (row: Pick<ActivityRow, "sourceTable" | "activity">) =>
  row.sourceTable !== "custom_work_sessions" || !CURRENT.has(row.activity);
export const trackingOf = (id: string) => (id.startsWith("old:") ? "old" : id === UNTIMED ? "untimed" : undefined);

export function activityShifts(timers: ActivityRow[], clocked: TimeShift[]): TimeShift[] {
  const base = { break_seconds: 0, break_started_at: null, injured: null, time_confirmed: null, status: "approved" as const };
  const jobOf = new Map(clocked.map((shift) => [shift.project_id ?? "", shift]));
  const timed = new Map<string, number>();
  const out: TimeShift[] = [];
  for (const row of timers) {
    const end = Date.parse(row.ended);
    if (!(row.seconds > 0) || !Number.isFinite(end)) continue;
    const job = row.jobId ?? "", old = isOldTracking(row);
    timed.set(job, (timed.get(job) ?? 0) + row.seconds);
    out.push({ ...base, id: `timer:${row.id}`, profile_id: row.personId ?? "", project_id: job || null,
      cost_code_id: (old ? "old:" : "now:") + row.activity,
      cost_codes: { code: row.activity, label: old ? `${row.activity} · older tracking` : row.activity },
      projects: jobOf.get(job)?.projects, profiles: { display_name: row.person },
      clock_in_at: new Date(end - row.seconds * 1000).toISOString(), clock_out_at: row.ended, created_at: row.started } as unknown as TimeShift);
  }
  for (const job of new Set(clocked.map((shift) => shift.project_id ?? ""))) {
    const shifts = clocked.filter((shift) => (shift.project_id ?? "") === job && shift.clock_out_at && shift.status !== "voided");
    const worked = (shift: TimeShift) => Math.max(0, (Date.parse(shift.clock_out_at!) - Date.parse(shift.clock_in_at)) / 1000 - (shift.break_seconds || 0));
    const seconds = shifts.reduce((sum, shift) => sum + (worked(shift) || 0), 0) - (timed.get(job) ?? 0);
    if (!shifts.length || seconds < 60) continue;
    const last = shifts.reduce((a, b) => (a.clock_out_at! > b.clock_out_at! ? a : b));
    out.push({ ...base, id: `${UNTIMED}:${job}`, profile_id: "", project_id: job || null, cost_code_id: UNTIMED,
      cost_codes: { code: UNTIMED, label: "Clocked, no timer running" }, projects: last.projects,
      clock_in_at: new Date(Date.parse(last.clock_out_at!) - seconds * 1000).toISOString(), clock_out_at: last.clock_out_at, created_at: last.created_at } as unknown as TimeShift);
  }
  // A clock still running has no end to divide yet: it shows as it is.
  for (const shift of clocked) if (!shift.clock_out_at && shift.status !== "voided")
    out.push({ ...shift, cost_code_id: UNTIMED, cost_codes: { code: UNTIMED, label: "Clocked, no timer running" } } as unknown as TimeShift);
  return out;
}
