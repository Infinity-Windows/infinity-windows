import { expect, it } from "vitest";
import { activityShifts, isOldTracking, trackingOf } from "./activityShifts";
import type { ActivityRow } from "./activityRows";
import type { TimeShift } from "../../lib/timeclock";

const timer = (id: string, activity: string, seconds: number, sourceTable = "custom_work_sessions") =>
  ({ id, activity, seconds, sourceTable, jobId: "job", personId: "p", person: "Pat", started: "2026-12-08T15:00:00Z", ended: "2026-12-08T16:00:00Z" }) as unknown as ActivityRow;
const shift = { id: "s", profile_id: "p", project_id: "job", cost_code_id: null, clock_in_at: "2026-12-08T14:00:00Z", clock_out_at: "2026-12-08T18:00:00Z", break_seconds: 0, break_started_at: null, status: "approved" } as unknown as TimeShift;

it("groups clocked labor by activity, marks older tracking, and keeps the clock as the total", () => {
  const rows = activityShifts([timer("a", "Setting glass", 3600), timer("b", "Glazing", 1800), timer("c", "Flashing", 1800, "unit_sessions")], [shift]);
  expect(rows.map((r) => r.cost_code_id)).toEqual(["now:Setting glass", "old:Glazing", "old:Flashing", "untimed"]);
  expect(rows.map((r) => trackingOf(r.cost_code_id!))).toEqual([undefined, "old", "old", "untimed"]);
  const hours = rows.map((r) => (Date.parse(r.clock_out_at!) - Date.parse(r.clock_in_at)) / 3600000);
  expect(hours).toEqual([1, 0.5, 0.5, 2]);
  expect(hours.reduce((a, b) => a + b)).toBe(4);
  expect(isOldTracking({ sourceTable: "custom_work_sessions", activity: "Setup" })).toBe(false);
});
