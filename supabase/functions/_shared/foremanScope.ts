import { dateInZone, midnightInZone } from "./askReporting.ts";

// Ask reads through the caller's client. A project list, a unit assignment
// or a draft schedule alone does not establish a foreman's job.
interface Reader {
  // deno-lint-ignore no-explicit-any
  from?(table: string): any;
}
interface Shift { project_id: string; clock_in_at: string; clock_out_at: string | null; status: string }

export async function foremanJobs(client: Reader, me: string, zone: string, today: string): Promise<string[]> {
  if (!client.from || !me) throw new Error("Could not check your jobs.");
  const next = new Date(Date.parse(today + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
  const start = midnightInZone(today, zone);
  const bookings = client.from("schedule_assignments")
    .select("project_id,schedule_assignment_members!inner(profile_id)", { count: "exact" })
    .eq("status", "published").eq("schedule_assignment_members.profile_id", me)
    .lte("start_date", today).gte("end_date", today);
  const shifts = client.from("time_shifts").select("project_id,clock_in_at,clock_out_at,status", { count: "exact" })
    .eq("profile_id", me).neq("status", "voided").lt("clock_in_at", midnightInZone(next, zone))
    .or("clock_out_at.is.null,clock_out_at.gt." + start);
  const [scheduled, worked] = await Promise.all([bookings, shifts]);
  for (const q of [scheduled, worked]) {
    if (q.error || !Array.isArray(q.data) || q.count > q.data.length) throw new Error("Could not check your jobs.");
  }
  const jobs = new Set<string>(scheduled.data.flatMap((row: { project_id: string | null }) => row.project_id ?? []));
  for (const row of worked.data as Shift[]) {
    if (!row.project_id || row.status === "voided" || Date.parse(row.clock_in_at) > Date.now()) continue;
    // Only a real open shift can cross midnight without a recorded end.
    if (!row.clock_out_at && row.status !== "open" && dateInZone(row.clock_in_at, zone) !== today) continue;
    if (row.clock_out_at && Date.parse(row.clock_out_at) <= Date.parse(row.clock_in_at)) continue;
    jobs.add(row.project_id);
  }
  return [...jobs];
}
