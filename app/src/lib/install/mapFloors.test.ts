import { expect, it } from "vitest";
import { flatFloors, unitFrames, type Floor } from "./mapFloors";
import type { PlanOutline, ProjectOpening } from "./types";

// Richardson's glass courtyard: 28, 30 and 32 are measured on the plan, and
// the curved 29, 31 and 33 between them are not. 43-1 is under 33.
const sheet = (page: number, measured = {}) => ({ id: `p${page}`, planset_id: "plan", page_number: page, page_aspect: .75,
  points: [{ x: .0605, y: .2919 }, { x: .8345, y: .2919 }, { x: .8345, y: .7467 }, { x: .0605, y: .7467 }],
  features: { fitview: { longSideM: 45.2957184, measured } } }) as unknown as PlanOutline;
const unit = (id: string, page: number, x: number, y: number, width: number, more = {}) => ({ id, opening_code: id, planset_id: "plan", page_number: page,
  pin_x: x, pin_y: y, unit_details: { kind: "window", basis: "drawing", width, height: 107.5, ...more } }) as unknown as ProjectOpening;
const frame = (x: number, y: number, width: number, fx: number, fy: number, angle: number, spanIn: number) =>
  ({ x, y, width, height: 107.5, frame: { x: fx, y: fy, angle, spanIn, jambErrorMm: 9 } });
const measured = {
  28: frame(.468, .624, 342.5, .48356, .61163, 0, 342.96),
  30: frame(.405, .516, 230, .4217, .50899, 2.23402, 230.52),
  32: frame(.525, .526, 291.5, .52213, .50512, .66322, 291.99),
};
const floors: Floor[] = [{ outline: sheet(1), level: 0 }, { outline: sheet(2, measured), level: 1 }];
const units = [unit("28", 2, .468, .624, 342.5), unit("30", 2, .405, .516, 230), unit("32", 2, .525, .526, 291.5),
  unit("29", 2, .399, .592, 119), unit("31", 2, .463, .44, 44.6), unit("33", 2, .591, .591, 130.4),
  unit("43-1", 1, .585, .614, 130.4), unit("wall", 2, .3, .3, 60), unit("corner", 2, .062, .3, 200, { cornerDeg: 90 })];

it("stands the curved corners between the frames they join, on every floor", () => {
  const frames = unitFrames(floors, units);
  expect([29, 31, 33].map(id => Math.round(frames.get(String(id))!.arc!.sweep * 180 / Math.PI))).toEqual([128, 90, 142]);
  expect(frames.get("43-1")).toBe(frames.get("33"));
  expect(frames.has("wall")).toBe(false);
});

it("draws a measured unit where it was measured and a corner around its corner", () => {
  const { floors: [, upper] } = flatFloors(floors, units);
  const of = (id: string) => upper.units.find(row => row.id === id)!;
  expect(of("28").middle[1]).toBeCloseTo((.61163 - .2919) * .75 / .774 * 100, 0);
  // The curve starts where 28 ends, give or take the post between them.
  const end = of("28").path[1], start = of("33").path;
  expect(Math.min(...[start[0], start[12]].map(p => Math.hypot(p[0] - end[0], p[1] - end[1])))).toBeLessThan(.5);
  expect(of("wall").middle[1]).toBeCloseTo(0);
  expect(of("corner").path).toHaveLength(3);
});
