import { fitviewCalibration, DEFAULT_LONG_SIDE_M } from "../fitview/adapter";
import { nearestPointOnOutline } from "./cad";
import type { PlanOutline, ProjectOpening } from "./types";
import { unitNominalSize } from "./unitSize";
import { insideWall } from "./wallLine";
import { currentCourtyard, type Courtyard } from "./courtyard";
import { currentMeasurement, type Measurements } from "./placementTolerance";
import type { PlanFrame } from "./planFrames";

// Which floors a job's map has and which units stand on each. Kept apart from
// the 3D model so a unit's card can draw the flat map without waiting for (or,
// with no signal, ever having) three.js.

export type Floor = { outline: PlanOutline; level: number };

export const onSheet = (opening: ProjectOpening, outline: PlanOutline) =>
  opening.planset_id === outline.planset_id && opening.page_number === outline.page_number &&
  opening.pin_x != null && opening.pin_y != null && !opening.unit_details?.placeholder;

/** Which storey each outlined sheet is: the floor its units say, else sheet order. */
export function floorsOf(outlines: readonly PlanOutline[], openings: readonly ProjectOpening[]): Floor[] {
  return outlines.map(outline => {
    const votes = new Map<number, number>();
    for (const opening of openings) {
      if (!onSheet(opening, outline)) continue;
      const floor = Number(opening.unit_details?.floor?.match(/-?\d{1,3}/)?.[0]);
      if (Number.isFinite(floor)) votes.set(floor, (votes.get(floor) ?? 0) + 1);
    }
    const level = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
    return { outline, level: level ?? 1000 + outline.page_number };
  }).sort((a, b) => a.level - b.level);
}

/** One outline per sheet of the plan the map is drawn from. */
export function mapOutlines(outlines: readonly PlanOutline[], preferred: PlanOutline | null | undefined): PlanOutline[] {
  const byPage = new Map<number, PlanOutline>();
  for (const row of outlines)
    if (row.planset_id === preferred?.planset_id && row.points.length > 2) byPage.set(row.page_number, row);
  return [...byPage.values()];
}

type Spot = [number, number];
const within = (ring: readonly Spot[], [x, y]: Spot) => ring.reduce((odd, a, i) => {
  const b = ring[(i + 1) % ring.length];
  return (a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] ? !odd : odd;
}, false);
const apart = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** A bent unit's own line, end to end; its frame is kept by the circle's centre. */
const arcPath = (centre: Spot, angle: number, sweep: number, radius: number) => Array.from({ length: 13 }, (_, i): Spot => {
  const a = angle + (i / 12 - .5) * sweep;
  return [centre[0] + radius * Math.sin(a), centre[1] - radius * Math.cos(a)];
});

/**
 * Where each unit stands on its sheet, for every unit known better than "the
 * wall nearest its mark": read from the plan's strokes, set in an inside wall,
 * or the curved corner that joins two frames standing inside the building.
 *
 * A curve is only placed when its own length, bent through the angle between
 * those two frames, closes the gap they leave (Richardson 29, 31 and 33). A
 * unit of the same width marked in the same place on another floor stands
 * under or over it (42-1 and 43-1).
 */
export function unitFrames(floors: readonly Floor[], openings: readonly ProjectOpening[]): Map<string, PlanFrame> {
  const frames = new Map<string, PlanFrame>(), curves: { pin: Spot; width: number; frame: PlanFrame }[] = [];
  const left: { id: string; pin: Spot; width: number }[] = [];
  for (const { outline } of floors) {
    const fit = (outline.features as { fitview?: { measured?: Measurements; estimates?: Measurements; courtyard?: Courtyard; inside?: string[] } } | null)?.fitview ?? {};
    const units = openings.filter(o => onSheet(o, outline)), court = currentCourtyard(fit.courtyard, units, fit.inside ?? []);
    const aspect = outline.page_aspect || 1, xs = outline.points.map(p => p.x), ys = outline.points.map(p => p.y * aspect);
    // One page width in metres.
    const metres = (fitviewCalibration(outline.features).longSideM ?? DEFAULT_LONG_SIDE_M) /
      Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1e-6);
    const at = (p: { x: number; y: number }): Spot => [Number(p.x) * metres, Number(p.y) * aspect * metres];
    const ends: { of: string; at: Spot; out: Spot }[] = [], loose: typeof left = [];
    for (const o of units) {
      const own = insideWall(o, outline), widthIn = unitNominalSize(o).widthIn;
      const frame = (fit.inside?.includes(o.id) ? undefined : (currentMeasurement(o, fit.measured) ?? court?.members[o.id] ?? currentMeasurement(o, fit.estimates))?.frame)
        ?? o.unit_details?.previewFrame ?? (own && { x: own.x, y: own.y, angle: own.angle, spanIn: widthIn ?? 36, suggested: true });
      if (!frame) {
        if (widthIn && !fit.inside?.includes(o.id)) loose.push({ id: o.id, pin: at({ x: o.pin_x!, y: o.pin_y! }), width: widthIn * .0254 });
        continue;
      }
      frames.set(o.id, frame);
      if (frame.arc || frame.suggested) continue;
      const middle = at(frame), along: Spot = [Math.cos(frame.angle), Math.sin(frame.angle)];
      for (const way of [-1, 1]) {
        const end = [0, 1].map(axis => middle[axis] + way * along[axis] * frame.spanIn * .0127) as Spot;
        const wall = nearestPointOnOutline(outline.points, { x: end[0] / metres, y: end[1] / metres / aspect }, aspect);
        if (wall && apart(at(wall.point), end) > .8) ends.push({ of: o.id, at: end, out: [way * along[0], way * along[1]] });
      }
    }
    for (const unit of loose) {
      const fits = ends.flatMap((a, i) => ends.slice(i + 1).flatMap(b => {
        const turn = Math.acos(Math.max(-1, Math.min(1, -a.out[0] * b.out[0] - a.out[1] * b.out[1])));
        if (a.of === b.of || turn < .3) return [];
        const middle: Spot = [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2], gap = apart(a.at, b.at);
        const radius = unit.width / turn, chord = 2 * radius * Math.sin(turn / 2), away = apart(unit.pin, middle);
        if (Math.abs(chord - gap) > .2 || away > unit.width) return [];
        const bulge = Math.atan2(a.out[0] + b.out[0], -a.out[1] - b.out[1]), back = radius * Math.cos(turn / 2);
        return [{ away, frame: { x: (middle[0] - Math.sin(bulge) * back) / metres, y: (middle[1] + Math.cos(bulge) * back) / metres / aspect,
          angle: bulge, spanIn: chord / .0254, suggested: true, arc: { radiusMm: radius * 1000 + 60, innerMm: radius * 1000 - 60,
            sweep: turn, arcMm: unit.width * 1000, chordMm: chord * 1000, endDifferenceMm: Math.abs(chord - gap) * 1000 } } satisfies PlanFrame }];
      })).sort((a, b) => a.away - b.away);
      if (!fits.length) { left.push(unit); continue; }
      frames.set(unit.id, fits[0].frame);
      curves.push({ ...unit, frame: fits[0].frame });
    }
  }
  for (const unit of left) {
    const over = curves.find(curve => Math.abs(curve.width - unit.width) < .026 && apart(curve.pin, unit.pin) < 2);
    if (over) frames.set(unit.id, over.frame);
  }
  return frames;
}

/** `path` is the unit's line on the wall, end to end; a corner or a curve has more than two points. */
export type FlatUnit = { id: string; code: string; path: Spot[]; middle: Spot; out: Spot };
export type FlatFloor = { ring: Spot[]; units: FlatUnit[] };

/** Every floor in one drawing 100 wide. Sheets of one set are plotted in the
 * same place, so the floors lie over each other as the 3D model stacks them. */
export function flatFloors(floors: readonly Floor[], openings: readonly ProjectOpening[]) {
  const rings = floors.map(({ outline }) => outline.points.map((p): Spot => [p.x, p.y * (outline.page_aspect || 1)]));
  const all = rings.flat();
  if (!all.length) return { floors: [] as FlatFloor[], width: 100, height: 60 };
  const left = Math.min(...all.map(p => p[0])), top = Math.min(...all.map(p => p[1]));
  const wide = Math.max(...all.map(p => p[0])) - left, high = Math.max(...all.map(p => p[1])) - top;
  const scale = 100 / Math.max(wide, high, 1e-6);
  const at = (p: Spot): Spot => [(p[0] - left) * scale, (p[1] - top) * scale];
  const base = rings[0];
  const reach = Math.max(Math.max(...base.map(p => p[0])) - Math.min(...base.map(p => p[0])),
    Math.max(...base.map(p => p[1])) - Math.min(...base.map(p => p[1]))) * scale;
  const perMetre = reach / (fitviewCalibration(floors[0].outline.features).longSideM ?? DEFAULT_LONG_SIDE_M);
  const frames = unitFrames(floors, openings);
  return {
    width: wide * scale, height: high * scale,
    floors: floors.map(({ outline }, index): FlatFloor => {
      const ring = rings[index].map(at), aspect = outline.page_aspect || 1;
      const inside = new Set((outline.features as { fitview?: { inside?: string[] } } | null)?.fitview?.inside ?? []);
      return { ring, units: openings.filter(o => onSheet(o, outline)).flatMap(o => {
        const pin = { x: Number(o.pin_x), y: Number(o.pin_y) }, frame = frames.get(o.id);
        const wall = nearestPointOnOutline(outline.points, pin, aspect);
        if (!wall) return [];
        const from = ring[wall.edge], to = ring[(wall.edge + 1) % ring.length], length = apart(from, to) || 1;
        const along: Spot = frame ? [Math.cos(frame.angle), Math.sin(frame.angle)] : [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
        const spot = frame ?? (inside.has(o.id) ? pin : wall.point);
        let middle = at([spot.x, spot.y * aspect]);
        const half = Math.max(1.2, (unitNominalSize(o).widthIn ?? 36) * .0254 * perMetre / 2);
        let path: Spot[] = [-half, half].map(by => [middle[0] + along[0] * by, middle[1] + along[1] * by]);
        // Halved at the corner, as the 3D model does until its sides are read.
        const near = wall.t < .5 ? wall.edge : (wall.edge + 1) % ring.length, corner = ring[near];
        const legs = [near + ring.length - 1, near + 1].map(i => ring[i % ring.length]).map((end): Spot => {
          const share = Math.min(1, half / (apart(corner, end) || 1));
          return [corner[0] + (end[0] - corner[0]) * share, corner[1] + (end[1] - corner[1]) * share];
        });
        if (frame?.arc) {
          path = arcPath(middle, frame.angle, frame.arc.sweep, (frame.arc.innerMm + frame.arc.radiusMm) / 2000 * perMetre);
          middle = path[6];
        } else if (!frame && !inside.has(o.id) && o.unit_details?.cornerDeg) {
          path = [legs[0], corner, legs[1]];
          middle = corner;
        }
        const out: Spot = [along[1], -along[0]], clear = (way: number) => !within(ring, [middle[0] + out[0] * way, middle[1] + out[1] * way]);
        return [{ id: o.id, code: o.opening_code, path, middle, out: clear(-.5) && !clear(.5) ? [-out[0], -out[1]] : out } satisfies FlatUnit];
      }) };
    }),
  };
}
