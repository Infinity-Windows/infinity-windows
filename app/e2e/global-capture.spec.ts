// The one Capture button, end to end. House style (receipts.spec.ts,
// daily-logs.spec.ts): mocked routes, real UI, assert the RPC PAYLOAD a tap
// actually sends — not merely that something rendered.
//
// The five things worth pinning, and why each of them:
//
//   1. An INSTALLER sees Capture everywhere, and their tiles are their tiles.
//      Before this the capture tab was foreman+ only, so the sheet was mounted
//      on an installer's phone and nothing could open it. Daily reporting
//      is now available to installers as well as managers.
//   2. A receipt captured from a job page carries that job's id into
//      file_receipt. That is the owner's ask in one sentence.
//   3. A photo captured with a job picked in the sheet reaches the upload
//      queue carrying that project id.
//   4. An installer's Daily log tile files a log without leaving the screen.
//   5. The desktop rail's Capture opens the same sheet at 1024px, where there
//      is no bottom bar at all.
//
// Geolocation is stubbed denied, the way opening-sheet.spec.ts does it, so the
// capture pipeline's warm-fix never waits one out in headless Chromium.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TEST_USER, jobFixtures, useSupabaseFixtures } from "./support/supabaseFixtures";
import {
  json,
  hideWrongProjectBanner,
  pngFile,
  stubGeolocationDenied,
} from "./support/specHelpers";

const SHOTS = resolve(dirname(fileURLToPath(import.meta.url)), "__screenshots__/global-capture");

const BLACK22 = jobFixtures().find((j) => j.jobCode === "BLACK22")!;

const PROJECT = {
  id: BLACK22.projectId,
  job_code: "BLACK22",
  name: "Black Desert",
  address: null,
  status: "active",
};

async function useProjectFixture(page: Page) {
  await page.route("**/rest/v1/projects**", (r) => json(r, [PROJECT], 1));
}

/** Every capture "upload" succeeds, whatever bucket it targets — the sheet's
 *  own storage traffic, not fixture data. Same idiom as receipts.spec.ts. */
async function useCaptureStorage(page: Page) {
  await page.route("**/storage/v1/object/**", (route) => {
    const url = route.request().url();
    if (url.includes("/object/sign/")) return json(route, { signedURL: "/fixture.jpg" });
    return json(route, { Key: "install-media/x.jpg" });
  });
}

/** A phone that HAS a tight fix, delivered through the watch the capture
 *  surfaces warm on mount — the shape lib/geoWatch.ts actually reads. */
async function stubGeolocationAt(page: Page, lat: number, lng: number) {
  await page.addInitScript(
    ({ lat, lng }) => {
      if (!navigator.geolocation) return;
      const position = {
        coords: {
          latitude: lat,
          longitude: lng,
          accuracy: 8,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: Date.now(),
      } as GeolocationPosition;
      navigator.geolocation.getCurrentPosition = (ok) => ok(position);
      navigator.geolocation.watchPosition = (ok) => {
        setTimeout(() => ok(position), 20);
        return 7;
      };
      navigator.geolocation.clearWatch = () => {};
    },
    { lat, lng },
  );
}

/**
 * Where BLACK22's clock-ins have happened, answered ONLY to the batched
 * job-geo read (`listJobLastGeos`, which filters `project_id=in.(…)`).
 *
 * A blanket time_shifts route would also answer getOpenShift, which would hand
 * this installer an open shift on BLACK22 — the sheet would then prime the job
 * from the shift and never render a chip at all. The first cut of this test did
 * exactly that and passed a different feature.
 */
async function useJobGeoFixture(page: Page, at: { lat: number; lng: number }) {
  await page.route("**/rest/v1/time_shifts**", (route) => {
    const url = new URL(route.request().url());
    const isGeoRead = (url.searchParams.get("project_id") ?? "").startsWith("in.");
    if (!isGeoRead) return json(route, []);
    return json(
      route,
      [{ project_id: BLACK22.projectId, clock_in_lat: at.lat, clock_in_lng: at.lng }],
      1,
    );
  });
}

const captureFab = (page: Page) => page.getByRole("button", { name: "Quick capture" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Quick capture" });

test("an installer finds Capture on every screen, and sees an installer's tiles", async ({
  page,
}) => {
  // Dark, because that is what a phone on a job site in August is set to and
  // it is the harder half of the palette to get right.
  await page.emulateMedia({ colorScheme: "dark" });
  await useSupabaseFixtures(page, { role: "installer" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);

  // Today, a job page, and the warehouse — three unrelated screens, one button.
  for (const path of ["/", `/projects/${BLACK22.projectId}`, "/warehouse"]) {
    await page.goto(path);
    await expect(captureFab(page), `Capture should be on ${path}`).toBeVisible();
  }

  await captureFab(page).click();
  await expect(sheet(page)).toBeVisible();

  // Daily reporting is available to installers alongside the other captures.
  for (const tile of ["Take a photo", "Add a receipt", "Open gallery"]) {
    await expect(sheet(page).getByText(tile, { exact: true })).toBeVisible();
  }
  // The Scan tile is retired with QR codes (owner's feature review, 2026-12-02).
  await expect(sheet(page).getByText("Scan a unit", { exact: true })).toHaveCount(0);
  await expect(sheet(page).getByText("Daily log", { exact: true })).toBeVisible();

  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/installer-390-dark.png` });
});

test("a foreman retains the Daily log tile", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await useSupabaseFixtures(page, { role: "foreman" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);

  await page.goto("/");
  await captureFab(page).click();
  await expect(sheet(page).getByText("Daily log", { exact: true })).toBeVisible();

  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/foreman-390-light.png` });
});

test("a receipt captured from a job page files against that job", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await useProjectFixture(page);
  await useCaptureStorage(page);
  await stubGeolocationDenied(page);

  const filed: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/rpc/file_receipt", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    filed.push(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: body.p_id, ...body }),
    });
  });
  await page.route("**/rest/v1/receipts**", (route) =>
    json(route, { amount_cents: null, vendor: null, purchased_on: null, category: null, note: null }),
  );

  // Opened from the job's own page, and this installer has no open shift — so
  // the job comes from the SCREEN. That is the whole point of the ordering:
  // the page a person is standing on outranks the timesheet, and nobody has to
  // answer a question the app can already see the answer to.
  await page.goto(`/projects/${BLACK22.projectId}`);
  await captureFab(page).click();
  await expect(sheet(page).getByText("Capturing for")).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: /BLACK22/ })).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: /Find a job/ })).toHaveCount(0);
  await sheet(page).getByText("Add a receipt", { exact: true }).click();

  await expect(page.getByRole("dialog", { name: "Add a receipt" })).toBeVisible();
  // The receipt picker's accept widened to take a PDF too (2026-09-05); the
  // library input is still the one WITHOUT `capture` on it.
  await page
    .locator('.jobphoto-actions input[type="file"]:not([capture])')
    .setInputFiles(pngFile("receipt.png"));

  await expect.poll(() => filed.length).toBe(1);
  expect(filed[0]).toMatchObject({ p_project_id: BLACK22.projectId });
  expect(filed[0].p_photo_path).toMatch(/^install-media\/receipts\/.+\.jpg$/);

  // The job the sheet chose is a DEFAULT, not a lock: the follow-up still
  // offers to move it, which is the whole difference from the /photos page.
  await expect(page.getByText("Which job?")).toBeVisible();
});

test("a photo captured with a job picked lands in the queue carrying that job", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await useProjectFixture(page);
  await useCaptureStorage(page);
  await stubGeolocationDenied(page);

  // The upload handler writes `attachments` after the storage put; capture the
  // row so "assigned to a job" is asserted on the write, not on the UI.
  const rows: Record<string, unknown>[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/attachments**", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      for (const r of Array.isArray(body) ? body : [body]) {
        rows.push(r as Record<string, unknown>);
      }
      await gate;
      return route.fulfill({ status: 201, contentType: "application/json", body: "[]" });
    }
    return json(route, []);
  });

  await page.goto("/");
  await captureFab(page).click();
  await sheet(page).getByRole("button", { name: /Find a job/ }).click();
  await sheet(page).getByRole("button", { name: /BLACK22/ }).click();
  await sheet(page).getByText("Take a photo", { exact: true }).click();

  await expect(page.getByRole("dialog", { name: "Add job photos" })).toBeVisible();
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles(pngFile("shot.png"));

  await expect.poll(() => rows.length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(rows[0]).toMatchObject({ project_id: BLACK22.projectId, kind: "photo" });
  const photoDialog = page.getByRole("dialog", { name: "Add job photos" });
  await expect(photoDialog.getByText("1 photo waiting to upload", { exact: true })).toBeVisible();
  await photoDialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sheet(page).getByText("1 photo waiting to upload", { exact: true })).toBeVisible();
  release();
  await expect(sheet(page).getByText("1 photo uploaded to job", { exact: true })).toBeVisible();
  await expect(sheet(page).getByText(/syncing in the background|waiting to upload/)).toHaveCount(0);


  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/photo-with-job-390.png` });
});

test("an installer files a daily log from Capture without leaving the screen", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);

  const calls: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/rpc/file_daily_log", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    calls.push(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "new-log-id", ...body }),
    });
  });

  // Deliberately started from a screen that is not the job page and not the
  // Logs tab: before this, the daily log had exactly two doors and neither was
  // reachable from here.
  await page.goto("/warehouse");
  await captureFab(page).click();
  await sheet(page).getByText("Daily log", { exact: true }).click();

  // No job chosen yet, so the sheet asks — and there is no way past the
  // question: file_daily_log cannot file a log without a project, and an
  // attachments row cannot hang off nothing, so the sheet offers no "No job"
  // escape to either of the tiles that ask.
  await expect(page.getByText("Which job is this log for?")).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: /No job/ })).toHaveCount(0);
  await sheet(page).getByRole("button", { name: /BLACK22/ }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Notes").fill("Set four units on the south wall.");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toMatchObject({
    p_project_id: BLACK22.projectId,
    p_notes: "Set four units on the south wall.",
  });
});

test("the desktop rail opens the same sheet where there is no bottom bar", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "foreman" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);
  await page.setViewportSize({ width: 1200, height: 900 });

  await page.goto("/");
  // The bottom bar is display:none from 860px up, so the phone FAB is gone and
  // the rail's button is the only Capture on the screen.
  await expect(page.locator(".capture-fab")).toBeHidden();
  await page.locator(".rail-capture").click();
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByText("Take a photo", { exact: true })).toBeVisible();

  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/desktop-1200.png` });
});

test("standing on a job, the sheet offers it with the reason on the chip", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await useProjectFixture(page);
  // Where this job's clock-ins have happened — the only coordinates a job ever
  // has (projects carry a text address and nothing else), and the same signal
  // the far-from-job clock prompt reads.
  const JOB = { lat: 30.2672, lng: -97.7431 };
  await useJobGeoFixture(page, JOB);
  // 0.0005° of latitude is about 55 metres — inside the 250m radius.
  await stubGeolocationAt(page, JOB.lat + 0.0005, JOB.lng);

  await page.goto("/");
  await captureFab(page).click();

  const chip = sheet(page).getByRole("button", { name: /BLACK22/ });
  await expect(chip).toBeVisible();
  // The reason travels ON the chip. A suggestion with no reason is one more
  // thing the person has to audit before trusting it.
  await expect(chip).toContainText("You're near this one");
});

test("a fix too fuzzy to trust offers nothing rather than guessing", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await useProjectFixture(page);
  const JOB = { lat: 30.2672, lng: -97.7431 };
  await useJobGeoFixture(page, JOB);
  // Standing on the job, but the phone is only sure to within 3km — indoors,
  // which is where windows get installed. Trusting it would file the photo on
  // whichever job happened to be nearest, with total confidence.
  await page.addInitScript(
    ({ lat, lng }) => {
      if (!navigator.geolocation) return;
      const position = {
        coords: {
          latitude: lat,
          longitude: lng,
          accuracy: 3000,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: Date.now(),
      } as GeolocationPosition;
      navigator.geolocation.getCurrentPosition = (ok) => ok(position);
      navigator.geolocation.watchPosition = (ok) => {
        setTimeout(() => ok(position), 20);
        return 7;
      };
      navigator.geolocation.clearWatch = () => {};
    },
    { lat: JOB.lat, lng: JOB.lng },
  );

  await page.goto("/");
  await captureFab(page).click();
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByText("You're near this one")).toHaveCount(0);
});

test("a daily log written with no signal is kept on the phone, not lost", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "foreman" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);

  // The dead zone: file_daily_log never reaches anybody. Before this, the RPC
  // was a bare call with no fallback, so the words were simply gone.
  let attempts = 0;
  await page.route("**/rest/v1/rpc/file_daily_log", async (route) => {
    attempts += 1;
    await route.abort("internetdisconnected");
  });

  await page.goto("/warehouse");
  await captureFab(page).click();
  await sheet(page).getByText("Daily log", { exact: true }).click();
  await sheet(page).getByRole("button", { name: /BLACK22/ }).click();

  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Notes").fill("Framed the west elevation.");
  await dialog.getByRole("button", { name: "Save" }).click();

  // It tried the server first — the whole point of the doctrine: a REAL
  // refusal ("notes are required", "you're not a foreman") must still surface
  // rather than queue and fail forever where nobody looks.
  await expect.poll(() => attempts).toBeGreaterThan(0);

  // And the person is told where their words are, in the same calm voice the
  // photo sheet uses. Not an error: to them the log IS written.
  await expect(page.getByText("Saved on your phone — it'll send itself.")).toBeVisible();
});

test("clocking off a job nobody logged today offers the log, once", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "foreman" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);

  const SHIFT = {
    id: "shift-1",
    profile_id: TEST_USER.id,
    project_id: BLACK22.projectId,
    cost_code_id: null,
    clock_in_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    clock_out_at: null,
    break_started_at: null,
    break_seconds: 0,
    status: "open",
    injured: false,
    time_confirmed: true,
    note: null,
    clock_in_lat: null,
    clock_in_lng: null,
  };

  // One open shift on BLACK22 — and the same rows answer jobsNeedingLogToday's
  // "which jobs were worked today", which is exactly the point: this job was
  // worked and has no log.
  await page.route("**/rest/v1/time_shifts**", (route) => {
    const isSingle = (route.request().headers()["accept"] ?? "").includes("pgrst.object");
    return route.fulfill({
      status: 200,
      contentType: isSingle ? "application/vnd.pgrst.object+json" : "application/json",
      headers: { "content-range": "0-0/1", "access-control-expose-headers": "content-range" },
      body: JSON.stringify(isSingle ? SHIFT : [SHIFT]),
    });
  });
  // Nobody has filed a log for anything today.
  await page.route("**/rest/v1/daily_logs**", (route) => json(route, []));

  let clockedOut = 0;
  await page.route("**/rest/v1/rpc/clock_out", async (route) => {
    clockedOut += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...SHIFT, status: "closed", clock_out_at: new Date().toISOString() }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "On the clock" }).click();
  // Two things say "Clock out" — the home card and the sheet's own button.
  // The sheet's is the one that punches.
  await page.getByLabel("Time clock").getByRole("button", { name: "Clock out" }).click();
  await expect.poll(() => clockedOut).toBe(1);

  // The day just ended on a job with no log, and a foreman is still holding
  // the phone. One offer, with the job named, and a way to say no.
  await expect(page.getByText("Log today for BLACK22?")).toBeVisible();
  await page.getByRole("button", { name: "Write it" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Notes")).toBeVisible();
});

test("an installer clocking out is offered the daily report", async ({ page }) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);

  const SHIFT = {
    id: "shift-2",
    profile_id: TEST_USER.id,
    project_id: BLACK22.projectId,
    cost_code_id: null,
    clock_in_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    clock_out_at: null,
    break_started_at: null,
    break_seconds: 0,
    status: "open",
    injured: false,
    time_confirmed: true,
    note: null,
    clock_in_lat: null,
    clock_in_lng: null,
  };
  await page.route("**/rest/v1/time_shifts**", (route) => {
    const isSingle = (route.request().headers()["accept"] ?? "").includes("pgrst.object");
    return route.fulfill({
      status: 200,
      contentType: isSingle ? "application/vnd.pgrst.object+json" : "application/json",
      headers: { "content-range": "0-0/1", "access-control-expose-headers": "content-range" },
      body: JSON.stringify(isSingle ? SHIFT : [SHIFT]),
    });
  });
  await page.route("**/rest/v1/daily_logs**", (route) => json(route, []));
  await page.route("**/rest/v1/rpc/clock_out", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...SHIFT, status: "closed" }),
    }),
  );

  await page.goto("/");
  await page.getByRole("button", { name: "On the clock" }).click();
  await page.getByLabel("Time clock").getByRole("button", { name: "Clock out" }).click();

  await expect(page.getByText("Log today for BLACK22?")).toBeVisible();
  await page.getByRole("button", { name: "Write it" }).click();
  await expect(page.getByRole("dialog").getByLabel("Notes", { exact: true })).toBeVisible();
});

test("the whole thing speaks Spanish, sheet and daily log alike", async ({ page }) => {
  // On the PROFILE, not just the device cache: LanguageProvider resolves the
  // profile's language first and the cache only carries the first paint, so a
  // localStorage seed alone is overruled the moment the profile query returns.
  await useSupabaseFixtures(page, { role: "installer", language: "es" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);
  await page.route("**/rest/v1/rpc/file_daily_log", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "null" }),
  );

  await page.goto("/");
  await page.getByRole("button", { name: "Captura rápida" }).click();

  const sheetEs = page.getByRole("dialog", { name: "Captura rápida" });
  await expect(sheetEs.getByText("Tomar una foto", { exact: true })).toBeVisible();
  await expect(sheetEs.getByText("Agregar un recibo", { exact: true })).toBeVisible();
  await expect(sheetEs.getByText("Registro del día", { exact: true })).toBeVisible();

  // And through into the dialog, which was hardcoded English until now — the
  // one screen where somebody writes several sentences in their own words.
  await sheetEs.getByText("Registro del día", { exact: true }).click();
  await sheetEs.getByRole("button", { name: /BLACK22/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Cómo fue el día")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Atorado" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Guardar", exact: true })).toBeVisible();
  await expect(
    dialog.getByText("Opcional — déjalo en blanco y anotaremos lo que marcaste arriba."),
  ).toBeVisible();
  // The owner accepted optional notes in the progress/photo log. The Spanish
  // hint must explain that behavior, and an empty note must not block saving.
  await expect(dialog.getByRole("button", { name: "Guardar", exact: true })).toBeEnabled();
});

test("only a real capture becomes the 'Last time' job — not a look at the gallery", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await useProjectFixture(page);
  await stubGeolocationDenied(page);

  const lastJob = () =>
    page.evaluate(() => window.localStorage.getItem("infinity.capture.lastJob"));

  await page.goto("/");
  await captureFab(page).click();
  await sheet(page).getByRole("button", { name: /Find a job/ }).click();
  await sheet(page).getByRole("button", { name: /BLACK22/ }).click();

  // Browsing is not capturing. A "Last time" chip whose reason came from a
  // look-around would be a lie in a chip whose whole value is that its reason
  // is true.
  await sheet(page).getByText("Open gallery", { exact: true }).click();
  await expect(page).toHaveURL(/\/photos\?project=/);
  expect(await lastJob()).toBeNull();

  // Opening the camera does count.
  await page.goto("/");
  await captureFab(page).click();
  await sheet(page).getByRole("button", { name: /Find a job/ }).click();
  await sheet(page).getByRole("button", { name: /BLACK22/ }).click();
  await sheet(page).getByText("Take a photo", { exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add job photos" })).toBeVisible();
  expect(await lastJob()).toBe(BLACK22.projectId);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }]) {
  test(`capture job search and actions stay readable at ${viewport.width}px`, async ({ page }) => {
    test.setTimeout(45_000);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: "dark" });
    await useSupabaseFixtures(page, { role: "owner" });
    await hideWrongProjectBanner(page);
    await stubGeolocationDenied(page);
    await page.route("**/rest/v1/projects**", r => json(r, [PROJECT, ...Array.from({ length: 24 }, (_, i) => ({
      ...PROJECT, id: `job-${i}`, job_code: `JOB-${i + 1}`, name: `Building ${i + 1} — window and door installation on the north elevation`,
    }))], 25));
    await page.goto("/crew");
    if (viewport.width >= 860) await page.locator(".rail-capture").click();
    else await captureFab(page).click();
    await sheet(page).getByRole("button", { name: /Find a job/ }).click();
    const box = await sheet(page).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    if (viewport.width >= 860) {
      expect(box!.width).toBeGreaterThanOrEqual(900);
      const jobs = await sheet(page).locator(".capture-project").boundingBox();
      const actions = await sheet(page).locator(".capture-actions").boundingBox();
      expect(actions!.x).toBeGreaterThan(jobs!.x + jobs!.width);
      await expect(sheet(page).getByText("Open gallery", { exact: true })).toBeInViewport();
    }
    expect(await sheet(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const jobName = sheet(page).locator(".capture-project-name").first();
    expect((await jobName.boundingBox())!.height).toBeGreaterThan(15);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/roomy-${viewport.width}.png` });
    await sheet(page).getByRole("textbox").fill("BLACK22");
    await sheet(page).getByRole("button", { name: /BLACK22/ }).click();
    await sheet(page).getByText("Daily log", { exact: true }).click();
    await expect(page.getByRole("dialog").getByLabel("Notes", { exact: true })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close — keep draft", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/crew$/);
  });
}
