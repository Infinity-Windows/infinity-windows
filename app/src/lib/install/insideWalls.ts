import type { PDFDocumentProxy } from "pdfjs-dist";
import { mergeFitviewWrite } from "../fitview/adapter";
import { savePlanOutline } from "./api";
import { planScaleFeetPerInch, readPlanSegments } from "./planOutline";
import type { PlanOutline, ProjectOpening } from "./types";
import { unitNominalSize } from "./unitSize";
import { fitOf, insideWall, wallLine, type InsideWalls } from "./wallLine";

/** The wall beside a point on a sheet, from the sheet's own lines. */
export async function wallOnSheet(pdf: PDFDocumentProxy, sheet: number) {
  const page = await pdf.getPage(sheet), { width, height } = page.getViewport({ scale: 1 });
  const text = (await page.getTextContent()).items.map(item => "str" in item ? item.str : "").join(" ");
  const scale = planScaleFeetPerInch(text), lines = scale ? await readPlanSegments(page) : [];
  return (at: { x: number; y: number }, widthIn: number) => scale ? wallLine(lines, at, widthIn, { width, height, scale }) : undefined;
}

/** Turn every inside unit to the wall the plan draws beside it. One with no clear wall keeps its guess. */
export async function turnInsideUnits(projectId: string, plansetId: string, pdf: PDFDocumentProxy, openings: readonly ProjectOpening[], outlines: readonly PlanOutline[]) {
  for (const outline of outlines) {
    const fit = fitOf(outline);
    if (outline.planset_id !== plansetId || !fit.inside?.length) continue;
    const units = openings.filter(row => fit.inside!.includes(row.id) && row.planset_id === plansetId && row.page_number === outline.page_number && row.pin_x != null && row.pin_y != null);
    if (!units.length || units.every(row => insideWall(row, outline))) continue;
    const near = await wallOnSheet(pdf, outline.page_number);
    const insideWalls: InsideWalls = Object.fromEntries(units.flatMap(row => {
      const px = Number(row.pin_x), py = Number(row.pin_y), wall = near({ x: px, y: py }, unitNominalSize(row).widthIn ?? 36);
      return wall ? [[row.id, { ...wall, px, py }]] : [];
    }));
    if (!Object.keys(insideWalls).length) continue;
    await savePlanOutline({
      outlineId: outline.id, projectId, plansetId, pageNumber: outline.page_number,
      points: outline.points, pageAspect: outline.page_aspect, features: mergeFitviewWrite(outline.features, { insideWalls }),
    });
  }
}
