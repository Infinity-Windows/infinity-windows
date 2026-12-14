// The assistant's unit lookup carries what Workday shows: the Plan's lead and
// crew per activity, not only the map's single owner.
import { expect, it } from "vitest";
import { myWorkday, planForUnit, unitDetailsExecutor, withUnitPlans } from "../../../supabase/functions/_shared/unitPlan";

const blocks = [
  { kind: "unit", activity: "RO checked", start: "2026-12-04", end: "2026-12-04", openingIds: ["u1"], openingCrew: { u1: { crewIds: ["me", "ivan", "ike"] } } },
  { kind: "unit", activity: "Flashing", start: "2026-12-05", end: "2026-12-05", openingIds: ["u1"], openingCrew: { u1: { leadId: "ivan", crewIds: ["ivan", "me"] } } },
  { kind: "general", activity: "Cleanup", start: "2026-12-04", end: "2026-12-04", openingIds: [] },
];
const names = { ivan: "Ivan Installer", ike: "Ike Installer" };

it("names the crew the Plan put on a unit, and where the asker stands", () => {
  const lines = planForUnit("u1", blocks, [{ opening_id: "u1", activity: "RO checked", done_at: "2026-12-04T16:00:00Z" }], names, "me");
  expect(lines).toEqual([
    { activity: "RO checked", from: "2026-12-04", to: "2026-12-04", lead: null, crew: ["you", "Ivan Installer", "Ike Installer"], you_are: "crew", marked_done_at: "2026-12-04T16:00:00Z" },
    { activity: "Flashing", from: "2026-12-05", to: "2026-12-05", lead: "Ivan Installer", crew: ["you"], you_are: "crew", marked_done_at: null },
  ]);
});

it("leaves the lookup as it was when the Plan cannot be read", async () => {
  const context = { units: [{ opening_id: "u1" }] };
  const client = { rpc: () => { throw new Error("offline"); }, from: () => { throw new Error("offline"); } };
  expect(await withUnitPlans(client, "job", "me", context)).toBe(context);
});

it("includes flag notes only on their opening, even without planned activities", async () => {
  const client = {
    rpc: () => ({ data: [] }),
    from: () => ({
      select() { return this; }, eq() { return this; }, is() { return this; }, order() { return this; },
      limit: () => ({ data: [
        { body: "No parking", job_scope_units: [] },
        { body: "Check sill", job_scope_units: [{ opening_id: "u1" }] },
      ] }),
    }),
  };
  const lookup = await withUnitPlans(client, "job", "me", { units: [{ opening_id: "u1" }, { opening_id: "u2" }] });
  expect(lookup.units).toEqual([{ opening_id: "u1", flags: ["Check sill"], flag_count: 1 }, { opening_id: "u2" }]);
});

it("keeps a return to the first job in time order without showing time slots", () => {
  const start = "2026-12-12";
  const base = { jobCode: null, unitLabels: {} };
  const jobs = [
    { ...base, projectId: "b", jobName: "Smith", blocks: [{ start, startMinute: 600, activity: "Cleanup" }] },
    { ...base, projectId: "a", jobName: "Oakridge", blocks: [
      { start, startPeriod: "PM", activity: "Sealing" }, { start, startPeriod: "AM", activity: "Flashing" },
    ] },
  ];
  const day = myWorkday(jobs, start, "What am I doing today?");
  expect(day?.map(job => [job.name, ...job.work.map(w => w.activity)])).toEqual([
    ["Oakridge", "Flashing"], ["Smith", "Cleanup"], ["Oakridge", "Sealing"],
  ]);
  expect(JSON.stringify(day)).not.toMatch(/start|end|AM|PM|10:00/);
  expect(myWorkday(jobs, start, "¿A qué hora?")?.[1].work[0].start).toBe("10:00");
});

it("uses Workday's carried units and hours, keeping the original plan for other days", async () => {
  const today = "2026-12-12";
  const old = { ...blocks[1], id: "a", start: "2026-12-11", end: "2026-12-11", openingIds: ["u1", "done"] };
  const carried = { ...old, start: today, end: today, startMinute: 420, endMinute: 720, openingIds: ["u1"] };
  const afternoon = { ...blocks[0], id: "b", start: today, end: today, startMinute: 720, endMinute: 1140 };
  const client = {
    rpc(name: string, args: Record<string, unknown>) {
      if (name === "get_my_installer_plan_window") {
        expect(args).toEqual({ p_start: today, p_end: today });
        return { data: [{ projectId: "j", jobName: "Oakridge", blocks: [afternoon, carried], unitLabels: { u1: "1-3" } }] };
      }
      if (name === "ai_field_context") return { data: args.p_job
        ? { units: [{ opening_id: "u1", label: "1-3" }, { opening_id: "done", label: "1-2" }] }
        : { jobs: [{ id: "j", name: "Oakridge" }] } };
      if (name === "get_published_installer_plan") return { data: [old, afternoon] };
      return { data: [] };
    },
    from() { return { select() { return this; }, in: () => ({ data: [] }) }; },
  };
  for (const job of [null, "Oakridge"]) {
    for (const question of ["What's my schedule today?", "Which units do I have, including carryover?", "¿Qué unidades tengo hoy?"]) {
      const simple = await unitDetailsExecutor(client, "me", null, today, undefined, question)("get_unit_details", { job });
      expect(JSON.parse(simple.content).my_workday_today[0].work).toEqual([
        { activity: "Flashing", units: ["1-3"] },
        { activity: "RO checked", units: ["1-3"] },
      ]);
    }
    const response = await unitDetailsExecutor(client, "me", null, today, undefined, "What time am I scheduled?")("get_unit_details", { job });
    const result = JSON.parse(response.content);
    expect(result.my_workday_today[0].work).toEqual([
      { activity: "Flashing", start: "07:00", end: "12:00", units: ["1-3"] },
      { activity: "RO checked", start: "12:00", end: "19:00", units: ["1-3"] },
    ]);
    expect(result.planned_today.lines).toMatchObject([{ unit: "1-3", activity: "Flashing" }, { unit: "1-3", activity: "RO checked" }]);
    expect(result.units[0].workday_plan[0].from).toBe("2026-12-11");
    expect(result.units[1].workday_plan).toHaveLength(1);
  }
});

it("distinguishes a failed personal read from a day with no assignments", async () => {
  for (const error of [true, false]) {
    const client = {
      rpc: (name: string) => name === "ai_field_context" ? { data: {} } : { error, data: [] },
      from: () => { throw Error(); },
    };
    const result = await unitDetailsExecutor(client, "me", null, "2026-12-13")("get_unit_details", {});
    expect(JSON.parse(result.content).my_workday_today).toEqual(error ? null : []);
  }
});

it("keeps flags and unit facts but hides crew and timers on a job outside foreman scope", async () => {
  const client = {
    rpc: (name: string, args: Record<string, unknown>) => name !== "ai_field_context" ? { data: [] } : {
      data: args.p_job ? { units: [{ opening_id: "u1", label: "1-1", assigned_to: "Ivan", working_now: [{ name: "Ivan" }], status: "working" }] }
        : { jobs: [{ id: "j", name: "Smith" }] },
    },
    from: () => ({
      select() { return this; }, eq() { return this; }, is() { return this; }, order() { return this; },
      limit: () => ({ data: [{ body: "Check sill", job_scope_units: [{ opening_id: "u1" }] }] }),
    }),
  };
  const read = unitDetailsExecutor(client, "me", null, "2026-12-12", async () => false);
  const result = await read("get_unit_details", { job: "Smith" });
  expect(result.content).not.toContain("Ivan");
  expect(JSON.parse(result.content)).toMatchObject({ crew_unavailable: true, units: [{ label: "1-1", flags: ["Check sill"] }] });
});
