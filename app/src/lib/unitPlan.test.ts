// The assistant's unit lookup carries what Workday shows: the Plan's lead and
// crew per activity, not only the map's single owner.
import { expect, it } from "vitest";
import { planForUnit, withUnitPlans } from "../../../supabase/functions/_shared/unitPlan";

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
