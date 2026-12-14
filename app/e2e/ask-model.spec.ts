import { expect, test } from "@playwright/test";
import { TEST_USER, useSupabaseFixtures } from "./support/supabaseFixtures";
import { hideWrongProjectBanner } from "./support/specHelpers";

test("the installer's model choice survives a refresh and failed changes keep the saved model", async ({ page }) => {
  await hideWrongProjectBanner(page);
  await useSupabaseFixtures(page, { role: "installer", language: "en" });
  const metadata = { existing: true, forge_ask_model: undefined as string | undefined };
  let fail = false;
  await page.route("**/auth/v1/user*", async (route) => {
    if (route.request().method() === "PUT") {
      if (fail) return route.fulfill({ status: 400, json: { message: "Couldn't save" } });
      const data = route.request().postDataJSON().data;
      expect(Object.keys(data)).toEqual(["forge_ask_model"]);
      Object.assign(metadata, data);
    }
    return route.fulfill({ json: { ...TEST_USER, user_metadata: metadata } });
  });
  await page.goto("/settings");
  await expect(page.getByText("Text Forge from your phone")).toBeVisible();
  await expect(page.getByText("Ask AI model")).toHaveCount(0);
  await page.goto("/ask");
  const trigger = page.getByRole("button", { name: /Ask AI model/ });
  const claude = page.getByRole("button", { name: "Anthropic · Claude Haiku 5.5", exact: true });
  const terra = page.getByRole("button", { name: "OpenAI · GPT-6.1 Terra", exact: true });
  await expect(trigger).toHaveAccessibleName(/Anthropic/);
  await trigger.click();
  await expect(claude).toHaveAttribute("aria-pressed", "true");
  await terra.click();
  await expect(trigger).toHaveAccessibleName(/OpenAI/);
  await expect(terra).toHaveCount(0);
  expect(metadata.forge_ask_model).toBe("terra");
  await page.reload();
  await expect(trigger).toHaveAccessibleName(/OpenAI/);
  await trigger.click();
  await expect(terra).toHaveAttribute("aria-pressed", "true");
  fail = true;
  await claude.click();
  await expect(page.getByText("Couldn't save your choice. Try again.")).toBeVisible();
  await expect(terra).toHaveAttribute("aria-pressed", "true");
  fail = false;
  await claude.click();
  await expect(trigger).toHaveAccessibleName(/Anthropic/);
  expect(metadata.forge_ask_model).toBe("haiku");
});

test("the chat popup offers the two logos without losing a draft", async ({ page }) => {
  await hideWrongProjectBanner(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await useSupabaseFixtures(page, { role: "installer", language: "en" });
  await page.goto("/settings");
  await page.locator(".chat-fab:visible, .ask-ai-fab:visible, .tab-assistant button:visible").first().click();
  const popup = page.locator(".ask-popup");
  const input = popup.locator(".ask-input input");
  await input.fill("Where am I working?");
  const trigger = popup.getByRole("button", { name: /Ask AI model/ });
  await trigger.click();
  const options = popup.getByRole("group", { name: "Ask AI model" });
  await expect(options.getByRole("button")).toHaveCount(2);
  await expect(options).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(input).toHaveValue("Where am I working?");
  await expect(trigger).toBeFocused();
});
