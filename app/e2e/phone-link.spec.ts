// Linking a phone for texting Forge (R2), on Settings for every role.
//
// Fixture-backed: no login, no network. What is proven is the one rule the
// screen owns: no code is asked for until the person ticks the consent box
// themselves, and a refusal from the server arrives as a sentence.
import { expect, test } from "@playwright/test";
import { useSupabaseFixtures } from "./support/supabaseFixtures";

test("an installer must agree to texts before asking for a code, and reads why none was sent", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await page.route("**/functions/v1/phone-link", (route) =>
    route.fulfill({ json: { ok: false, reason: "number_not_ready" } }));
  await page.goto("/settings");

  const send = page.getByRole("button", { name: /Text me a code|Envíame un código/ });
  await page.getByLabel(/Your mobile number|Tu número de celular/).fill("(435) 555-0100");
  await expect(send).toBeDisabled();
  await page.getByRole("checkbox", { name: /I agree to receive text messages|Acepto recibir mensajes/ }).check();
  await send.click();
  await expect(page.getByRole("alert").filter({ hasText: /isn't approved yet|aún no está aprobado/ })).toBeVisible();
  if (process.env.PHONE_LINK_SHOT) await send.locator("xpath=ancestor::section").screenshot({ path: process.env.PHONE_LINK_SHOT });
});

test("opening the texted link while signed in opens the text session, with nothing to tap", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "foreman" });
  let opened = false;
  await page.route("**/rest/v1/phone_links*", (route) =>
    route.fulfill({ json: { phone: "+14355550100", verified_at: "2026-12-01T15:00:00Z", session_until: opened ? new Date(Date.now() + 12 * 3_600_000).toISOString() : null } }));
  await page.route("**/functions/v1/phone-link", (route) => {
    opened = route.request().postDataJSON()?.action === "open_session";
    return route.fulfill({ json: { ok: opened } });
  });
  await page.goto("/settings?text-sign-in=1");

  await expect(page.getByRole("status").filter({ hasText: /Texting is signed in until|sesión iniciada hasta/ })).toBeVisible();
  // The mark is gone from the address, so a reload does not open another.
  await expect(page).toHaveURL(/\/settings$/);
});
