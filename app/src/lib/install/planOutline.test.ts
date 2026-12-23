import { describe, expect, it } from "vitest";
import { findPlanOutlines, refinePerimeter, planLongSideMetres, planScaleFeetPerInch, type PlanSegment } from "./planOutline";

const pen = (x1: number, y1: number, x2: number, y2: number, width: number): PlanSegment =>
  ({ x1, y1, x2, y2, width, fill: false, color: "#000000" });

describe("findPlanOutlines", () => {
  it("uses glazing evidence to retain an angled bay without changing the original trace",()=>{
    const points=[[.2,.2],[.8,.2],[.8,.6],[.55,.6],[.5,.55],[.45,.6],[.2,.6]];
    const lines=points.map(([x,y],i)=>{
      const [a,b]=points[(i+1)%points.length];
      return pen(x,y,a,b,1);
    });
    const pins=[{x:.5,y:.55},{x:.8,y:.4},{x:.2,y:.4}];
    const frames=pins.map((p,i)=>({...p,spanIn:25,angle:i ? Math.PI/2 : Math.PI/4}));
    const [reading]=findPlanOutlines(lines,pins,1);
    const page={width:1200,height:1200,scale:6,lines};
    expect(refinePerimeter(page,reading,pins,[])).toBe(reading.shapes[0]);
    const improved=refinePerimeter(page,reading,pins,frames);
    expect(improved.points.some(p=>Math.abs(p.x-.5)<.025 && p.y<.58)).toBe(true);
    expect(improved).not.toBe(reading.shapes[0]);
  });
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
