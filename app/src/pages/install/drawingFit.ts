import { namedFacades, type Facade } from "../../lib/install/namedFacades";
import { fitviewCalibration, mergeFitviewWrite, DEFAULT_LONG_SIDE_M } from "../../lib/fitview/adapter";
import { nearestPointOnOutline } from "../../lib/install/cad";
import { readElevationView, type ViewUnit } from "../../lib/install/elevationFit";
import {
  assignViews, edgeFacing, elevationViews, faceU, storeyHeightsFeet,
  type ElevationView, type FaceDir, type FaceReading, type SheetText,
} from "../../lib/install/elevationRead";
import { unitMark } from "../../lib/install/mapPlacement";
import { markedPlanElevation } from "../../lib/install/markedPlanFloor";
import { extractPlanMarkCallouts } from "../../lib/install/pdf";
import { parsePreviewOpeningMarks } from "../../lib/install/planOpeningReview";
import { planScaleFeetPerInch, readPlanSegments, type PlanSegment } from "../../lib/install/planOutline";
import type { PlanOutline, ProjectOpening } from "../../lib/install/types";

import type { PDFDocumentProxy } from "pdfjs-dist";
/**
 * Fit a job's model to its elevations, to scale and with no AI (Matt,
 * 2026-12-01: "build geometries, identify sized openings, and roughly matchup
 * the elevations. things need to stay to scale").
 *
 * An elevation is drawn to the scale printed under it, so it is measured, not
 * looked at: the storey heights are its level lines, each view is slid along
 * the face it shows until the plan's corners sit on the drawn corners, the
 * parapets are the lines at the stated parapet heights, and each unit is the
 * pair of jambs its own width apart nearest its mark. The view itself is kept
 * as the face's surface, so the model wears the drawing. Everything lands on
 * the floor outlines beside the scale; a unit is never changed.
 *
 * The elevations are looked for in the plan the model was built from, then in
 * every other drawing kept with the job, whether it came in at the upload
 * page or through the unit import (Matt, 2026-12-01). The first file whose
 * elevations show this job's units is the one used.
 */
export type RefineReport = {
  storeys: { level: number; feet: number }[];
  views: string[];
  /** Views that could not be tied to a face of the plan. */
  failed: string[];
  sills: number;
  /** Units set where the elevation draws them. */
  spots: number;
  /** Faces of the building that now wear their elevation. */
  faces: number;
  unsure: string[];
} | "no-elevations";

const FOOT = .3048;
const round = (value: number, places = 1000) => Math.round(value * places) / places;

type SheetView = ElevationView & { sheetFt: { wide: number; tall: number } | null };

export async function readDrawingViews(pdf: PDFDocumentProxy) {
  const views: SheetView[] = [];
  const named: Facade[] = [];
  const failedSheets:number[]=[];
  const lines = new Map<number, PlanSegment[]>();
  let callouts: Awaited<ReturnType<typeof extractPlanMarkCallouts>> | undefined;
  for (let sheet = 1; sheet <= pdf.numPages; sheet++) {
    try {
      const page = await pdf.getPage(sheet);
      const viewport = page.getViewport({ scale: 1 });
      const items: SheetText[] = (await page.getTextContent()).items.flatMap(item => {
        if (!("str" in item) || !item.str.trim()) return [];
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        return [{ text: item.str.trim(), x: x / viewport.width, y: y / viewport.height }];
      });
      const text = items.map(item => item.text).join(" ");
      if (!markedPlanElevation(text)) continue;
      // Only a file with an elevation sheet in it is worth reading for marks.
      callouts ??= await extractPlanMarkCallouts(pdf, parsePreviewOpeningMarks, { flattened: true });
      const found = elevationViews(sheet, items, callouts.filter(callout => callout.pageNumber === sheet));
      if (!found.length) {
        if (items.some(i=>/MAIN LEVEL|LEVEL\s+\d+.*FLOOR PLAN|GRADE LEVEL|SUBFLOOR|FINISHED FLOOR/i.test(i.text))) {
          const vectors=await readPlanSegments(page);
          named.push(...await namedFacades(page,items,callouts.filter(c=>c.pageNumber===sheet),vectors));
        }
        continue;
      }
      const feetPerInch = planScaleFeetPerInch(text);
      lines.set(sheet, await readPlanSegments(page).catch(() => []));
      for (const view of found) {
        views.push({ ...view, sheetFt: feetPerInch ? { wide: viewport.width / 72 * feetPerInch, tall: viewport.height / 72 * feetPerInch } : null });
      }
    } catch (error) {
      failedSheets.push(sheet);
      console.warn("Could not read drawing views on sheet",sheet,error);
    }
  }
  return { views, lines, named, failedSheets };
}

export function fitDrawing(floors: readonly { outline: PlanOutline; level: number }[], openings: readonly ProjectOpening[],
  source: Awaited<ReturnType<typeof readDrawingViews>> & { plansetId: string; previewInferred?: string[] }) {
  const outlines: PlanOutline[] = [];
  // The plan in feet: every pinned unit by the storey and side it is on, and every corner of every storey.
  const base = floors[0].outline, baseAspect = base.page_aspect || 1;
  const xs = base.points.map(point => point.x), ys = base.points.map(point => point.y);
  const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  const feetPerSheet = (fitviewCalibration(base.features).longSideM ?? DEFAULT_LONG_SIDE_M) / (Math.max(box.maxX - box.minX, (box.maxY - box.minY) * baseAspect) || 1) / FOOT;
  const spanFt = (dir: FaceDir) => (dir === "up" || dir === "down" ? box.maxX - box.minX : (box.maxY - box.minY) * baseAspect) * feetPerSheet;
  const onSide: (ViewUnit & { dir: FaceDir; code: string })[] = [];
  const corners: Record<FaceDir, number[]> = { up: [], down: [], left: [], right: [] };
  for (const { outline, level } of floors) {
    const aspect = outline.page_aspect || 1;
    outline.points.forEach((point, edge) => {
      const dir = edgeFacing(outline.points, aspect, edge);
      corners[dir].push(faceU(dir, box, point) * spanFt(dir), faceU(dir, box, outline.points[(edge + 1) % outline.points.length]) * spanFt(dir));
    });
    for (const opening of openings) {
      if (opening.planset_id !== outline.planset_id || opening.page_number !== outline.page_number || opening.pin_x == null || opening.pin_y == null) continue;
      const pin = { x: Number(opening.pin_x), y: Number(opening.pin_y) };
      const hit = nearestPointOnOutline(outline.points, pin, aspect);
      if (!hit) continue;
      const dir = edgeFacing(outline.points, aspect, hit.edge), details = opening.unit_details;
      onSide.push({
        id: opening.id, code: opening.opening_code, dir, level, mark: unitMark(opening.opening_code, details?.sourceMark).toUpperCase(),
        alongFt: faceU(dir, box, pin) * spanFt(dir), wideFt: (details?.width ?? 0) / 12, tallFt: (details?.height ?? 0) / 12,
        ...(details?.lean ? { lean: details.lean } : {}),
        onFloor: ["door", "curtain_wall", "storefront"].includes(details?.kind ?? ""),
      });
    }
  }
  const pinned = Object.fromEntries((Object.keys(corners) as FaceDir[]).map(dir => [dir, onSide.filter(unit => unit.dir === dir).map(unit => unit.mark)])) as Record<FaceDir, string[]>;

  const { views, lines } = source;
  const heights = storeyHeightsFeet(views);
  const sides = assignViews(views.map(view => ({ name: view.name, marks: view.marks.map(mark => mark.mark.toUpperCase()) })), pinned);

  const failed: string[] = [], unsure: string[] = [];
  const faces: Partial<Record<FaceDir, FaceReading>> = {};
  const spots = new Map<string, { u: number; sillFt: number }>();
  for (const view of views) {
    const dir = sides.get(view.name);
    const reading = dir && view.sheetFt ? readElevationView({
      previewInferred: source.previewInferred, levels: view.levels, marks: view.marks, segments: lines.get(view.sheet) ?? [], crop: view.crop, sheetFt: view.sheetFt,
      cornersFt: [...new Set(corners[dir].map(corner => round(corner, 10)))], spanFt: spanFt(dir), units: onSide.filter(unit => unit.dir === dir),
    }) : null;
    if (!dir || !view.sheetFt || !reading) { failed.push(view.name); continue; }
    const span = spanFt(dir);
    for (const spot of reading.spots) spots.set(spot.id, { u: round(spot.alongFt / span, 100000), sillFt: spot.sillFt });
    const missed = reading.missed.map(id => onSide.find(unit => unit.id === id)).filter(unit => unit && unit.wideFt > 0);
    if (missed.length) unsure.push(`${view.name}: ${missed.map(unit => unit!.code).join(", ")} not found drawn at ${missed.length > 1 ? "their" : "its"} size; left at the plan mark.`);
    if (!reading.corners) unsure.push(`${view.name}: no building corner lined up with the plan, so it is placed by its unit marks.`);
    faces[dir] = {
      name: view.name,
      roofline: reading.roofline.map(([from, to, feet]) => [round(from / span), round(to / span), round(feet * FOOT, 100)]),
      sheet: {
        ...(source.plansetId === base.planset_id ? {} : { plansetId: source.plansetId }),
        page: view.sheet, left: reading.shift / view.sheetFt.wide, right: (reading.shift + span) / view.sheetFt.wide,
        base: reading.datumY / view.sheetFt.tall, perM: 1 / FOOT / view.sheetFt.tall,
      },
    };
  }

  let sillCount = 0;
  for (const { outline, level } of floors) {
    const here = onSide.filter(unit => unit.level === level && spots.has(unit.id) && openings.some(o => o.id === unit.id && o.page_number === outline.page_number));
    const along = Object.fromEntries(here.map(unit => [unit.id, spots.get(unit.id)!.u]));
    // One sill per mark: the middle of what its units measured.
    const sillsM: Record<string, number> = {};
    for (const mark of new Set(here.map(unit => unit.mark))) {
      const read = here.filter(unit => unit.mark === mark).map(unit => spots.get(unit.id)!.sillFt).sort((a, b) => a - b);
      sillsM[mark] = round(read[Math.floor((read.length - 1) / 2)] * FOOT);
      if (read[read.length - 1] - read[0] > 1) unsure.push(`${mark} on level ${level}: sills measured between ${read[0].toFixed(1)} and ${read[read.length - 1].toFixed(1)} ft.`);
    }
    sillCount += Object.keys(sillsM).length;
    const feet = heights.get(level);
    const first = outline === floors[0].outline;
    outlines.push({ ...outline,
      features: mergeFitviewWrite(outline.features, {
        ...(feet ? { wallHeightM: round(feet * FOOT) } : {}),
        sillsM, along, sillById: Object.fromEntries(here.map(unit => [unit.id, round(spots.get(unit.id)!.sillFt * FOOT)])),
        ...(first ? { faces } : {}),
      }),
    });
  }
  return { outlines, report: {
    storeys: [...heights].map(([level, feet]) => ({ level, feet })).sort((a, b) => a.level - b.level),
    views: views.map(view => view.name), failed, sills: sillCount, spots: spots.size, unsure, faces: Object.keys(faces).length,
  } };
}
