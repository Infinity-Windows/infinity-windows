import { beforeEach, describe, expect, it, vi } from "vitest";

// One fake table reader: each table answers with what the test queued for it.
const answers: Record<string, { data: unknown; error: unknown }> = {};
vi.mock("./supabase", () => {
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) q[m] = () => q;
    q.maybeSingle = async () => answers[table];
    q.limit = async () => answers[table];
    return q;
  };
  return { supabase: { from: (table: string) => chain(table) } };
});
vi.mock("./install/api", () => ({ getMyProfile: vi.fn() }));

import { owesDailyLog } from "./dailyLogHold";

const owes = () => owesDailyLog("job", "me", "2026-12-06");

describe("a foreman's own part of the day's log", () => {
  beforeEach(() => { for (const k of Object.keys(answers)) delete answers[k]; });

  it("is owed when the job has no log today", async () => {
    answers.daily_logs = { data: null, error: null };
    expect(await owes()).toBe(true);
  });
  it("is not owed once they filed or last edited it", async () => {
    answers.daily_logs = { data: { id: "l", filed_by: "me", updated_by: "x" }, error: null };
    expect(await owes()).toBe(false);
    answers.daily_logs = { data: { id: "l", filed_by: "x", updated_by: "me" }, error: null };
    expect(await owes()).toBe(false);
  });
  it("is still owed when only another foreman wrote in it", async () => {
    answers.daily_logs = { data: { id: "l", filed_by: "x", updated_by: "x" }, error: null };
    answers.daily_log_contributions = { data: [], error: null };
    expect(await owes()).toBe(true);
  });
  it("is not owed when they added to it through the assistant", async () => {
    answers.daily_logs = { data: { id: "l", filed_by: "x", updated_by: "x" }, error: null };
    answers.daily_log_contributions = { data: [{ id: "c" }], error: null };
    expect(await owes()).toBe(false);
  });
  it("never holds anyone when the log cannot be read", async () => {
    answers.daily_logs = { data: null, error: { message: "offline" } };
    expect(await owes()).toBe(false);
  });
});
