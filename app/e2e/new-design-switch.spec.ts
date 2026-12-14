// Personal design choices remain available. Existing company settings
// are still respected even though the global toggle is no longer offered.

import { expect, test } from "@playwright/test";
import { useSupabaseFixtures } from "./support/supabaseFixtures";
import { hideWrongProjectBanner, stubGeolocationDenied } from "./support/specHelpers";
import { morningFixtures } from "./support/release1Fixtures";

test.use({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2 });

test("classic by default: the old landing, the old bar, and a one-time Try the new Forge card", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await hideWrongProjectBanner(page);
  await stubGeolocationDenied(page);
  await morningFixtures(page);
  await page.goto("/");
  // The classic installer landing and bar are exactly what they were.
  await expect(page.locator(".clockin-block")).toBeVisible();
  const bar = page.getByRole("navigation", { name: "Main" });
  await expect(bar.getByText("Today")).toBeVisible();
  await expect(bar.getByText("Clock")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Forge AI chat" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Talk to Forge AI" })).toBeVisible();
  // The invitation, once.
  const card = page.getByRole("region", { name: "Try the new Forge" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Not now" }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".clockin-block")).toBeVisible();
  await expect(page.getByRole("region", { name: "Try the new Forge" })).toHaveCount(0);
});

test("the person's own choice switches the whole front door, and back", async ({ page }) => {
  // The server keeps the choice; the fixture profile follows the write.
  const live = { ui_design: "new" };
  await useSupabaseFixtures(page, { role: "installer", uiDesign: "new", profileOverrides: () => live });
  await hideWrongProjectBanner(page);
  await stubGeolocationDenied(page);
  const world = await morningFixtures(page);
  await page.goto("/");
  // The center button opens Ask on tap and records on hold.
  await expect(page.getByTestId("work-screen")).toBeVisible();
  const bar = page.getByRole("navigation", { name: "Main" });
  await expect(bar.getByText("Work")).toBeVisible();
  await expect(bar.getByText("Schedule")).toBeVisible();
  await expect(bar.getByRole("button", { name: /Ask AI.*Hold to talk/ })).toBeVisible();
  await expect(bar.getByText("More")).toBeVisible();
  await expect(bar.getByText("Clock")).toHaveCount(0);
  await expect(page.locator(".ask-fab")).toHaveCount(0);
  await expect(page.locator(".clockin-block")).toHaveCount(0);

  // Switch back from Settings: one tap, the same record set either way.
  await page.goto("/settings");
  await page.getByRole("button", { name: "Use the classic design" }).click();
  await expect.poll(() => world.designWrites).toEqual(["classic"]);
  live.ui_design = "classic";
  await page.goto("/");
  await expect(page.locator(".clockin-block")).toBeVisible();
  await expect(page.getByTestId("work-screen")).toHaveCount(0);
});

test("the owner's master switch off sends a person who chose the new design back to classic", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer", uiDesign: "new" });
  await hideWrongProjectBanner(page);
  await stubGeolocationDenied(page);
  await morningFixtures(page, { newDesignOn: false });
  await page.goto("/");
  await expect(page.locator(".clockin-block")).toBeVisible();
  await expect(page.getByTestId("work-screen")).toHaveCount(0);
  // And Settings says so instead of showing a switch that does nothing.
  await page.goto("/settings");
  await expect(page.getByText("turned the new design off for everyone")).toBeVisible();
});

test("the owner keeps the paid-time date without the master switch", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "owner" });
  await hideWrongProjectBanner(page);
  await morningFixtures(page);
  await page.goto("/settings");
  await expect(page.getByText("Paid time starts at Start day")).toBeVisible();
  await expect(page.getByText("New design master switch")).toHaveCount(0);
  await expect(page.getByText("Off — today's timing applies.")).toBeVisible();
});
