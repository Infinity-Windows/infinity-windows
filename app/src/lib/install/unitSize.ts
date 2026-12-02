type Sized = { width_in?: number | null; height_in?: number | null } | null | undefined;

/** The parts of a ProjectOpening the size comes from. */
type SizedOpening = {
  unit_details?: { width?: number | null; height?: number | null; basis?: string | null } | null;
  window_types?: Sized;
};

type Source = "unit" | "spec" | "catalog";

export type UnitNominalSize = {
  widthIn: number | null;
  heightIn: number | null;
  /** Where the width came from (the height may have had to come from further
   * down the list): the unit itself, this job's mark spec, or the catalog
   * type the unit is linked to. Null when none of them knows. */
  source: Source | null;
};

const positive = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

/**
 * The size a unit is meant to be, for every screen that shows it or measures
 * against it: the size recorded on the unit wins, then this job's mark spec,
 * then the catalog type.
 *
 * The catalog comes last because a mark's type is shared by every job that
 * ever used that mark number. "Mark #1" was made by a July job at
 * 71 1/2 × 23 1/2, and Sand Hollow 20's 1-1 (54 1/2 × 107 1/2) was linked to
 * it, so the opening sheet showed another job's window (2026-12-01).
 *
 * A size on the unit counts only when it says it is the unit's size (outside
 * frame, or off the drawing) — the same rule the database uses for the spec
 * feed (20261130250000). A rough opening, or a size with no basis, falls
 * through, and so does a zero, which is an unread drawing and not a size.
 * The first source with both dimensions wins; when none has both, each
 * dimension falls back on its own, as these screens always did.
 *
 * The fit verdict that can stop an install passes no spec (see fit.ts
 * openingReadiness): a spec is read off a PDF and can be wrong, and the lists
 * that pick the next window have no spec to pass, so the sheet and the lists
 * must judge from the same two sources or they disagree.
 */
export function unitNominalSize(opening: SizedOpening | null | undefined, spec?: Sized): UnitNominalSize {
  const details = opening?.unit_details;
  const unitSized = details?.basis === "unit" || details?.basis === "drawing";
  const sources: [Source, number | null, number | null][] = [
    ["unit", unitSized ? positive(details?.width) : null, unitSized ? positive(details?.height) : null],
    ["spec", positive(spec?.width_in), positive(spec?.height_in)],
    ["catalog", positive(opening?.window_types?.width_in), positive(opening?.window_types?.height_in)],
  ];
  const whole = sources.find(([, w, h]) => w != null && h != null);
  if (whole) return { widthIn: whole[1], heightIn: whole[2], source: whole[0] };
  const width = sources.find(([, w]) => w != null);
  const height = sources.find(([, , h]) => h != null);
  return {
    widthIn: width?.[1] ?? null,
    heightIn: height?.[2] ?? null,
    source: width?.[0] ?? height?.[0] ?? null,
  };
}

/** The same size as the facts a service or crew-work unit starts with. */
export function unitSizeFacts(opening: SizedOpening | null | undefined): { width_in?: number; height_in?: number } {
  const { widthIn, heightIn } = unitNominalSize(opening);
  return {
    ...(widthIn != null ? { width_in: widthIn } : {}),
    ...(heightIn != null ? { height_in: heightIn } : {}),
  };
}
