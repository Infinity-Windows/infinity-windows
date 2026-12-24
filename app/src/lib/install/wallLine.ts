import type { PlanSegment } from "./planOutline";
import type { PlanOutline, ProjectOpening } from "./types";

export type WallLine = { x: number; y: number; angle: number; lengthIn: number };

/**
 * The wall a mark stands beside, from the plan's own strokes. A wall is many
 * strokes running one way in a narrow band; a dimension line or a leader is
 * one or two. Nothing comes back when two directions are about as strong.
 */
export function wallLine(lines: readonly PlanSegment[], at: { x: number; y: number }, widthIn: number,
  page: { width: number; height: number; scale: number }): WallLine | undefined {
  const sx = page.width * page.scale / 6, sy = page.height * page.scale / 6; // sheet to inches
  const reach = Math.max(48, Math.min(96, widthIn * .3)), half = Math.max(24, widthIn / 2);
  const strokes = lines.flatMap(s => {
    if (s.fill || s.width < .4 || !/^#(?:[0-7][0-9a-f]){3}$/i.test(s.color)) return [];
    const dx = (s.x2 - s.x1) * sx, dy = (s.y2 - s.y1) * sy, length = Math.hypot(dx, dy);
    if (length < 6) return [];
    const x = (s.x1 - at.x) * sx, y = (s.y1 - at.y) * sy, ux = dx / length, uy = dy / length;
    const from = x * ux + y * uy;
    return [{ x, y, ux, uy, from, to: from + length, off: x * uy - y * ux, turn: (Math.atan2(dy, dx) + Math.PI) % Math.PI }];
  });
  const near = strokes.filter(s => Math.abs(s.off) < reach && s.from < half && s.to > -half);
  const apart = (a: number, b: number) => { const d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };
  // Each stroke proposes itself as one face of the wall; the band within a wall's depth of it is the evidence.
  const options = near.map(s => {
    const band = strokes.filter(o => apart(o.turn, s.turn) < .01).flatMap(o => {
      const off = o.x * s.uy - o.y * s.ux, a = o.x * s.ux + o.y * s.uy, sign = o.ux * s.ux + o.uy * s.uy < 0 ? -1 : 1;
      const b = a + sign * (o.to - o.from);
      return off >= s.off - .1 && off <= s.off + 14 ? [{ off, from: Math.min(a, b), to: Math.max(a, b) }] : [];
    });
    const drawn = band.reduce((sum, o) => sum + Math.max(0, Math.min(half, o.to) - Math.max(-half, o.from)), 0);
    const faces = new Set(band.filter(o => o.to > -half && o.from < half).map(o => Math.round(o.off))).size;
    return { s, band, faces, score: drawn / (1 + Math.abs(s.off) / reach) };
  }).filter(o => o.faces > 1).sort((a, b) => b.score - a.score);
  const best = options[0];
  if (!best || best.score < half || options.some(o => apart(o.s.turn, best.s.turn) > .1 && o.score > best.score * .75)) return;
  // Follow the wall both ways from the mark until it stops.
  const runs = [...best.band].sort((a, b) => a.from - b.from);
  let from = 0, to = 0, found = false;
  for (const run of runs) {
    if (found && run.from <= to + 6) { to = Math.max(to, run.to); continue; }
    if (found && to >= -half && from <= half && to - from >= 24) break;
    from = run.from; to = run.to; found = true;
  }
  const offs = best.band.map(o => o.off), off = (Math.min(...offs) + Math.max(...offs)) / 2;
  const { ux, uy } = best.s, lengthIn = to - from;
  // A run about the unit's own width is where it stands; a longer one only gives the line.
  const along = Math.abs(lengthIn - widthIn) <= 12 ? (from + to) / 2 : Math.max(from, Math.min(to, 0));
  return { x: at.x + (along * ux + off * uy) / sx, y: at.y + (along * uy - off * ux) / sy, angle: Math.atan2(uy, ux), lengthIn };
}

/** The wall each inside unit stands in, kept with the pin it was read for. */
export type InsideWalls = Record<string, WallLine & { px: number; py: number }>;
type Pinned = Pick<ProjectOpening, "id" | "pin_x" | "pin_y">;
type Fit = { inside?: string[]; insideWalls?: InsideWalls };
export const fitOf = (outline: Pick<PlanOutline, "features">) => (outline.features as { fitview?: Fit } | null)?.fitview ?? {};

/** The wall read for a unit inside the building, while its pin is still where it was read. */
export function insideWall(unit: Pinned, outline: Pick<PlanOutline, "features">): WallLine | undefined {
  const { inside, insideWalls } = fitOf(outline), wall = inside?.includes(unit.id) ? insideWalls?.[unit.id] : undefined;
  return wall && wall.px === Number(unit.pin_x) && wall.py === Number(unit.pin_y) ? wall : undefined;
}
