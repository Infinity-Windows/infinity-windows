import { expect, it } from "vitest";
import { planWorkExecutor } from "../../../../supabase/functions/_shared/planWork";
import { askToolNames } from "../../../../supabase/functions/_shared/askCapabilities";
import { isOperationalAsk } from "../askRouting";

const day = "2026-12-10";
function fixture(rank: number, logError = false, rankLimit = rank) {
  const reads: string[] = [];
  const jobs = [{ id: "a", name: "Oakridge" }, { id: "b", name: "Smith" }];
  const shift = { project_id: "a", profile_id: "me", clock_in_at: day + "T15:00:00Z", clock_out_at: day + "T15:22:00Z", break_seconds: 120 };
  const tables: Record<string, Record<string, unknown>[]> = {
    projects: jobs, profiles: [], custom_work_sessions: [], schedule_assignments: [], custom_work_units: [],
    time_shifts: [shift, { ...shift, profile_id: "other" }, { ...shift, status: "voided" }, { ...shift, clock_in_at: day + "T06:59:59Z" }],
    daily_logs: [{ project_id: "a", log_date: day, notes: "Waiting on glass", day_flow: "stuck" },
      { project_id: "b", log_date: day, notes: "Walkthrough only" }, { project_id: "a", log_date: "2026-12-09", notes: "Old note" }],
  };
  const client = {
    rpc: (name: string) => ({ data: name === "my_role_rank" ? rank : { jobs, job: jobs[0] } }),
    from(table: string) {
      reads.push(table);
      return {
        data: tables[table], error: logError && table === "daily_logs", select() { return this; }, is() { return this; }, in(key: string, values: string[]) { this.data = this.data.filter(row => values.includes(String(row[key]))); return this; },
        lte(key: string, v: string) { this.data = this.data.filter(row => String(row[key]) <= v); return this; },
        or(filter: string) { this.data = this.data.filter(row => !row.clock_out_at || String(row.clock_out_at) > filter.split(".gt.")[1]); return this; },
        eq(key: string, v: string) { this.data = this.data.filter(row => row[key] === v); return this; },
        neq(key: string, v: string) { this.data = this.data.filter(row => row[key] !== v); return this; },
        gte(key: string, v: string) { this.data = this.data.filter(row => String(row[key]) >= v); return this; },
        lt(key: string, v: string) { this.data = this.data.filter(row => String(row[key]) < v); return this; },
      };
    },
  };
  const run = planWorkExecutor(client, null, day, undefined, "me", undefined, "America/Denver", rankLimit);
  return { tables, reads, summary: async (job: string, date?: string) => JSON.parse((await run("get_job_day_summary", { job, date })).content),
    crew: async (person: string) => JSON.parse((await run("get_crew_status", { person })).content) };
}

it.each([2, 3])("checks schedule, plan, hours and day-summary access for rank %i", async rank => {
  const app = { rank, field: true, dailyLog: false };
  const tools = askToolNames(app);
  expect(tools).toEqual(expect.arrayContaining(["get_scheduling_picture", "draft_assignments", "clear_ai_drafts", "change_job_plan", "get_hours_report", "get_job_day_summary"]));
  expect(tools.join(" ")).not.toMatch(/approve|publish|pay_rate/);
  const text = { ...app, field: false, textRank: rank };
  expect(askToolNames(text)).toEqual(expect.arrayContaining(["get_job_day_summary", "get_crew_status"]));
  expect(askToolNames(text)).not.toContain("draft_assignments");
  expect(askToolNames({ ...text, textSignedIn: true })).toContain("get_job_day_summary");
  const { summary } = fixture(rank);
  expect(await summary("Oakridge")).toMatchObject({ clocked_time: "40 min", people: 2, daily_log: { excerpt: "Waiting on glass" } });
  const all = await summary("all jobs");
  expect(all.jobs).toMatchObject([{ job: "Oakridge", people: 2 }, { job: "Smith", people: 0, daily_log: { excerpt: "Walkthrough only" } }]);
  expect(JSON.stringify(all)).not.toContain("Old note");
});
it.each([0])("keeps log text out of rank %i's day summary", async rank => {
  const { reads, summary } = fixture(rank);
  expect(await summary("Oakridge")).toMatchObject({ people: rank + 1, clocked_time: rank ? "40 min" : "20 min" });
  expect((await summary("all jobs")).status).toBe("which_job");
  expect(reads).not.toContain("daily_logs");
  expect((await summary("Oakridge")).guidance).toContain("Never substitute this summary");
});
it("an installer request stays personal even if the role lookup later reports owner", async () => {
  const { summary, reads } = fixture(3, false, 0);
  expect(await summary("Oakridge")).toMatchObject({ people: 1, clocked_time: "20 min" });
  expect(reads).not.toContain("daily_logs");
});
it("preserves timer evidence when log lookup fails", async () => {
  const out = await fixture(2, true).summary("Oakridge");
  expect(out.clocked_time).toBe("40 min");
  expect(out.guidance).toContain("unavailable");
});
it("routes standalone commands and chains to live tools", () => {
  for (const q of ["What did Ivan work on today?", "Where is Ivan?", "where is Ivan working?", "move Ivan to Smith", "clear Monday for Ivan", "how did all jobs go today", "show Ivan's hours and schedule him Monday", "approve a timecard", "show pay rates"]) expect(isOperationalAsk(q), q).toBe(true);
});

const assignment = {
  project_id: "a", projects: { name: "Oakridge" }, "schedule_assignment_members.profile_id": "me",
  start_date: day, end_date: day, status: "published",
  schedule_assignment_members: [{ profile_id: "other", profiles: { display_name: "Ivan Installer" } }],
};

it("foreman with a shift today can request prior logs on that job without seeing unrelated jobs", async () => {
  const f = fixture(1);
  expect((await f.summary("all jobs")).jobs).toMatchObject([{ job: "Oakridge", daily_log: { excerpt: "Waiting on glass" } }]);
  expect((await f.summary("Oakridge", "2026-12-09")).daily_log.excerpt).toBe("Old note");
  expect((await f.summary("Smith")).status).toBe("outside_jobs");
});

it("a published assignment alone lets Felipe see Ivan's actual work, scoped to Oakridge", async () => {
  const rank = 1;
  const tools = askToolNames({ rank, textRank: rank, textSignedIn: false, field: false, dailyLog: false });
  expect(tools).toEqual(expect.arrayContaining(["get_crew_status", "get_job_day_summary"]));
  const f = fixture(rank);
  f.tables.schedule_assignments = [assignment];
  f.tables.time_shifts = [];
  expect((await f.crew("Ivan")).crew).toEqual([{ name: "Ivan Installer", job: "Oakridge", status: "scheduled" }]);
  const shift = { profile_id: "other", profiles: { display_name: "Ivan Installer" }, clock_in_at: day + "T14:00:00Z", clock_out_at: day + "T15:00:00Z", status: "submitted" };
  f.tables.time_shifts = [{ ...shift, project_id: "a", projects: { name: "Oakridge" } }, { ...shift, project_id: "b", projects: { name: "Smith" } }];
  const work = { profile_id: "other", unit_id: "u", stage: "Flashing", started_at: shift.clock_in_at, ended_at: shift.clock_out_at };
  f.tables.custom_work_sessions = [{ ...work, project_id: "a", custom_work_units: { label: "1-3" } }, { ...work, project_id: "b", custom_work_units: { label: "Hidden" } }];
  expect((await f.crew("Ivan")).crew).toEqual([{ name: "Ivan Installer", job: "Oakridge", status: "clocked out", activities: ["Flashing · 1-3"] }]);
  expect((await f.summary("Oakridge", "2026-12-09")).daily_log.excerpt).toBe("Old note");
  expect((await f.summary("Smith")).status).toBe("outside_jobs");
});

it("drafts, yesterday's jobs, another person's schedule and voided shifts grant no foreman access", async () => {
  const f = fixture(1);
  f.tables.time_shifts = f.tables.time_shifts.filter(s => s.status === "voided");
  f.tables.schedule_assignments = [{ ...assignment, status: "draft" }, { ...assignment, end_date: "2026-12-09" },
    { ...assignment, "schedule_assignment_members.profile_id": "someone_else" }];
  expect((await f.summary("Oakridge", "2026-12-09")).status).toBe("outside_jobs");
  expect(await f.crew("Ivan")).toMatchObject({ status: "no_match", guidance: expect.stringContaining("schedule is unavailable") });
  expect(f.reads).not.toContain("daily_logs");
  expect((await fixture(1, false, 0).crew("Ivan")).status).toBe("refused");
  expect((await fixture(0).crew("Ivan")).status).toBe("refused");
});
