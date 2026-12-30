import type { CadUnitDraft } from "./cadUnitPreview";
import { MM_PER_INCH } from "./dimensionEntry";
import { panelBreaks } from "./unitDefinitionDiagram";
import type { UnitDetails } from "./unitDetails";

export type ManualImportDefinition = Pick<UnitDetails, "kind" | "width" | "height" | "basis" | "material" | "configuration" | "inset">;

/** One opening of the reviewed import draft, as the Finish step sees it. */
export type ImportOpening = {
  key: string;
  mark: string;
  floor: string | null;
  sheet?: number;
  manualDefinition?: ManualImportDefinition;
  pinnedUnitId?: string;
  draft?: Pick<CadUnitDraft, "kind" | "label" | "room" | "sheet" | "sourceName" | "sourceSheet" | "widthMm" | "heightMm" | "configuration" | "material" | "lean" | "cornerDeg" | "divisions" | "roughWidthIn" | "arc" | "conflictingSize" | "itemNumber">;
};

export type ImportUnit = { key: string; code: string; mark: string; floor: string | null; courtyard?: boolean; details: UnitDetails; conflictingSize?: CadUnitDraft["conflictingSize"]; arc?: CadUnitDraft["arc"]; roughWidthIn?: number; divisions?: CadUnitDraft["divisions"]; reason: string };
/** A unit already on the job, as the import needs to see it. */
export type ExistingUnit = {
  id: string; code: string;
  /** The plan mark it was made from, when recorded; otherwise its number says. */
  mark: string | null;
  details: UnitDetails;
  /** It shows a size already, its own or its window type's. */
  hasSize: boolean;
};
export type FillField = "kind" | "configuration" | "material" | "width" | "height" | "shape" | "panels";
export type ImportDifference = { field: FillField; existing: string | number; cad: string | number };
/** An opening that is a unit already on the job: what the drawings add to it. */
export type ImportFill = {
  key: string; unitId: string; code: string; mark: string; floor: string | null;
  details: UnitDetails; previousDetails: UnitDetails;
  filled: FillField[]; differences: ImportDifference[]; reason: string;
};
export type ImportLeftOut = { key: string; mark: string; floor: string | null; why: "no-definition" | "type-unclear" };

/** The panel widths a drawing gives, left to right in inches; none for a bent unit. */
function drawnPanels(draft: ImportOpening["draft"]): { panels?: number[] } {
  const breaks = draft?.divisions?.acrossMm, width = draft?.widthMm;
  if (!breaks?.length || !width || draft.arc || draft.cornerDeg) return {};
  return { panels: [...breaks, width].map((mm, i) => (mm - (breaks[i - 1] ?? 0)) / MM_PER_INCH) };
}

/** A slanted or corner unit's shape in words; null when it is square, or saved before imports read shapes. */
function shapeWords({ lean, cornerDeg }: Pick<UnitDetails, "lean" | "cornerDeg">) {
  if (cornerDeg) return `${Math.round(cornerDeg)}° corner`;
  if (!lean?.some(Boolean)) return null;
  const side = (degrees: number) => degrees ? `${Math.abs(Math.round(degrees))}° ${degrees > 0 ? "right" : "left"}` : "straight";
  return `left side ${side(lean[0])}, right side ${side(lean[1])}`;
}

const floorNumber = (floor: string | null) => floor?.match(/-?\d{1,3}/)?.[0] ?? null;
const byNumber = (left: string, right: string) => left.localeCompare(right, undefined, { numeric: true });

/**
 * Turn the reviewed import draft into the units Finish will add to the job.
 *
 * Nothing in the import reaches the job before this runs (Matt, 2026-11-20:
 * "until then we shouldn't actually build those units onto the job").
 *
 * A plan mark names a kind of unit, not one unit, so each opening gets the
 * mark plus a running number ("6-1", "6-2"), the convention the reviewed
 * Building 3 list already uses. Numbering continues after any unit of that
 * mark already on the job, so a later import never reuses a number.
 *
 * An opening with no CAD definition, or one whose definition has no type, is
 * left out and reported: save_unit_details refuses a defined unit without a
 * type, and guessing one would put a wrong unit in front of the crew.
 *
 * On a job that already has units, an opening whose mark is a unit already
 * there is that unit, not a new one (Matt, 2026-12-01). It is updated in
 * place, so its number, work history, flags and photos stay, and only what
 * it lacks is filled in. Where the drawings disagree with what the unit
 * says, the unit keeps its value unless `cadWins` names that field
 * ("<unit id>:<field>"). Units of a mark pair off in number order, each once.
 */
export function planImportUnits(openings: readonly ImportOpening[], existingCodes: readonly string[],
  existing: readonly ExistingUnit[] = [], cadWins: ReadonlySet<string> = new Set()) {
  const taken = new Set(existingCodes.map(code => code.trim().toLowerCase()));
  const units: ImportUnit[] = [];
  const leftOut: ImportLeftOut[] = [];
  const fills: ImportFill[] = [];
  const covered: string[] = [];
  const claimed = new Set<string>();
  // Reserve exact plan connections before pairing any remaining clones by number.
  const reserved = new Set(openings.map(o => o.pinnedUnitId).filter(Boolean));
  const linked = new Map<string, ExistingUnit>();
  const sameMark = (value: string | null) => value?.trim().replace(/^#/, "").toLowerCase();
  const marks = new Set(openings.map(opening => sameMark(opening.mark)));
  const pairFor = (mark: string, itemNumber?: string) => {
    const free = existing.filter(unit => !claimed.has(unit.id) && !reserved.has(unit.id)).sort((left, right) => byNumber(left.code, right.code));
    // The mark recorded on the unit, the number itself ("2"), then the mark
    // with its running number ("21-3").
    const find = (wanted: string | undefined) => free.find(unit => sameMark(unit.mark) === wanted) ?? free.find(unit => sameMark(unit.code) === wanted)
      ?? free.find(unit => sameMark(unit.code.replace(/-\d+$/, "")) === wanted);
    // Then the number of the drawing the opening was linked to, where the plan
    // numbers it differently and no opening carries that number as its mark:
    // a plan's 55 linked to the CAD's No. 56 is the job's unit 56, not a new
    // 55-1 beside it.
    const item = sameMark(itemNumber ?? null);
    const pair = find(sameMark(mark)) ?? (item && !marks.has(item) ? find(item) : undefined);
    return pair;
  };
  const ordered = [...openings].sort((left, right) =>
    byNumber(floorNumber(left.floor) ?? "999", floorNumber(right.floor) ?? "999") || byNumber(left.mark, right.mark));
  const next = new Map<string, number>();
  for (const opening of ordered) {
    const mark = opening.mark.trim().replace(/^#/, "");
    const pair = opening.pinnedUnitId
      ? existing.find(unit => unit.id === opening.pinnedUnitId && !claimed.has(unit.id))
      : pairFor(mark, opening.manualDefinition ? undefined : opening.draft?.itemNumber);
    if (opening.pinnedUnitId && !pair) continue;
    if (pair) {
      claimed.add(pair.id);
      linked.set(opening.key, pair);
    }
    const kind = opening.manualDefinition?.kind ?? opening.draft?.kind ?? pair?.details.kind ?? undefined;
    if (!opening.draft && !opening.manualDefinition) {
      // Already a unit on the job, and the drawings say nothing more about it.
      if (pair) covered.push(pair.code);
      else leftOut.push({ key: opening.key, mark, floor: opening.floor, why: "no-definition" });
      continue;
    }
    if (!kind) { leftOut.push({ key: opening.key, mark, floor: opening.floor, why: "type-unclear" }); continue; }
    if (pair) {
      const cad: Partial<Record<FillField, string | number>> = opening.manualDefinition ? {
        kind: opening.manualDefinition.kind ?? undefined, configuration: opening.manualDefinition.configuration?.trim() || undefined,
        material: opening.manualDefinition.material?.trim() || undefined,
        width: opening.manualDefinition.width ?? undefined, height: opening.manualDefinition.height ?? undefined,
      } : {
        kind: opening.draft?.kind || undefined, configuration: opening.draft?.configuration || undefined, material: opening.draft?.material || undefined,
        width: opening.draft?.widthMm ? opening.draft.widthMm / MM_PER_INCH : undefined,
        height: opening.draft?.heightMm ? opening.draft.heightMm / MM_PER_INCH : undefined,
      };
      const details: UnitDetails = { ...pair.details };
      const filled: FillField[] = [];
      const differences: ImportDifference[] = [];
      for (const field of ["kind", "configuration", "material", "width", "height"] as const) {
        const now = pair.details[field];
        const next = cad[field];
        if (next == null) continue;
        const size = field === "width" || field === "height";
        const same = typeof now === "number" && typeof next === "number" ? Math.abs(now - next) < 1 / 32
          : String(now ?? "").trim().toLowerCase() === String(next).trim().toLowerCase();
        if (now == null || now === "") {
          // A unit sized by its window type has a size; the drawing's is not laid over it.
          if (size && pair.hasSize) continue;
          Object.assign(details, { [field]: next });
          filled.push(field);
        } else if (!same) {
          differences.push({ field, existing: now, cad: next });
          if (cadWins.has(`${pair.id}:${field}`)) { Object.assign(details, { [field]: next }); filled.push(field); }
        }
      }
      // The side was set for the configuration being replaced.
      if (filled.includes("configuration")) { delete details.side; delete details.panels; }
      const { panels } = opening.manualDefinition ? {} : drawnPanels(opening.draft);
      if (panels && !details.panels && panelBreaks({ ...details, panels })) { details.panels = panels; filled.push("panels"); }
      // Units saved before imports read slants and corners have neither, and the
      // map draws them square (Watts, 2026-12-23).
      const drawn = opening.manualDefinition ? {} : { lean: opening.draft?.lean, cornerDeg: opening.draft?.cornerDeg };
      const shape = shapeWords(drawn), savedShape = shapeWords(pair.details);
      if (shape && shape !== savedShape) {
        if (savedShape) differences.push({ field: "shape", existing: savedShape, cad: shape });
        if (!savedShape || cadWins.has(`${pair.id}:shape`)) {
          delete details.lean;
          delete details.cornerDeg;
          Object.assign(details, drawn.lean ? { lean: drawn.lean } : {}, drawn.cornerDeg ? { cornerDeg: drawn.cornerDeg } : {});
          filled.push("shape");
        }
      }
      if (filled.some(field => field === "width" || field === "height")) details.basis = opening.manualDefinition?.basis ?? "drawing";
      // save_unit_details refuses a confirmed unit that is still set aside.
      if (details.placeholder && filled.length) { details.placeholder = false; delete details.builderDeferred; }
      if (!filled.length && !differences.length) { covered.push(pair.code); continue; }
      fills.push({
        key: opening.key, unitId: pair.id, code: pair.code, mark, floor: opening.floor, details, previousDetails: pair.details, filled, differences,
        reason: `Filled in from drawings: plan mark ${mark}${opening.sheet ? `, plan sheet ${opening.sheet}` : ""}; ${opening.manualDefinition ? "unit defined by hand" : `CAD sheet ${opening.draft?.sheet}: ${opening.draft?.label}`}`.slice(0, 500),
      });
      continue;
    }
    if (!opening.manualDefinition?.kind && !opening.draft?.kind) { leftOut.push({ key: opening.key, mark, floor: opening.floor, why: "type-unclear" }); continue; }
    let number = next.get(mark.toLowerCase()) ?? 1;
    while (taken.has(`${mark}-${number}`.toLowerCase())) number++;
    const code = `${mark}-${number}`;
    taken.add(code.toLowerCase());
    next.set(mark.toLowerCase(), number + 1);
    const { widthMm, heightMm, configuration, material, label, sheet, lean, cornerDeg } = opening.draft ?? {};
    // save_unit_details accepts only numeric floors. Keep named levels for map matching.
    const floor = floorNumber(opening.floor);
    const level = floor ? { floor } : opening.floor?.trim() ? { planFloor: opening.floor.trim() } : {};
    units.push({
      key: opening.key, code, mark, floor: opening.floor,
      ...(!opening.manualDefinition && /^courtyard$/i.test(opening.draft?.room?.trim() ?? "") ? { courtyard:true } : {}),
      ...(!opening.manualDefinition && !widthMm && !heightMm && opening.draft?.conflictingSize ? {conflictingSize:opening.draft.conflictingSize} : {}),
      ...(!opening.manualDefinition && opening.draft?.arc && opening.draft.widthMm === opening.draft.arc.chordMm ? {arc:opening.draft.arc} : {}),
      ...(!opening.manualDefinition && opening.draft?.roughWidthIn ? { roughWidthIn: opening.draft.roughWidthIn } : {}),
      ...(!opening.manualDefinition && opening.draft?.divisions ? { divisions: opening.draft.divisions } : {}),
      details: opening.manualDefinition ? {
        ...opening.manualDefinition,
        placeholder: false, kind,
        ...level,
        material: opening.manualDefinition.material?.trim() || undefined,
        configuration: opening.manualDefinition.configuration?.trim() || undefined,
      } : {
        placeholder: false, kind,
        ...level,
        ...(opening.draft?.roughWidthIn ? { roughWidthIn: opening.draft.roughWidthIn } : {}),
        ...(widthMm ? { width: widthMm / MM_PER_INCH } : {}),
        ...(heightMm ? { height: heightMm / MM_PER_INCH } : {}),
        ...(widthMm || heightMm ? { basis: "drawing" as const } : {}),
        ...(configuration ? { configuration } : {}),
        ...(material ? { material } : {}),
        ...(lean ? { lean } : {}),
        ...(cornerDeg ? { cornerDeg } : {}),
        ...drawnPanels(opening.draft),
      },
      reason: `Imported from drawings: plan mark ${mark}${opening.sheet ? `, plan sheet ${opening.sheet}` : ""}; ${opening.manualDefinition ? "unit defined by hand" : `${opening.draft?.sourceName ? opening.draft.sourceName + ", " : ""}CAD sheet ${opening.draft?.sourceSheet ?? sheet}: ${label}`}`.slice(0, 500),
    });
  }
  // Units the drawings did not reach: nothing happens to them.
  const untouched = existing.filter(unit => !claimed.has(unit.id)).map(unit => unit.code).sort(byNumber);
  return { units, leftOut, fills, covered, untouched, linked };
}
