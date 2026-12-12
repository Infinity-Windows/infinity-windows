import { describe, expect, it } from "vitest";
import { PILOT_ACTIVITIES } from "./pilotActivities";
import { buildPlanBlock, matchPerson, PLAN_ACTIVITIES, planWorkExecutor, spokenUnitForms } from "../../../../supabase/functions/_shared/planWork";

const crew = [{ id: "p1", name: "Ivan Installer" }, { id: "p2", name: "Ike Installer" }];
function fakeForge(saveError: { code?: string; message?: string } | null = null) {
  const saves: unknown[] = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "ai_field_context") return args.p_job
        ? { data: { job: { name: "Oakridge" }, units: [{ label: "1-1", opening_id: "o1" }], crew } }
        : { data: { jobs: [{ id: "j1", name: "Oakridge", job_code: "OAK" }] } };
      if (name === "get_installer_plan") return { data: { revision: 3, blocks: [] } };
      saves.push(args);
      return { error: saveError };
    },
  };
  return { client, saves };
}
const ask = { job: "Oakridge", activity: "RO checked", units: ["1-1"], people: ["Ivan", "Ike"], lead: "Ivan", date: "2026-12-07", end_date: null, part_of_day: "all_day" };

describe("the assistant's Plan activity", () => {
  it("offers exactly the Plan tab's activities", () => {
    for (const group of PILOT_ACTIVITIES) expect(PLAN_ACTIVITIES[group.kind]).toEqual(group.names);
  });
  it("matches a first name to one person and asks when two fit", () => {
    expect(matchPerson("ivan", crew)).toEqual(crew[0]);
    expect(matchPerson("Installer", crew)).toHaveLength(2);
  });
  it("builds the block the Plan tab saves", () => {
    expect(buildPlanBlock("b1", { activity: "RO checked", start: "2026-12-07", end: "2026-12-07", part: "morning" }, ["o1"], ["p1", "p2"], "p1")).toEqual({
      id: "b1", kind: "unit", activity: "RO checked", start: "2026-12-07", end: "2026-12-07", startMinute: 420, endMinute: 720,
      openingIds: ["o1"], installerIds: ["p1", "p2"], unitCrewOnly: true, openingCrew: { o1: { leadId: "p1", crewIds: ["p2"] } },
    });
  });
  it("asks instead of reading \"eleven\" as unit 1-1", async () => {
    const { client, saves } = fakeForge();
    const out = JSON.parse((await planWorkExecutor(client, null, "2026-12-05", () => "b1")("plan_job_work", { ...ask, units: ["eleven"] })).content);
    expect(out.status).toBe("which_units");
    expect(out.guidance).toMatch(/1-1 is close/);
    expect(saves).toHaveLength(0);
  });
  it("saves on the revision it read and reports what was saved", async () => {
    const { client, saves } = fakeForge();
    const out = JSON.parse((await planWorkExecutor(client, null, "2026-12-05", () => "b1")("plan_job_work", ask)).content);
    expect(out).toMatchObject({ status: "saved", job: "Oakridge", units: ["1-1"], people: ["Ivan Installer", "Ike Installer"], lead: "Ivan Installer" });
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ p_project_id: "j1", p_revision: 3 });
  });
  it("saves nothing for a Sunday or an unknown person, and relays a refusal without claiming a save", async () => {
    const sunday = fakeForge();
    expect(JSON.parse((await planWorkExecutor(sunday.client, null, "2026-12-05")("plan_job_work", { ...ask, date: "2026-12-06" })).content).saved).toBe(false);
    const stranger = fakeForge();
    expect(JSON.parse((await planWorkExecutor(stranger.client, null, "2026-12-05")("plan_job_work", { ...ask, people: ["Zed"] })).content).status).toBe("who");
    expect(sunday.saves.length + stranger.saves.length).toBe(0);
    const refused = fakeForge({ code: "42501", message: "Only a foreman can plan this job." });
    expect(JSON.parse((await planWorkExecutor(refused.client, null, "2026-12-05")("plan_job_work", ask)).content)).toMatchObject({ status: "refused", saved: false });
  });
});

describe("the assistant changes or removes a planned activity", () => {
  const planned = { id: "b1", kind: "unit", activity: "RO checked", start: "2026-12-07", end: "2026-12-07", startMinute: 420, endMinute: 1020, openingIds: ["o1"], installerIds: ["p1", "p2"], unitCrewOnly: true, openingCrew: { o1: { leadId: "p1", crewIds: ["p2"] } } };
  function forge() {
    const saves: { p_blocks: typeof planned[] }[] = [];
    const client = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === "ai_field_context") return args.p_job
          ? { data: { job: { name: "Oakridge" }, units: [{ label: "1-1", opening_id: "o1" }, { label: "1-2", opening_id: "o2" }], crew } }
          : { data: { jobs: [{ id: "j1", name: "Oakridge", job_code: "OAK" }] } };
        if (name === "get_installer_plan") return { data: { revision: 3, blocks: [planned] } };
        saves.push(args as never);
        return { error: null };
      },
    };
    return { client, saves };
  }
  const base = { job: "Oakridge", activity: "RO checked", date: "2026-12-07", units: [], action: "change", confirmed: false, add_people: [], remove_people: [], lead: null, new_date: null, part_of_day: "unchanged", add_units: [], remove_units: [] };
  const run = async (f: ReturnType<typeof forge>, args: object) => JSON.parse((await planWorkExecutor(f.client, null, "2026-12-05")("change_job_plan", { ...base, ...args })).content);

  it("takes a person off, moves the day and adds a unit, keeping the lead", async () => {
    const f = forge();
    const out = await run(f, { remove_people: ["Ike"], new_date: "2026-12-08", add_units: ["1-2"] });
    expect(out).toMatchObject({ status: "changed", before: { people: ["Ivan Installer", "Ike Installer"] }, after: { from: "2026-12-08", units: ["1-1", "1-2"], people: ["Ivan Installer"], lead: "Ivan Installer" } });
    expect(f.saves[0].p_blocks[0]).toMatchObject({ id: "b1", installerIds: ["p1"], openingCrew: { o1: { leadId: "p1", crewIds: [] }, o2: { leadId: "p1", crewIds: [] } } });
  });
  it("removes only after a yes, and never empties an activity by a change", async () => {
    const first = forge();
    expect((await run(first, { action: "remove" })).status).toBe("confirm_first");
    expect(first.saves).toHaveLength(0);
    const yes = forge();
    expect((await run(yes, { action: "remove", confirmed: true })).status).toBe("removed");
    expect(yes.saves[0].p_blocks).toEqual([]);
    const empty = forge();
    expect((await run(empty, { remove_people: ["Ivan", "Ike"] })).saved).toBe(false);
    expect((await run(empty, { activity: "Flashing" })).status).toBe("not_found");
    expect(empty.saves).toHaveLength(0);
  });
});

import { planSavedLine } from "../../../../supabase/functions/_shared/planWork";
import { needsNothingSavedNotice } from "../askReceiptGuard";
describe("a Plan save is its own proof on the phone", () => {
  it("gives a proof line only for a real save, and that line silences the nothing-saved note", () => {
    expect(planSavedLine(JSON.stringify({ status: "confirm_first", saved: false }))).toBeNull();
    const line = planSavedLine(JSON.stringify({ status: "changed", saved: true, job: "Oakridge" }));
    expect(line).toBe("Changed on Oakridge's Plan");
    expect(needsNothingSavedNotice({ text: "I saved it to the Plan." })).toBe(true);
    expect(needsNothingSavedNotice({ text: "I saved it to the Plan.", saved: [line!] })).toBe(false);
  });
});

import { fieldCommand } from "../../../../supabase/functions/_shared/fieldTools";
describe("unit-timer rules from the owner's capability map", () => {
  it("never just stops a timer, and rework always carries a reason", () => {
    expect(() => fieldCommand("stop_my_work", { outcome: "finished", note: null })).toThrow(/what they are on now/);
    expect(() => fieldCommand("stop_my_work", { outcome: "rework", note: null, then: "next_work" })).toThrow(/why/);
    expect(fieldCommand("stop_my_work", { outcome: "rework", note: "sill was out of level", then: "break" }).data).toMatchObject({ outcome: "rework", note: "sill was out of level" });
  });
  it("walks an activity back through the Workday's own undo, and relays a refusal as nothing changed", async () => {
    const ok = fakeForge();
    const out = JSON.parse((await planWorkExecutor(ok.client, null, "2026-12-05", () => "c1")("walk_back_unit", { job: "Oakridge", unit: "1-1", what: "activity_not_done", activity: "RO checked" })).content);
    expect(out).toMatchObject({ status: "not_done", saved: true, unit: "1-1" });
    expect(ok.saves[0]).toMatchObject({ p_data: { project_id: "j1", opening_id: "o1", activity: "RO checked", done: false } });
    expect(planSavedLine(JSON.stringify(out))).toBe("RO checked on unit 1-1 marked not done");
    const no = fakeForge({ code: "42501" });
    expect(JSON.parse((await planWorkExecutor(no.client, null, "2026-12-05")("walk_back_unit", { job: "Oakridge", unit: "1-1", what: "activity_not_done", activity: "RO checked" })).content).saved).not.toBe(true);
  });
});

describe("job scopes through the assistant", () => {
  const scope = { id: "s1", body: "No parking on the east side", author_name: "Fay Foreman", created_at: "2026-12-07T01:00:00Z", job_scope_units: [{ opening_id: "o1" }] };
  function forge(error: { code?: string; message?: string } | null = null) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const query = { select: () => query, eq: () => query, is: () => query, order: () => query, limit: async () => ({ data: [scope], error: null }) };
    const client = {
      from: () => query,
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === "ai_field_context") return args.p_job
          ? { data: { job: { name: "Oakridge" }, units: [{ label: "1-1", opening_id: "o1" }], crew } }
          : { data: { jobs: [{ id: "j1", name: "Oakridge", job_code: "OAK" }] } };
        calls.push({ name, args });
        return { error };
      },
    };
    return { run: planWorkExecutor(client, null, "2026-12-06"), calls };
  }
  it("reads the local date even after midnight UTC, the author and flagged units", async () => {
    const out = JSON.parse((await forge().run("get_job_scopes", { job: "Oakridge" })).content);
    expect(out.scopes).toEqual([{ id: "s1", text: "No parking on the east side", by: "Fay Foreman", on: "2026-12-06", flags_units: ["1-1"] }]);
  });
  it("adds one through the Workday's own function, flagging the named units", async () => {
    const { run, calls } = forge();
    const out = JSON.parse((await run("change_job_scopes", { job: "Oakridge", action: "add", text: " Sill is cracked ", units: ["11"], scope_id: null })).content);
    expect(calls).toEqual([{ name: "add_job_scope", args: { p_project_id: "j1", p_body: "Sill is cracked", p_opening_ids: ["o1"] } }]);
    expect(out).toMatchObject({ status: "scope_added", saved: true, flags_units: ["1-1"] });
  });
  it("removes only a scope that is on the job, and asks which otherwise", async () => {
    const { run, calls } = forge();
    expect(JSON.parse((await run("change_job_scopes", { job: "Oakridge", action: "remove", text: null, units: [], scope_id: "nope" })).content).status).toBe("which_scope");
    expect(calls).toHaveLength(0);
    expect(JSON.parse((await run("change_job_scopes", { job: "Oakridge", action: "remove", text: null, units: [], scope_id: "s1" })).content)).toMatchObject({ status: "scope_removed", saved: true });
    expect(calls).toEqual([{ name: "remove_job_scope", args: { p_id: "s1" } }]);
  });
  it("a refusal from the database saves nothing and names no role", async () => {
    const out = (await forge({ code: "42501", message: "Only a foreman or above can add a job scope." }).run("change_job_scopes", { job: "Oakridge", action: "add", text: "x", units: [], scope_id: null })).content;
    expect(JSON.parse(out).saved).not.toBe(true);
    expect(out).not.toMatch(/foreman/i);
  });
});

it("reads a unit the way crews say it: digit by digit is dashed, a number is a number", () => {
  expect(spokenUnitForms("one one")[0]).toBe("1-1");
  expect(spokenUnitForms("unit one dash one")[0]).toBe("1-1");
  expect(spokenUnitForms("uno dos")[0]).toBe("1-2");
  expect(spokenUnitForms("eleven")[0]).toBe("11");
  expect(spokenUnitForms("twenty one")[0]).toBe("21");
  expect(spokenUnitForms("11")).toEqual(["11"]);
  expect(spokenUnitForms("1-1")).toEqual(["1-1", "1 1"]);
});

import { summarizeJobDay } from "../../../../supabase/functions/_shared/planWork";
it("sums a job's day into hours, hours by activity and work per unit", () => {
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 10, h, m)).toISOString();
  const day = summarizeJobDay([
    { profile_id: "p1", unit_id: "u1", stage: "Flashing", description: "", started_at: at(15), ended_at: at(16, 30) },
    { profile_id: "p2", unit_id: "u1", stage: "Flashing", description: "", started_at: at(15), ended_at: at(16) },
    { profile_id: "p1", unit_id: null, stage: "Idle time", description: "Setup — note", started_at: at(14, 30), ended_at: at(15) },
    { profile_id: "p1", unit_id: "u2", stage: "Setting glass", description: "", started_at: at(16, 30), ended_at: null },
  ], [{ profile_id: "p1", clock_in_at: at(14, 30), clock_out_at: null, break_seconds: 1800 }, { profile_id: "p2", clock_in_at: at(15), clock_out_at: at(16), break_seconds: 0 }],
  { u1: "1-1", u2: "1-2" }, { p1: "Ivan", p2: "Ike" }, Date.parse(at(17)));
  expect(day).toMatchObject({ people: 2, clocked_hours: 3, still_running: 1 });
  expect(day.by_activity).toEqual([{ activity: "Flashing", time: "2.5 h" }, { activity: "Setup", time: "30 min" }, { activity: "Setting glass", time: "30 min" }]);
  expect(day.units).toEqual([
    { unit: "1-1", work: [{ activity: "Flashing", time: "2.5 h", people: ["Ivan", "Ike"] }] },
    { unit: "1-2", work: [{ activity: "Setting glass", time: "30 min", people: ["Ivan"] }] },
  ]);
});

it("includes a unit flag on start and still starts when the note cannot load", async () => {
  for (const offline of [true, false]) {
    const { client, saves } = fakeForge();
    const from = (table: string) => ({
      select() { return this; }, eq() { return this; }, is() { return this; }, order() { return this; },
      limit() {
        if (table !== "job_scopes") return this;
        if (offline) throw Error("offline");
        return { data: [{ body: "Check sill", job_scope_units: [{ opening_id: "o1" }] }] };
      },
      maybeSingle: () => ({ data: table === "time_shifts" ? { id: "s", project_id: "j1" } : table === "custom_work_units" ? { id: "u" } : null }),
    });
    const run = planWorkExecutor({ ...client, from }, null, "2026-12-12", () => "id", "me");
    const result = JSON.parse((await run("start_my_activity", { job: "Oakridge", unit: "1-1", activity: "Flashing" })).content);
    expect(result.status).toBe("started");
    expect(result.flags).toEqual(offline ? undefined : ["Check sill"]);
    expect(saves).toHaveLength(1);
  }
});
