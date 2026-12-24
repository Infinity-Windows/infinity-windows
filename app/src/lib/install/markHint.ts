import { key, unitMark, floorNumber, floorsClash } from "./mapPlacement";
import type { ProjectMarkSpec } from "./specs";
import { unitKindFromDescription } from "./unitKind";
import type { ProjectOpening } from "./types";

const mark = (o: ProjectOpening) => key(unitMark(o.opening_code, o.unit_details?.sourceMark));
const compact = (s: string) => s.replace(/[\s-]/g, "");
const floor = (o: ProjectOpening) => floorNumber(o.unit_details?.floor ?? o.unit_details?.planFloor);

// A hint for a leftover record only. Never normalize the actual placement keys.
export function possibleSameOpening(unit: ProjectOpening, openings: readonly ProjectOpening[], specs: readonly ProjectMarkSpec[]) {
  if (unit.pin_x != null || unit.pin_y != null || unit.unit_details?.placeholder) return;
  const label = mark(unit), token = compact(label);
  const parts = token.match(/^([A-Z]+)(\d+)$|^(\d+)([A-Z]+)$/);
  if (!parts) return;
  const reversed = parts[1] ? parts[2]+parts[1] : parts[4]+parts[3];
  const others = openings.filter(o => o.id !== unit.id && [token,reversed].includes(compact(mark(o))));
  if (others.length !== 1) return;
  const other = others[0];
  if (mark(other) === label || other.pin_x == null || other.pin_y == null || other.unit_details?.placeholder) return;
  if (floor(unit) != null && floor(other) != null && floor(unit) !== floor(other)) return;
  const spec = specs.find(s => key(s.mark_code) === label);
  const a = unit.unit_details, b = other.unit_details;
  const kind = a?.kind ?? unitKindFromDescription(spec?.style ?? "");
  if (!kind || kind !== b?.kind || a?.basis === "rough" || b.basis === "rough") return;
  const close = (x?: number | null, y?: number | null) =>
    x != null && y != null && x > 0 && y > 0 && Math.abs(x-y)*25.4 <= 2;
  if (!close(a?.width ?? spec?.width_in,b.width) || !close(a?.height ?? spec?.height_in,b.height)) return;
  const operation = (text?: string | null) => (text ?? "").trim().toLowerCase()
    .replace(/^(?:two |three |four |\d+ )?fixed panels?$/, "fixed");
  const op = operation(a?.configuration || spec?.operation);
  if (op && op === operation(b.configuration)) return other.opening_code;
}

/** The label a unit goes by. "A-1" with no recorded plan mark may itself be the label, not the first of the As. */
export const labelOf = (code: string, sourceMark?: string | null) =>
  !sourceMark?.trim() && /^[A-Z]+-\d+$/i.test(code.trim()) ? code.trim() : unitMark(code, sourceMark);

export type LabelRow = { code: string; mark: string; floor: string | null; drawing?: string };
export type LabelClash = { id: string; codes: [string[], string[]]; why: "label" | "drawing" };

/**
 * Labels that may be one window written two ways, or one window labeled wrong:
 * 1A beside 1-A or A-1, and two marks sharing a drawing that is for fewer.
 * Only a warning. Counts that agree never quiet it: a wrong label leaves the
 * count right (Matt, 2026-12-24).
 */
export function labelClashes(rows: readonly LabelRow[], quantities: ReadonlyMap<string, number> = new Map()): LabelClash[] {
  const groups = new Map<string, LabelRow[]>();
  for (const row of rows) groups.set(key(row.mark), [...(groups.get(key(row.mark)) ?? []), row]);
  const marks = [...groups.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const token = (text: string) => {
    const parts = compact(text).match(/^([A-Z]+)(\d+)$|^(\d+)([A-Z]+)$/);
    return parts && (parts[1] ? `${parts[2]}${parts[1]}` : compact(text));
  };
  const used = new Map<string, number>();
  for (const { drawing } of rows) if (drawing) used.set(drawing, (used.get(drawing) ?? 0) + 1);
  return marks.flatMap((left, at) => marks.slice(at + 1).flatMap((right): LabelClash[] => {
    const a = groups.get(left)!, b = groups.get(right)!;
    if (a.every(x => b.every(y => floorsClash(floorNumber(x.floor), floorNumber(y.floor))))) return [];
    const same = token(left) != null && token(left) === token(right);
    const crowded = a.some(x => x.drawing && quantities.has(x.drawing) && used.get(x.drawing)! > quantities.get(x.drawing)! && b.some(y => y.drawing === x.drawing));
    return same || crowded ? [{ id: `${left}|${right}`, codes: [a.map(x => x.code), b.map(x => x.code)], why: same ? "label" : "drawing" }] : [];
  }));
}
