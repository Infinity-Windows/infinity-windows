// The Work screen (crew redesign K1.2) on a 375×667 phone — the smallest
// screen the redesign is measured against. Every role now gets the crew
// Workday here; the older lead body (clock strip, Today, Your unit, quick
// buttons, New unit) and the tests that walked it left with the owner's
// feature review of 2026-12-02. What stays is what a lead still has on Work:
// the lead row, and the bottom bar that must never cover it.

import { expect, test } from "@playwright/test";
import { useSupabaseFixtures } from "./support/supabaseFixtures";
import { hideWrongProjectBanner, stubGeolocationDenied } from "./support/specHelpers";
import { morningFixtures } from "./support/release1Fixtures";

test.use({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2 });

test("the bottom bar stays at the phone edge and the final Work action clears it after scrolling", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "foreman", uiDesign: "new" });
  await hideWrongProjectBanner(page);
  await morningFixtures(page, { signed: true, openShift: true, myOpening: true });
  await page.goto("/");
  await expect(page.getByTestId("ws-lead")).toBeVisible();
  const measure = () => page.evaluate(() => {
    // Schedule and photo heads-ups can settle after the first paint and grow
    // the page. Scroll again while measuring its actual final position.
    window.scrollTo({ top: document.scrollingElement?.scrollHeight ?? 0, behavior: "instant" });
    const bar = document.querySelector("nav.tabbar")!.getBoundingClientRect();
    const finalAction = document.querySelector('[data-testid="ws-lead"]')!.getBoundingClientRect();
    return { barTop: bar.top, barBottom: bar.bottom, lastBottom: finalAction.bottom, visibleHeight: window.visualViewport?.height ?? innerHeight };
  });
  await expect.poll(async () => {
    const p = await measure();
    return p.lastBottom < p.barTop - 8;
  }).toBe(true);
  const positions = await measure();
  expect(positions.barBottom).toBeLessThanOrEqual(positions.visibleHeight + 1);
  expect(positions.barBottom).toBeGreaterThan(positions.visibleHeight - 2);
  expect(positions.lastBottom).toBeLessThan(positions.barTop - 8);
});

test("browser chrome moving during a scroll does not lift the bottom bar over content", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "foreman", uiDesign: "new" });
  await hideWrongProjectBanner(page);
  await morningFixtures(page, { signed: true, openShift: true, myOpening: true });
  await page.goto("/");
  await expect(page.locator("nav.tabbar")).toBeVisible();

  // Safari reports a shorter visual viewport when its chrome moves. The tab
  // bar should react to a keyboard, not to this ordinary scroll measurement.
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, value: innerHeight - 170 });
    window.visualViewport!.dispatchEvent(new Event("resize"));
    window.scrollTo(0, document.scrollingElement!.scrollHeight);
    window.visualViewport!.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--visual-bottom-inset").trim())).toBe("0px");
  const position = await page.locator("nav.tabbar").evaluate((bar) => bar.getBoundingClientRect().bottom);
  expect(position).toBeCloseTo(667, 0);

  // A focused input during pinch zoom still is not proof of a keyboard.
  await page.evaluate(() => {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    Object.defineProperty(window.visualViewport!, "scale", { configurable: true, value: 2 });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--visual-bottom-inset").trim())).toBe("0px");
});

test("Spanish: the lead row and the bottom bar read in Spanish, no English fallback", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "foreman", uiDesign: "new", language: "es" });
  await hideWrongProjectBanner(page);
  await stubGeolocationDenied(page);
  await morningFixtures(page, { signed: true, openShift: true, myOpening: true });
  await page.goto("/");
  await expect(page.getByTestId("ws-lead")).toContainText("Trabajos");
  const bar = page.getByRole("navigation", { name: "Main" });
  await expect(bar).toContainText("Trabajo");
  await expect(bar).toContainText("Horario");
  await expect(bar).toContainText("Más");
});

test("foreman: Jobs, Team timecards on Work; supervisor adds Overview", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "supervisor", uiDesign: "new" });
  await hideWrongProjectBanner(page);
  await stubGeolocationDenied(page);
  await morningFixtures(page);
  await page.goto("/");
  const lead = page.getByTestId("ws-lead");
  await expect(lead.getByRole("link", { name: "Jobs" })).toBeVisible();
  await expect(lead.getByRole("link", { name: "Team timecards" })).toBeVisible();
  await expect(lead.getByRole("link", { name: "Overview" })).toBeVisible();
});
