import { floorNumber, key, unitMark } from "./mapPlacement";
import type { ProjectOpening } from "./types";

type Pin = { key: string; mark: string; x: number; y: number; sheet: number; floor?: string | null };

// A repeated mark by itself cannot identify an installed unit. A re-opened
// PDF must have a one-to-one match at the precision used by pinImportedUnit.
export function importedPins(plansetId: string | undefined, pins: readonly Pin[], openings: readonly ProjectOpening[]) {
  const matched: Record<string, ProjectOpening> = {};
  if (!plansetId) return matched;
  const candidates = pins.map(pin => openings.filter(o => {
    if (o.removed_at || o.planset_id !== plansetId || o.page_number !== pin.sheet ||
        o.pin_x == null || o.pin_y == null || o.unit_details?.placeholder) return false;
    const floor = floorNumber(o.unit_details?.floor ?? o.unit_details?.planFloor), stated = floorNumber(pin.floor);
    if (stated != null && floor != null && floor !== stated) return false;
    return key(unitMark(o.opening_code, o.unit_details?.sourceMark)) === key(pin.mark) &&
      Math.abs(o.pin_x - pin.x) <= .000501 && Math.abs(o.pin_y - pin.y) <= .000501;
  }));
  candidates.forEach((rows, i) => {
    if (rows.length === 1 && candidates.filter(group => group.includes(rows[0])).length === 1) {
      matched[pins[i].key] = rows[0];
    }
  });
  return matched;
}
