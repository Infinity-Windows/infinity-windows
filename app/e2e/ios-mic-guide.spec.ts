import { expect, test, type Page } from "@playwright/test";
import { useSupabaseFixtures as installSupabaseFixtures } from "./support/supabaseFixtures";
import { hideWrongProjectBanner } from "./support/specHelpers";
import { useSyntheticMicrophone } from "./support/voiceFixture";

// Simulate Safari's web APIs. No physical mic, system dialogs or AI requests.
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1";
test.use({ userAgent: iphone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
async function prepareMicFixtures(page: Page, home: boolean, language: "en" | "es", synthetic = false) {
  await hideWrongProjectBanner(page);
  await installSupabaseFixtures(page, { role: "installer", language });
  await page.addInitScript(({ standalone, useAudio }) => {
    Object.defineProperty(navigator, "standalone", { configurable: true, value: standalone });
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (desc) => String(desc.name) === "microphone"
      ? Promise.resolve({ state: "prompt" } as PermissionStatus) : query(desc);
    if (!useAudio) Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: async () => { throw new DOMException("Test mic request", "NotAllowedError"); },
    } });
  }, { standalone: home, useAudio: synthetic });
}

test("a repeated ask offers help once and the guide stays available in Settings", async ({ page }, info) => {
  await prepareMicFixtures(page, false, "en");
  await page.addInitScript(() => localStorage.setItem("infinity.theme", "dark"));
  await page.goto("/ask");
  await page.getByRole("button", { name: "Dismiss install prompt" }).click();
  const tip = page.locator(".mic-tip");
  const press = () => page.locator(".ask-mic").click();
  await press();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("forge.ios-mic-tip.v1"))).toBe("once");
  await expect(tip).toHaveCount(0);
  await press();
  await tip.getByRole("button", { name: /Keeps asking/ }).click();
  const guide = page.getByRole("dialog", { name: "Allow the mic just for Forge" });
  await expect(guide).toBeVisible();
  await expect(guide.locator("li")).toHaveCount(3);
  await guide.screenshot({ path: info.outputPath("safari.png") });
  await guide.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await press();
  await expect(tip).toHaveCount(0);
  await page.goto("/settings");
  await page.getByRole("button", { name: "iPhone microphone help" }).click();
  await expect(guide).toBeVisible();
});

test("the repeat tip waits for the recording to stop", async ({ page }) => {
  await prepareMicFixtures(page, true, "en", true);
  await useSyntheticMicrophone(page);
  await page.goto("/ask");
  await page.evaluate(() => localStorage.setItem("forge.ios-mic-tip.v1", "once"));
  await page.locator(".ask-mic").click();
  const stop = page.locator(".ask-mic.recording");
  await expect(stop).toBeVisible();
  await expect(page.locator(".mic-tip")).toHaveCount(0);
  await stop.click();
  await expect(page.locator(".mic-tip")).toBeVisible();
  await expect(stop).toHaveCount(0);
  await page.locator(".mic-tip").getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".mic-guide, .mic-tip")).toHaveCount(0);
});

for (const language of ["en", "es"] as const) {
  test("Home Screen explains the separate Safari setting in " + language, async ({ page }, info) => {
    await prepareMicFixtures(page, true, language);
    await page.goto("/settings");
    await page.locator(".mic-help-link").click();
    const guide = page.locator(".mic-guide");
    await expect(guide).toContainText(language === "es" ? "Pantalla de inicio" : "Home Screen");
    await expect(guide).toContainText(language === "es" ? "solo cambian Safari" : "only change Safari");
    await guide.screenshot({ path: info.outputPath("home-" + language + ".png") });
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await guide.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await guide.locator(".mic-done").click();
    await expect(guide).toHaveCount(0);
  });
}
