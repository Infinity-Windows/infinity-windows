import { expect, it, vi } from "vitest";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { drawingGeometry } from "./automaticModel";
import { readDrawingViews } from "./drawingFit";

vi.mock("./drawingFit", () => ({ readDrawingViews: vi.fn(async () => ({
  views: [], named: [], lines: new Map(), failedSheets: [],
})) }));

it("skips elevation extraction for outlines without starving a later full build", async () => {
  const pdf = {} as PDFDocumentProxy;
  await drawingGeometry(pdf, [], "outline");
  expect(readDrawingViews).not.toHaveBeenCalled();
  await drawingGeometry(pdf, []);
  await drawingGeometry(pdf, []);
  expect(readDrawingViews).toHaveBeenCalledTimes(1);
});
