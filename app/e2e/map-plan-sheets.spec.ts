// The map page's plan sheets: open one, and place a leftover unit where it is tapped on the drawing.
import { expect, test } from "@playwright/test";
import { json } from "./support/specHelpers";
import { jobFixtures, useSupabaseFixtures as supabaseFixtures } from "./support/supabaseFixtures";

const JOB = jobFixtures().find(job => job.jobCode === "BLACK22")!;
const PLAN = "00000000-0000-4000-8000-0000000000aa";
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 1000 700]/Contents 4 0 R/Resources<<>>>>endobj
4 0 obj<</Length 24>>stream
200 140 600 420 re 4 w S
endstream endobj
trailer<</Root 1 0 R>>`;

test("place the last unit from the plan sheet", async ({ page }, info) => {
  await supabaseFixtures(page, { role: "supervisor" });
  const unit = (n: number, code: string, at?: [number, number]) => ({
    id: `00000000-0000-4000-8000-00000000010${n}`, project_id: JOB.projectId, opening_code: code, status: "planned", confirmed: true,
    planset_id: at ? PLAN : null, page_number: at ? 1 : null, pin_x: at?.[0] ?? null, pin_y: at?.[1] ?? null,
    window_type_id: null, window_types: null, removed_at: null, unit_details: { kind: "window", width: 48, height: 60, floor: "1" },
  });
  const rows = [unit(1, "1-1", [.4, .2]), unit(2, "1A")];
  const moves: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/project_openings**", route => {
    if (route.request().method() === "GET") return json(route, rows, rows.length);
    moves.push(route.request().postDataJSON());
    Object.assign(rows[1], moves.at(-1));
    return json(route, [rows[1]], 1);
  });
  await page.route("**/rest/v1/project_mark_specs**", route => json(route, [], 0));
  await page.route("**/rest/v1/project_plan_outlines**", route => json(route, [{
    id: "outline", project_id: JOB.projectId, planset_id: PLAN, page_number: 1, page_aspect: .7, source: "auto",
    points: [{ x: .2, y: .2 }, { x: .8, y: .2 }, { x: .8, y: .8 }, { x: .2, y: .8 }], features: { fitview: { longSideM: 24, wallHeightM: 3 } },
    created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  }], 1));
  await page.route("**/rest/v1/project_plansets**", route => json(route, [{
    id: PLAN, project_id: JOB.projectId, storage_path: `${JOB.projectId}/1-Plan.pdf`, converted_pdf_path: null, source_format: "pdf",
    kind: "building", status: "uploaded", page_count: 1, created_at: "2026-12-01T00:00:00Z",
  }], 1));
  await page.route("**/storage/v1/object/**", route => route.fulfill({ body: PDF, contentType: "application/pdf" }));
  await page.goto(`/projects/${JOB.projectId}?tab=maps-interactive`);

  await page.getByRole("button", { name: "Plan sheets" }).click();
  const sheets = page.getByRole("region", { name: "Plan sheets" });
  await expect(sheets.locator(".sheet-zoom-marks")).toHaveText("1-1");
  await page.getByRole("button", { name: "Place unit 1A on the map" }).click();
  const sheet = sheets.locator(".sheet-zoom");
  await sheet.scrollIntoViewIfNeeded();
  const drawing = (await sheet.locator("img").boundingBox())!;
  await page.mouse.click(drawing.x + drawing.width * .8, drawing.y + drawing.height * .5);
  await expect(sheets.locator("[data-chosen]")).toHaveText("1A");
  await page.screenshot({ path: info.outputPath("placing.png") });
  expect(moves).toEqual([]);
  await sheets.getByRole("button", { name: "Place here" }).click();
  await expect(page.getByText("Every unit has a place.")).toBeVisible();
  expect(moves[0]).toMatchObject({ planset_id: PLAN, page_number: 1 });
  expect(moves[0].pin_x as number).toBeCloseTo(.8, 1);
  expect(moves[0].pin_y as number).toBeCloseTo(.5, 1);
});
