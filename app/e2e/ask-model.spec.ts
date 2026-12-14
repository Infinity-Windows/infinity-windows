import { expect, test } from "@playwright/test";
import { TEST_USER, useSupabaseFixtures } from "./support/supabaseFixtures";

test("the installer's model choice survives a refresh and failed changes keep the saved model", async ({ page }) => {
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
  const claude = page.getByRole("button", { name: "Claude Haiku 5.5" });
  const terra = page.getByRole("button", { name: "GPT-6.1 Terra" });
  await expect(claude).toHaveAttribute("aria-pressed", "true");
  await terra.click();
  await expect(terra).toHaveAttribute("aria-pressed", "true");
  expect(metadata.forge_ask_model).toBe("terra");
  await page.reload();
  await expect(terra).toHaveAttribute("aria-pressed", "true");
  fail = true;
  await claude.click();
  await expect(page.getByText("Couldn't save your choice. Try again.")).toBeVisible();
  await expect(terra).toHaveAttribute("aria-pressed", "true");
  fail = false;
  await claude.click();
  await expect(claude).toHaveAttribute("aria-pressed", "true");
  expect(metadata.forge_ask_model).toBe("haiku");
});
