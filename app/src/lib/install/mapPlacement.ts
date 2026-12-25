export type MapUnit = { source?: { sheet: number; x: number; y: number }; id: string; code: string; mark: string; floor: number | string | null };
export type MapCallout = { mark: string; floor: number | string | null; sheet: number; x: number; y: number };
export type MapPlacement = { unit: MapUnit; at: MapCallout };
// Match objects refer to the original callouts. Preserve every printed mark
// once for tracing, even on partially matched sheets. Only matches get unit IDs.
export function mapGeometryPins(matches: readonly MapPlacement[], callouts: readonly MapCallout[]) {
  const ids = new Map(matches.map(({ at, unit }) => [at, unit.id]));
  return callouts.map((at, i) => ({ ...at, key: ids.get(at) ?? "anchor-" + i }));
}

export type Leftover = { code: string; mark: string; plansetId: string; at: { sheet: number; x: number; y: number };
  /** The wall beside the mark and the unit, both in inches, when both are known. */
  wallIn?: number; widthIn?: number };

/** What is left when one unit and one mark remain, under numbers that disagree (Richardson's 56 and the plan's 55). */
export function leftoverPair(units: readonly MapUnit[], unplaced: MapBuildReport["unplaced"], spare: readonly MapCallout[]) {
  const [left] = unplaced, [at] = spare;
  const unit = units.find(row => row.code === left?.code);
  return unit && unplaced.length === 1 && spare.length === 1 && left.why === "no-mark-on-plan" && !floorsClash(unit.floor, at.floor) ? { unit, at } : undefined;
}

export type MapBuildReport = {
  stage?: "all" | "place" | "outline";
  fitted?: boolean;
  placed: number;
  alreadyPlaced: number;
  unplaced: { code: string; why: "no-mark-on-plan" | "more-units-than-marks" | "floor-mismatch" | "pin-failed" }[];
  /** Plan marks left with no unit on them. */
  spareMarks: number;
  /** The one unit and the one mark left over. Offered with its reasons, never taken. */
  leftover?: Leftover;
  outlined: number[];
  untraced: number[];
  /** Marks shared out among identical units in plan order, not known one by one. */
  sharedMarks: number;
};

export const key = (mark: string) => mark.trim().toUpperCase().replace(/^#/, "");
export const floorNumber = (text: string | null | undefined) => {
  const found = text?.match(/-?\d{1,3}/)?.[0];
  return found ? Number(found) : text?.trim().toLowerCase().replace(/ level$/, "") || null;
};
/** Two different names for a floor disagree. "1" and "Main level" are two ways of naming one, so they do not. */
export const floorsClash = (a: MapUnit["floor"], b: MapUnit["floor"]) => a != null && b != null && typeof a === typeof b && a !== b;

/**
 * The plan's name for each floor of the job, where one numbers its floors and
 * the other names them (Richardson: units on 0 and 1, sheets "Lower level" and
 * "Main level"). The marks decide: those printed on one floor only must nearly
 * all agree, and each plan floor can answer to one job floor. Anything less
 * leaves the floor as it is.
 */
export function matchFloorNames(units: readonly Pick<MapUnit, "mark" | "floor">[], callouts: readonly Pick<MapCallout, "mark" | "floor">[]) {
  const printed = new Map<string, Set<MapUnit["floor"]>>(), saved = new Map<string, Set<MapUnit["floor"]>>();
  for (const [rows, into] of [[callouts, printed], [units, saved]] as const) {
    for (const row of rows) if (row.floor != null) into.set(key(row.mark), (into.get(key(row.mark)) ?? new Set()).add(row.floor));
  }
  const planFloors = new Set(callouts.map(row => row.floor));
  const votes = new Map<MapUnit["floor"], Map<MapUnit["floor"], number>>();
  for (const [mark, floors] of saved) {
    const on = printed.get(mark);
    if (floors.size !== 1 || on?.size !== 1) continue;
    const [floor] = floors, [plan] = on;
    if (planFloors.has(floor) || typeof floor === typeof plan) continue;
    const tally = votes.get(floor) ?? new Map<MapUnit["floor"], number>();
    votes.set(floor, tally.set(plan, (tally.get(plan) ?? 0) + 1));
  }
  const names = new Map<MapUnit["floor"], MapUnit["floor"]>();
  for (const [floor, tally] of votes) {
    const [[plan, most]] = [...tally].sort((a, b) => b[1] - a[1]);
    if (most >= 3 && most >= .9 * [...tally.values()].reduce((sum, n) => sum + n, 0)) names.set(floor, plan);
  }
  const claims = [...names.values()];
  return new Map([...names].filter(([, plan]) => claims.filter(other => other === plan).length === 1));
}

const byCode = (a: MapUnit, b: MapUnit) => a.code.localeCompare(b.code, undefined, { numeric: true });

/**
 * Pair unplaced units with free plan marks. A mark names a kind of unit, not
 * one unit, so "6-1" and "6-2" are interchangeable: they take the floor's
 * marks for 6 in reading order. A unit with no floor takes whatever is left.
 */
export function placeUnitsOnMarks(units: readonly MapUnit[], callouts: readonly MapCallout[]) {
  const free = [...callouts].sort((a, b) => a.sheet - b.sheet || a.y - b.y || a.x - b.x);
  const placements: MapPlacement[] = [];
  const unplaced: MapBuildReport["unplaced"] = [];
  let sharedMarks = 0;
  const take = (unit: MapUnit, anyFloor: boolean) => {
    const index = free.findIndex(callout => key(callout.mark) === key(unit.mark) && (anyFloor || callout.floor === unit.floor));
    if (index < 0) return false;
    placements.push({ unit, at: free.splice(index, 1)[0] });
    return true;
  };
  // Reserve the original, still-free drawing marks before distributing clones.
  const waiting: MapUnit[] = [];
  const remaining = [...units].sort(byCode).filter(unit => {
    const source = unit.source;
    if (!source) return true;
    const index = free.findIndex(at => key(at.mark) === key(unit.mark) &&
      (unit.floor == null || at.floor === unit.floor) && at.sheet === source.sheet &&
      Math.abs(at.x - source.x) <= .000501 && Math.abs(at.y - source.y) <= .000501);
    if (index < 0) return true;
    placements.push({ unit, at: free.splice(index, 1)[0] });
    return false;
  });
  for (const unit of remaining) {
    if (unit.floor == null || !take(unit, false)) waiting.push(unit);
  }
  for (const unit of waiting) {
    if (unit.floor == null && take(unit, true)) continue;
    if (unit.floor != null && free.some(at => key(at.mark) === key(unit.mark))) {
      unplaced.push({ code: unit.code, why: "floor-mismatch" });
      continue;
    }
    unplaced.push({ code: unit.code, why: callouts.some(callout => key(callout.mark) === key(unit.mark)) ? "more-units-than-marks" : "no-mark-on-plan" });
  }
  const groups = new Map<string, number>();
  for (const { unit, at } of placements) groups.set(`${key(unit.mark)}|${at.floor}`, (groups.get(`${key(unit.mark)}|${at.floor}`) ?? 0) + 1);
  for (const count of groups.values()) if (count > 1) sharedMarks += count;
  return { placements, unplaced, spareMarks: free.length, sharedMarks, leftover: leftoverPair(units, unplaced, free) };
}

/** Where the unit's mark comes from: the mark it was imported under, or its number less the running count. */
export const unitMark = (code: string, sourceMark?: string | null) => sourceMark?.trim() || code.trim().replace(/-\d+$/, "");
