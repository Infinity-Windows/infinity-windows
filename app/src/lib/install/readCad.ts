import type { PDFDocumentProxy } from "pdfjs-dist";
import { cadSheetDrafts, type CadUnitDraft } from "./cadUnitPreview";
import { readUnitLean } from "./cadUnitShape";
import { readPlanSegments } from "./planOutline";
import { scheduleDrafts } from "./scheduleCad";
import { productBlocks } from "./supplierCad";
import { measureCadFrame } from "./cadFrame";

export async function readDrafts(pdf: PDFDocumentProxy) {
  const drafts: CadUnitDraft[] = [];
  const failed: number[] = [];
  const unknown: number[] = [];
  const otherPages: number[] = [];
  for (let sheet = 1; sheet <= pdf.numPages; sheet++) {
    try {
      const page = await pdf.getPage(sheet);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items = content.items.flatMap(item => {
        if (!("str" in item) || !item.str.trim()) return [];
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        return [{ text: item.str.trim(), runWidth:item.width/viewport.width, runHeight:item.height/viewport.height, x: x / viewport.width, y: y / viewport.height }];
      });
      {
        const products = productBlocks(sheet,items);
        if (products.length) { drafts.push(...products); continue; }
      }
      if (items.some(t=>/^Rough Opening$/i.test(t.text))) {
        const rows = scheduleDrafts(sheet,items,await readPlanSegments(page),viewport.height/viewport.width);
        if (rows.length) { drafts.push(...rows); continue; }
      }
      // A structured product table or schedule is stronger evidence than a room heading.
      const found = items.length ? cadSheetDrafts(sheet, items) : [];
      if (!found.length) {
        const text = items.map(i=>i.text).join(" ");
        // Skip administrative pages. Scans have no useful text layer.
        if (/\b(order summary|audit report|terms and conditions|payment details|customer information|signature certificate)\b/i.test(text)) continue;
        // A brochure or scan may expose just a page counter. If this file
        // has no recognized drawings, include it in the document-wide fallback.
        if (/\bpage\b/i.test(text) && !text.replace(/\b(page|of)\b|[\s\d/.-]/gi,"")) {
          otherPages.push(sheet);
          continue;
        }
        if (text.length<40 || (/\b(window|door|frame|sash|glazing|unit|casement|sliding)\b/i.test(text) &&
            /\b(dimensions?|size|width|height|qty|rough opening|mm)\b/i.test(text))) unknown.push(sheet);
        else otherPages.push(sheet);
      }
      // A drawing that prints an angle is out of square. Which jamb leans,
      // and which way, is in its lines; a sheet that cannot be read for
      // them still gives its drafts.
      if (found.some(draft => draft.angles && !draft.cornerDeg)) {
        const lines = await readPlanSegments(page).catch(() => []);
        for (const draft of found) {
          const lean = draft.angles && !draft.cornerDeg ? readUnitLean(lines, draft.crop, viewport.height / viewport.width, draft.angles) : null;
          if (lean) draft.lean = lean;
        }
      }
      for (const draft of found) measureCadFrame(draft, items);
      drafts.push(...found);
    } catch { failed.push(sheet); }
  }
  if (!drafts.length) unknown.push(...otherPages);
  return { drafts, failed, unknown };
}
