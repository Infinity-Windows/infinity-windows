// A net for the opening sheet (app/src/pages/install/OpeningSheet.tsx): the
// screen an installer lives in all day — start, finish, chain, redo, the
// rough-opening checklist, condition-on-arrival. Same house style as
// sessions.spec.ts: drive the real UI, mock Supabase at the network layer,
// and assert the CAPTURED RPC PAYLOAD the tap actually sends, not just that
// something happened.
//
// Block-with-preset-reason already has a test in sessions.spec.ts (the chain
// hand-off it exercises is reused here too) — it is not duplicated.
//
// Fixtures: real BLACK22 openings from support/supabaseFixtures, overridden
// per test the way sessions.spec.ts's Block test does. Each opening's
// `id=eq.` lookup is served from a small mutable map (routeOpenings below) so
// a mutation's RPC handler can patch the row the way the real server would —
// which lets "the visible state change" half of each assertion (the banner,
// the warning text, the message tone) be real rather than assumed.
import { expect, test, type Page } from "@playwright/test";
import {
  jobFixtures,
  openingsFor,
  useSupabaseFixtures,
  TEST_USER,
} from "./support/supabaseFixtures";
import {
  pngFile,
  str,
  stubGeolocationDenied,
} from "./support/specHelpers";

const BLACK22 = jobFixtures().find((j) => j.jobCode === "BLACK22")!;

/** Real fixture rows carry every OPENING_SELECT field (window_types, windows,
 * condition, confirmed…) even though the map's own OpeningRow type only
 * names a few of them — so they're read here as plain untyped records and
 * cast at the point of use, the same "cast fixture literals explicitly"
 * idiom the spec calls out. */
type Json = Record<string, unknown>;
const REAL_OPENINGS = openingsFor(BLACK22.projectId) as unknown as Json[];

/** One real opening, overridden the way sessions.spec.ts's Block test builds
 * its fixture: `{...realRow, ...overrides}`. */
function opening(index: number, overrides: Json = {}): Json {
  return { ...REAL_OPENINGS[index], ...overrides };
}

/**
 * Serve `getOpening` for every id in `initial`, from a map a test can mutate
 * afterward (`set`) — so a mutation's RPC handler can patch the row the way
 * the real server would, and the next refetch (after `refresh()` invalidates
 * the query) shows the real consequence instead of stale fixture data.
 * Registered AFTER useSupabaseFixtures so it wins (Playwright gives priority
 * to the most-recently-added route) — same pattern as sessions.spec.ts.
 */
async function routeOpenings(page: Page, initial: Json[]) {
  const byId = new Map<string, Json>(initial.map((o) => [str(o.id), o]));
  await page.route(
    (url) =>
      url.pathname.includes("/rest/v1/project_openings") &&
      (url.searchParams.get("id") ?? "").startsWith("eq."),
    (route) => {
      const id = (
        new URL(route.request().url()).searchParams.get("id") ?? ""
      ).slice(3);
      const row = byId.get(id);
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "content-range": row ? "0-0/1" : "*/0" },
        body: JSON.stringify(row ? [row] : []),
      });
    },
  );
  return {
    set: (id: string, patch: Json) => byId.set(id, { ...byId.get(id), ...patch }),
  };
}

/** This installer's cross-job queue (`listMyOpeningsAllJobs`) — only the
 * chain test needs it to hold anything; every other test's `next` window is
 * legitimately null, and the default fixture already answers `[]` here. */
async function routeMyOpenings(page: Page, rows: Json[]) {
  await page.route(
    (url) =>
      url.pathname.includes("/rest/v1/project_openings") &&
      (url.searchParams.get("assigned_to") ?? "").startsWith("eq."),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "content-range": `0-${Math.max(0, rows.length - 1)}/${rows.length}`,
        },
        body: JSON.stringify(rows),
      }),
  );
}

/** Clocked in + toolbox signed. Only the Start test needs this — every other
 * test begins from a session already running (server-stamped
 * `work_started_at`, the same fixture trick sessions.spec.ts's Block test
 * uses), and once a start stamp exists the timer runs regardless of
 * eligibility (installTimer.ts) — starting fresh is the one gate that cares. */
async function routeEligible(page: Page) {
  const now = new Date().toISOString();
  await page.route(
    (url) => url.pathname.includes("/rest/v1/time_shifts"),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "content-range": "0-0/1" },
        body: JSON.stringify([
          {
            id: "e2e-shift",
            profile_id: TEST_USER.id,
            project_id: null,
            cost_code_id: null,
            clock_in_at: now,
            clock_out_at: null,
            break_seconds: 0,
            break_started_at: null,
            break_type: null,
            injured: false,
            time_confirmed: null,
            status: "open",
            created_at: now,
            note: null,
          },
        ]),
      }),
  );
  await page.route(
    (url) => url.pathname.includes("/rest/v1/toolbox_completions"),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "content-range": "0-0/1" },
        body: JSON.stringify([
          { id: "e2e-toolbox", profile_id: TEST_USER.id, signed_at: now },
        ]),
      }),
  );
}

/** What the warm-fix stub records, read back with page.evaluate. */
interface GeoProbeWindow {
  __geoOneShots: number;
}

/**
 * A phone that HAS a fix, but only through the position watch: the one-shot
 * `getCurrentPosition` never answers, which is high-accuracy GPS indoors — the
 * thing every shutter used to sit through for up to eight seconds. It also
 * counts one-shot calls, so "the shutter stopped asking for its own fix" is
 * asserted directly rather than inferred from the clock.
 */
async function stubGeolocationWarmWatch(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as GeoProbeWindow).__geoOneShots = 0;
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition = () => {
      (window as unknown as GeoProbeWindow).__geoOneShots += 1;
    };
    navigator.geolocation.watchPosition = (ok) => {
      setTimeout(
        () =>
          ok({
            coords: {
              latitude: 30.2672,
              longitude: -97.7431,
              accuracy: 9,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
            },
            timestamp: Date.now(),
          } as GeolocationPosition),
        50,
      );
      return 7;
    };
    navigator.geolocation.clearWatch = () => {};
  });
}

test("Start: a ready opening fires start_unit_session with its own id", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationDenied(page);
  const o = opening(0, {
    status: "assigned",
    needs_flashing: false,
    work_started_at: null,
    confirmed: true,
  });
  await routeOpenings(page, [o]);
  await routeEligible(page);

  const starts: { opening: string; role: string }[] = [];
  await page.route("**/rest/v1/rpc/start_unit_session", async (route) => {
    const body = route.request().postDataJSON() as {
      p_opening_id: string;
      p_role: string;
    };
    starts.push({ opening: body.p_opening_id, role: body.p_role });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "sess-e2e-1", opening_id: body.p_opening_id }),
    });
  });

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("before.png"));
  // The label only reads "Start install →" once every gate (before photo,
  // clock eligibility) has cleared — waiting for it is waiting for the gate.
  await page.getByRole("button", { name: "Start install →" }).click();

  await expect.poll(() => starts.length).toBe(1);
  expect(starts[0]).toEqual({ opening: str(o.id), role: "install" });
  // Visible: the sheet drops the Start gate and moves into the install stage.
  await expect(page.getByText("Installing")).toBeVisible();
});

test("Camera: the shutter reads the warm fix instead of waiting for its own", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationWarmWatch(page);
  const o = opening(0, {
    status: "assigned",
    needs_flashing: false,
    work_started_at: null,
    confirmed: true,
  });
  await routeOpenings(page, [o]);
  await routeEligible(page);

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);
  // The watch was started when the card came on screen, so by the time a photo
  // is picked the fix is already in hand.
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("before.png"));

  // The label only flips to "Start install →" once the before photo is stamped
  // and in hand. Five seconds is the whole point of this test: the old shutter
  // asked for a high-accuracy fix of its own and sat on it for eight.
  await expect(
    page.getByRole("button", { name: "Start install →" }),
  ).toBeVisible({ timeout: 5_000 });
  expect(
    await page.evaluate(
      () => (window as unknown as GeoProbeWindow).__geoOneShots,
    ),
  ).toBe(0);
});

test("Finish: submitting a capture fires finish_unit with the grade, and no chain target", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationDenied(page);
  const o = opening(1, {
    status: "assigned",
    needs_flashing: false,
    work_started_at: "2026-08-20T09:00:00Z",
    confirmed: true,
  });
  await routeOpenings(page, [o]);

  const finishes: Json[] = [];
  await page.route("**/rest/v1/rpc/finish_unit", async (route) => {
    finishes.push(route.request().postDataJSON() as Json);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "evt-e2e-1" }),
    });
  });

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);
  await page.getByRole("button", { name: "3. Capture" }).click();
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("after.png"));
  await page.getByRole("button", { name: "4", exact: true }).click();
  let authUserReads = 0;
  await page.route("**/auth/v1/user", (route) => {
    authUserReads++;
    return route.fulfill({ status: 503, contentType: "application/json", body: '{}' });
  });
  await page.getByRole("button", { name: "Submit install" }).click();

  await expect.poll(() => finishes.length).toBe(1);
  expect(authUserReads).toBe(0);
  expect(finishes[0]).toMatchObject({
    p_opening_id: str(o.id),
    p_next_opening_id: null,
    p_quality_grade: 4,
  });
  // Visible: the installer's post-install modal, with no chain to offer.
  await expect(page.getByText("Nice — window done.")).toBeVisible();
  await expect(
    page.getByText("That's your last assigned window — nice work."),
  ).toBeVisible();
});

test("Chain: finishing with a queued next unit hands the clock to it", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationDenied(page);
  const current = opening(2, {
    status: "assigned",
    needs_flashing: false,
    work_started_at: "2026-08-20T09:00:00Z",
    confirmed: true,
  });
  const next = opening(3, {
    status: "assigned",
    needs_flashing: false,
    work_started_at: null,
    confirmed: true,
    assigned_to: TEST_USER.id,
  });
  const openings = await routeOpenings(page, [current, next]);
  await routeMyOpenings(page, [next]);

  const finishes: Json[] = [];
  await page.route("**/rest/v1/rpc/finish_unit", async (route) => {
    const body = route.request().postDataJSON() as Json;
    finishes.push(body);
    // finish_unit's own job (spec .scratch/sessions): the chain starts the
    // NEXT unit's session server-side, in the same transaction as the finish.
    const nextId = body.p_next_opening_id;
    if (typeof nextId === "string") {
      openings.set(nextId, { work_started_at: new Date().toISOString() });
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "evt-e2e-2" }),
    });
  });

  await page.goto(`/projects/${str(current.project_id)}/opening/${str(current.id)}`);
  await page.getByRole("button", { name: "3. Capture" }).click();
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("after.png"));
  await page.getByRole("button", { name: "5", exact: true }).click();
  await page.getByRole("button", { name: "Submit install" }).click();

  await expect.poll(() => finishes.length).toBe(1);
  expect(finishes[0].p_opening_id).toBe(str(current.id));
  expect(finishes[0].p_next_opening_id).toBe(str(next.id));

  // Visible: the modal names the chained unit, and taking it lands on its
  // sheet with the clock already running (the chain banner, not a Start tap).
  await expect(page.getByText(str(next.opening_code)).first()).toBeVisible();
  await page.getByRole("button", { name: /Next one/ }).click();
  await expect(page).toHaveURL(new RegExp(`/opening/${str(next.id)}$`));
  // Scoped past the nav bar's own role="status" sync pill, which also
  // matches a bare getByRole("status") on every page in this app.
  const banner = page.locator('.detail-card[role="status"]');
  await expect(banner).toContainText("Clock's on");
  await expect(banner).toContainText(str(next.opening_code));
});

/**
 * A camera that exists. Headless Chromium has no capture device, so
 * getUserMedia rejects and every live-camera view falls back to "use a file
 * instead" — which is fine for the tests that only pick files, but hides the
 * one thing the chain test below has to see: WHICH slot the camera opened
 * itself to. A canvas stream is a real MediaStream and the <video> plays it.
 *
 * The canvas is PAINTED, over and over: a canvas stream only delivers a frame
 * when something is drawn, and since #615 the camera offers its shutter only
 * once a real frame has arrived (useCameraStream in PhotoCaptureSheet.tsx) —
 * before that the button reads "Starting camera…". A canvas nobody draws on
 * never gets there, which kept the chain test red every night from Sep 19.
 * Same idea as photos-upload.spec.ts's warm-up camera.
 */
async function stubCamera(page: Page) {
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#4a7";
    setInterval(() => ctx.fillRect(0, 0, 64, 64), 50);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () =>
          (
            canvas as HTMLCanvasElement & {
              captureStream: (fps?: number) => MediaStream;
            }
          ).captureStream(10),
      },
    });
  });
}

test("Chain: the next unit asks for its before photo, and the after stage stops promising one that was never taken", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationDenied(page);
  await stubCamera(page);
  const current = opening(2, {
    status: "assigned",
    needs_flashing: false,
    work_started_at: "2026-08-20T09:00:00Z",
    confirmed: true,
  });
  const next = opening(3, {
    status: "assigned",
    needs_flashing: false,
    work_started_at: null,
    confirmed: true,
    assigned_to: TEST_USER.id,
  });
  const openings = await routeOpenings(page, [current, next]);
  await routeMyOpenings(page, [next]);

  const finishes: Json[] = [];
  await page.route("**/rest/v1/rpc/finish_unit", async (route) => {
    const body = route.request().postDataJSON() as Json;
    finishes.push(body);
    const nextId = body.p_next_opening_id;
    if (typeof nextId === "string") {
      // The chain: the next unit's clock is running before its sheet ever
      // renders. This is exactly what used to make the before-photo card
      // unreachable, so the fixture has to reproduce it.
      openings.set(nextId, { work_started_at: new Date().toISOString() });
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "evt-e2e-before" }),
    });
  });

  await page.goto(`/projects/${str(current.project_id)}/opening/${str(current.id)}`);
  await page.getByRole("button", { name: "3. Capture" }).click();
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("after.png"));
  await page.getByRole("button", { name: "5", exact: true }).click();
  await page.getByRole("button", { name: "Submit install" }).click();
  await expect.poll(() => finishes.length).toBe(1);

  await page.getByRole("button", { name: /Next one/ }).click();
  await expect(page).toHaveURL(new RegExp(`/opening/${str(next.id)}$`));

  // The card the chain used to delete, on a unit whose clock is already
  // running — and the camera already open on the before slot, so the whole
  // ask is one shutter press with no navigation and no decision.
  await expect(page.getByRole("heading", { name: "Before photo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Capture before" })).toBeVisible();

  // Dismissing it changes nothing else: the sheet carries on exactly as it did.
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Capture before" })).toBeHidden();

  // And it stays dismissed. The card lives inside step 1, so stepping away and
  // back remounts it; a one-shot guard held inside the card would come back
  // fresh and the camera would take over the screen again, every time, for the
  // rest of the visit.
  await page.getByRole("button", { name: "2. Install" }).click();
  await page.getByRole("button", { name: "1. Check" }).click();
  await expect(page.getByRole("heading", { name: "Before photo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Capture before" })).toBeHidden();

  await page.getByRole("button", { name: "3. Capture" }).click();
  // Nothing was taken, so the caption must not point at a before that does not
  // exist.
  await expect(
    page.getByText("Take the after photo of the finished window."),
  ).toBeVisible();
  await expect(
    page.getByText("The after lines up over the before you took."),
  ).toBeHidden();

  // Back on step 1, a first shot that is black, blurry or taken in a pocket —
  // likelier now the camera opens itself — can be replaced: the card stays put,
  // filled, with its Retake bar. It is the only one on the sheet.
  await page.getByRole("button", { name: "1. Check" }).click();
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("before.png"));
  await expect(page.getByRole("button", { name: "Retake" })).toBeVisible();
  await expect(
    page.getByText("Before photo taken — it files with the install."),
  ).toBeVisible();

  // And with a before in hand the caption tells the other truth.
  await page.getByRole("button", { name: "3. Capture" }).click();
  await expect(
    page.getByText("The after lines up over the before you took."),
  ).toBeVisible();

  // The after stage still files: Submit's requirements for a chained unit are
  // deliberately unchanged — a missing before never blocked it either.
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("after.png"));
  await page.getByRole("button", { name: "4", exact: true }).click();
  await page.getByRole("button", { name: "Submit install" }).click();
  await expect.poll(() => finishes.length).toBe(2);
  expect(finishes[1].p_opening_id).toBe(str(next.id));
});

test("Redo: filing a redo fires press_redo, and the confirmation never wears the error class", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  const o = opening(4, { status: "installed", confirmed: true });
  await routeOpenings(page, [o]);

  const redos: { opening: string; reason: string }[] = [];
  await page.route("**/rest/v1/rpc/press_redo", async (route) => {
    const body = route.request().postDataJSON() as {
      p_opening_id: string;
      p_reason: string;
    };
    redos.push({ opening: body.p_opening_id, reason: body.p_reason });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "redo-e2e-1",
        opening_id: body.p_opening_id,
        pressed_by: TEST_USER.id,
        reason: body.p_reason,
        pressed_at: new Date().toISOString(),
        resolved_at: null,
      }),
    });
  });

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);
  // Redo lives under the sheet's "More" fold now (S7) — open it first.
  await page.locator(".sheet-more > summary").click();
  await page.getByRole("button", { name: /Redo this window/ }).click();
  await page
    .getByPlaceholder(/failed inspection/)
    .fill("Glass fogged between panes");
  await page
    .getByRole("button", { name: "Redo — put it back in play" })
    .click();

  await expect.poll(() => redos.length).toBe(1);
  expect(redos[0]).toEqual({
    opening: str(o.id),
    reason: "Glass fogged between panes",
  });

  // Regression net for the first-word-regex bug at OpeningSheet.tsx:1271: a
  // "Redo filed" confirmation must never render in the error class, whatever
  // mechanism later decides message tone (pick 3 replaces this one — the
  // assertion is written to survive that, by naming what must NOT be true
  // rather than the class that currently makes it true).
  const confirmation = page.locator("p", { hasText: "Redo filed" });
  await expect(confirmation).toBeVisible();
  await expect(confirmation).not.toHaveClass(/error/);
});

test("Rough opening: numbers within range save with no framing issue", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  const o = opening(5, {
    status: "assigned",
    confirmed: true,
    window_type_id: "wt-e2e-good",
    window_types: {
      id: "wt-e2e-good",
      type_code: "E2E",
      name: "Test unit",
      width_in: 36,
      height_in: 48,
    },
  });
  await routeOpenings(page, [o]);

  const saves: Json[] = [];
  await page.route(
    "**/rest/v1/rpc/set_opening_rough_opening",
    async (route) => {
      saves.push(route.request().postDataJSON() as Json);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...o, ro_width_in: 36.25, ro_height_in: 48.25 }),
      });
    },
  );
  const issues: Json[] = [];
  await page.route("**/rest/v1/rpc/create_issue", async (route) => {
    issues.push(route.request().postDataJSON() as Json);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "null",
    });
  });

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);

  await page
    .getByRole("group", { name: "Square?" })
    .getByRole("button", { name: "Good ✓" })
    .click();
  const diagInputs = page
    .locator(".ro-check")
    .filter({ hasText: "Square?" })
    .locator('input[type="number"]');
  await diagInputs.nth(0).fill("50");
  await diagInputs.nth(1).fill("50.1");

  await page
    .getByRole("group", { name: "Width?" })
    .getByRole("button", { name: "Good ✓" })
    .click();
  await page
    .locator(".ro-check")
    .filter({ hasText: "Width?" })
    .locator('input[type="number"]')
    .nth(0)
    .fill("23.75");

  await page
    .getByRole("group", { name: "Height?" })
    .getByRole("button", { name: "Good ✓" })
    .click();
  const heightInputs = page
    .locator(".ro-check")
    .filter({ hasText: "Height?" })
    .locator('input[type="number"]');
  // The unit's own spec (23½" × 95½") decides the fit, not its catalog type.
  await heightInputs.nth(0).fill("95.75");
  await heightInputs.nth(1).fill("95.8");

  await page
    .getByRole("button", { name: "Save rough opening", exact: true })
    .click();

  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({
    p_opening_id: str(o.id),
    p_width_in: 23.75,
    p_height_in: 95.75,
  });
  expect((saves[0].p_check as Json).judgments).toEqual({
    square: "good",
    width: "good",
    height: "good",
  });
  expect((saves[0].p_check as Json).diagonals).toEqual(["50", "50.1"]);

  await expect(page.getByText("Rough opening saved.", { exact: true })).toBeVisible();
  expect(issues).toHaveLength(0);
});

test("Rough opening: a too-tight measurement saves AND files a framing issue", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  const o = opening(6, {
    status: "assigned",
    confirmed: true,
    window_type_id: "wt-e2e-bad",
    window_types: {
      id: "wt-e2e-bad",
      type_code: "E2E2",
      name: "Test unit",
      width_in: 36,
      height_in: 48,
    },
  });
  await routeOpenings(page, [o]);

  const saves: Json[] = [];
  await page.route(
    "**/rest/v1/rpc/set_opening_rough_opening",
    async (route) => {
      saves.push(route.request().postDataJSON() as Json);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...o, ro_width_in: 36.05, ro_height_in: 48.25 }),
      });
    },
  );
  const issues: Json[] = [];
  await page.route("**/rest/v1/rpc/create_issue", async (route) => {
    issues.push(route.request().postDataJSON() as Json);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "null",
    });
  });

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);

  // The tape measure outranks the thumb (roCheck.ts): tapping Good on a
  // width that is only 0.05" over the unit — under the 1/8" minimum to
  // shim — must still file as a failure.
  await page
    .getByRole("group", { name: "Width?" })
    .getByRole("button", { name: "Good ✓" })
    .click();
  await page
    .locator(".ro-check")
    .filter({ hasText: "Width?" })
    .locator('input[type="number"]')
    .nth(0)
    .fill("36.05");

  await page
    .getByRole("group", { name: "Height?" })
    .getByRole("button", { name: "Good ✓" })
    .click();
  const heightInputs = page
    .locator(".ro-check")
    .filter({ hasText: "Height?" })
    .locator('input[type="number"]');
  await heightInputs.nth(0).fill("48.25");
  await heightInputs.nth(1).fill("48.3");

  await page
    .getByRole("button", { name: "Save — files a framing issue for this window" })
    .click();

  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({
    p_opening_id: str(o.id),
    p_width_in: 36.05,
    p_height_in: 48.25,
  });
  expect((saves[0].p_check as Json).judgments).toEqual({
    square: null,
    width: "good",
    height: "good",
  });

  await expect.poll(() => issues.length).toBe(1);
  expect(issues[0]).toMatchObject({
    p_project: str(o.project_id),
    p_opening: str(o.id),
    p_kind: "framing",
  });
  expect(String(issues[0].p_note)).toContain("Width");

  await expect(
    page.getByText("Rough opening saved — framing issue filed for this unit."),
  ).toBeVisible();
});

// The fast path beside the tape measure (owner, 2026-09-02). Three things are
// worth a net: the tap sends the actor the server stamps, the verdict line
// afterward says who and when, and a Bad mark holds the button shut — because
// a thumbs-up on an opening somebody just judged bad is the one way this
// button could paper over a real framing problem.
test("Rough opening: one tap records a quick check when there is no tape", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  const o = opening(5, {
    status: "assigned",
    confirmed: true,
    ro_width_in: null,
    ro_height_in: null,
    ro_quick_ok: false,
    ro_measured_by: null,
    ro_measured_at: null,
    window_type_id: "wt-e2e-quick",
    window_types: {
      id: "wt-e2e-quick",
      type_code: "E2EQ",
      name: "Test unit",
      width_in: 36,
      height_in: 48,
    },
  });
  const openings = await routeOpenings(page, [o]);

  const quick: Json[] = [];
  await page.route(
    "**/rest/v1/rpc/quick_check_rough_opening",
    async (route) => {
      const body = route.request().postDataJSON() as Json;
      quick.push(body);
      const patch = {
        ro_quick_ok: true,
        ro_measured_by: body.p_actor,
        ro_measured_at: "2026-09-02T15:00:00Z",
      };
      openings.set(str(o.id), patch);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...o, ...patch }),
      });
    },
  );

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);

  const quickButton = page.getByRole("button", {
    name: "Quick check: all good",
    exact: true,
  });
  await expect(quickButton).toBeEnabled();

  // A Bad tap shuts it, and says why in words.
  await page
    .getByRole("group", { name: "Square?" })
    .getByRole("button", { name: "Bad ✕" })
    .click();
  await expect(quickButton).toBeDisabled();
  await expect(
    page.getByText("Clear the Bad marks first, or save the numbers."),
  ).toBeVisible();

  // Untapping Square clears it again (the pill toggles).
  await page
    .getByRole("group", { name: "Square?" })
    .getByRole("button", { name: "Bad ✕" })
    .click();
  await expect(quickButton).toBeEnabled();

  await quickButton.click();

  await expect.poll(() => quick.length).toBe(1);
  expect(quick[0]).toMatchObject({
    p_opening_id: str(o.id),
    p_actor: TEST_USER.email,
  });
  // No measurements are invented on the way through.
  expect(quick[0]).not.toHaveProperty("p_width_in");
  expect(quick[0]).not.toHaveProperty("p_height_in");

  await expect(
    page.getByText("Quick check saved — rough opening marked good."),
  ).toBeVisible();

  // Once the refetch lands, the fit line stops asking for a measurement and
  // names who stood there instead.
  const verdict = page.locator(".fit-verdict");
  await expect(verdict).toContainText("Quick check: all good");
  await expect(verdict).toContainText(TEST_USER.email);
  await expect(verdict).not.toContainText("Measure the rough opening");
});

test("Rough opening: numbers on file leave no quick-check button to press", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  const o = opening(5, {
    status: "assigned",
    confirmed: true,
    ro_width_in: 36.25,
    ro_height_in: 48.25,
    ro_quick_ok: false,
    window_type_id: "wt-e2e-measured",
    window_types: {
      id: "wt-e2e-measured",
      type_code: "E2EM",
      name: "Test unit",
      width_in: 36,
      height_in: 48,
    },
  });
  await routeOpenings(page, [o]);

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);

  await expect(
    page.getByRole("button", { name: "Save rough opening", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Quick check: all good", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".fit-verdict")).toContainText(
    "Rough opening 36.25×48.25",
  );
});

// The phone that has been out of signal all morning. It is still drawing the
// button because the row it holds has no numbers on it; somebody measured that
// window an hour ago. The server refuses the tap (the null guard in
// 20260966000000), and the sheet has to come back with the numbers rather than
// leaving a button that can only fail again.
test("Rough opening: a quick check on an opening measured meanwhile shows the numbers", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  const o = opening(5, {
    status: "assigned",
    confirmed: true,
    ro_width_in: null,
    ro_height_in: null,
    ro_quick_ok: false,
    window_type_id: "wt-e2e-stale",
    window_types: {
      id: "wt-e2e-stale",
      type_code: "E2ES",
      name: "Test unit",
      width_in: 36,
      height_in: 48,
    },
  });
  const openings = await routeOpenings(page, [o]);

  await page.route(
    "**/rest/v1/rpc/quick_check_rough_opening",
    async (route) => {
      // What the tape measure wrote while this phone was offline.
      openings.set(str(o.id), {
        ro_width_in: 36.25,
        ro_height_in: 48.25,
        ro_measured_by: "pat@example.com",
        ro_measured_at: "2026-09-02T13:02:00Z",
      });
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          code: "P0001",
          message:
            "Somebody measured this rough opening already. Reload the sheet to see the numbers.",
        }),
      });
    },
  );

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);

  await page
    .getByRole("button", { name: "Quick check: all good", exact: true })
    .click();

  await expect(
    page.getByText("Somebody measured this rough opening already."),
  ).toBeVisible();
  await expect(page.locator(".fit-verdict")).toContainText(
    "Rough opening 36.25×48.25",
  );
  await expect(
    page.getByRole("button", { name: "Quick check: all good", exact: true }),
  ).toHaveCount(0);
});

test("Condition: marking a unit damaged fires set_opening_condition with the note", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  const o = opening(7, {
    status: "assigned",
    confirmed: true,
    assigned_window_id: "unit-e2e-1",
    windows: {
      id: "unit-e2e-1",
      window_id: "W-0001",
      status: "on_site",
      window_type_id: null,
    },
    condition: "unknown",
  });
  const openings = await routeOpenings(page, [o]);

  const conditions: Json[] = [];
  await page.route("**/rest/v1/rpc/set_opening_condition", async (route) => {
    const body = route.request().postDataJSON() as Json;
    conditions.push(body);
    openings.set(str(o.id), {
      condition: body.p_condition,
      condition_note: body.p_note,
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...o,
        condition: body.p_condition,
        condition_note: body.p_note,
      }),
    });
  });

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);
  await page
    .getByPlaceholder("Damage note (optional)")
    .fill("Scratched frame, top rail");
  await page.getByRole("button", { name: "Damaged", exact: true }).click();

  await expect.poll(() => conditions.length).toBe(1);
  expect(conditions[0]).toMatchObject({
    p_opening_id: str(o.id),
    p_condition: "damaged",
    p_note: "Scratched frame, top rail",
  });

  // Visible: the arrival-condition warning and the honest way out both show
  // up once the refetch reflects the condition the RPC just recorded.
  await expect(page.getByText("Unit flagged damaged.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Skip for now — go to my work" }),
  ).toBeVisible();
});

// The two halves of the 2026-09-02 report, both of which lived only in
// OpeningSheet.tsx and neither of which any test touched: the sheet must
// refuse a unit that owes flashing BEFORE the tap, and it must print the
// server's refusal instead of the "saved on this device" toast when the
// server is the one that says no. Reverting either hunk left the whole suite
// green until these landed.

test("Flashing owed: Submit is refused on the sheet, with somewhere to go", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationDenied(page);
  // A unit started before the flashing rule existed — the owner's BLACK22
  // case. `opening_phases` answers `[]` from the fixture router, which is a
  // real answer: loaded, and nothing submitted.
  const o = opening(8, {
    status: "assigned",
    needs_flashing: true,
    work_started_at: "2026-08-20T09:00:00Z",
    confirmed: true,
  });
  await routeOpenings(page, [o]);

  const finishes: Json[] = [];
  await page.route("**/rest/v1/rpc/finish_unit", async (route) => {
    finishes.push(route.request().postDataJSON() as Json);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "evt-should-never-happen" }),
    });
  });

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);

  // Check stage: the dead button the owner tapped is gone, and what stands
  // in its place actually goes somewhere.
  await expect(
    page.getByRole("button", { name: "Flash this opening first" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Go to the flash run" }).first(),
  ).toHaveAttribute("href", `/projects/${str(o.project_id)}/flash-run`);

  // Capture stage: proof complete, and Submit still refuses — with the
  // reason, and the same way out at the button they actually tap.
  await page.getByRole("button", { name: "3. Capture" }).click();
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("after.png"));
  await page.getByRole("button", { name: "4", exact: true }).click();

  await expect(
    page
      .getByText("This unit still needs flashing before the install can be filed.")
      .first(),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Go to the flash run" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit install" })).toBeDisabled();

  // And nothing was sent — the point of saying it first.
  expect(finishes).toHaveLength(0);
});

test("Refused: the server's sentence reaches the sheet, not the queued toast", async ({
  page,
}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationDenied(page);
  // This phone's copy of the row says no flashing is owed. The server's
  // doesn't — a foreman flipped the flag while this installer was working.
  // That gap is the one the sheet can never close on its own, and it is the
  // whole reason the outbox hands a refusal back instead of swallowing it.
  const o = opening(9, {
    status: "assigned",
    needs_flashing: false,
    work_started_at: "2026-08-20T09:00:00Z",
    confirmed: true,
  });
  await routeOpenings(page, [o]);

  let calls = 0;
  await page.route("**/rest/v1/rpc/finish_unit", async (route) => {
    calls++;
    // Exactly what PostgREST returns for a RAISE EXCEPTION out of
    // finish_unit (20260811000000_opening_phases.sql).
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        code: "P0001",
        details: null,
        hint: null,
        message:
          "this opening needs flashing submitted before the install is filed",
      }),
    });
  });

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);
  await page.getByRole("button", { name: "3. Capture" }).click();
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles(pngFile("after.png"));
  await page.getByRole("button", { name: "4", exact: true }).click();
  await page.getByRole("button", { name: "Submit install" }).click();

  // The real sentence, on the screen, while the person is still standing
  // there — instead of "Install saved on this device" and a modal saying the
  // window is done.
  await expect(
    page
      .getByText(/needs flashing submitted before the install is filed/)
      .first(),
  ).toBeVisible();
  await expect(page.getByText(/saved on this device/)).toHaveCount(0);
  await expect(page.getByText("Nice — window done.")).toHaveCount(0);
  // And it stopped asking: one attempt, not eight over four minutes.
  expect(calls).toBe(1);
});

test("Install memo: Submit waits for the final audio chunk and includes the recorded memo", async ({page}) => {
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationDenied(page);
  const o = opening(1, { status: "assigned", needs_flashing: false, work_started_at: "2026-08-20T09:00:00Z", confirmed: true });
  await routeOpenings(page, [o]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>{}}]})}});
    Object.defineProperty(window, "OfflineAudioContext", {configurable:true,value:class {
      decodeAudioData() { return Promise.resolve({length:1600,duration:0.1,sampleRate:16000,numberOfChannels:1,getChannelData:()=>new Float32Array(1600)}); }
    }});
    class Recorder {
      static isTypeSupported(type: string) { return type === "audio/mp4"; }
      state="inactive"; mimeType="audio/mp4";
      ondataavailable?: (e: {data:Blob}) => void; onstop?: () => void;
      start() { this.state="recording"; }
      stop() {
        this.state="inactive";
        Reflect.set(window, "finishAudioChunk", () => {
          this.ondataavailable?.({data:new Blob(["last audio chunk"],{type:this.mimeType})}); this.onstop?.();
        });
      }
    }
    Object.defineProperty(window,"MediaRecorder",{configurable:true,value:Recorder});
  });
  const attachments: Json[] = [];
  await page.route("**/storage/v1/object/install-media/**", r => r.fulfill({status:200,contentType:"application/json",body:'{"Key":"fixture-audio"}'}));
  await page.route("**/rest/v1/rpc/finish_unit", r => r.fulfill({status:200,contentType:"application/json",body:'{"id":"evt-voice"}'}));
  await page.route("**/rest/v1/attachments**", async r => {
    if (r.request().method() === "POST") attachments.push(r.request().postDataJSON());
    await r.fulfill({status:200,contentType:"application/json",body:r.request().method() === "POST" ? '{"id":"attachment-voice"}' : "[]"});
  });
  await page.route("**/functions/v1/transcribe-install-memo", r => r.fulfill({status:200,contentType:"application/json",body:'{"ok":true}'}));
  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);
  await page.getByRole("button", {name:"3. Capture"}).click();
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles(pngFile("after.png"));
  await page.getByRole("button", {name:"4",exact:true}).click();
  await page.getByRole("button", {name:"● Record memo",exact:true}).click();
  await page.getByRole("button", {name:/Stop recording/}).click();
  await expect(page.getByRole("button", {name:"Submit install"})).toBeDisabled();
  await page.evaluate(() => Reflect.get(window,"finishAudioChunk")());
  await expect(page.locator("audio.audio-preview")).toBeVisible();
  await page.getByRole("button", {name:"Submit install"}).click();
  await expect.poll(() => attachments.some(a => a.kind === "voice_memo" && String(a.storage_path).endsWith(".mp4"))).toBe(true);
});

test("Install memo: with no signal the finished unit waits on this phone, then its photo and memo reach the server exactly once", async ({page}) => {
  // K0.6. The whole chain, in a dead zone: Submit → the install record on the
  // phone → relaunch → signal back → the RPC lands, the after photo and the
  // memo are handed to the outbox under ids decided at Submit → one
  // attachments row each, never two. The pill and /stuck tell the truth at
  // every step.
  await useSupabaseFixtures(page, { role: "installer" });
  await stubGeolocationDenied(page);
  const o = opening(1, { status: "assigned", needs_flashing: false, work_started_at: "2026-08-20T09:00:00Z", confirmed: true });
  await routeOpenings(page, [o]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>{}}]})}});
    Object.defineProperty(window, "OfflineAudioContext", {configurable:true,value:class {
      decodeAudioData() { return Promise.resolve({length:1600,duration:0.1,sampleRate:16000,numberOfChannels:1,getChannelData:()=>new Float32Array(1600)}); }
    }});
    class Recorder {
      static isTypeSupported(type: string) { return type === "audio/mp4"; }
      state="inactive"; mimeType="audio/mp4";
      ondataavailable?: (e: {data:Blob}) => void; onstop?: () => void;
      start() { this.state="recording"; }
      stop() {
        this.state="inactive";
        this.ondataavailable?.({data:new Blob(["last audio chunk"],{type:this.mimeType})}); this.onstop?.();
      }
    }
    Object.defineProperty(window,"MediaRecorder",{configurable:true,value:Recorder});
  });
  const signal = { down: false };
  let rpcCalls = 0;
  const attachments: Json[] = [];
  await page.route("**/storage/v1/object/install-media/**", r => signal.down ? r.abort("internetdisconnected") : r.fulfill({status:200,contentType:"application/json",body:'{"Key":"fixture"}'}));
  await page.route("**/rest/v1/rpc/finish_unit", r => {
    if (signal.down) return r.abort("internetdisconnected");
    rpcCalls++;
    return r.fulfill({status:200,contentType:"application/json",body:'{"id":"evt-offline"}'});
  });
  await page.route("**/rest/v1/attachments**", async r => {
    if (signal.down) return r.abort("internetdisconnected");
    if (r.request().method() === "POST") attachments.push(r.request().postDataJSON());
    await r.fulfill({status:200,contentType:"application/json",body:"[]"});
  });
  await page.route("**/functions/v1/transcribe-install-memo", r => r.fulfill({status:200,contentType:"application/json",body:'{"ok":true}'}));

  await page.goto(`/projects/${str(o.project_id)}/opening/${str(o.id)}`);
  await page.getByRole("button", {name:"3. Capture"}).click();
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles(pngFile("after.png"));
  await page.getByRole("button", {name:"4",exact:true}).click();
  await page.getByRole("button", {name:"● Record memo",exact:true}).click();
  await page.getByRole("button", {name:/Stop recording/}).click();
  await expect(page.locator("audio.audio-preview")).toBeVisible();

  // The dead zone begins at Submit.
  signal.down = true;
  await page.getByRole("button", {name:"Submit install"}).click();
  await expect(page.getByText(/saved on this device/).first()).toBeVisible();
  const pillText = page.locator(".sync-pill-text:visible").first();
  await expect(pillText).toContainText("1 install queued");
  await expect(pillText).not.toContainText("All synced");
  expect(attachments).toHaveLength(0);

  // Relaunch, still with no signal: the finished unit is listed as waiting,
  // with its age — it is not lost and it is not "synced".
  await page.goto("/stuck");
  await expect(page.getByRole("heading", {name:"Waiting to send"})).toBeVisible();
  await expect(page.getByText(/^Window .* finished$/)).toBeVisible();
  await expect(page.getByText("Saved on this phone", {exact:true})).toBeVisible();
  await expect(page.getByText("Queued just now")).toBeVisible();

  // Signal back: the RPC lands once, and the photo and memo each land once.
  signal.down = false;
  await page.getByRole("button", {name:"Send now"}).click();
  await expect.poll(() => attachments.length, {timeout: 60_000}).toBe(2);
  expect(rpcCalls).toBe(1);
  expect(attachments.map(a => a.kind).sort()).toEqual(["photo", "voice_memo"]);
  for (const a of attachments) {
    expect(a.client_id).toEqual(expect.any(String));
    expect(a.install_event_id).toBe("evt-offline");
  }
  expect(new Set(attachments.map(a => a.client_id)).size).toBe(2);
  await expect(pillText).toHaveText("All synced");
  await expect(page.getByText("Saved in Forge", {exact:true}).first()).toBeVisible();

  // Another relaunch finds nothing to send.
  await page.reload();
  await expect(pillText).toHaveText("All synced");
  expect(attachments).toHaveLength(2);
  expect(rpcCalls).toBe(1);
});
