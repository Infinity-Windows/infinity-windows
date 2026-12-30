import type { ProjectOpening } from "./types";
import type { SetDepth } from "./buildFacts";
import { BUILDING_3_PROJECT } from "../installerWorkflow/jobPlan";
import { building3ByMark } from "../../pages/installerPilot/building3Openings";
import { normalizeMarkCode } from "../fitview/adapter";
import { formatInchesMm, MM_PER_INCH } from "./dimensionEntry";

// What a unit on a job can be. Curtain walls joined windows and doors on
// 2026-11-20 (Matt): Building 3's shop CAD has four, and with only two types
// they could not be put on the job at all. Storefronts joined on 2026-11-22
// (Ammon). save_unit_details holds the same list (20261130250000); change
// them together.
export const UNIT_KINDS = ["window", "door", "curtain_wall", "storefront"] as const;
export type UnitKind = typeof UNIT_KINDS[number];
export const isUnitKind = (value: unknown): value is UnitKind => UNIT_KINDS.some(kind => kind === value);
export function unitKindLabel(kind: UnitKind, spanish = false) {
  return kind === "door" ? (spanish ? "Puerta" : "Door")
    : kind === "curtain_wall" ? (spanish ? "Muro cortina" : "Curtain wall")
    : kind === "storefront" ? (spanish ? "Frente de tienda" : "Storefront")
    : (spanish ? "Ventana" : "Window");
}

export type UnitDetails = {
  /** Preview only. The placement uses interrupted elevation linework. */
  previewInferred?: boolean;
  previewConflict?: boolean;
  previewProjection?: import("./namedFacades").Projection;
  previewFrame?: import("./planFrames").PlanFrame;
  placeholder?: boolean;
  builderDeferred?: boolean;
  configuration?: string | null;
  /** Seen from outside: the side a swinging panel is hinged on, or the way a sliding one moves (askedSide). */
  side?: "left" | "right" | null;
  /** Each panel's width in inches, left to right seen from outside. Unset, the picture shares the width evenly. */
  panels?: number[] | null;
  sourceMark?: string;
  /** Named drawing level when the job has no numeric floor. */
  planFloor?: string;
  /** Printed rough opening used to locate plan strokes, never the unit size. */
  roughWidthIn?: number;
  /** Original drawing evidence. This is never a live pin or a user placement. */
  drawingSource?: {
    conflict?: string;
    courtyard?: boolean;
    plansetId: string; sheet: number; x: number; y: number;
    arc?: import("./curvedFrame").ArcSpec;
    divisions?: import("./cadUnitPreview").CadUnitDraft["divisions"];
  };
  kind?: UnitKind | null;
  floor?: string | null;
  face?: string | null;
  material?: string | null;
  inset?: SetDepth | null;
  width?: number | null;
  height?: number | null;
  basis?: "unit" | "rough" | "drawing" | null;
  /** Jambs off plumb, [left, right] in degrees seen from outside (cadUnitShape). */
  lean?: [number, number] | null;
  /** The unit turns a corner of this many degrees; its width is both faces together. */
  cornerDeg?: number | null;
  /** Amounts a person set, over the estimates in unitMaterials.ts. */
  materials?: import("./unitMaterials").SetMaterials;
};

export function unitSourceMark(opening: ProjectOpening): string | null {
  return opening.unit_details?.placeholder ? null : opening.unit_details?.sourceMark ?? opening.opening_code;
}

export function trainingDrawing(opening: ProjectOpening) {
  const mark = unitSourceMark(opening);
  return opening.project_id === BUILDING_3_PROJECT && mark
    ? building3ByMark.get(normalizeMarkCode(mark))
    : undefined;
}

export function unitFloor(opening: ProjectOpening): string | null {
  if (opening.unit_details?.floor !== undefined) {
    const floor = opening.unit_details.floor;
    return floor == null ? null : `Level ${floor}`;
  }
  return opening.unit_details?.planFloor ?? trainingDrawing(opening)?.location.split("·")[0].trim() ?? null;
}

/** What the unit itself says it is, for screens that used to ask only the shared
 * window type: an imported unit has no window type and read "Type not set". */
export function unitTypeLabel(opening: { unit_details?: UnitDetails | null }, spanish = false): string | null {
  const details = opening.unit_details;
  return details?.configuration || (details?.kind ? unitKindLabel(details.kind, spanish) : null);
}

export type UnitDetailsWrite = {
  editId: string;
  reason?: string;
  projectId: string;
  id: string;
  create: boolean;
  code: string;
  details: UnitDetails;
  previousCode: string | null;
  previousDetails: UnitDetails;
};

/** A unit's size as its tile shows it, "109 1/2" × 83 1/8"": the size recorded
 * on the unit, or its window type's when none is. Null when neither is known. */
export function unitSizeLabel(opening: ProjectOpening): string | null {
  const details = opening.unit_details;
  const recorded = details?.width !== undefined || details?.height !== undefined;
  const format = (value: number | null | undefined) => value == null ? "" : formatInchesMm(value * MM_PER_INCH);
  const width = format(recorded ? details?.width : opening.window_types?.width_in);
  const height = format(recorded ? details?.height : opening.window_types?.height_in);
  return width || height ? `${width || "--"} × ${height || "--"}` : null;
}
