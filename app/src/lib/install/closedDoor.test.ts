import { describe, expect, it } from "vitest";
import { closedDoor } from "./planFrames";
import type { PlanSegment } from "./planOutline";

// One sheet unit is one inch. The wall runs along y = 100 with a 36 inch
// opening from x = 100 to 136, and the door is hinged at x = 100.
const page = (rows: number[][]) => ({ width: 1000, height: 1000, scale: 6,
  lines: rows.map(([x1,y1,x2,y2]) => ({ x1:x1/1000, y1:y1/1000, x2:x2/1000, y2:y2/1000, width:.8, color:"#000000" }) as PlanSegment) });
const wall = [[40,100,100,100],[136,100,200,100]];
const swing = Array.from({ length: 18 }, (_, i) => [i, i+1].flatMap(n => {
  const a = n*Math.PI/36;
  return [100+36*Math.cos(a), 100+36*Math.sin(a)];
}));
const open = { x:.1, y:.118, angle:Math.PI/2, spanIn:36, jambErrorMm:5 };

describe("closedDoor", () => {
  it("puts a door drawn open back in its wall as an estimate", () => {
    const door = closedDoor(page([...wall, ...swing]), open)!;
    expect(door.x).toBeCloseTo(.118);
    expect(door.y).toBeCloseTo(.1);
    expect(Math.abs(Math.sin(door.angle))).toBeLessThan(.01);
    expect(door).toMatchObject({ suggested: true, spanIn: 36 });
    expect(door.jambErrorMm).toBeUndefined();
  });
  it("leaves a measured opening alone, with or without a swing", () => {
    const closed = { x:.118, y:.1, angle:0, spanIn:36, jambErrorMm:5 };
    expect(closedDoor(page([...wall, ...swing]), closed)).toBeUndefined();
    expect(closedDoor(page(wall), open)).toBeUndefined();
  });
});
