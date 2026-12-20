// Pick a job, then toggle Photos | Receipts — on the Photos page and on the
// job's own Photos tab, with the choice living in the URL so a reload comes
// back to it.
//
// Before this, ?kind=receipt was the ONLY way to a receipt list, which on a
// phone means there was no way: a foreman standing on a job could not see what
// the crew had bought for it. House style (receipts.spec.ts): mocked routes,
// real UI, and assert the URL a tap actually writes, because the URL is what
// survives a reload and what somebody pastes into the job chat.
//
// Since 2026-11-22 the toggle and the list are for whoever may open the office
// Receipts table (supervisors, owners, the cost grant). Installers and foremen
// still add receipts here but do not read them back (Ammon: "everyone should be
// able to upload them, just not see them after"), so the reading tests sign in
// as a supervisor and the last three pin what the crew sees instead.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { jobFixtures, useSupabaseFixtures } from "./support/supabaseFixtures";
import { hideWrongProjectBanner, json } from "./support/specHelpers";

const SHOTS = resolve(dirname(fileURLToPath(import.meta.url)), "__screenshots__/photos");

const BLACK22 = jobFixtures().find((j) => j.jobCode === "BLACK22")!;

/** A drawn stand-in for the stored image, so a screenshot shows a feed rather
 * than a grid of broken-image icons. The sign request answers with a path this
 * same handler then serves. */
const TILE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300">' +
  '<rect width="300" height="300" fill="#4a6b86"/>' +
  '<rect x="40" y="40" width="220" height="220" fill="none" stroke="#fff" stroke-width="10"/>' +
  '<line x1="150" y1="40" x2="150" y2="260" stroke="#fff" stroke-width="10"/></svg>';

async function usePhotoStorage(page: Page) {
  await page.route("**/storage/v1/**", (route) => {
    if (route.request().url().includes("/object/sign/")) {
      return json(route, { signedURL: "/object/authenticated/install-media/tile.png" });
    }
    if (route.request().method() !== "GET") {
      return json(route, { Key: "install-media/x.jpg" });
    }
    return route.fulfill({ status: 200, contentType: "image/svg+xml", body: TILE_SVG });
  });
}

function photoRow(i: number) {
  const at = new Date(Date.now() - i * 3_600_000).toISOString();
  return {
    id: `photo-${i}`,
    kind: "photo",
    storage_path: `install-media/${BLACK22.projectId}/feed/${i}.jpg`,
    created_by: "installer@example.com",
    created_at: at,
    project_id: BLACK22.projectId,
    lat: 30.2672,
    lng: -97.7431,
    accuracy_m: 8,
    taken_at: at,
    caption: null,
  };
}

function receiptRow(i: number, vendor: string, cents: number) {
  return {
    id: `receipt-${i}`,
    uploaded_by: "u1",
    project_id: BLACK22.projectId,
    pending_job_name: null,
    photo_path: `install-media/receipts/${i}.jpg`,
    amount_cents: cents,
    vendor,
    purchased_on: null,
    category: "materials",
    category_by: "ai",
    is_passthrough: true,
    note: null,
    ocr: null,
    created_at: new Date(Date.now() - i * 3_600_000).toISOString(),
    reviewed_by: null,
    reviewed_at: i === 1 ? new Date().toISOString() : null,
    cost_code_id: null,
    job_cost_id: null,
    projects: { job_code: "BLACK22", name: "Black Desert" },
    profiles: { display_name: "Test Installer" },
  };
}

/** Both halves of the feed have something in them, so the toggle is a real
 * switch between two lists rather than two empty states. */
async function useFeedRows(page: Page) {
  await page.route("**/rest/v1/attachments**", (r) =>
    json(r, [photoRow(1), photoRow(2), photoRow(3), photoRow(4)], 4),
  );
  await page.route("**/rest/v1/receipts**", (r) =>
    json(r, [receiptRow(1, "Home Depot", 4212), receiptRow(2, "Shell", 6890)], 2),
  );
}

const tab = (page: Page, name: "Photos" | "Receipts") =>
  page.getByRole("tab", { name, exact: true });

test("pick a job on the Photos page, then switch to that job's receipts", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await hideWrongProjectBanner(page);
  await useSupabaseFixtures(page, { role: "supervisor" });
  await usePhotoStorage(page);
  await useFeedRows(page);

  await page.goto("/photos");
  // The job is picked the way a person picks it, from the page's own filter.
  await page.getByLabel("Filter by job").selectOption(BLACK22.projectId);
  await expect(page).toHaveURL(new RegExp(`project=${BLACK22.projectId}`));

  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/photos-390-dark-after.png` });

  await tab(page, "Receipts").click();

  // BOTH parameters: the job survives the toggle. Losing it here would drop a
  // supervisor from "BLACK22's receipts" to "everybody's receipts" without saying
  // so, which is the kind of quiet widening that money screens must not do.
  await expect(page).toHaveURL(new RegExp(`project=${BLACK22.projectId}`));
  await expect(page).toHaveURL(/kind=receipt/);

  // And it is really the receipts list: vendor and amount, from the receipts
  // table, not the photo grid.
  await expect(page.getByText("Home Depot")).toBeVisible();
  await expect(page.getByText("$42.12")).toBeVisible();
  await expect(page.getByRole("button", { name: /Add receipt/ })).toBeVisible();

  // Back to photos, and the job is still there.
  await tab(page, "Photos").click();
  await expect(page).toHaveURL(new RegExp(`project=${BLACK22.projectId}`));
  await expect(page).not.toHaveURL(/kind=receipt/);
  await expect(page.getByRole("button", { name: /Add photo/ })).toBeVisible();
});

test("the same toggle on the job's own Photos tab, and a reload comes back to it", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await hideWrongProjectBanner(page);
  await useSupabaseFixtures(page, { role: "supervisor" });
  await usePhotoStorage(page);
  await useFeedRows(page);

  await page.goto(`/projects/${BLACK22.projectId}?tab=photos`);
  await expect(tab(page, "Receipts")).toBeVisible();
  await tab(page, "Receipts").click();

  // The tab has to survive alongside the kind, or the toggle would throw the
  // person back to the job's Overview.
  await expect(page).toHaveURL(/tab=photos/);
  await expect(page).toHaveURL(/kind=receipt/);
  await expect(page.getByText("Home Depot")).toBeVisible();

  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/hub-390-light-after.png` });

  // A reload is the whole reason this lives in the URL: a phone that went to
  // sleep on the receipts list must not wake up on the photo grid.
  await page.reload();
  await expect(page.getByText("Home Depot")).toBeVisible();
  await expect(tab(page, "Receipts")).toHaveAttribute("aria-selected", "true");
});

test("the /photos?kind=receipt&capture=1 deep link still opens the receipt sheet", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await usePhotoStorage(page);
  await useFeedRows(page);

  // The Capture button's own door into this page. It predates the toggle and
  // has to keep working exactly as it did, for an installer too: adding a
  // receipt is everyone's, only reading them back is the office's.
  await page.goto("/photos?kind=receipt&capture=1");
  await expect(page.getByRole("heading", { name: "Add a receipt" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: /Add receipt/ })).toBeVisible();
  await expect(tab(page, "Receipts")).toHaveCount(0);
});

for (const role of ["installer", "foreman"] as const) {
  test(`${role === "installer" ? "an installer" : "a foreman"} adds receipts but is not shown them afterwards`, async ({ page }) => {
    await useSupabaseFixtures(page, { role });
    await usePhotoStorage(page);
    // Rows exist and row security would hand them over. The screen still does
    // not ask for them or draw them.
    let asked = 0;
    await page.route("**/rest/v1/receipts**", (r) => {
      asked += 1;
      return json(r, [receiptRow(1, "Home Depot", 4212)], 1);
    });

    await page.goto(`/photos?project=${BLACK22.projectId}&kind=receipt`);

    await expect(page.getByText("Receipts you add go to the office.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: /Add receipt/ })).toBeVisible();
    await expect(page.getByText("Home Depot")).toHaveCount(0);
    await expect(tab(page, "Receipts")).toHaveCount(0);
    expect(asked).toBe(0);
  });
}

test("a supervisor's empty receipts list says there are none", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "supervisor" });
  await usePhotoStorage(page);
  await page.route("**/rest/v1/receipts**", (r) => json(r, [], 0));

  await page.goto(`/photos?project=${BLACK22.projectId}&kind=receipt`);

  await expect(page.getByText("No receipts yet")).toBeVisible();
  await expect(page.getByText("You only see receipts you added.")).toHaveCount(0);
});

for (const uiDesign of ["classic", "new"] as const) {
  test(`${uiDesign} gallery orders delayed uploads by capture time across jobs and within a job`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await hideWrongProjectBanner(page);
    await useSupabaseFixtures(page, { role: "foreman", uiDesign });
    await usePhotoStorage(page);
    const otherJob = jobFixtures().find((j) => j.projectId !== BLACK22.projectId)!;
    // Upload order deliberately disagrees with capture date and time.
    const rows = [
      { ...photoRow(1), taken_at: "2026-09-09T16:25:00Z", caption: "Sep 9 early", project_id: otherJob.projectId },
      { ...photoRow(2), taken_at: "2026-09-21T15:40:00Z", caption: "Sep 21 early" },
      { ...photoRow(3), taken_at: "2026-09-08T22:17:00Z", caption: "Sep 8", project_id: otherJob.projectId },
      { ...photoRow(4), taken_at: "2026-09-21T19:55:00Z", caption: "Sep 21 late" },
      { ...photoRow(5), taken_at: "2026-09-09T17:12:00Z", caption: "Sep 9 late", project_id: otherJob.projectId },
    ];
    await page.route("**/rest/v1/attachments**", (route) => {
      const filter = new URL(route.request().url()).searchParams.get("project_id");
      const visible = filter ? rows.filter((r) => `eq.${r.project_id}` === filter) : rows;
      return json(route, visible, visible.length);
    });

    await page.goto("/photos");
    await expect(page.locator(".photos-day-label")).toHaveText([
      "Mon, Sep 21, 2026", "Wed, Sep 9, 2026", "Tue, Sep 8, 2026",
    ]);
    await expect(page.locator(".photos-day .photo-card img")).toHaveCount(5);
    expect(await page.locator(".photos-day .photo-card img").evaluateAll(
      (images) => images.map((img) => img.getAttribute("alt")),
    )).toEqual(["Sep 21 late", "Sep 21 early", "Sep 9 late", "Sep 9 early", "Sep 8"]);
    await page.screenshot({ path: testInfo.outputPath(`gallery-${uiDesign}-date-order.png`), fullPage: true });

    await page.getByLabel("Filter by job").selectOption(BLACK22.projectId);
    await expect(page.locator(".photos-day-label")).toHaveText(["Mon, Sep 21, 2026"]);
    expect(await page.locator(".photos-day .photo-card img").evaluateAll(
      (images) => images.map((img) => img.getAttribute("alt")),
    )).toEqual(["Sep 21 late", "Sep 21 early"]);

    // The job hub uses the same feed and must have the same ordering.
    await page.goto(`/projects/${BLACK22.projectId}?tab=photos`);
    await expect(page.locator(".photos-day-label")).toHaveText(["Mon, Sep 21, 2026"]);
    expect(await page.locator(".photos-day .photo-card img").evaluateAll(
      (images) => images.map((img) => img.getAttribute("alt")),
    )).toEqual(["Sep 21 late", "Sep 21 early"]);
  });
}
