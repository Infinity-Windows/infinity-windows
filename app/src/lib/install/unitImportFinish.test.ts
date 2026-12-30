import { describe, expect, it } from "vitest";
import { planImportUnits, type ImportOpening } from "./unitImportFinish";

const win = { kind: "window" as const, label: "W1", sheet: 2, widthMm: 1016, heightMm: 1524, configuration: "Fixed", material: "Aluminum" };
const opening = (key: string, mark: string, floor: string | null, draft: ImportOpening["draft"] | null = win): ImportOpening =>
  ({ key, mark, floor, sheet: 4, draft: draft ?? undefined });

describe("planImportUnits", () => {
  it("reserves the pinned clone even when an unpinned opening comes first", () => {
    const existing = ["6-1", "6-2"].map(code => ({id: code, code, mark: "6", details: { material: "Steel" }, hasSize: false}));
    const result = planImportUnits([opening("a", "6", null), {...opening("b", "6", null), pinnedUnitId: "6-1"}],
      existing.map(u => u.code), existing);
    expect(result.units).toEqual([]);
    expect(result.fills.map(f => [f.key, f.unitId, f.details.material])).toEqual([["a", "6-2", "Steel"], ["b", "6-1", "Steel"]]);
  });

  it("fills a resumed unit once and leaves conflicting sizes alone on a later revision", () => {
    const draft = { ...opening("r", "23", null), pinnedUnitId: "original" };
    const original = { id: "original", code: "23-1", mark: "23", hasSize: false, details: { material: "Steel" } };
    const saved = planImportUnits([draft], ["23-1"], [original]);
    expect(saved.units).toEqual([]);
    expect(saved.fills[0].details).toMatchObject({width: 40, height: 60, material: "Steel"});
    const revision = planImportUnits([{...draft, draft: {...win, widthMm: 1270}}], ["23-1"],
      [{...original, details: saved.fills[0].details, hasSize: true}]);
    expect(revision.units).toEqual([]);
    expect(revision.fills[0].filled).toEqual([]);
    expect(revision.fills[0].details).toEqual(saved.fills[0].details);
  });

  it("adds a slant to a unit saved square, and asks before changing one it has", () => {
    const slanted = { ...opening("a", "9", null), draft: { ...win, lean: [-20, -20] as [number, number] } };
    const saved = { id: "nine", code: "9-1", mark: "9", hasSize: true, details: { kind: "window" as const, width: 40, height: 60, configuration: "Fixed", material: "Aluminum" } };
    const [fill] = planImportUnits([slanted], ["9-1"], [saved]).fills;
    expect(fill).toMatchObject({ unitId: "nine", filled: ["shape"], differences: [], details: { ...saved.details, lean: [-20, -20] } });
    const again = { ...saved, details: { ...saved.details, lean: [0, 15] as [number, number] } };
    const [asked] = planImportUnits([slanted], ["9-1"], [again]).fills;
    expect(asked.filled).toEqual([]);
    expect(asked.differences).toEqual([{ field: "shape", existing: "left side straight, right side 15° right", cad: "left side 20° left, right side 20° left" }]);
    expect(planImportUnits([slanted], ["9-1"], [again], new Set(["nine:shape"])).fills[0].details.lean).toEqual([-20, -20]);
    expect(planImportUnits([slanted], ["9-1"], [{ ...saved, details: fill.details }]).covered).toEqual(["9-1"]);
  });

  it("fills in the panel widths a saved unit lacks and never replaces ones it has", () => {
    const pair = { ...opening("a", "9", null), draft: { ...win, configuration: "Two fixed panels", divisions: { acrossMm: [381] } } };
    const saved = { id: "nine", code: "9-1", mark: "9", hasSize: true, details: { kind: "window" as const, width: 40, height: 60, configuration: "Two fixed panels", material: "Aluminum" } };
    const [fill] = planImportUnits([pair], ["9-1"], [saved]).fills;
    expect(fill).toMatchObject({ filled: ["panels"], details: { ...saved.details, panels: [15, 25] } });
    expect(planImportUnits([pair], ["9-1"], [{ ...saved, details: { ...saved.details, panels: [20, 20] } }]).covered).toEqual(["9-1"]);
    expect(planImportUnits([pair], []).units[0].details.panels).toEqual([15, 25]);
  });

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

it("keeps a named plan floor so a rebuild cannot silently move it upstairs", () => {
  const { units } = planImportUnits([opening("a", "6", "Main level")], []);
  expect(units[0].details.floor).toBeUndefined();
  expect(units[0].details.planFloor).toBe("Main level");
});
