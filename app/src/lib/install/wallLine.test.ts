import { expect, it } from "vitest";
import type { PlanSegment } from "./planOutline";
import { insideWall, wallLine } from "./wallLine";

const page = { width: 720, height: 720, scale: 6 }; // one point to the inch
const turn = 38 * Math.PI / 180, ux = Math.cos(turn), uy = Math.sin(turn);
/** A stroke along the wall's direction, `off` inches to its side, about the sheet's middle. */
const stroke = (from: number, to: number, off: number): PlanSegment => ({
  x1: .5 + (from * ux - off * uy) / 720, y1: .5 + (from * uy + off * ux) / 720, x2: .5 + (to * ux - off * uy) / 720, y2: .5 + (to * uy + off * ux) / 720, fill: false, width: 1, color: "#000000" });
const wall = [stroke(-150, 150, 0), stroke(-150, 150, 5), stroke(-150, 0, 2), stroke(0, 150, 3)];
const dimension: PlanSegment = { x1: 0, y1: .49, x2: 1, y2: .49, fill: false, width: 1, color: "#000000" };
const pin = { x: .5 - 20 * uy / 720 * -1, y: .5 - 20 * ux / 720 };

it("takes an inside unit's direction and place from the wall, not from a dimension line across it", () => {
  const read = wallLine([...wall, dimension], pin, 291, page)!;
  expect(Math.abs(Math.tan(read.angle))).toBeCloseTo(Math.tan(turn), 3);
  expect(read.lengthIn).toBeCloseTo(300, 0);
  expect(Math.hypot(read.x - .5, read.y - .5) * 720).toBeLessThan(4);
});

it("says nothing when no wall is drawn there, or two are equally likely", () => {
  expect(wallLine([dimension], pin, 291, page)).toBeUndefined();
  const across = wall.map(s => ({ ...s, x1: s.y1, y1: 1 - s.x1, x2: s.y2, y2: 1 - s.x2 }));
  expect(wallLine([...wall, ...across], { x: .5, y: .5 }, 291, page)).toBeUndefined();
});

it("drops a wall once the unit has moved from where it was read", () => {
  const features = { fitview: { inside: ["a"], insideWalls: { a: { x: .5, y: .5, angle: turn, lengthIn: 300, px: .4, py: .6 } } } };
  expect(insideWall({ id: "a", pin_x: .4, pin_y: .6 } as never, { features } as never)?.angle).toBe(turn);
  expect(insideWall({ id: "a", pin_x: .41, pin_y: .6 } as never, { features } as never)).toBeUndefined();
});
