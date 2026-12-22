import { expect, test, type Page } from "@playwright/test";
import { useSupabaseFixtures as setupSupabaseFixtures, TEST_USER } from "./support/supabaseFixtures";
import { json, dayISO, hideWrongProjectBanner } from "./support/specHelpers";
import type { TimeOffRequest } from "../src/lib/timeOff/model";
async function fixtures(
  page: Page,
  role: "installer" | "supervisor" = "installer",
  language: "en" | "es" = "en",
) {
  await setupSupabaseFixtures(page, { role, language });
  await hideWrongProjectBanner(page);
  const requests: TimeOffRequest[] = [];
  const row = (
    id: string,
    kind: "sick" | "vacation" | "other",
    start: string,
    end: string,
    status: TimeOffRequest["status"],
  ): TimeOffRequest => ({
    id,
    kind,
    start_date: start,
    end_date: end,
    status,
    profile_id: TEST_USER.id,
    created_at: new Date().toISOString(),
    reviewed_at: null,
    reviewed_by: null,
    profiles: { display_name: "E2E Fixture" },
  });
  await page.route("**/rest/v1/time_off_requests**", (r) =>
    json(r, requests, requests.length),
  );
  await page.route("**/rest/v1/rpc/request_time_off", (r) => {
    const b = r.request().postDataJSON();
    requests.push(
      row(
        b.p_id,
        b.p_kind,
        b.p_start,
        b.p_end,
        b.p_kind === "sick" ? "approved" : "pending",
      ),
    );
    return json(r, b.p_id);
  });
  await page.route("**/rest/v1/rpc/review_time_off", (r) => {
    const b = r.request().postDataJSON();
    const found = requests.find((x) => x.id === b.p_id);
    if (found) found.status = b.p_status;
    return json(r, null);
  });
  await page.route("**/rest/v1/time_shifts**", (r) => json(r, [], 0));
  return { requests, row };
}
test("the request action shares the Schedule title row on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await setupSupabaseFixtures(page, { role: "installer", uiDesign: "new" });
  await hideWrongProjectBanner(page);
  await page.goto("/my-schedule");
  const header = page.locator(".schedule-heading");
  const request = header.getByRole("button", { name: "Request time off" });
  await expect(request).toBeVisible();
  const title = await header.locator("strong").boundingBox();
  const action = await request.boundingBox();
  expect(action!.x).toBeGreaterThan(title!.x + title!.width);
  expect(action!.x + action!.width).toBeLessThanOrEqual(320);
  expect(Math.abs(title!.y + title!.height / 2 - action!.y - action!.height / 2)).toBeLessThan(2);
  await request.click();
  await expect(page.locator(".time-off-form")).toBeVisible();
});

test("installer reports sick today, requests a date range, without showing day counts on phone", async ({
  page,
}) => {
  const { requests } = await fixtures(page);
  await page.goto("/my-schedule");
  await page.getByRole("button", { name: "Request time off", exact: true }).click();
  await page.getByLabel("Reason").selectOption("sick");
  await expect(page.getByLabel("First day")).toHaveValue(dayISO(0));
  await page
    .getByRole("button", { name: "Report sick day(s)", exact: true })
    .click();
  await expect(page.locator(".time-off-success")).toContainText(
    "Sick days recorded",
  );
  expect(requests[0].status).toBe("approved");
  await expect(page.locator(".time-off-details")).toHaveCount(0);
  await page.getByRole("button", { name: "Request time off", exact: true }).click();
  await page.getByLabel("Reason").selectOption("vacation");
  await page.getByLabel("First day").fill(dayISO(10));
  await page.getByLabel("Last day").fill(dayISO(12));
  await expect(page.locator(".time-off-form")).toContainText("Calendar days: 3");
  await page
    .getByRole("button", { name: "Request time off", exact: true })
    .click();
  await expect(page.locator(".time-off-success")).toContainText(
    "Waiting for supervisor approval",
  );
  expect(requests[1].status).toBe("pending");
  await expect(page.locator(".time-off-notice")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Request time off" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "e2e/__screenshots__/time-off-phone.png",
    fullPage: true,
  });
});
test("upcoming leave allows separate requests, rejects overlaps and confirms cancellation", async ({ page }) => {
  const { requests, row } = await fixtures(page);
  requests.push(row("20000000-0000-4000-8000-000000000001", "vacation", dayISO(1), dayISO(2), "approved"));
  await page.goto("/my-schedule");
  const request = page.getByRole("button", { name: "Request time off", exact: true });
  await expect(page.locator(".time-off-notice")).toContainText("Approved");
  await request.click();
  await page.getByLabel("First day").fill(dayISO(1));
  await expect(request).toBeDisabled();
  await page.getByLabel("First day").fill(dayISO(4));
  await request.click();
  await expect(page.locator(".time-off-notice")).toHaveCount(2);
  await page.locator(".time-off-notice").first().getByRole("button", { name: /Cancel time off/ }).click();
  await page.getByRole("button", { name: "Keep" }).click();
  await expect(page.locator(".time-off-notice")).toHaveCount(2);
  await page.locator(".time-off-notice").first().getByRole("button", { name: /Cancel time off/ }).click();
  await page.getByRole("button", { name: "Yes, cancel" }).click();
  await expect(request).toBeVisible();
  await expect(page.locator(".time-off-notice")).toHaveCount(1);
  await expect(page.locator(".time-off-notice")).toContainText("Awaiting approval");
});

test("shows current declines through their last date and dismisses only the selected one", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 820 });
  const { requests, row } = await fixtures(page);
  requests.push(
    row("past", "other", dayISO(-3), dayISO(-1), "declined"),
    row("next", "vacation", dayISO(1), dayISO(2), "pending"),
    row("current", "other", dayISO(-1), dayISO(0), "declined"),
    row("later", "vacation", dayISO(4), dayISO(5), "declined"),
  );
  await page.goto("/my-schedule");
  const cards = page.locator(".time-off-notice");
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText("Declined");
  await expect(cards.nth(1)).toContainText("Awaiting approval");
  const first = await cards.first().boundingBox();
  const second = await cards.nth(1).boundingBox();
  const add = await page.getByRole("button", { name: "Request time off" }).boundingBox();
  expect(first!.x).toBeLessThan(second!.x);
  expect(first!.y).toBeGreaterThanOrEqual(add!.y + add!.height);
  expect(second!.y).toBe(first!.y);
  expect(add!.x).toBeGreaterThan(first!.x);
  await cards.first().getByRole("button", { name: /Dismiss/ }).click();
  await expect(cards).toHaveCount(2);
  expect(requests[2].status).toBe("declined");
  await page.reload();
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("Awaiting approval");
  await expect(cards.last()).toContainText("Declined");
});

test("Scheduling shows a dropdown only while crew requests are pending", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { requests, row } = await fixtures(page, "supervisor");
  requests.push(
    row(
      "10000000-0000-4000-8000-000000000001",
      "vacation",
      dayISO(1),
      dayISO(3),
      "pending",
    ),
  );
  await page.goto("/scheduling");
  const panel = page.locator(".time-off");
  await expect(panel.locator(".time-off-badge")).toHaveText("1 pending");
  await expect(panel.getByText("Crew time off requests", {exact:false})).toBeVisible();
  await expect(panel.locator(".time-off-row")).toBeHidden();
  await panel.locator(".time-off-toggle").click();
  await expect(panel.locator("summary")).toHaveCount(1);
  await expect(panel).not.toContainText("payroll");
  await panel.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(requests[0].status).toBe("approved");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "e2e/__screenshots__/time-off-desktop.png",
    fullPage: true,
  });
});
test("lunch reminder appears after 30 minutes and opens the existing break controls", async ({
  page,
}) => {
  await fixtures(page);
  const shift = {
    id: "20000000-0000-4000-8000-000000000001",
    profile_id: TEST_USER.id,
    project_id: null,
    cost_code_id: null,
    clock_in_at: new Date(Date.now() - 5 * 3600000).toISOString(),
    clock_out_at: null,
    status: "open",
    created_at: new Date().toISOString(),
    break_seconds: 0,
    break_started_at: new Date(Date.now() - 30 * 60000 - 1000).toISOString(),
    break_type: "lunch",
    injured: null,
    time_confirmed: null,
  };
  await page.route("**/rest/v1/time_shifts**", (r) => json(r, [shift], 1));
  await page.goto("/my-schedule");
  await expect(page.locator(".lunch-reminder")).toContainText(
    "Your 30-minute lunch is up",
  );
  await page
    .getByRole("button", { name: "Open my clock", exact: true })
    .click();
  await expect(page.locator(".clock-sheet")).toBeVisible();
});
test("Spanish time-off form remains usable at phone width", async ({
  page,
}) => {
  await fixtures(page, "installer", "es");
  await page.addInitScript(() =>
    localStorage.setItem("infinity.language", "es"),
  );
  await page.goto("/my-schedule");
  // The app's language switch persists to the same key used by the existing specs.
  const button = page.getByRole("button", { name: "Solicitar días libres", exact: true });
  await expect(button).toBeVisible();
  await button.click();
  await page.getByLabel("Motivo").selectOption("sick");
  await expect(page.getByLabel("Primer día")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Reportar enfermedad", exact: true }),
  ).toBeVisible();
});

test("a sick day removes today's assignment but keeps tomorrow's job", async ({
  page,
}) => {
  await fixtures(page);
  const job = "ebf64f94-0413-4434-aeb3-1aff228fb5b3";
  const assignment = "30000000-0000-4000-8000-000000000001";
  await page.route("**/rest/v1/schedule_assignment_members**", (r) =>
    json(r, [{ assignment_id: assignment }], 1),
  );
  await page.route("**/rest/v1/schedule_assignments**", (r) =>
    json(
      r,
      [
        {
          id: assignment,
          project_id: job,
          start_date: dayISO(0),
          end_date: dayISO(1),
          start_time: "07:00",
          status: "published",
          schedule_assignment_members: [
            { profile_id: TEST_USER.id, role: "installer" },
          ],
          projects: {
            id: job,
            job_code: "FIXTURE",
            name: "Morning install",
            address: null,
          },
        },
      ],
      1,
    ),
  );
  await page.goto("/my-schedule");
  await expect(page.locator(".sched-agenda-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Request time off", exact: true }).click();
  await page.getByLabel("Reason").selectOption("sick");
  await page
    .getByRole("button", { name: "Report sick day(s)", exact: true })
    .click();
  await expect(page.locator(".sched-agenda-card")).toHaveCount(1);
  await expect(page.locator(".time-off-notice")).toContainText("Sick");
  await page.locator(".time-off-notice").first().getByRole("button", { name: /Cancel time off/ }).click();
  await page.getByRole("button", { name: "Yes, cancel" }).click();
  await expect(page.locator(".sched-agenda-card")).toHaveCount(2);
});
