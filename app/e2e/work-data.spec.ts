import { expect, test } from "@playwright/test";
import { useSupabaseFixtures } from "./support/supabaseFixtures";
import { hideWrongProjectBanner, json } from "./support/specHelpers";

// One view since 2026-12-09: the cost-code report that was the first tab is retired.
test("supervisor sees the work dashboard, with no report tabs", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "supervisor", uiDesign: "new" });
  await hideWrongProjectBanner(page);
  await page.goto("/data");
  await expect(page.locator(".activity-explorer")).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
});

for (const role of ["installer", "foreman"] as const) {
  test(`${role} cannot see the Data route`, async ({ page }) => {
    await useSupabaseFixtures(page, { role, uiDesign: "new" });
    await hideWrongProjectBanner(page);
    await page.goto("/data");
    await expect(page.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Data comparison views" })).toHaveCount(0);
  });
}

test("owner role preview cannot see the Data route", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "owner", uiDesign: "new" });
  await hideWrongProjectBanner(page);
  await page.goto("/data");
  await page.locator(".activity-explorer").waitFor();
  await page.evaluate(() => sessionStorage.setItem("infinity.viewAsRole", "installer"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
});

test("a partner is redirected away from the Data route", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer", uiDesign: "new" });
  await hideWrongProjectBanner(page);
  await page.route("**/rest/v1/rpc/is_partner_user", route => json(route, true, null));
  await page.goto("/data");
  await expect(page).toHaveURL(/\/stg\/?$/);
});

test("Classic /data remains the existing DataHub", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "owner", uiDesign: "classic" });
  await hideWrongProjectBanner(page);
  await page.goto("/data");
  await expect(page.getByRole("heading", { name: "Data", exact: true })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Data comparison views" })).toHaveCount(0);
});
