import { describe, expect, it } from "vitest";
import type { WorkSession, WorkUnit } from "../customWork/model";
import type { ProjectOpening } from "./types";
import { jobMaterials, materialSize, unitMaterials, unsyncedUnits, withEstimates } from "./unitMaterials";
import { countStages, unitStages } from "./unitStage";

const door = { widthIn: 36, heightIn: 96 };
const estimates = (...input: Parameters<typeof withEstimates>) => unitMaterials(withEstimates(...input)).map(row => row.amount);
const unit = (unit_details: object, more: object = {}) => ({ id: "u", status: "planned", work_started_at: null, unit_details, ...more }) as unknown as ProjectOpening;

describe("unit materials", () => {
  it("estimates from size, and from the job's own screw spacing", () => {
    expect(estimates({}, door, null)).toEqual([22, 25, 3.5, .9, 22, 34]);
    expect(estimates({}, door, { fastener_spacing_in: 8 })[0]).toBe(33);
    expect(estimates({}, null, null).every(amount => amount === null)).toBe(true);
  });

  it("changes only on a sync, which keeps an amount a person set, zero included", () => {
    const saved = withEstimates({ width: 36, height: 96, basis: "unit" }, door, null);
    const resized = { ...saved, height: 48, materials: { ...saved.materials, shims: { estimate: 34, amount: 0 } } };
    expect(unitMaterials(resized)[0].amount).toBe(22);
    const [{ details }] = unsyncedUnits([unit(resized)], null);
    expect(unitMaterials(details)[0].amount).toBe(14);
    expect(unitMaterials(details)[5]).toEqual({ key: "shims", amount: 0, estimate: 22, set: true });
    expect(unsyncedUnits([unit(details)], null)).toEqual([]);
  });

  it("adds up what is saved", () => {
    const rough = unit({ width: 36, height: 96, basis: "rough" });
    expect(materialSize(rough)).toEqual(door);
    const job = jobMaterials([unit(withEstimates({}, door, null)), unit({ materials: { screws: { estimate: 22, amount: 30 } } }), rough]);
    expect(job).toMatchObject({ estimated: 2, setByHand: 1 });
    expect(job.rows[0].total).toBe(52);
  });
});

it("tells done, in progress and not started apart", () => {
  const openings = ["a", "b", "c", "d", "e"].map(id => unit({}, { id, status: id === "d" ? "installed" : "planned" }));
  const work = (opening_id: string, facts = {}) => ({ id: `w-${opening_id}`, opening_id, facts }) as unknown as WorkUnit;
  const session = { id: "s", unit_id: "w-b", stage: "Flashing", started_at: "2026-12-20T15:00:00Z", ended_at: null } as unknown as WorkSession;
  const stages = unitStages(openings, [session], [work("a", { installation_complete: "Yes" }), work("b")],
    [{ opening_id: "c", activity: "Flashing", done_at: "2026-12-20T15:00:00Z" }]);
  expect([...stages.values()]).toEqual(["done", "started", "started", "done", "waiting"]);
  expect(countStages(["a", "b", "e"], stages)).toEqual({ done: 1, started: 1, waiting: 1 });
});
