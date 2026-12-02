/** Use the floor-plan title as evidence. A sheet naming several floors needs review. */
export function markedPlanFloor(text: string) {
  const levels = new Set([...text.matchAll(/\bLEVEL\s+(\d{1,3})\s+FLOOR\s+PLAN\b/gi)]
    .map(match => Number(match[1])));
  if (levels.size === 1) return `Level ${[...levels][0]}`;
  if (levels.size > 1) return null;
  // A house plan names its floors instead of numbering them ("MAIN LEVEL
  // DIMENSION PLAN"). The name is kept as the floor so the openings group by
  // sheet; it is not a floor number, and none is invented from it.
  const named = new Set([...text.matchAll(/\b(LOWER|MAIN|UPPER|BASEMENT|GROUND|SECOND|THIRD)\s+(?:LEVEL|FLOOR)\s+(?:[A-Z]+\s+)?PLAN\b/gi)]
    .map(match => match[1].toLowerCase()));
  const [name] = [...named];
  return named.size === 1 ? `${name[0].toUpperCase()}${name.slice(1)} level` : null;
}

export function markedPlanElevation(text: string) {
  // "BUILDING 3 EXTERIOR ELEVATIONS" on a commercial set; "EXTERIOR
  // ELEVATIONS" or "EAST ELEVATION" on a house. Marks repeated on an elevation
  // are the same units seen from outside, not more openings.
  return markedPlanFloor(text) === null &&
    /\b(?:BUILDING\s+[A-Z0-9-]+\s+(?:EXTERIOR\s+)?ELEVATIONS?|EXTERIOR\s+ELEVATIONS?|(?:NORTH|SOUTH|EAST|WEST|FRONT|REAR|LEFT|RIGHT)(?:EAST|WEST)?\s+ELEVATION)\b/i.test(text);
}
