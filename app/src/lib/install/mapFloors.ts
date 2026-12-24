import { fitviewCalibration, DEFAULT_LONG_SIDE_M } from "../fitview/adapter";
import { nearestPointOnOutline } from "./cad";
import type { PlanOutline, ProjectOpening } from "./types";
import { unitNominalSize } from "./unitSize";
import { insideWall } from "./wallLine";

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

export type FlatUnit = { id: string; code: string; from: [number, number]; to: [number, number]; out: [number, number] };
export type FlatFloor = { ring: [number, number][]; units: FlatUnit[] };

/** Every floor in one drawing 100 wide. Sheets of one set are plotted in the
 * same place, so the floors lie over each other as the 3D model stacks them. */
export function flatFloors(floors: readonly Floor[], openings: readonly ProjectOpening[]) {
  const rings = floors.map(({ outline }) => outline.points.map((p): [number, number] => [p.x, p.y * (outline.page_aspect || 1)]));
  const all = rings.flat();
  if (!all.length) return { floors: [] as FlatFloor[], width: 100, height: 60 };
  const left = Math.min(...all.map(p => p[0])), top = Math.min(...all.map(p => p[1]));
  const wide = Math.max(...all.map(p => p[0])) - left, high = Math.max(...all.map(p => p[1])) - top;
  const scale = 100 / Math.max(wide, high, 1e-6);
  const at = (p: [number, number]): [number, number] => [(p[0] - left) * scale, (p[1] - top) * scale];
  const base = rings[0];
  const reach = Math.max(Math.max(...base.map(p => p[0])) - Math.min(...base.map(p => p[0])),
    Math.max(...base.map(p => p[1])) - Math.min(...base.map(p => p[1]))) * scale;
  const perMetre = reach / (fitviewCalibration(floors[0].outline.features).longSideM ?? DEFAULT_LONG_SIDE_M);
  return {
    width: wide * scale, height: high * scale,
    floors: floors.map(({ outline }, index): FlatFloor => {
      const ring = rings[index].map(at), aspect = outline.page_aspect || 1;
      const area = ring.reduce((sum, a, i) => { const b = ring[(i + 1) % ring.length]; return sum + a[0] * b[1] - b[0] * a[1]; }, 0);
      const inside = new Set((outline.features as { fitview?: { inside?: string[] } } | null)?.fitview?.inside ?? []);
      return { ring, units: openings.filter(o => onSheet(o, outline)).flatMap(o => {
        const pin = { x: o.pin_x!, y: o.pin_y! };
        const wall = nearestPointOnOutline(outline.points, pin, aspect);
        if (!wall) return [];
        const a = ring[wall.edge], b = ring[(wall.edge + 1) % ring.length], length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const along = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], turn = area > 0 ? 1 : -1;
        const own = insideWall(o, outline);
        if (own) along.splice(0, 2, Math.cos(own.angle), Math.sin(own.angle));
        const spot = own ?? (inside.has(o.id) ? pin : wall.point), middle = at([spot.x, spot.y * aspect]);
        const half = Math.max(1.2, (unitNominalSize(o).widthIn ?? 36) * .0254 * perMetre / 2);
        return [{ id: o.id, code: o.opening_code,
          from: [middle[0] - along[0] * half, middle[1] - along[1] * half], to: [middle[0] + along[0] * half, middle[1] + along[1] * half],
          out: [along[1] * turn, -along[0] * turn] } satisfies FlatUnit];
      }) };
    }),
  };
}
