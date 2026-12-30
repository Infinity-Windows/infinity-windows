// One unit's card: read first, edit on purpose, find it in the building, and
// see what it takes. A made-up building with three floors.
import { expect, test, type Page } from "@playwright/test";
import { json } from "./support/specHelpers";
import { jobFixtures, useSupabaseFixtures as supabaseFixtures } from "./support/supabaseFixtures";

const JOB = jobFixtures().find(job => job.jobCode === "BLACK22")!;
const PLAN = "00000000-0000-4000-8000-0000000000aa";
const id = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;

async function open(page: Page) {
  await supabaseFixtures(page, { role: "supervisor" });
  const L = [[.2, .2], [.8, .2], [.8, .5], [.55, .5], [.55, .75], [.2, .75]];
  const rings = [L, L.map(([x, y]) => [x > .7 ? .65 : x, y]), [[.2, .2], [.55, .2], [.55, .5], [.2, .5]]];
  await page.route("**/rest/v1/project_plan_outlines**", route => json(route, rings.map((ring, index) => ({
    id: `outline-${index}`, project_id: JOB.projectId, planset_id: PLAN, page_number: index + 1, page_aspect: .7,
    points: ring.map(([x, y]) => ({ x, y })), features: { fitview: { longSideM: 24, wallHeightM: 3 } }, source: "auto",
    created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  })), 3));
  const unit = (n: number, code: string, floor: number | null, x: number | null, y: number | null, details: object) => ({
    id: id(n), project_id: JOB.projectId, opening_code: code, status: "planned", confirmed: true, planset_id: x && PLAN,
    page_number: x && floor, pin_x: x, pin_y: y, window_type_id: null, window_types: null, removed_at: null,
    unit_details: { kind: "window", configuration: "Fixed", basis: "unit", ...(floor ? { floor: String(floor) } : {}), ...details },
  });
  const door = { kind: "door", configuration: "Swing door", width: 36, height: 96, material: "Aluminum", inset: "inset" };
  const rows = [
    unit(1, "14-1", 1, .32, .2, door), unit(2, "2-1", 1, .8, .35, { width: 96, height: 96 }), unit(3, "3-1", 1, .4, .75, { width: 72, height: 48 }),
    unit(4, "16-1", 2, .4, .2, { width: 72, height: 48 }), unit(5, "18-1", 3, .3, .2, { width: 36, height: 60 }),
    unit(6, "9-1", null, null, null, {}),
  ];
  await page.route("**/rest/v1/project_openings**", route => json(route, rows, rows.length));
  await page.route("**/rest/v1/project_mark_specs**", route => json(route, [], 0));
  // 2-1 is finished, 3-1 and 16-1 have been worked on, the rest have not.
  const work = (n: number, facts = {}) => ({ id: id(n + 50), project_id: JOB.projectId, opening_id: id(n), label: "", facts, revision: 1, created_by: id(99), created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" });
  const units = [work(2, { installation_complete: "Yes" }), work(3), work(4)];
  await page.route("**/rest/v1/custom_work_units**", route => {
    const only = new URL(route.request().url()).searchParams.get("opening_id")?.replace("eq.", "");
    const found = units.filter(row => !only || row.opening_id === only);
    return json(route, found, found.length);
  });
  const sessions = [3, 4].map(n => ({ id: id(n + 70), project_id: JOB.projectId, unit_id: id(n + 50), profile_id: id(99), stage: "Flashing",
    started_at: "2026-12-10T15:00:00Z", ended_at: "2026-12-10T16:00:00Z", outcome: "partial" }));
  await page.route("**/rest/v1/custom_work_sessions**", route => json(route, sessions, sessions.length));
  const writes: Record<string, any>[] = [];
  await page.route("**/rest/v1/rpc/save_unit_details", route => {
    const write = route.request().postDataJSON();
    expect(write.p_previous_details).toEqual(rows.find(row => row.id === write.p_opening)!.unit_details);
    writes.push(write);
    rows.find(row => row.id === write.p_opening)!.unit_details = write.p_details;
    return json(route, true);
  });
  await page.goto(`/projects/${JOB.projectId}?tab=units`);
  await page.getByRole("button", { name: "Details for unit 14-1" }).click();
  return { writes, card: page.locator("dialog.ws-agenda-unit-dialog") };
}

test("set a door's hinge side and the drawing follows", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { card, writes } = await open(page);
  const picture = card.getByAltText("Unit configuration");
  await expect(card.getByText("Hinge side, from outside")).toBeVisible();
  const before = await picture.getAttribute("src");
  await card.getByRole("button", { name: "Edit unit" }).click();
  await card.getByLabel("Hinge side, from outside").selectOption("Right");
  await card.getByRole("button", { name: "Save unit" }).click();
  await expect.poll(() => writes[0]?.p_details.side).toBe("right");
  await expect(picture).not.toHaveAttribute("src", before!);
});

test("type the panel widths off the sheet and the drawing follows", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { card, writes } = await open(page);
  await card.getByRole("button", { name: "Flat" }).click();
  await card.getByRole("button", { name: "Show unit 3-1" }).press("Enter");
  await card.getByRole("button", { name: "Edit unit" }).click();
  await card.getByRole("combobox", { name: "Configuration" }).selectOption("Two fixed panels");
  const widths = card.getByLabel("Panel widths, left to right from outside");
  await widths.fill("24 1/2, 40");
  await card.getByRole("button", { name: "Save unit" }).click();
  await expect(card.getByRole("alert")).toContainText("Enter 2 panel widths that add up to 72\"");
  await widths.fill("24 1/2, 47 1/2");
  await card.getByRole("button", { name: "Save unit" }).click();
  await expect.poll(() => writes[0]?.p_details.panels).toEqual([24.5, 47.5]);
  await expect(card.getByText("24 1/2\", 47 1/2\"")).toBeVisible();
});

for (const [name, viewport] of [["phone", { width: 390, height: 844 }], ["computer", { width: 1280, height: 860 }]] as const) {
  test(`look around the building from a unit's card (${name})`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    const { card } = await open(page);
    const shot = async (part: string) => info.attach(part, { body: await page.screenshot({ path: info.outputPath(`${part}.png`) }), contentType: "image/png" });
    await expect(card.getByRole("heading", { name: "14-1" })).toBeVisible();
    for (const fact of ["Swing door", "Aluminum", "Level 1", "Inset"]) await expect(card.locator("dd", { hasText: fact }).first()).toBeVisible();
    await expect(card.locator("input, select")).toHaveCount(0);
    // 3D opens first.
    await expect(card.getByTestId("job-model-3d").locator("canvas")).toBeVisible();
    await expect(card.getByRole("button", { name: "3D" })).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByRole("list", { name: "Progress, Level 1" })).toHaveText("1 done1 in progress1 not started");
    await shot("3d");
    await card.getByRole("button", { name: "Level 2", exact: true }).click();
    await expect(card).toContainText("Showing Level 2. 14-1 is on Level 1.");
    await shot("3d-level-2");
    await card.getByRole("button", { name: "Level 3", exact: true }).click();
    await shot("3d-level-3");
    await card.getByRole("button", { name: "Back to 14-1" }).click();
    await expect(card).toContainText("Level 1 · Estimated position");
    // A tap in the 3D view finds a unit too: somewhere on it is one.
    const canvas = (await card.locator("canvas").boundingBox())!;
    for (let step = 0; step < 60 && await card.getByRole("heading", { name: "14-1" }).isVisible(); step++)
      await page.mouse.click(canvas.x + canvas.width * (.1 + .08 * (step % 11)), canvas.y + canvas.height * (.2 + .12 * Math.floor(step / 11)));
    await expect(card.getByRole("heading", { name: /^(2-1|3-1)$/ })).toBeVisible();
    await card.getByRole("button", { name: "Back to 14-1" }).click();
    await expect(card.getByRole("heading", { name: "14-1" })).toBeVisible();

    await card.getByRole("button", { name: "Flat" }).click();
    for (const [code, stage] of [["2-1", "done"], ["3-1", "started"], ["14-1", "waiting"]])
      await expect(card.getByRole("button", { name: `Show unit ${code}` }).locator("path[data-picked]")).toHaveAttribute("data-stage", stage);
    await shot("flat");
    await card.getByRole("button", { name: "Show unit 3-1" }).press("Enter");
    await expect(card.getByText("Unit complete")).toHaveCount(0);
    await shot("flat-in-progress");
    await card.getByRole("button", { name: "Show unit 2-1" }).press("Enter");
    await expect(card.getByText("Unit complete")).toBeVisible();
    await card.getByRole("button", { name: "Back to 14-1" }).click();
    await card.getByRole("button", { name: "Level 3", exact: true }).click();
    await card.getByRole("button", { name: "Show unit 18-1" }).press("Enter");
    await expect(card.getByRole("heading", { name: "18-1" })).toBeVisible();
    await shot("other");
    await card.getByRole("button", { name: "Back to 14-1" }).click();
    await expect(card.getByRole("heading", { name: "14-1" })).toBeVisible();
    expect(await card.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  });

  test(`sync the job's estimates, then set one by hand (${name})`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    const { writes, card } = await open(page);
    await card.getByRole("tab", { name: "Materials" }).click();
    // Nothing is worked out until a sync saves it.
    await expect(card.getByRole("listitem").filter({ hasText: "Screws" })).toContainText("--");
    await page.keyboard.press("Escape");
    const summary = page.getByRole("group", { name: "Job summary" });
    await expect(summary).toContainText("1 of 6 done2 in progress");
    await page.screenshot({ path: info.outputPath("units-closed.png") });
    await summary.locator("summary").click();
    await summary.getByRole("button", { name: "Sync materials estimate" }).click();
    await expect(summary.getByRole("status")).toHaveText("Updated 5 units.");
    expect(writes).toHaveLength(5);
    // 22 + 32 + 20 + 20 + 16; the unit with no size is left out.
    await expect(summary).toContainText("Screws110 pcs");
    await page.screenshot({ path: info.outputPath("units.png"), fullPage: true });
    await summary.getByRole("button", { name: "Sync materials estimate" }).click();
    await expect(summary.getByRole("status")).toHaveText("Already up to date.");
    expect(writes).toHaveLength(5);

    await page.getByRole("button", { name: "Details for unit 14-1" }).click();
    await card.getByRole("tab", { name: "Materials" }).click();
    await expect(card.getByRole("listitem").filter({ hasText: "Screws" })).toContainText("22 pcsEstimate");
    await card.getByRole("button", { name: "Edit unit", exact: true }).click();
    await card.getByLabel("Screws, pcs").fill("30");
    await card.getByRole("tab", { name: "Details" }).click();
    await expect(card).toContainText("Save or cancel to look at other units.");
    await card.getByRole("tab", { name: "Materials" }).click();
    await page.screenshot({ path: info.outputPath("materials-edit.png") });
    await card.getByRole("button", { name: "Save unit" }).click();
    await expect(card.getByRole("listitem").filter({ hasText: "Screws" })).toContainText("30 pcsSet");
    expect(writes[5].p_details.materials.screws).toEqual({ amount: 30, estimate: 22 });
    expect(writes[5].p_details.width).toBe(36);
    // Cancel puts back what was typed.
    await card.getByRole("button", { name: "Edit unit", exact: true }).click();
    await card.getByLabel("Screws, pcs").fill("99");
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card.getByRole("listitem").filter({ hasText: "Screws" })).toContainText("30 pcs");
    await page.keyboard.press("Escape");
    await expect(summary).toContainText("Screws118 pcs");
  });
}
