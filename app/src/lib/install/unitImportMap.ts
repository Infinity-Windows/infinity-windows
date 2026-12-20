import type { PDFDocumentProxy } from "pdfjs-dist";
import { mergeFitviewWrite } from "../fitview/adapter";
import { downloadPlanset, listPlansets, savePlanOutline, updateOpening, updatePlanset, uploadPlanset } from "./api";
import { findPlanOutlines, planLongSideMetres, planScaleFeetPerInch, readPlanSegments, type PlanPoint } from "./planOutline";

import type { PlanOutline, Planset } from "./types";

const alreadyKept = new WeakMap<File, { project_id: string; id: string }>();
export function knownPlanId(file: File | null, projectId: string) {
  const source = file && alreadyKept.get(file);
  return source?.project_id === projectId ? source.id : undefined;
}

export function existingPlanFile(plan: Pick<Planset, "id" | "project_id">, name: string, bytes: ArrayBuffer) {
  const file = new File([bytes], name, { type: "application/pdf" });
  alreadyKept.set(file, plan);
  return file;
}

/**
 * What the unit import keeps for the map.
 *
 * The import used to read the marked plan in memory and let it go: the units
 * landed on the job with no sheet, no position and no drawing behind them, so
 * the map had to be traced and pinned by hand afterwards from a second upload
 * of the same PDF. Finish now keeps the plan, pins each unit where its mark
 * was read, and outlines the building on each floor sheet — which is all the
 * Maps Interactive tab needs to draw itself.
 */

/**
 * Keep the plan PDF as the job's planset, so pins and outlines have a sheet.
 *
 * A plan the job already holds is used as it is, never saved a second time:
 * the import can be given a file already on the job, and the same PDF can be
 * chosen from the device twice. "Already holds" is the same name and the same
 * bytes; the name is checked first so nothing is downloaded for a new file.
 */
export async function keepImportPlan(projectId: string, file: File, pages: number) {
  const source = alreadyKept.get(file);
  if (source?.project_id === projectId) return source.id;
  const name = file.name.replace(/[^\w.-]+/g, "_");
  const same = (await listPlansets(projectId).catch(() => []))
    .filter(row => row.source_format === "pdf" && (row.storage_path.endsWith("/" + name) || row.storage_path.split("/").pop()?.replace(/^\d{10,}-/, "") === name));
  if (same.length) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    for (const row of same) {
      const held = await downloadPlanset({ ...row, converted_pdf_path: null }).then(buffer => new Uint8Array(buffer)).catch(() => null);
      if (held && held.length === bytes.length && held.every((byte, at) => byte === bytes[at])) return row.id;
    }
  }
  const planset = await uploadPlanset(projectId, file);
  await updatePlanset(planset.id, { page_count: pages }).catch(() => undefined);
  return planset.id;
}

/** Pin one imported unit where its mark sits on the plan. */
export const pinImportedUnit = (openingId: string, plansetId: string, at: { sheet: number; x: number; y: number }, move = false) =>
  updateOpening(openingId, {
    planset_id: plansetId,
    page_number: at.sheet,
    pin_x: Math.round(at.x * 1000) / 1000,
    pin_y: Math.round(at.y * 1000) / 1000,
  }, !move);

/**
 * Outline the building on each floor sheet from the sheet's own linework and
 * save it, with the real-world scale when the sheet states one. Returns the
 * sheets it could not outline (a scan, or walls drawn like everything else),
 * which still need tracing by hand.
 */
export async function outlineImportSheets(projectId: string, plansetId: string, pdf: PDFDocumentProxy, marks: ReadonlyMap<number, readonly PlanPoint[]>, prepared: readonly PlanOutline[] = []) {
  const missed: number[] = [];
  for (const [sheet, anchors] of marks) {
    try {
      const outline = prepared.find(row => row.page_number === sheet);
      if (outline) {
        await savePlanOutline({ projectId, plansetId, pageNumber: sheet, points: outline.points,
          pageAspect: outline.page_aspect, features: outline.features });
        continue;
      }
      const page = await pdf.getPage(sheet);
      const viewport = page.getViewport({ scale: 1 });
      const pageAspect = viewport.height / viewport.width;
      const shape = findPlanOutlines(await readPlanSegments(page), anchors, pageAspect)[0]?.shapes[0];
      if (!shape) { missed.push(sheet); continue; }
      const text = (await page.getTextContent()).items.map(item => "str" in item ? item.str : "").join(" ");
      const feetPerInch = planScaleFeetPerInch(text);
      await savePlanOutline({
        projectId, plansetId, pageNumber: sheet, points: shape.points, pageAspect,
        features: feetPerInch
          ? mergeFitviewWrite({}, { longSideM: planLongSideMetres(shape.points, pageAspect, viewport.width, feetPerInch) })
          : {},
      });
    } catch {
      missed.push(sheet);
    }
  }
  return missed;
}
