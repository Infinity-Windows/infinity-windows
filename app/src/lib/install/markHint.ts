import { key, unitMark, floorNumber } from "./mapPlacement";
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
