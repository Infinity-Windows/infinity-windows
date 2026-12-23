import { expect, it } from "vitest";
import { drawingName } from "./drawingName";

it("removes storage prefixes and preserves job numbers", () => {
  expect(drawingName("jobs/1792448249745-1792448248296-20_Marked_Plans.PDF")).toBe("20 Marked Plans");
  expect(drawingName("24-01_Sheet_A.pdf")).toBe("24-01 Sheet A");
});

it("keeps the drawing kind and revision visible on long names", () => {
  const name = "Supplier_project_1234_CADs_for_approval_and_review_revision_";
  const label = drawingName(name + "B.pdf");
  expect(label.length).toBeLessThanOrEqual(36);
  expect(label).toMatch(/^CAD .*revision B$/);
  expect(label).not.toBe(drawingName(name + "A.pdf"));
});
