# Working in this repo

Window installation ops app — warehouse inventory, install capture, time clock,
training. React 19 + TypeScript + Vite 8 + Supabase, shipped as a PWA. Installers
use it on phones, in the field, often with bad signal.

Everything below is the stuff you cannot learn by reading the code. Read it first;
it will save you rediscovering the same things every session.

## Node 22 is required, not suggested

`.nvmrc` says 22 and it means it. On Node 20, **18 test files fail to load** —
`@supabase/realtime-js` needs a native `WebSocket`, which arrives in Node 22.
The failures look like broken code and are not.

```bash
nvm use 22
```

If tests fail at import time with "native WebSocket not found", this is why.

## Commands

All from `app/`:

```bash
npm run dev      # vite dev server on :5173
npm test         # vitest — ~2800 tests, ~7 seconds
npm run lint     # oxlint — 25 known warnings, treat any increase as a regression
npm run build    # tsc -b && vite build
npm run e2e      # playwright (needs `npx playwright install` first)
```

After anything lands on `master`, take a checkpoint — the owner's standing call
(2026-08-18):

```bash
scripts/checkpoint.sh   # one verified bundle in ~/Downloads/infinity-windows-checkpoints
```

It fast-forwards the local default branch first, then restores the bundle it
just wrote and refuses to call it good unless the restored tip matches the
server. The first one taken by hand quietly held the previous commit, because a
fetch moves the remote-tracking ref and leaves the local branch behind, and
cloning a bundle checks out the local one. `master` is protected on GitHub now
(PRs required, no force-push, no deletion, admins included), so the checkpoint
is the copy that covers what protection cannot: the machine, and this account.

The checkpoint covers the CODE. The DATABASE is copied by a separate nightly
workflow and put back by [`scripts/restore.md`](scripts/restore.md) — read
[`docs/backups.md`](docs/backups.md) before touching either.

`npm run build` typechecks `e2e/` too, so it fails when `@playwright/test` isn't
installed. To check only shipped code: `npx tsc --noEmit -p tsconfig.app.json`.

**The test suite runs in about seven seconds. Run it after every change.** It is
the reason edits here can be made confidently — use it rather than reasoning about
whether something broke.

## Supabase: one shared project, and a banner that shouts

There is exactly one project — `czprjcskmzzagdztqonm`. `cp .env.example .env` is
the whole setup; the anon key is already in there and is safe (row-level security
is what protects the data). Do not create your own project. Point the app
somewhere else and a red **"Wrong database"** banner appears, because work done
against the wrong database is invisible to everyone else.

## Signing in

Public signup is off and nearly every screen needs a login. There is one test
installer account; its password lives outside the repo:

```bash
cat ~/.config/infinity-windows/test-installer.env
```

If that file is missing, **do not ask anyone for a password** — regenerate it,
see [`docs/test-account.md`](docs/test-account.md).

## Things that will trip you up

**There are two `formatApiError` functions.** `lib/errors.ts` maps PostgREST
codes to plain English; `lib/install/errors.ts` unwraps nested `{error:…}` and
appends `[code]`. Everything under `install/` uses the install one, everything
else uses the other. Follow whichever the surrounding directory uses — don't
"fix" an import to the other module.

**Never render an error with `String(err)`.** `PostgrestError` extends `Error`,
so it stringifies to raw Postgres text and leaks internal constraint names to
installers; plain thrown payloads stringify to `[object Object]`. Always
`formatApiError(err)`.

**"Table doesn't exist yet" checks go through `lib/schemaErrors.ts`.** Features
here ship ahead of their migrations and guard their reads so screens degrade to
empty instead of crashing. That guard used to be hand-written in every api module
— seventeen copies that had quietly stopped agreeing about which Postgres error
codes count. Use `isMissingTable` / `isMissingColumn` / `isMissingFunction`; don't
write a new one inline.

**Column selects are explicit on purpose.** `profiles` holds `pin_hash`, which no
client role may read, so `select("*")` against it fails by design. Add columns to
the existing constants (`PROFILE_COLS`, `OPENING_SELECT`), never widen to `*`.

**Role gating goes through `useEffectiveRole()`.** It supports "view as role", so
an owner previewing *installer* sees the installer UI faithfully while every
mutation stays keyed to the real signed-in user. Use `effectiveRole` for what the
UI shows, `realRole` for anything about identity, and wait on `isLoading` in route
guards — a null role during load is "not known yet", not "no permissions".

**Every edge function must ask who is calling.** They all run on the service-role
key, which bypasses row security. A new function under `supabase/functions/`
must call `requireCaller` or `verifyCaller` from `_shared/auth.ts`, or be listed
in `_shared/SYSTEM_ACTORS.md` with the reason it acts for the system (a cron
target, a token-is-the-credential portal). `scripts/check-function-auth.sh`
enforces it in CI, in both directions.

**Anything that leaves in a crash report goes through one scrubber.** Error
monitoring is optional and ships off (no DSN, nothing is even downloaded), but
the moment it is on, every event and breadcrumb passes
`supabase/functions/_shared/scrub.ts` — shared by the app and the functions,
one implementation, tested. Never widen what it keeps without reading
[`docs/monitoring.md`](docs/monitoring.md), which lists what is dropped and why.
An edge function that catches its own errors must also REPORT them
(`reportCaughtError` from `_shared/sentry.ts`) — `withSentry` only ever sees a
throw that escapes the handler, and a caught one is invisible without it.

**`tsconfig` has `noUnusedLocals`.** Removing the last use of an import breaks the
build. Let `tsc` tell you which ones to drop.

**There are two front doors, and the classic one is frozen.** Since Release 1 of
the crew redesign (2026-09-23) a person is on the classic screens or the new
design (`useDesign()` — `profiles.ui_design` under the owner's master switch).
`RoleLanding` and `/my-schedule` fork on it; `bottomBarForRole` and
`menuForRole` take it. A new design screen is a new file beside the old one
(`pages/work/`, `components/work/`), never an edit of the classic screen, which
takes fixes only. The new screens' strings live in `lib/i18n/workCatalog.ts`
(and the settings card's in `designCatalog.ts`), registered into the catalog by
the lazy chunk that uses them — the entry chunk has no room for them — so a
component under `components/work/` imports that file for its side effect.
Under the paid-time rule an open shift no longer proves today's toolbox talk
is signed, so every RPC that starts a timer on a unit calls
`_unit_work_gate(uid)` right after its open-shift check (20261031000000), and
the one that starts Prep time (`custom_work_command`'s start with no unit)
calls `_prep_time_gate(uid)` there — the owner's answer of 2026-09-24. A new
one must too — `scripts/verify-new-front-door.mjs` pins both lists. On the
phone, `useWork.command` throws that one refusal to the tap and drops the
request (nothing to review); every other refusal stays queued for review.

**Every query-key root is registered in `lib/queryKeys.ts` with an offline flag.**
A test fails on an unregistered root. Registering means deciding whether the
phone keeps it.

**Forge AI field tools never confirm. The assistant does change the asker's OWN job
clock** (clock in once the toolbox talk is signed, breaks, clock-out after its injury
and hours questions; a foreman files the daily log first) — the owner's capability
map, 2026-12-05. For clock in and clock out the model only names the action and the
phone runs the clock's own path (`_shared/clockButtons.ts`,
`components/ask/ClockButtons.tsx`). A break whose kind was said, and the end of a
break, run in the Ask function as the caller before the reply is written
(`clockAction` in `ask/core.ts`, the only function file allowed to call
`start_break`/`end_break`), so the reply states the result. Starting work on a unit or
a Workday activity is `start_my_activity` (`_shared/planWork.ts`), the Workday's own
`custom_work_command` path. The older voice setup (the setup checklist, creating a
job, the classic unit and prep timers, crew records, releasing a unit) was removed on
2026-12-06; `save_field_unit` stays only to add a unit the plans missed. Never anyone
else's clock. Choices
are cards the person taps (`ai_field_resolve`); timing refuses on any clock
version change since the phone's pre-Send read or anything still queued on the
phone. A new field tool follows [`docs/ai-field-operations.md`](docs/ai-field-operations.md).
`profiles.active` is On site / Off today, not login access — gate on
`retired_at` / `access_revoked_at` (as `custom_work_internal` now does).

**A new migration or RPC is tried on the real database and rolled back before it
merges.** Twice one passed every local test and failed in production on a
constraint the fixture never had. Write a probe from
`scripts/dry-run-probes/TEMPLATE.sql` that CALLS the RPC as the roles that will,
on the sandbox job (`dry_run_sandbox_job()`, never a pinned code), then
`gh workflow run db-dry-run.yml` — [`docs/db-dry-run.md`](docs/db-dry-run.md).
The forced error at the end of the batch is what guarantees nothing is kept.

**Most of the laws above are checked on every pull request.** The exact ones by
`scripts/advisory-rules.sh`, which can go red; the rest by three prompts in
`.checks/`, which never can — [`docs/advisory-review.md`](docs/advisory-review.md).

## Maps Interactive (the 3D fit view)

The "Maps Interactive" project tab renders a tappable CSS-3D building — no
WebGL, no three.js — ported from a standalone prototype called window-viewer.

- `app/src/lib/fitview/fitviewRenderer.ts` is **vendored vanilla JS**
  (@ts-nocheck, excluded from oxlint). It is a mechanical port of the
  prototype's `index.html`; keep it diffable — fix bugs, don't React-ify.
  The host injects everything through a shim (toast, openOpening,
  onStatusChange, photos); callbacks it doesn't get render as absent UI,
  so with no shim the detail sheet is read-only.
- The builders take an optional `FitViewViewContext` (viewer id, managerView,
  QC-passed opening ids). With it, ids are DISPLAYED in the work-order dialect
  (`displayMarkCode`: "1A" → "1-1") and each window carries a `glow`
  (`glowFor`: red = assigned & waiting, yellow = installed & awaiting QC,
  green = QC passed, none = blue; installers only glow their own, foreman+
  see everyone's). MapsInteractive passes the context; **MapsTrace must
  not** — the tracer's stored dots are keyed by authored ids.
- `adapter.ts` is the real integration: plan outline + opening pins
  (via `nearestPointOnOutline`) + mark-spec inches → the renderer's job JSON
  in metres. Scale and wall height default (30 m long side / 3.6 m) unless the
  outline's `features.fitview` carries `{ longSideM, wallHeightM }` (`northDeg`,
  the tracer's true-north offset, lives beside them) —
  `scripts/seed-black22-fitview.mjs` writes that calibration for BLACK22 from
  the prototype's hand-traced model (safe by default: plan → --dry-run → --apply).
  Every writer of `features` merges instead of replacing — the Plan Model editor
  (`mergeOutlineFeatures`), trace submit (`mergeFitviewWrite`), the seed script
  (`mergeFitviewSeed`) — so keys one writer never heard of, calibration and
  `northDeg` included, survive every save; a new writer must merge the same way.
- Hardware vocabulary (OXXO panels, hinge sides, corner units) and how to read
  Strata paperwork: [`docs/window-vendor-conventions.md`](docs/window-vendor-conventions.md).
  The adapter's `inferHardware` must agree with it; change them together.
- The plan tracer (prototype `trace.html`) is also ported: `traceRenderer.ts`
  behind the foreman+ route `/projects/:id/trace-model` ("Trace 3D model" on
  the tab). It draws footprints over the real planset page (rendered via
  pdfjs), auto-seeds dots from extracted opening pins, and Submit merges the
  survey model into `features.fitview.model` — an existing outline row's
  `points` are never overwritten (they align the flat map's CAD view).
  A stored trace drawn over a DIFFERENT image of the sheet is re-registered
  onto the current render via a least-squares fit of its dots onto the
  extracted pins (`traceRegistration.ts`); "Auto-trace building" seeds the
  polygon from the saved outline; corner units are detected from spec text
  and get their legs derived from the dot's position (pane-boundary snapped).
- `fitview.css` is the prototype's CSS scoped under `.fitview-app` by native
  nesting; embed sizing overrides live in a marked block at the end. The
  original prototype lives outside this repo (a zip from Ben) — the fixture
  `fixtures/win-2423.json` is the piece worth keeping and is under test.

## Layout

- `app/src/pages/` — one file per screen; `install/` holds the job-site flows
  (dispatch board, opening sheet, plan map, planset upload)
- `app/src/lib/` — all logic and data access. `install/api.ts` is the big one.
  Pure logic is unit-tested and lives next to its `.test.ts`
- `app/src/components/` — shared UI; `ui/States.tsx` has the skeleton/empty states
- `supabase/migrations/` — schema. Also consolidated in `docs/prototype-migrations.sql`
- `vault/` — generated markdown mirror of *business data* from Supabase, for
  reading in Obsidian. Output, not source. Never hand-edit; `scripts/vault-sync.mjs`
  regenerates it and the DB stays the system of truth

## House style

Match the surrounding code. A few things that are consistent throughout and worth
keeping:

- **Comments explain why, not what** — the constraint, the incident, the migration
  that forces the shape. These are the most valuable lines in the repo; when you
  change code near one, check the comment is still true
- Plain-English UI copy — errors tell an installer what to do, not what the
  database returned
- Commit subjects are one plain sentence about the effect on a person, e.g.
  "Stop windows showing as being installed for days on end". Not conventional commits
- Degrade instead of crashing: a missing table or an offline phone should empty a
  screen, never white-screen it
- Every installer-floor page calls `useT()` — most of the crew reads Spanish more
  comfortably than English. `lib/i18n/installerFloor.test.ts` fails otherwise.

## Agent skills

### Issue tracker

Issues and specs live as local markdown under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical roles, default strings (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` at the repo root is the shared vocabulary — read it before exploring, and use its terms rather than synonyms. ADRs live in `docs/adr/`. See `docs/agents/domain.md`.

## Forge workflow program

For work on Today, crew tools, Scheduling or Travel, read
[the iPhone workflow spec](.scratch/forge-workflow/spec.md) and its numbered
implementation tickets. The owner's direction is iPhone-first web design with
optional computer layouts, using the [busybusy review](docs/busybusy-design-review.md).
Track completed slices separately from planned work; preserve concurrent installer
changes and the existing timekeeping/permission boundaries.

## Tell the crew what changed

Every crew-visible release must include plain-language English and Spanish
announcements with explicit role audiences. Add the published rows in a new
`app_release_notes` migration and their immutable IDs to
`app/src/lib/appUpdates.ts` (`INCLUDED_UPDATE_IDS`). Follow
[`docs/app-updates.md`](docs/app-updates.md). Never announce an unshipped feature,
copy internal commit messages, or expose supervisor-only changes to installers.
Infrastructure-only changes need no crew announcement.
