// The capability registry is the one list (crew redesign K2.1). These tests
// pin the two directions that make it one list: every tool the registry
// names is a real definition, and every definition is claimed by a
// capability — so a tool nobody registered can never reach the model, and a
// card can never name a tool that does not exist. Then the per-role cards,
// the honest All-actions rows and the boundary.
import { TIME_OFF_TOOL, REVIEW_TIME_OFF_TOOL, submitTimeOff, reviewLeave, leaveConfirmation } from "../../../supabase/functions/_shared/timeOff";
import { describe, expect, it } from "vitest";
import {
  AI_BOUNDARY, ASK_CAPABILITIES, allActionsForRank, askToolNames, capabilityPromptBlock, cardLabel, cardsForRank,
  registeredToolNames, ROLE_CARDS, textModeFor, textPromptBlock, toolDefsFor,
} from "../../../supabase/functions/_shared/askCapabilities";
import { FIELD_TOOLS } from "../../../supabase/functions/_shared/fieldTools";
import { LEARNING_TOOLS } from "../../../supabase/functions/_shared/learningTools";
import { SCHEDULING_TOOLS } from "../../../supabase/functions/_shared/schedulingTools";
import { REPORTING_TOOLS } from "../../../supabase/functions/_shared/askReporting";
import { DAILY_LOG_TOOLS } from "../../../supabase/functions/_shared/aiDailyLog";
import { clockButtonExecutor, newClockButtonState, OFFER_CLOCK_BUTTON_TOOL, OFFER_CLOCK_BUTTON_TOOL_NAME } from "../../../supabase/functions/_shared/clockButtons";
import { OFFER_NAVIGATION_TOOL } from "../../../supabase/functions/_shared/askNavigation";
import { UNIT_DETAILS_TOOL } from "../../../supabase/functions/_shared/unitPlan";
import { PLAN_TOOLS } from "../../../supabase/functions/_shared/planWork";

const ALL_DEFS = [TIME_OFF_TOOL, REVIEW_TIME_OFF_TOOL, ...SCHEDULING_TOOLS, ...REPORTING_TOOLS, ...FIELD_TOOLS, ...LEARNING_TOOLS, ...DAILY_LOG_TOOLS, OFFER_CLOCK_BUTTON_TOOL, OFFER_NAVIGATION_TOOL, UNIT_DETAILS_TOOL, ...PLAN_TOOLS];
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("the capability registry is the one list", () => {
  it("names only tools that exist, and every existing tool is claimed by a live capability", () => {
    const defined = new Set(ALL_DEFS.map((d) => d.name));
    for (const c of ASK_CAPABILITIES) for (const name of c.tools) expect(defined.has(name), `${c.id} names ${name}`).toBe(true);
    expect([...registeredToolNames()].sort()).toEqual([...defined].sort());
    expect(() => toolDefsFor(registeredToolNames(), ALL_DEFS)).not.toThrow();
    expect(() => toolDefsFor(["not_a_tool"], ALL_DEFS)).toThrow(/not_a_tool/);
  });

  it("gives every entry both languages, a receipt and a screen it belongs to", () => {
    for (const c of ASK_CAPABILITIES) {
      expect(c.label.en.trim()).not.toBe("");
      expect(c.label.es.trim()).not.toBe("");
      expect(c.prompt.en.trim()).not.toBe("");
      expect(c.prompt.es.trim()).not.toBe("");
      expect(c.changes.es.trim()).not.toBe("");
      expect(c.screen, `${c.id} has no screen`).not.toBeNull();
      if (!c.live) expect(c.tools, `${c.id} is not live but claims tools`).toEqual([]);
      // A screen-only action is not "not live yet": no release brings it to Ask.
      if (!c.live && !c.screenOnly) expect(c.release, `${c.id} is not live and names no release`).not.toBeNull();
      if (c.screenOnly) {
        expect(c.live, `${c.id} is screen-only and cannot be live in Ask`).toBe(false);
        expect(c.release, `${c.id} is screen-only and promises no release`).toBeNull();
        expect(c.tools, `${c.id} is screen-only and can have no tools`).toEqual([]);
      }
    }
    for (const b of AI_BOUNDARY) { expect(b.en).not.toBe(""); expect(b.es).not.toBe(""); }
  });

  // K2.8: reviewing and publishing the AI's schedule drafts is done on
  // Scheduling and never in Ask (the boundary: no publishing) — the registry
  // still lists it, so a supervisor asking is pointed to the screen.
  it("lists Review AI drafts as screen-only for supervisors and owners: no card, no tool, no release", () => {
    const review = ASK_CAPABILITIES.find((c) => c.id === "review_schedule_drafts")!;
    expect(review.screenOnly).toBe(true);
    expect(review.minRank).toBe(2);
    expect(review.receipt).toBe("read_only");
    expect(review.screen).toEqual({ path: "/scheduling", label: { en: "Scheduling", es: "Programación" } });
    for (const rank of [0, 1, 2, 3]) expect(ids(cardsForRank(rank))).not.toContain("review_schedule_drafts");
    expect(registeredToolNames()).not.toContain("review_schedule_drafts");
    expect(Object.values(ROLE_CARDS).flat()).not.toContain("review_schedule_drafts");
  });

  it("no tool can change a clock, a break, a toolbox talk, an approval or a publish", () => {
    for (const name of registeredToolNames()) {
      if (name === "offer_clock_button") continue;
      // Whole words between underscores: "draft_assignments" is not "sign".
      expect(name).not.toMatch(/(^|_)(clock|break|toolbox|approve|publish|sign|lunch)(_|$)/);
    }
    // The one clock-shaped tool is a button the person taps; the registry says so.
    expect(ASK_CAPABILITIES.find((c) => c.tools.includes("offer_clock_button"))?.receipt).toBe("one_tap_button");
  });
});

describe("action cards per role (K2.2)", () => {
  it("installer: Start work on a unit · Daily log · My hours — Take supplies is absent until Release 4", () => {
    expect(ROLE_CARDS[0]).toEqual(["build_unit", "daily_log", "take_supplies", "my_hours"]);
    expect(ids(cardsForRank(0))).toEqual(["build_unit", "daily_log", "my_hours"]);
  });
  it("foremen can check crew status without scheduling access", () => {
    expect(ROLE_CARDS[1]).toEqual(["crew_status", "build_unit", "daily_log", "units_completed"]);
    expect(ids(cardsForRank(1))).toEqual(["crew_status", "build_unit", "daily_log"]);
  });
  it("supervisors and owners can check the crew and draft assignments", () => {
    expect(ids(cardsForRank(2))).toEqual(["crew_status", "plan_schedule", "job_summary", "hours_report"]);
    expect(ids(cardsForRank(3))).toEqual(["crew_status", "plan_schedule", "job_summary", "hours_report"]);
    expect(ids(cardsForRank(9))).toEqual(ids(cardsForRank(3)));
  });
  it("a running unit puts Finish unit N first, for every role", () => {
    for (const rank of [0, 1, 2, 3]) {
      const cards = cardsForRank(rank, { unitLabel: "4" });
      expect(cards[0].id).toBe("finish_unit");
      expect(cardLabel(cards[0], "en", { unitLabel: "4" })).toBe("Finish unit 4");
      expect(cardLabel(cards[0], "es", { unitLabel: "4" })).toBe("Terminar unidad 4");
    }
    expect(ids(cardsForRank(0, null))).not.toContain("finish_unit");
  });
});

describe("All actions (K2.1)", () => {
  it("lists an unbuilt action honestly, with the screen to use instead", () => {
    const rows = allActionsForRank(0);
    const supplies = rows.find((r) => r.capability.id === "take_supplies")!;
    expect(supplies.live).toBe(false);
    expect(supplies.useScreen).toEqual({ path: "/supplies", label: { en: "Supplies", es: "Materiales" } });
    expect(rows.find((r) => r.capability.id === "build_unit")!.useScreen).toBeNull();
    // Live first, then the honest rest.
    const firstUnbuilt = rows.findIndex((r) => !r.live);
    expect(rows.slice(firstUnbuilt).every((r) => !r.live)).toBe(true);
  });
  it("never lists an action above the person's role", () => {
    expect(ids(allActionsForRank(0).map((r) => r.capability))).not.toContain("plan_schedule");
    expect(ids(allActionsForRank(1).map((r) => r.capability))).toContain("crew_status");
    expect(ids(allActionsForRank(2).map((r) => r.capability))).toContain("plan_schedule");
  });
  it("lists a screen-only action with the screen to use, never as 'not in Ask yet'", () => {
    for (const rank of [2, 3]) {
      const row = allActionsForRank(rank).find((r) => r.capability.id === "review_schedule_drafts")!;
      expect(row.live).toBe(false);
      expect(row.screenOnly).toBe(true);
      expect(row.useScreen).toEqual({ path: "/scheduling", label: { en: "Scheduling", es: "Programación" } });
    }
    for (const rank of [0, 1]) expect(ids(allActionsForRank(rank).map((r) => r.capability))).not.toContain("review_schedule_drafts");
    // An unbuilt action is still "not in Ask yet", not screen-only.
    expect(allActionsForRank(2).find((r) => r.capability.id === "take_supplies")!.screenOnly).toBe(false);
    expect(allActionsForRank(1).find((r) => r.capability.id === "crew_status")!.screenOnly).toBe(false);
  });
});

describe("the model's tool list derives from the registry", () => {
  it("offers scheduling, reporting and the clock button on every call, field tools only inside a field request, the daily-log tool only with a draft", () => {
    const plain = askToolNames({ field: false, dailyLog: false });
    expect(plain).toEqual(expect.arrayContaining(["get_scheduling_picture", "draft_assignments", "get_hours_report", "get_job_summary", "offer_clock_button"]));
    expect(plain).not.toContain("save_field_unit");
    expect(plain).not.toContain("record_daily_log_answers");
    const field = askToolNames({ field: true, dailyLog: false });
    expect(field).toEqual(expect.arrayContaining(["get_field_context", "start_my_activity", "save_field_unit", "stop_my_work", "prepare_learning_draft"]));
    expect(field).not.toContain("record_daily_log_answers");
    expect(askToolNames({ field: true, dailyLog: true })).toContain("record_daily_log_answers");
    // A draft with no field request has no evidence row: no tool.
    expect(askToolNames({ field: false, dailyLog: true })).not.toContain("record_daily_log_answers");
    expect(new Set(field).size).toBe(field.length);
  });
  it("tells the model what the person can do, what is not in Ask yet, and what it never does", () => {
    const installer = capabilityPromptBlock(0);
    expect(installer).toContain("(installer)");
    expect(installer).toContain("schedule is unavailable");
    expect(installer).toContain("No substitute answers");
    expect(installer).not.toContain("offer what you can do");
    expect(textPromptBlock(1)).toContain("Answer only the detail requested");
    expect(installer).toContain("Take supplies → the Supplies screen");
    // No refusal names a role, and a refused tool is never offered (2026-12-05).
    expect(installer).toMatch(/NOT AVAILABLE TO THIS PERSON[^\n]*\n(- [^\n]+\n)*- Plan the schedule\n/);
    expect(installer).not.toMatch(/supervisor and above|foreman and above/);
    // The old voice-setup tools are offered to nobody (2026-12-06).
    for (const gone of ["create_field_job", "record_setup_answers", "start_unit_work", "start_idle_time", "release_unit_claim", "record_crew_work"]) expect(askToolNames({ field: true, dailyLog: false, rank: 3 })).not.toContain(gone);
    expect(askToolNames({ field: true, dailyLog: false, rank: 1 })).not.toContain("get_scheduling_picture");
    expect(askToolNames({ field: true, dailyLog: false, rank: 2 })).toContain("get_scheduling_picture");
    expect(installer).toContain("NEVER, whatever is asked");
    expect(installer).toContain("Only a tool result proves a change");
    expect(installer).toContain("Answer in the language of THIS message");
    const owner = capabilityPromptBlock(3);
    expect(owner).not.toContain("NOT AVAILABLE TO THIS PERSON");
    expect(owner).not.toContain("Crew status → the Team timecards screen");
    expect(owner).toContain("get_crew_status");
    // Screen-only (K2.8): named under its own heading, with no release promised.
    expect(owner).toContain("ON A SCREEN, NEVER IN ASK");
    expect(owner).toContain("- Review AI drafts → the Scheduling screen\n");
    expect(owner).not.toMatch(/Review AI drafts → the Scheduling screen \(Ask learns/);
    expect(installer).not.toContain("ON A SCREEN, NEVER IN ASK");
    expect(installer).toContain("- Review AI drafts\n");
  });
});

// R2 by text: the linked number is enough for a person's own work; only what
// reaches other people's hours, targets or the schedule asks for a sign-in.
describe("what a text may do (R2)", () => {
  it("keeps anything that needs the screen, or is not live in Ask, off by text", () => {
    for (const c of ASK_CAPABILITIES) {
      const needsScreen = !c.live || c.screenOnly || c.receipt === "saved_on_phone" || c.receipt === "needs_choice";
      if (needsScreen) expect(textModeFor(c.id, 3), c.id).toBe("off");
    }
  });
  it("keeps labor reports and schedule changes behind text sign-in", () => {
    expect(textModeFor("my_hours", 3)).toBe("open");
    expect(textModeFor("job_summary", 0)).toBe("open");
    expect(textModeFor("job_summary", 1)).toBe("sign_in");
    expect(textModeFor("plan_schedule", 2)).toBe("sign_in");
    expect(textModeFor("plan_schedule", 1)).toBe("not_yours");
  });
  it("offers the model, by text, only tools of actions open to that person: including personal time-off requests", () => {
    expect(askToolNames({ field: false, dailyLog: false, textRank: 0 }).sort()).toEqual(["find_report_records", "get_hours_report", "get_job_day_summary", "get_job_scopes", "get_job_summary", "get_unit_details", "request_time_off"]);
    // Job scopes (2026-12-06): anyone reads them; only foremen and above are offered the change, and never by text.
    expect(askToolNames({ field: false, dailyLog: false, rank: 0 })).toContain("get_job_scopes");
    expect(askToolNames({ field: false, dailyLog: false, rank: 0 })).not.toContain("change_job_scopes");
    expect(askToolNames({ field: false, dailyLog: false, rank: 1 })).toContain("change_job_scopes");
    expect(askToolNames({ field: false, dailyLog: false, textRank: 3, textSignedIn: true })).not.toContain("change_job_scopes");
    // A verified phone gets everyday crew answers without signing in.
    expect(textModeFor("crew_status", 0)).toBe("not_yours");
    expect(textModeFor("crew_status", 1)).toBe("open");
    const linked = textPromptBlock(1).split("NEEDS A SIGN-IN FIRST");
    expect(linked[0]).toContain("get_crew_status");
    expect(linked[0]).toContain("get_job_day_summary");
    expect(linked[1]).not.toMatch(/Crew status|daily logs|daily summaries/);
    expect(linked[1]).toContain("Hours report");
    expect(askToolNames({ field: false, dailyLog: false, textRank: 1 })).not.toContain("get_job_summary");
    expect(textPromptBlock(1, { signedIn: false, link: "https://forge.example/settings?text-sign-in=1" })).toContain("NEEDS A SIGN-IN FIRST (do not attempt it; give them this link exactly");
    expect(textPromptBlock(0)).not.toContain("NEEDS A SIGN-IN FIRST");
    // Signed in from the app, the same foreman reaches the guarded reading.
    expect(askToolNames({ field: false, dailyLog: false, textRank: 1, textSignedIn: true })).toContain("get_job_summary");
    expect(textPromptBlock(1, { signedIn: true, link: null })).not.toContain("NEEDS A SIGN-IN FIRST");
  });
});

// The boundary as source: no Ask-side module ever calls the RPCs that clock
// anyone in or out, sign a talk, approve or publish — the phone does those.
// Breaks are the one exception (Matthew, 2026-12-06): the Ask function starts
// and ends the asker's OWN break through the keyed calls, so its reply knows
// whether it worked. Only ask/core.ts may, and only those two.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
describe("the AI boundary, read from the Ask function's own source (K2.4)", () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const ROOT = join(HERE, "../../..");
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
  it("names no clock, break, toolbox, approval or publish RPC anywhere the model's tools run", () => {
    const sources = [
      ...files(join(ROOT, "supabase/functions/ask")),
      ...["askCapabilities", "clockButtons", "fieldTools", "learningTools", "schedulingTools", "askReporting", "aiDailyLog"].map((n) => join(ROOT, `supabase/functions/_shared/${n}.ts`)),
    ];
    expect(sources.length).toBeGreaterThan(8);
    for (const file of sources) {
      const text = readFileSync(file, "utf8");
      if (join("ask", "core.ts") !== file.slice(-join("ask", "core.ts").length)) expect(text, file).not.toMatch(/\.rpc\(\s*["'](start_break|end_break)["']/);
      expect(text, file).not.toMatch(/\.rpc\(\s*["'](clock_in|clock_out|queued_clock_in|complete_toolbox|toolbox_sign|approve_[a-z_]+|publish_[a-z_]+|set_shift_status)["']/);
      expect(text, file).not.toMatch(/from\(\s*["']time_shifts["']\s*\)\s*\.(insert|upsert|update|delete)/);
      expect(text, file).not.toMatch(/from\(\s*["']schedule_assignments["']\s*\)\s*\.update\([^)]*status:\s*["']published["']/);
    }
  });
});

it("a text that cannot be done by text is pointed at the app with its link", () => {
  const block = textPromptBlock(1, { signedIn: false, link: null, app: "https://app.example" });
  expect(block).toContain("clocking in or out");
  expect(block).toContain("https://app.example");
  expect(textPromptBlock(1)).not.toContain("this link exactly so one tap");
});

it("keeps the clock-in action but prompts for the talk only when needed", () => {
  const project = { id: "11111111-1111-4111-8111-111111111111", label: "Oakridge" };
  for (const needsTalk of [true, false]) {
    const state = newClockButtonState();
    const reply = clockButtonExecutor(state, needsTalk)(OFFER_CLOCK_BUTTON_TOOL_NAME, { action: "clock_in" }, project);
    expect(state.buttons[0].project).toEqual(project);
    expect(JSON.parse(reply.content).guidance.includes("toolbox talk")).toBe(needsTalk);
  }
});

describe("R2 time off", () => {
  const today = "2026-12-17";
  const request = { kind: "vacation", start: today, end: "2026-12-19" };
  it("offers the same personal request in app and SMS and reports only a verified pending save", async () => {
    for (const textRank of [undefined, 0]) {
      expect(askToolNames({ field: false, dailyLog: false, rank: 0, textRank })).toContain(TIME_OFF_TOOL.name);
    }
    const result = await submitTimeOff(request, today, async args => {
      expect(args).toEqual({ p_id: expect.any(String), p_kind: request.kind, p_start: today, p_end: request.end });
      return { data: args.p_id, error: null };
    });
    expect(result.content).toContain("Pending supervisor approval");
    expect((await submitTimeOff(request, today, async () => ({ error: "overlap", data: null }))).is_error).toBe(true);
  });
  it("records a sick call-out immediately and queues the supervisor alert", async () => {
    const result = await submitTimeOff({ ...request, kind: "sick" }, today, async args => {
      expect(args.p_kind).toBe("sick");
      expect(args.p_end).toBe(request.end);
      return { data: args.p_id, error: null };
    });
    expect(result.content).toContain("Automatically approved");
    expect(result.content).not.toContain("Pending");
  });
  it("rejects other people, invalid kinds and invalid ranges before writing", async () => {
    for (const change of [{ profile_id: "other" }, { kind: "approved" }, { end: "2027-02-30" }, { end: "2026-12-16" }, { end: "2028-01-01" }]) {
      expect((await submitTimeOff({ ...request, ...change }, today, () => { throw Error("unexpected write"); })).is_error).toBe(true);
    }
  });
});

describe("R2 supervisor time off", () => {
  const row = { id: "00000001-bb00-4000-8000-000000000000", profile_id: "crew", profiles: { display_name: "Ana" }, kind: "vacation", start_date: "2027-01-01", end_date: "2027-01-02" };
  const read = async () => ({ data: [row], count: 1, error: null });
  const refuse = (): never => { throw Error("unexpected access"); };
  const confirm = leaveConfirmation("Approve leave 100001");
  it("allows installers and foremen to request but only signed-in supervisors and owners to review", async () => {
    for (const rank of [0,1,2,3]) {
      for (const textRank of [undefined, rank]) {
        const names = askToolNames({ field: false, dailyLog: false, rank, textRank, textSignedIn: true });
        expect(names).toContain("request_time_off");
        expect(names.includes(REVIEW_TIME_OFF_TOOL.name)).toBe(rank >= 2);
      }
      expect(askToolNames({ field: false, dailyLog: false, rank, textRank: rank })).not.toContain(REVIEW_TIME_OFF_TOOL.name);
      expect((await reviewLeave(rank, false, "boss", confirm, refuse, refuse)).is_error).toBe(true);
      if (rank < 2) expect((await reviewLeave(rank, true, "boss", confirm, refuse, refuse)).is_error).toBe(true);
    }
  });
  it("lists without writing and approves only the exact message in either language", async () => {
    for (const text of ["show requests", "approve all", "don't approve leave 100001", "Approve leave 100001?", "Approve leave 100001 and 100002"]) {
      expect(leaveConfirmation(text)).toBeNull();
    }
    const list = await reviewLeave(2, true, "boss", null, read, refuse);
    expect(JSON.parse(list.content).requests[0]).toMatchObject({person:"Ana", confirmation:"Approve leave 100001"});
    for (const message of ["Approve leave 100001", "Aprobar permiso 100 001."]) {
      const result = await reviewLeave(2, true, "boss", leaveConfirmation(message), read, async id => {
        expect(id).toBe(row.id);
        return {error:null};
      });
      expect(result.content).toContain("Ana");
      expect(result.content).toContain("2027-01-02");
    }
  });
  it("rejects stale, ambiguous, partial and self approvals and reports failed writes", async () => {
    for (const data of [[], [row, {...row,id:row.id.slice(0,-1)+"2"}], [{...row,profile_id:"boss"}]]) {
      expect((await reviewLeave(2,true,"boss",confirm,async()=>({data,count:data.length,error:null}),refuse)).is_error).toBe(true);
    }
    expect((await reviewLeave(2,true,"boss",confirm,async()=>({data:[row],count:2,error:null}),refuse)).is_error).toBe(true);
    expect((await reviewLeave(2,true,"boss",confirm,read,async()=>({error:"already declined"}))).is_error).toBe(true);
  });
});
