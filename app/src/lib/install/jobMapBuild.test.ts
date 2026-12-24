import { describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({}));
vi.mock("./pdf", () => ({}));
vi.mock("./unitImportMap", () => ({}));

import { mapGeometryPins, planJobPins, placeUnitsOnMarks, unitMark } from "./jobMapBuild";

describe("placeUnitsOnMarks", () => {
  it("puts each unit on a mark of its kind on its own floor, and says which could not be placed", () => {
    const mark = (name: string, floor: number, x: number) => ({ mark: name, floor, sheet: floor, x, y: .5 });
    const unit = (code: string, floor: number | null) => ({ id: code, code, mark: unitMark(code), floor });
    const plan = placeUnitsOnMarks(
      [unit("6-1", 1), unit("6-2", 1), unit("6-3", 2), unit("1-A-1", 2), unit("9-1", 1), unit("6-4", 1)],
      [mark("6", 1, .2), mark("#6", 1, .1), mark("6", 2, .3), mark("1-A", 2, .4), mark("7", 1, .5)],
    );
    expect(plan.placements.map(row => `${row.unit.code}@${row.at.floor}:${row.at.x}`)).toEqual(["1-A-1@2:0.4", "6-1@1:0.1", "6-2@1:0.2", "6-3@2:0.3"]);
    expect(plan.unplaced).toEqual([{ code: "6-4", why: "more-units-than-marks" }, { code: "9-1", why: "no-mark-on-plan" }]);
    expect(plan.spareMarks).toBe(1);
    expect(plan.sharedMarks).toBe(2);
  });
});

it("resumes a named level without moving a manually placed clone", () => {
  const placed = { id: "a", opening_code: "6-1", planset_id: "plan", page_number: 2,
    pin_x: .42, pin_y: .13, unit_details: { planFloor: "Main level" } };
  const plan = planJobPins([placed, { ...placed, id: "b", opening_code: "6-2", pin_x: null, pin_y: null }], "plan", [
    { mark: "6", floor: "lower", sheet: 1, x: .2, y: .5 },
    { mark: "6", floor: "main", sheet: 2, x: .6, y: .4 },
  ]);
  expect(plan.alreadyPlaced).toBe(1);
  expect(plan.placements.map(({unit, at}) => [unit.id, at.sheet])).toEqual([["b", 2]]);
});

it("leaves first-floor 6-1 unplaced when only floor two has a 6", () => {
  const result = placeUnitsOnMarks([{ id: "a", code: "6-1", mark: "6", floor: 1 }],
    [{ mark: "6", floor: 2, sheet: 9, x: .4, y: .5 }]);
  expect(result.placements).toEqual([]);
  expect(result.spareMarks).toBe(1);
  expect(result.unplaced[0].why).toBe("floor-mismatch");
});

it("reserves the pinned twin and gives the exact floor priority over an unknown floor", () => {
  const row = { id: "a", opening_code: "6-1", planset_id: "plan", page_number: 1,
    pin_x: .2, pin_y: .4, unit_details: { floor: "1" } };
  const free = { ...row, pin_x: null, pin_y: null };
  const plan = planJobPins([row, { ...free, id: "b", opening_code: "6-2", unit_details: undefined },
    { ...free, id: "c", opening_code: "6-3" }], "plan", [
    { mark: "6", floor: 1, sheet: 1, x: .2001, y: .4 },
    { mark: "#6", floor: 1, sheet: 1, x: .6, y: .4 },
    { mark: "6", floor: 2, sheet: 2, x: .2, y: .4 },
  ]);
  expect(plan.alreadyPlaced).toBe(1);
  expect(plan.placements.map(({ unit, at }) => [unit.id, at.sheet, at.x])).toEqual([["c", 1, .6], ["b", 2, .2]]);
});

it("reserves original clone positions before assigning any remaining free marks", () => {
  const row = { id: "a", opening_code: "A-1", planset_id: null, page_number: 1,
    pin_x: null, pin_y: null, unit_details: { floor: "2" } };
  const left = { mark: "A", sheet: 3, floor: 2, x: .23, y: .4 };
  const right = { ...left, x: .82 };
  const clone = { ...row, id: "b", opening_code: "A-2",
    unit_details: { floor: "2", drawingSource: { plansetId: "plan", sheet: 3, x: .2301, y: .4 } } };
  for (const rows of [[row, clone], [clone, row]]) {
    const { placements } = planJobPins(rows, "plan", [right, left]);
    expect(Object.fromEntries(placements.map(({unit, at}) => [unit.id, at.x]))).toEqual({a: .82, b: .23});
  }
  expect(planJobPins([row, clone], "different", [left, right]).placements[0].unit.id).toBe("a");
  const manual = { ...row, planset_id: "plan", page_number: 3, pin_x: .23, pin_y: .4 };
  const resumed = planJobPins([manual, clone], "plan", [left, right]);
  expect(resumed.placements.map(({unit, at}) => [unit.id, at.x])).toEqual([["b", .82]]);
});

it("keeps unmatched marks on a partially matched sheet without making new units", () => {
  const marks = ["A", "B", "A"].map((mark, i) => ({ mark, sheet: 1, floor: 1, x: .1 * i, y: .5 }));
  const unit = { id: "saved", code: "A-1", floor: 1, mark: "A", source: marks[2] };
  const { placements } = placeUnitsOnMarks([unit], marks);
  expect(mapGeometryPins(placements, marks).map(p => p.key)).toEqual(["anchor-0", "anchor-1", "saved"]);
  expect(placements).toHaveLength(1);
});

describe("floors the job numbers and the plan names", () => {
  const unit = (code: string, floor: string) => ({ id: code, opening_code: code, planset_id: null, page_number: 1, pin_x: null, pin_y: null, unit_details: { floor } });
  const mark = (name: string, floor: string, x: number) => ({ mark: name, floor, sheet: floor === "lower" ? 1 : 2, x, y: .5 });
  const job = [unit("34", "0"), unit("35", "0"), unit("41A-1", "0"), unit("41A-2", "0"), unit("2", "1"), unit("3", "1"), unit("5", "1"), unit("5-1", "1")];
  const plan = [mark("34", "lower", .1), mark("35", "lower", .2), mark("41A", "lower", .3), mark("41A", "lower", .4),
    mark("2", "main", .1), mark("3", "main", .2), mark("5", "main", .3), mark("5", "main", .4)];

  it("places every unit when the marks agree on which floor is which", () => {
    const result = planJobPins(job, "plan", plan);
    expect(result.unplaced).toEqual([]);
    expect(Object.fromEntries(result.placements.map(({ unit: u, at }) => [u.code, at.sheet]))).toEqual(
      { "34": 1, "35": 1, "41A-1": 1, "41A-2": 1, "2": 2, "3": 2, "5": 2, "5-1": 2 });
  });

  it("does not guess from a few marks, or when the marks disagree", () => {
    expect(planJobPins([unit("34", "0"), unit("35", "0")], "plan", plan).placements).toEqual([]);
    const mixed = [unit("34", "0"), unit("35", "0"), unit("41A-1", "0"), unit("2", "0"), unit("3", "0")];
    expect(planJobPins(mixed, "plan", plan).placements).toEqual([]);
  });
});

it("offers the last unit the last mark when their numbers disagree, and never places it", () => {
  const unit = (code: string, floor: number | string | null = 1) => ({ id: code, code, mark: code, floor });
  const at = (mark: string, x: number, floor: number | string = 1) => ({ mark, floor, sheet: 1, x, y: .5 });
  const plan = placeUnitsOnMarks([unit("54"), unit("56")], [at("54", .1), at("55", .5)]);
  expect(plan.placements.map(row => row.unit.code)).toEqual(["54"]);
  expect(plan.leftover).toMatchObject({ unit: { code: "56" }, at: { mark: "55", x: .5 } });
  expect(placeUnitsOnMarks([unit("56"), unit("57")], [at("55", .5)]).leftover).toBeUndefined();
  expect(placeUnitsOnMarks([unit("56")], [at("55", .5), at("58", .7)]).leftover).toBeUndefined();
  expect(placeUnitsOnMarks([unit("56")], [at("55", .5, 2)]).leftover).toBeUndefined();
});
