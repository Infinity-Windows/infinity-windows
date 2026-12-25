import { expect, it } from "vitest";
import { doorTags, missedDoors } from "./doorTags";
import type { PlanSegment } from "./planOutline";

// A 1000 x 1000 point sheet at 8 feet to the inch, so 9 points to the foot.
const page = { width: 1000, height: 1000, scale: 8 };
const outline = [{ x: .1, y: .1 }, { x: .9, y: .1 }, { x: .9, y: .9 }, { x: .1, y: .9 }];
const path = (points: number[][], curve = false): PlanSegment[] => points.slice(1).map((p, i) => ({
  x1: points[i][0] / 1000, y1: points[i][1] / 1000, x2: p[0] / 1000, y2: p[1] / 1000, fill: false, width: .5, color: "#000000", ...(curve ? { curve } : {}) }));
const ring = (x: number, y: number) => path(Array.from({ length: 25 }, (_, i) => [x + 10 * Math.cos(i * Math.PI / 12), y + 10 * Math.sin(i * Math.PI / 12)]));
/** As Revit prints it: two half circles, a stroke of no length on one, and two lines. */
const capsule = (x: number, y: number) => [
  ...path([[x + 7, y - 7], [x + 14, y], [x + 7, y + 7]], true), ...path([[x - 7, y + 7], [x - 7, y + 7]]), ...path([[x - 7, y + 7], [x - 14, y], [x - 7, y - 7]], true),
  ...path([[x - 7, y + 7], [x + 7, y + 7]]), ...path([[x - 7, y - 7], [x + 7, y - 7]])];
const text = (words: string, x: number, y: number) => ({ text: words, x: x / 1000, y: y / 1000 });

it("reads ringed door numbers and leaves room names, wall types and window tags", () => {
  const square = path([[290, 90], [310, 90], [310, 110], [290, 110], [290, 90]]);
  const tags = doorTags([text("109", 110, 300), text("110b", 110, 500), text("105", 500, 500), text("3", 300, 100), text("107", 600, 600)],
    [...capsule(110, 300), ...capsule(110, 500), ...ring(500, 500), ...square], outline, 1, page);
  expect(tags.map(tag => [tag.mark, tag.outside])).toEqual([["109", true], ["110B", true], ["105", false]]);
});

it("lists the outside doors no mark speaks for", () => {
  const tag = (mark: string, x: number, y: number, outside = true) => ({ mark, sheet: 1, x: x / 1000, y: y / 1000, outside, feet: [111, 111] as [number, number] });
  const at = (x: number, y: number, more = {}) => ({ sheet: 1, x: x / 1000, y: y / 1000, ...more });
  const doors = [tag("109", 110, 300), tag("110A", 110, 340), tag("110B", 110, 420), tag("105", 500, 500, false)];
  // One door mark between them speaks for the nearest only.
  expect(missedDoors(doors, [at(80, 345)]).map(t => t.mark)).toEqual(["109", "110B"]);
  // A window beside a door is not its unit. A wide frame that holds it, or a door read as a window, is.
  const beside = (widthMm: number, heightMm = 1500) => missedDoors([doors[0]], [at(110, 345, { kind: "window", widthMm, heightMm })]).length;
  expect([beside(900), beside(4000), beside(1066, 2110)]).toEqual([1, 0, 0]);
});
