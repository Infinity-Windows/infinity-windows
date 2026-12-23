import { describe, expect, it, vi } from "vitest";
vi.mock("./api", () => ({
  listPlansets: vi.fn(), downloadPlanset: vi.fn(), uploadPlanset: vi.fn(), updateOpening: vi.fn(),
}));
vi.mock("../fitview/adapter", () => ({}));
vi.mock("./planOutline", () => ({}));
import { downloadPlanset, listPlansets, updateOpening, uploadPlanset } from "./api";
import { existingPlanFile, keepImportPlan, knownPlanId, pinImportedUnit } from "./unitImportMap";

describe("choosing a PDF already on a job", () => {
  it("retains the exact plan identity without another upload or lookup", async () => {
    const file = existingPlanFile({ id: "plan", project_id: "job" }, "original.dwg", new ArrayBuffer(8));
    expect(knownPlanId(file, "other-job")).toBeUndefined();
    expect(knownPlanId(new File([], "original.dwg"), "job")).toBeUndefined();
    expect(await keepImportPlan("job", file, 2)).toBe("plan");
    expect(listPlansets).not.toHaveBeenCalled();
    expect(downloadPlanset).not.toHaveBeenCalled();
    expect(uploadPlanset).not.toHaveBeenCalled();
  });
  it("reuses a job PDF even when its own filename starts with a timestamp", async () => {
    const file = new File(["same bytes"], "1792448249745-plan.pdf");
    vi.mocked(listPlansets).mockResolvedValueOnce([{id: "plan", storage_path: "job/" + file.name,
      source_format: "pdf"} as Awaited<ReturnType<typeof listPlansets>>[number]]);
    vi.mocked(downloadPlanset).mockResolvedValueOnce(await file.arrayBuffer());
    expect(await keepImportPlan("job", file, 2)).toBe("plan");
    expect(uploadPlanset).not.toHaveBeenCalled();
  });
  it("guards automatic pin writes and keeps intentional moves explicit", async () => {
    const at = { sheet: 2, x: .1234, y: .999 };
    await pinImportedUnit("id","plan",at);
    expect(updateOpening).toHaveBeenLastCalledWith("id", {
      planset_id:"plan",page_number:2,pin_x:.123,pin_y:.999,
    },true);
    await pinImportedUnit("id","plan",at,true);
    expect(updateOpening).toHaveBeenLastCalledWith("id", expect.anything(), false);
  });
});
