/**
 * What an elevation sheet says in its own text, before any AI is asked.
 *
 * A sheet of elevations stacks several views (north, south, east, west), each
 * titled underneath. Its text carries the level lines with their heights
 * ("LEVEL 2" over "113' - 8 1/2\""), and the marked plan carries the unit
 * marks a person placed beside each opening. Sorting those into views gives
 * the storey heights outright, and gives the AI a small, exact question per
 * view: how high does each marked opening sit against its level line.
 */
export type SheetText = { text: string; x: number; y: number };
export type ElevationLevel = { name: string; feet: number; x: number; y: number };
export type ElevationMark = { mark: string; x: number; y: number };
export type ElevationView = {
  name: string; sheet: number;
  crop: { left: number; top: number; right: number; bottom: number };
  levels: ElevationLevel[]; marks: ElevationMark[];
};

/** `113' - 8 1/2"` as feet. */
export function feetOf(text: string) {
  const found = /^(\d{1,4})'\s*-\s*(\d{1,2})(?:\s+(\d{1,2})\/(\d{1,2}))?"$/.exec(text.trim());
  return found ? Number(found[1]) + (Number(found[2]) + (found[3] ? Number(found[3]) / Number(found[4]) : 0)) / 12 : null;
}

const TITLE = /\bELEVATION\s*-\s*(NORTH|SOUTH|EAST|WEST)\b/i;
const LEVEL = /^(LEVEL\s+\d+|TOP OF PARAPET)$/i;

export function elevationViews(sheet: number, items: readonly SheetText[], marks: readonly ElevationMark[]): ElevationView[] {
  const titles = items.flatMap(item => {
    const side = TITLE.exec(item.text)?.[1];
    return side ? [{ name: side[0].toUpperCase() + side.slice(1).toLowerCase(), x: item.x, y: item.y }] : [];
  }).sort((a, b) => a.y - b.y || a.x - b.x);
  // A view's title is printed under it: a thing belongs to the first title
  // below it, and of titles side by side, to the one at or left of it.
  const titleOf = (at: { x: number; y: number }) => {
    const below = titles.filter(title => title.y > at.y);
    const row = below.filter(title => title.y - below[0].y < .03);
    return row.filter(title => title.x <= at.x + .05).pop() ?? row[0];
  };
  const levels = items.flatMap(item => {
    if (!LEVEL.test(item.text)) return [];
    const feet = items.map(other => Math.abs(other.x - item.x) < .03 && other.y > item.y && other.y - item.y < .02 ? feetOf(other.text) : null)
      .find(value => value !== null);
    return feet == null ? [] : [{ name: item.text.replace(/\s+/g, " ").toUpperCase(), feet, x: item.x, y: item.y }];
  });
  return titles.flatMap((title, index) => {
    const mine = { levels: levels.filter(level => titleOf(level) === title), marks: marks.filter(mark => titleOf(mark) === title) };
    if (!mine.marks.length || !mine.levels.length) return [];
    const all = [...mine.levels, ...mine.marks];
    const above = titles.slice(0, index).filter(other => title.y - other.y >= .03).pop();
    return [{
      name: title.name, sheet, ...mine,
      crop: {
        left: Math.max(0, Math.min(...all.map(at => at.x)) - .07), right: Math.min(1, Math.max(...all.map(at => at.x)) + .07),
        top: Math.max(above ? above.y + .02 : 0, Math.min(...all.map(at => at.y)) - .06), bottom: Math.min(1, title.y - .004),
      },
    }];
  });
}

/** Floor-to-floor height of each level in feet; the top level runs to the lowest parapet above it. */
export function storeyHeightsFeet(views: readonly ElevationView[]) {
  const heights = new Map<number, number>();
  for (const view of views) {
    const floors = view.levels.flatMap(level => {
      const number = /^LEVEL (\d+)$/.exec(level.name)?.[1];
      return number ? [{ number: Number(number), feet: level.feet }] : [];
    }).sort((a, b) => a.number - b.number);
    floors.forEach((floor, index) => {
      const next = floors[index + 1]?.feet
        ?? Math.min(...view.levels.filter(level => !level.name.startsWith("LEVEL") && level.feet > floor.feet).map(level => level.feet));
      if (Number.isFinite(next) && next - floor.feet > 6 && !heights.has(floor.number)) heights.set(floor.number, next - floor.feet);
    });
  }
  return heights;
}

// --- Which wall an elevation shows --------------------------------------------
// An elevation is named for a compass side, and nothing on the plan says
// which way north is. The unit marks do: the view whose marks are the ones
// pinned along the sheet's top walls is the elevation of those walls.
export type FaceDir = "up" | "down" | "left" | "right";
export const FACE_DIRS: readonly FaceDir[] = ["up", "down", "left", "right"];
type Point = { x: number; y: number };

/** Which way wall `edge` of a closed outline faces on the sheet (y runs down). */
export function edgeFacing(points: readonly Point[], aspect: number, edge: number): FaceDir {
  const at = (index: number) => ({ x: points[index % points.length].x, y: points[index % points.length].y * aspect });
  const a = at(edge), b = at(edge + 1);
  let normal = { x: b.y - a.y, y: a.x - b.x };
  const length = Math.hypot(normal.x, normal.y) || 1;
  const probe = { x: (a.x + b.x) / 2 + normal.x / length * 1e-4, y: (a.y + b.y) / 2 + normal.y / length * 1e-4 };
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const p = at(i), q = at(j);
    if ((p.y > probe.y) !== (q.y > probe.y) && probe.x < (q.x - p.x) * (probe.y - p.y) / (q.y - p.y) + p.x) inside = !inside;
  }
  if (inside) normal = { x: -normal.x, y: -normal.y };
  return Math.abs(normal.x) > Math.abs(normal.y) ? (normal.x > 0 ? "right" : "left") : (normal.y > 0 ? "down" : "up");
}

/** How far along a face a sheet point is, 0 at the left hand of someone looking at that face from outside. */
export function faceU(dir: FaceDir, box: { minX: number; maxX: number; minY: number; maxY: number }, point: Point) {
  const wide = box.maxX - box.minX || 1, tall = box.maxY - box.minY || 1;
  return dir === "up" ? (box.maxX - point.x) / wide : dir === "down" ? (point.x - box.minX) / wide
    : dir === "right" ? (box.maxY - point.y) / tall : (point.y - box.minY) / tall;
}

/** Pair each elevation view with the side of the plan whose pinned marks it shares most. */
export function assignViews(views: readonly { name: string; marks: readonly string[] }[], pinned: Record<FaceDir, readonly string[]>) {
  const share = (view: readonly string[], side: readonly string[]) => {
    const left = [...side];
    return view.reduce((sum, mark) => { const at = left.indexOf(mark); if (at < 0) return sum; left.splice(at, 1); return sum + 1; }, 0);
  };
  let best: { score: number; pairs: [string, FaceDir][] } = { score: -1, pairs: [] };
  const walk = (index: number, free: FaceDir[], pairs: [string, FaceDir][], score: number) => {
    if (index === views.length || !free.length) { if (score > best.score) best = { score, pairs }; return; }
    for (const dir of free) {
      walk(index + 1, free.filter(other => other !== dir), [...pairs, [views[index].name, dir]], score + share(views[index].marks, pinned[dir]));
    }
  };
  walk(0, [...FACE_DIRS], [], 0);
  return new Map(best.pairs);
}

/** What one elevation says about its wall, in the model's own measures. */
export type FaceReading = {
  name: string;
  /** Runs of the wall's top edge: [from, to] along the face (0 to 1), top in metres above the lowest level. */
  roofline: [number, number, number][];
  /**
   * Where the face is drawn, so the model can wear the drawing: the sheet,
   * the sheet x (0 to 1) of the face's left and right ends, the sheet y of
   * the lowest level's line, and how much sheet y one metre of height is.
   */
  sheet?: {
    /** The kept drawing the view is in, when it is not the plan the model was built from. */
    plansetId?: string;
    page: number; left: number; right: number; base: number; perM: number;
  };
};
