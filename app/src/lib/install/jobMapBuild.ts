import { deletePlanOutline, downloadPlanset, listOpenings, listPlanOutlines, listPlansets, plansetIsViewable, updateOpening } from "./api";
import { markedPlanElevation } from "./markedPlanFloor";
import { extractDrawingPages, extractPlanMarkCallouts, loadPdfTask } from "./pdf";
import { splitCalloutsByFloorPlan } from "./planDetails";
import { parsePreviewOpeningMarks } from "./planOpeningReview";
import type { PlanPoint } from "./planOutline";
import type { PlanOutline, Planset, ProjectOpening } from "./types";
import { outlineImportSheets, pinImportedUnit } from "./unitImportMap";
import { turnInsideUnits, wallOnSheet } from "./insideWalls";
import { unitNominalSize } from "./unitSize";

import { key, floorNumber, matchFloorNames, placeUnitsOnMarks, unitMark, type MapBuildReport, type MapCallout, mapGeometryPins } from "./mapPlacement";
export * from "./mapPlacement";

type PinRow = Pick<ProjectOpening, "id" | "page_number" | "planset_id" | "pin_x" | "pin_y" | "opening_code" | "unit_details">;

export function planJobPins(openings: readonly PinRow[], plansetId: string, callouts: readonly MapCallout[]) {
  const placed = openings.filter(opening => opening.pin_x != null && opening.pin_y != null);
  // A mark that already has a unit pinned on it is spoken for.
  const open = callouts.filter(callout => !placed.some(opening => opening.planset_id === plansetId &&
    opening.page_number === callout.sheet && Math.hypot(Number(opening.pin_x) - callout.x, Number(opening.pin_y) - callout.y) < .004));
  const markOf = (opening: PinRow) => unitMark(opening.opening_code, opening.unit_details?.sourceMark);
  const floorOf = (opening: PinRow) => floorNumber(opening.unit_details?.floor ?? opening.unit_details?.planFloor);
  // Every unit is evidence for the floor names, so one left to place still gets the whole job's answer.
  const names = matchFloorNames(openings.filter(opening => !opening.unit_details?.placeholder)
    .map(opening => ({ mark: markOf(opening), floor: floorOf(opening) })), callouts);
  const units = openings
    .filter(opening => (opening.pin_x == null && opening.pin_y == null) && !opening.unit_details?.placeholder)
    .map(opening => ({
      id: opening.id, code: opening.opening_code,
      source: opening.unit_details?.drawingSource?.plansetId === plansetId ? opening.unit_details.drawingSource : undefined,
      mark: markOf(opening),
      floor: names.get(floorOf(opening)) ?? floorOf(opening),
    }));
  const plan = placeUnitsOnMarks(units, open);
  return { ...plan, alreadyPlaced: placed.length };
}

/** One kept drawing read for the build: its floor-plan marks, with the open document to outline from. */
async function readPlan(planset: Planset) {
  const task = loadPdfTask(await downloadPlanset(planset));
  try {
    const pdf = await task.promise;
    const [pages, read] = await Promise.all([extractDrawingPages(pdf), extractPlanMarkCallouts(pdf, parsePreviewOpeningMarks, { flattened: true })]);
    const elevations = new Set(pages.filter(page => markedPlanElevation(page.text)).map(page => page.pageNumber));
    const floors = new Map(pages.map(page => [page.pageNumber, floorNumber(page.floor)]));
    const callouts: MapCallout[] = splitCalloutsByFloorPlan(read, pages).planCallouts
      .filter(callout => !elevations.has(callout.pageNumber))
      .map(callout => ({ mark: callout.mark, floor: floors.get(callout.pageNumber) ?? null, sheet: callout.pageNumber, x: callout.x, y: callout.y }));
    return { planset, task, pdf, callouts };
  } catch (problem) {
    void task.destroy();
    throw problem;
  }
}

/**
 * Build a job's map from what it already has, with nobody reviewing a step.
 *
 * The job's kept plan is read again, each unit that has no place yet is put on
 * the plan mark it was imported from, and each floor sheet is outlined. It is
 * the same reading the unit import does at Finish, run for units that were
 * imported before the import kept anything (Matt, 2026-12-01: "this mapping
 * process I want to be automated"). What it cannot settle on its own comes
 * back as a short list to check, never as a screen to work through.
 */
export async function buildJobMap(projectId: string, stage: "all" | "place" | "outline" = "all",
  tell: (label: string, done?: number, total?: number) => void = () => undefined): Promise<MapBuildReport | "no-plan" | "no-marks"> {
  // Every drawing kept with the job is a candidate, whether it came in at the
  // upload page or through the unit import, and whichever slot it was filed
  // under (Matt, 2026-12-01). The plan the job is already mapped on stays the
  // plan; drawings added later (elevations) are newer and must not take its place.
  const kept = (await listPlansets(projectId)).filter(plansetIsViewable);
  const openings = await listOpenings(projectId);
  const mapped = (row: Planset) => openings.some(opening => opening.planset_id === row.id && opening.pin_x != null);
  const order = [...kept].sort((a, b) => Number(mapped(b)) - Number(mapped(a)) || Number(b.kind === "building") - Number(a.kind === "building"));
  if (!order.length) return "no-plan";
  // The plan is the first file whose floor sheets carry this job's marks; failing that, the first with any marks.
  const wanted = new Set(openings.map(opening => key(unitMark(opening.opening_code, opening.unit_details?.sourceMark))));
  let plan: Awaited<ReturnType<typeof readPlan>> | undefined;
  for (const row of order) {
    const read = await readPlan(row).catch(() => null);
    if (!read) continue;
    const ours = read.callouts.some(callout => wanted.has(key(callout.mark)));
    if (!read.callouts.length || (plan && !ours)) { void read.task.destroy(); continue; }
    if (plan) void plan.task.destroy();
    plan = read;
    if (ours || mapped(row)) break;
  }
  if (!plan) return "no-marks";
  const { planset, task, pdf, callouts } = plan;
  try {
    const plan = planJobPins(openings, planset.id, callouts);
    const unplaced = [...plan.unplaced];
    const placed: typeof plan.placements = [];
    for (const [n, { unit, at }] of (stage==="outline" ? [] : plan.placements).entries()) {
      tell("Placing units…", n, plan.placements.length);
      await pinImportedUnit(unit.id, planset.id, at).then(() => { placed.push({ unit, at }); })
        .catch(() => { unplaced.push({ code: unit.code, why: "pin-failed" }); });
    }

    // The wall beside the last mark is a second reason to believe, or doubt, the pair.
    let leftover: MapBuildReport["leftover"];
    if (plan.leftover) {
      const { unit, at } = plan.leftover, widthIn = unitNominalSize(openings.find(row => row.id === unit.id)).widthIn ?? undefined;
      const wall = widthIn ? await wallOnSheet(pdf, at.sheet).then(near => near(at, widthIn)).catch(() => undefined) : undefined;
      leftover = { code: unit.code, mark: at.mark, plansetId: planset.id, at: { sheet: at.sheet, x: at.x, y: at.y }, wallIn: wall?.lengthIn, widthIn };
    }
    await listPlanOutlines(projectId, planset.id).then(rows => turnInsideUnits(projectId, planset.id, pdf, openings, rows)).catch(() => undefined);
    const result = { stage, leftover, placed:placed.length, alreadyPlaced:plan.alreadyPlaced,
      unplaced, spareMarks:plan.spareMarks, sharedMarks:plan.sharedMarks };
    if(stage==="place")return {...result,outlined:[],untraced:[]};
    const have = new Set((await listPlanOutlines(projectId, planset.id)).map(row => row.page_number));
    const marks = new Map<number, PlanPoint[]>();
    for (const callout of callouts) {
      if (!have.has(callout.sheet)) marks.set(callout.sheet, [...(marks.get(callout.sheet) ?? []), callout]);
    }
    // Older imports have dimensions and marks but no drawingSource. Reuse a
    // saved location only when it still matches exactly one printed mark at
    // database precision. A moved pin is never an input to an automatic fit.
    let fitted = false;
    let prepared: PlanOutline[] = [];
    if (marks.size) {
      tell("Measuring the drawings…");
      try {
        const { assembleModel, drawingGeometry } = await import("../../pages/install/automaticModel");
        const matches = [...(stage==="outline" ? plan.placements : placed)];
        for(const o of openings){
          if(o.planset_id!==planset.id || o.pin_x==null || o.pin_y==null || o.unit_details?.placeholder)continue;
          const mark=unitMark(o.opening_code,o.unit_details?.sourceMark);
          const at=callouts.filter(c=>c.sheet===o.page_number && key(c.mark)===key(mark) &&
            Math.abs(c.x-Number(o.pin_x))<=.000501 && Math.abs(c.y-Number(o.pin_y))<=.000501);
          if(at.length===1)matches.push({unit:{id:o.id,code:o.opening_code,mark,floor:at[0].floor},at:at[0]});
        }
        const pins = mapGeometryPins(matches, callouts);
        const byId = new Map(openings.map(o => [o.id, o.unit_details]));
        const units = matches.map(({ unit }) => {
          const details = byId.get(unit.id) ?? {};
          return { key: unit.id, code: unit.code, mark: unit.mark, floor: details.floor ?? details.planFloor ?? null,
            details, reason: "Saved drawing" };
        });
        const geometry = await drawingGeometry(pdf, pins, stage === "outline" ? "outline" : "all");
        const { reviewPlan } = await import("../../pages/install/planReview");
        tell("Tracing the walls…");
        const guides=await reviewPlan(pdf,projectId,pins.map(p=>p.sheet));
        const model = assembleModel(geometry, pins, units, new Map(units.map(u => [u.key, u.key])),guides);
        prepared = model.floors.map(f => f.outline);
        fitted = stage==="all" && (!!model.report || !!geometry.views.named.length);
      } catch {
        // A failed measurement must still allow the ordinary plan trace below.
      }
    }
    tell("Saving the floors…");
    const untraced = await outlineImportSheets(projectId, planset.id, pdf, marks, prepared);
    return {
      ...result, fitted,
      outlined: [...marks.keys()].filter(sheet => !untraced.includes(sheet)), untraced,
    };
  } finally {
    void task.destroy();
  }
}

/**
 * Take a job's map back to nothing, so it can be built again from its
 * drawings: every unit comes off the plan and every outline the build traced
 * is removed. An outline somebody traced or modelled by hand is left alone,
 * and so is everything about the units themselves.
 */
export async function clearJobMap(projectId: string) {
  const [openings, outlines] = await Promise.all([listOpenings(projectId), listPlanOutlines(projectId)]);
  for (const outline of outlines) {
    const features = outline.features as { fitview?: { model?: unknown }; modelstudio?: unknown } | null;
    if (features?.fitview?.model || features?.modelstudio) continue;
    await deletePlanOutline(outline.planset_id, outline.page_number, outline.id);
  }
  for (const opening of openings) {
    if (opening.pin_x != null || opening.pin_y != null) await updateOpening(opening.id, { pin_x: null, pin_y: null });
  }
}
