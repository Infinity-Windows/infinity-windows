import type { PlanSegment } from "./planOutline";

/**
 * How a unit's two jambs lean, read from its shop drawing.
 *
 * Building 3's CADs draw a third of their windows out of square: jambs
 * raked to follow a sloped wall, some on both sides (a parallelogram), some
 * on one (a trapezoid). The drawing prints the angle ("70.0°") but not which
 * jamb it belongs to or which way it goes, so the angle comes from the text
 * and the side and direction from the frame's own lines. A lean is only
 * reported when the two agree.
 *
 * Each number is degrees off plumb, seen from OUTSIDE as the drawing is,
 * positive when the top of the jamb sits to the right of its foot.
 * `[20, 20]` leans right as a whole; `[0, -20]` has its right jamb raked in.
 */
export type UnitLean = [left: number, right: number];

type Crop = { left: number; top: number; right: number; bottom: number };

export function readUnitLean(segments: readonly PlanSegment[], crop: Crop, pageAspect: number, printedAngles: readonly number[]): UnitLean | null {
  // What the drawing says a raked jamb is off plumb: 70° and 110° both mean 20.
  const stated = [...new Set(printedAngles.map(angle => Math.round(Math.abs(90 - angle))).filter(off => off >= 3 && off <= 60))];
  if (!stated.length) return null;
  const raked: { x: number; off: number; length: number }[] = [];
  for (const { x1, y1, x2, y2 } of segments) {
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    if (mx < crop.left || mx > crop.right || my < crop.top || my > crop.bottom) continue;
    // Top minus foot, with y measured in the same units as x.
    const [top, foot] = y1 < y2 ? [{ x: x1, y: y1 }, { x: x2, y: y2 }] : [{ x: x2, y: y2 }, { x: x1, y: y1 }];
    const rise = (foot.y - top.y) * pageAspect, run = top.x - foot.x;
    const length = Math.hypot(rise, run);
    if (length < (crop.bottom - crop.top) * pageAspect * .2) continue;
    const off = Math.atan2(run, rise) * 180 / Math.PI;
    if (stated.some(angle => Math.abs(Math.abs(off) - angle) <= 2.5)) raked.push({ x: mx, off, length });
  }
  if (!raked.length) return null;
  // The plumb lines of the same drawing say where its middle is.
  const xs = raked.map(row => row.x);
  const spread = Math.max(...xs) - Math.min(...xs);
  const mean = (rows: typeof raked) => {
    const total = rows.reduce((sum, row) => sum + row.length, 0);
    return Math.round(rows.reduce((sum, row) => sum + row.off * row.length, 0) / total);
  };
  if (spread > (crop.right - crop.left) * .12) {
    const middle = (Math.max(...xs) + Math.min(...xs)) / 2;
    return [mean(raked.filter(row => row.x < middle)), mean(raked.filter(row => row.x >= middle))];
  }
  // One raked jamb. Which side it is on is told by the plumb jamb opposite.
  const plumb = segments.filter(({ x1, y1, x2, y2 }) => {
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    return mx >= crop.left && mx <= crop.right && my >= crop.top && my <= crop.bottom &&
      Math.abs(x2 - x1) < .0005 && Math.abs(y2 - y1) * pageAspect > (crop.bottom - crop.top) * pageAspect * .2;
  }).map(segment => segment.x1);
  if (!plumb.length) return null;
  const at = xs.reduce((sum, x) => sum + x, 0) / xs.length;
  const left = plumb.filter(x => x < at).length, right = plumb.filter(x => x > at).length;
  if (left === right) return null;
  return left > right ? [0, mean(raked)] : [mean(raked), 0];
}
