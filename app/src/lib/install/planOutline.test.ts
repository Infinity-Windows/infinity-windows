import { describe, expect, it } from "vitest";
import { findPlanOutlines, planLongSideMetres, planScaleFeetPerInch, type PlanSegment } from "./planOutline";

const pen = (x1: number, y1: number, x2: number, y2: number, width: number): PlanSegment =>
  ({ x1, y1, x2, y2, width, fill: false, color: "#000000" });

describe("findPlanOutlines", () => {
  it("takes the heavy pen as walls, bridges a window gap, and ignores the patio drawn around it", () => {
    const walls = [
      pen(.3, .3, .45, .3, 1.5), pen(.55, .3, .7, .3, 1.5), // north wall with a window gap
      pen(.7, .3, .7, .6, 1.5), pen(.7, .6, .3, .6, 1.5), pen(.3, .6, .3, .3, 1.5),
    ];
    const patio = [pen(.1, .1, .9, .1, .2), pen(.9, .1, .9, .9, .2), pen(.9, .9, .1, .9, .2), pen(.1, .9, .1, .1, .2)];
    const marks = [{ x: .5, y: .29 }, { x: .71, y: .45 }, { x: .5, y: .61 }];
    const [best] = findPlanOutlines([...walls, ...patio], marks, .75);
    expect(best.layer).toBe("pen 1.5+");
    expect(best.anchors).toBeGreaterThan(2);
    const xs = best.shapes[0].points.map(point => point.x), ys = best.shapes[0].points.map(point => point.y);
    expect(Math.min(...xs)).toBeCloseTo(.3, 1);
    expect(Math.max(...xs)).toBeCloseTo(.7, 1);
    expect(Math.min(...ys)).toBeCloseTo(.3, 1);
    expect(Math.max(...ys)).toBeCloseTo(.6, 1);
  });
});

describe("plan scale", () => {
  it("reads the stated scale, and the plan's own when a detail is drawn larger beside it", () => {
    expect(planScaleFeetPerInch(`SCALE: 1/8" = 1'-0"`)).toBe(8);
    expect(planScaleFeetPerInch(`1/4" = 1'-0"  DETAIL 3" = 1'-0"`)).toBe(4);
  });
  it("turns a sheet span into metres", () => {
    // Half of a 36 in wide sheet at 1/8" scale is 144 ft.
    expect(planLongSideMetres([{ x: .25, y: .2 }, { x: .75, y: .2 }, { x: .75, y: .4 }], .667, 2592, 8)).toBeCloseTo(43.89, 1);
  });
});
