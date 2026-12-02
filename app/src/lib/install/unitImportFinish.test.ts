import { describe, expect, it } from "vitest";
import { planImportUnits, type ImportOpening } from "./unitImportFinish";

const win = { kind: "window" as const, label: "W1", sheet: 2, widthMm: 1016, heightMm: 1524, configuration: "Fixed", material: "Aluminum" };
const opening = (key: string, mark: string, floor: string | null, draft: ImportOpening["draft"] | null = win): ImportOpening =>
  ({ key, mark, floor, sheet: 4, draft: draft ?? undefined });

describe("planImportUnits", () => {
  it("numbers each opening of a mark and carries the CAD definition", () => {
    const { units, leftOut } = planImportUnits([opening("b", "6", "Level 2"), opening("a", "6", "Level 1"), opening("c", "#1", "Level 1")], []);
    expect(leftOut).toEqual([]);
    expect(units.map(unit => [unit.key, unit.code])).toEqual([["c", "1-1"], ["a", "6-1"], ["b", "6-2"]]);
    expect(units[1].details).toEqual({
      placeholder: false, kind: "window", floor: "1", width: 40, height: 60, basis: "drawing", configuration: "Fixed", material: "Aluminum",
    });
    expect(units[1].reason).toBe("Imported from drawings: plan mark 6, plan sheet 4; CAD sheet 2: W1");
  });

  it("continues after units of that mark already on the job", () => {
    const { units } = planImportUnits([opening("a", "6", "Level 1"), opening("b", "6", "Level 1")], ["6-1", " 6-3 ", "7-1"]);
    expect(units.map(unit => unit.code)).toEqual(["6-2", "6-4"]);
  });

  it("imports a manually defined unit using its plan mark and floor", () => {
    const { units, leftOut } = planImportUnits([
      { ...opening("door", "D1", "Level 2", null), manualDefinition: { kind: "curtain_wall", width: 48, material: " Aluminum " } },
    ], ["D1-1"]);
    expect(leftOut).toEqual([]);
    expect(units[0]).toEqual({
      key: "door", mark: "D1", floor: "Level 2", code: "D1-2",
      details: { placeholder: false, kind: "curtain_wall", floor: "2", width: 48, material: "Aluminum" },
      reason: "Imported from drawings: plan mark D1, plan sheet 4; unit defined by hand",
    });
  });

  it("leaves out openings it cannot define, and says why", () => {
    const { units, leftOut } = planImportUnits([
      opening("a", "9", "Level 1", null),
      opening("b", "10", null, { ...win, kind: "" }),
      opening("c", "11", null),
    ], []);
    expect(leftOut).toEqual([
      { key: "a", mark: "9", floor: "Level 1", why: "no-definition" },
      { key: "b", mark: "10", floor: null, why: "type-unclear" },
    ]);
    expect(units).toHaveLength(1);
    expect(units[0].details.floor).toBeUndefined();
  });

  it("fills in a unit already on the job instead of adding it again", () => {
    const unit = (id: string, code: string, details = {}, hasSize = true) => ({ id, code, mark: null, details, hasSize });
    const plan = planImportUnits(
      [opening("a", "21", null), opening("b", "21", null), opening("c", "21", null), opening("d", "2", null), opening("e", "9", null, null)],
      ["21-1", "21-2", "2", "9", "30"],
      [unit("u1", "21-1"), unit("u2", "21-2", { kind: "door", material: "Steel" }), unit("u3", "2", {}, false), unit("u4", "9"), unit("u5", "30")],
      new Set(["u2:material"]),
    );
    expect(plan.units.map(row => row.code)).toEqual(["21-3"]);
    expect(plan.fills.map(row => [row.code, row.filled, row.differences.map(diff => diff.field)])).toEqual([
      ["2", ["kind", "configuration", "material", "width", "height"], []],
      ["21-1", ["kind", "configuration", "material"], []],
      ["21-2", ["configuration", "material"], ["kind", "material"]],
    ]);
    expect(plan.fills[2].details).toMatchObject({ kind: "door", material: "Aluminum", configuration: "Fixed" });
    expect(plan.fills[0].details).toMatchObject({ width: 40, basis: "drawing" });
    expect([plan.covered, plan.untouched, plan.leftOut]).toEqual([["9"], ["30"], []]);
  });

  it("pairs by the linked drawing's number when the plan numbers the opening differently", () => {
    const unit = (id: string, code: string, details = {}) => ({ id, code, mark: null, details, hasSize: false });
    const plan = planImportUnits(
      [opening("a", "55", null, { ...win, itemNumber: "56" }), opening("b", "1-A", null, { ...win, itemNumber: "1" }), opening("c", "1", null, { ...win, itemNumber: "1" })],
      ["56", "1"], [unit("u1", "56", { placeholder: true, kind: "door", builderDeferred: true }), unit("u2", "1")]);
    expect(plan.fills.map(row => [row.key, row.code])).toEqual([["c", "1"], ["a", "56"]]);
    expect(plan.fills[1].details).toMatchObject({ placeholder: false });
    expect(plan.fills[1].details).not.toHaveProperty("builderDeferred");
    expect(plan.units.map(row => row.code)).toEqual(["1-A-1"]);
  });
});
