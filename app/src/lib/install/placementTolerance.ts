import type { ProjectOpening } from "./types";
import type { Projection } from "./namedFacades";
import type { PlanFrame } from "./planFrames";

// Drawing comparison for the interactive preview. Never change a supplier
// dimension or authorize installation from this tolerance.
export const PLACEMENT_LIMIT_MM = 30;

// A looser preview tolerance must never widen the search for another frame.
export function matchesDrawingWidth(mm: number | null | undefined) {
  return mm != null && mm >= 0 && mm < 20;
}

export function withinPlacementLimit(mm: number | null | undefined) {
  return mm != null && mm >= 0 && mm <= PLACEMENT_LIMIT_MM;
}

export function planEndsAgree(frame?: PlanFrame) {
  return withinPlacementLimit(frame?.arc ? frame.arc.endDifferenceMm : frame?.jambErrorMm);
}

type Measurement = { x:number; y:number; width:number; height:number; frame:PlanFrame; projection?:Projection };
export type Measurements = Record<string,Measurement>;

// Keep derived geometry on the outline, never in work records. A changed
// pin or size immediately invalidates the old fit, including its sill.
export function checkedFrames(openings:readonly ProjectOpening[], sheet:number, estimates=false) {
  const measured:Measurements={};
  for (const o of openings) {
    const d=o.unit_details, frame=d?.previewFrame;
    if (o.page_number!==sheet || o.pin_x==null || o.pin_y==null || !d?.width || !d.height ||
        !frame || d.previewConflict || (estimates ? !frame.suggested : frame.suggested || !planEndsAgree(frame))) continue;
    const projection=estimates ? undefined : d.previewProjection;
    measured[o.id]={x:Math.round(o.pin_x*1000)/1000,y:Math.round(o.pin_y*1000)/1000,
      width:d.width,height:d.height,frame,
      // Check the raw error before removing floating-point noise from saved diagnostics.
      ...(projection?.edgeMm != null && withinPlacementLimit(projection.edgeMm) ? {projection: {
        ...projection, centerMm: +projection.centerMm.toFixed(6), edgeMm: +projection.edgeMm.toFixed(6),
      }} : {})};
  }
  return measured;
}

export function currentMeasurement(o:ProjectOpening, measured?:Measurements) {
  const m=measured?.[o.id];
  return m && o.pin_x!=null && o.pin_y!=null && Number(o.pin_x)===m.x && Number(o.pin_y)===m.y &&
    o.unit_details?.width===m.width && o.unit_details?.height===m.height ? m : undefined;
}
