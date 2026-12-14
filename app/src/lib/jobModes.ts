// Job modes — the pure rules behind "is this a data job or a lighter tracking
// job", and which hub tabs each one shows (standard-tracking-jobs slice 2).
//
// Kept free of React and Supabase so the tab/route decision can be unit-tested
// directly (jobModes.test.ts) rather than only through a heavy ProjectDetail
// render. ProjectDetail and the route guards read their answers from here, so a
// tracking job hides the same features whether you reach one by tapping a tab or
// by pasting a URL.

import type { JobMode } from "./types";

export type { JobMode } from "./types";

/** Every job that existed before this feature reads as data-only. */
export const DEFAULT_MODES: JobMode[] = ["data"];

const KNOWN: readonly JobMode[] = ["data", "tracking"] as const;

function isJobMode(v: unknown): v is JobMode {
  return v === "data" || v === "tracking";
}

/**
 * Any raw allowed_modes value → a clean, de-duplicated set of known modes.
 * Absent, empty, or all-unknown input reads as data-only, so a row written
 * before the migration (or a garbled one) degrades to today's behaviour rather
 * than to a job with no modes at all.
 */
export function normalizeModes(
  allowed: readonly string[] | null | undefined,
): JobMode[] {
  const set = new Set<JobMode>();
  for (const m of allowed ?? []) if (isJobMode(m)) set.add(m);
  const out = KNOWN.filter((m) => set.has(m)); // stable order: data, tracking
  return out.length > 0 ? [...out] : [...DEFAULT_MODES];
}

/** A subset of {data,tracking}, or null when the caller sent nothing usable —
 * the client-side mirror of set_project_modes's own validation, for the
 * create-job form. */
export function validateModes(
  modes: readonly string[] | null | undefined,
): JobMode[] | null {
  const set = new Set<JobMode>();
  for (const m of modes ?? []) if (isJobMode(m)) set.add(m);
  const out = KNOWN.filter((m) => set.has(m));
  return out.length > 0 ? [...out] : null;
}

/**
 * The modes a job has AFTER "Build this out" (standard-tracking-jobs slice 6) —
 * the client-side mirror of promote_project_to_data's union, the same way
 * validateModes mirrors set_project_modes. ADD 'data' to whatever the job
 * already allowed: a tracking-only job becomes data+tracking, a both-mode job is
 * unchanged, a data job is a no-op. 'data' is only ever ADDED, never removed, so
 * this can never yield a tracking-only set — the upgrade is one-way and has no
 * inverse. A garbled or empty input degrades to data-only, matching the SQL's
 * coalesce.
 */
export function promotedModes(
  allowed: readonly string[] | null | undefined,
): JobMode[] {
  const set = new Set<JobMode>(["data"]);
  for (const m of allowed ?? []) if (isJobMode(m)) set.add(m);
  return KNOWN.filter((m) => set.has(m)); // stable order: data, tracking
}

export function allowsData(allowed: readonly string[] | null | undefined): boolean {
  return normalizeModes(allowed).includes("data");
}

export function allowsTracking(
  allowed: readonly string[] | null | undefined,
): boolean {
  return normalizeModes(allowed).includes("tracking");
}

/**
 * A tracking-ONLY job: it allows tracking and NOT data. This is the one that
 * gets the lighter tab set and the route guards. A both-mode job still allows
 * data work, so it keeps the full data tabs.
 */
export function isTrackingOnly(
  allowed: readonly string[] | null | undefined,
): boolean {
  const m = normalizeModes(allowed);
  return m.includes("tracking") && !m.includes("data");
}

/**
 * The effective mode to record on a clock-in shift: a both-mode job uses the
 * worker's pick; a single-mode job uses its one mode silently; a job we can't
 * read a mode for (not in the list, or nothing declared) records nothing (null)
 * and lets the punch take its unchanged, mode-less path.
 *
 * Reads the RAW modes on purpose — an unknown job must stay null rather than
 * being coerced to data-only the way display code does — so the block never
 * invents a mode for a job it doesn't actually know.
 */
export function effectiveClockInMode(
  allowed: readonly string[] | null | undefined,
  picked: JobMode | null,
): JobMode | null {
  const set = new Set<JobMode>();
  for (const m of allowed ?? []) if (isJobMode(m)) set.add(m);
  const known = KNOWN.filter((m) => set.has(m));
  if (known.length >= 2) return picked; // both → the pick (may be null until chosen)
  if (known.length === 1) return known[0];
  return null;
}

/** Which catalog key labels a job's mode badge. */
export function modeBadgeKey(
  allowed: readonly string[] | null | undefined,
): "jobmode.badge.data" | "jobmode.badge.tracking" | "jobmode.badge.both" {
  const m = normalizeModes(allowed);
  if (m.includes("data") && m.includes("tracking")) return "jobmode.badge.both";
  if (m.includes("tracking")) return "jobmode.badge.tracking";
  return "jobmode.badge.data";
}

// ---------------------------------------------------------------------------
// Hub tabs
// ---------------------------------------------------------------------------

/** Every tab id the project hub can show. `map` and `model-studio` are
 * transient values a legacy ?tab= link carries before it is redirected; the
 * rest are real tabs. `specs` and `time` are the tracking-only additions. */
export type HubTabId =
  | "planner"
  | "units"
  | "custom-data"
  | "overview"
  | "warehouse"
  | "map"
  | "model-studio"
  | "maps-interactive"
  | "brain"
  | "dispatch"
  | "exceptions"
  | "photos"
  | "chat"
  | "logs"
  | "specs"
  | "time";

export interface HubTabOpts {
  trackingOnly: boolean;
  isLead: boolean;
  canPlan?: boolean;
  /** A tracking job shows Warehouse ONLY when it actually has material staged. */
  warehouseStaged: boolean;
}

/**
 * The ordered list of visible tab buttons for a job.
 *
 * A DATA (or both-mode) job's list is EXACTLY what it was before this feature —
 * overview, dispatch, logs, warehouse, chat, photos, maps-interactive,
 * exceptions, brain — so every existing job renders identically.
 *
 * A TRACKING-only job drops the data-heavy tabs (the map, Maps Interactive,
 * Model Studio's entry via brain, dispatch, exceptions) and shows the lighter
 * set: overview, plans & specs, the daily log, photos, chat, time — plus
 * warehouse only when the job actually has packages staged.
 */
export function hubTabsFor(opts: HubTabOpts): HubTabId[] {
  const { trackingOnly, isLead, warehouseStaged } = opts;
  // Units (the Unit Builder) sits beside Plan and is offered to the same
  // people: units are established there, then planned (Matt, 2026-11-20).
  const planning: HubTabId[] = opts.canPlan ? ["planner", "units"] : [];
  if (trackingOnly) {
    return [
      "overview",
      ...planning,
      "custom-data",
      "specs",
      "logs",
      "photos",
      "chat",
      "time",
      ...(warehouseStaged ? (["warehouse"] as HubTabId[]) : []),
    ];
  }
  return [
    "overview",
    ...planning,
    "custom-data",
    // Dispatch lost its tab button (owner's feature review, 2026-12-02:
    // scheduling happens elsewhere now). resolveHubTab still accepts it, so a
    // lead's bookmarked ?tab=dispatch opens, and Flash run, which is only
    // started from that board, goes quiet with it.
    "logs",
    "warehouse",
    "chat",
    "photos",
    // Maps Interactive lost its tab button too (2026-12-04): a new map is
    // coming on its own branch. resolveHubTab still accepts it, because the
    // Workday, the data pages and the unit review card link straight to a
    // unit on the map and those links must keep opening.
    ...(isLead ? (["exceptions"] as HubTabId[]) : []),
    "brain",
  ];
}

/**
 * Resolve a `?tab=` value to the tab actually shown. The single choke point for
 * both the tab buttons and the URL guards: a hidden or unknown tab falls back
 * to Overview, so a bookmarked ?tab=maps-interactive (or a lead-only tab a
 * non-lead opened) can never render a feature the job doesn't have.
 *
 * For a DATA job this reproduces the original acceptance list exactly, INCLUDING
 * the transient `map` / `model-studio` values that ProjectDetail's redirect
 * effect turns into real destinations. For a TRACKING job only its own lighter
 * set passes; everything else — the map, the studio, dispatch, the brain — lands
 * on Overview.
 */
export function resolveHubTab(
  tabParam: string | null | undefined,
  opts: HubTabOpts,
): HubTabId {
  const t = tabParam ?? "";
  if (opts.trackingOnly) {
    const visible = hubTabsFor(opts);
    return visible.includes(t as HubTabId) ? (t as HubTabId) : "overview";
  }
  const accept: string[] = [
    ...(opts.canPlan ? ["planner", "units"] : []),
    "custom-data",
    "warehouse",
    "map",
    "model-studio",
    "maps-interactive",
    "brain",
    "photos",
    "chat",
    "logs",
    ...(opts.isLead ? ["dispatch", "exceptions"] : []),
  ];
  return accept.includes(t) ? (t as HubTabId) : "overview";
}

/**
 * The tabs a data (or both-mode) job shows that a tracking-only job never does:
 * the data accept-list MINUS the tabs both kinds share. Rendering one of these
 * before the job's mode is known is the one-frame flash tabPendingModes closes.
 */
const DATA_ONLY_TABS: readonly string[] = [
  "map",
  "model-studio",
  "maps-interactive",
  "brain",
  "dispatch",
  "exceptions",
];

/**
 * On a cold deep-link the project row is briefly unknown, and isTrackingOnly
 * reads false for an unknown row (isTrackingOnly(undefined) === false) — so
 * resolveHubTab would accept a data-only ?tab= a tracking job never shows, and
 * its body would render for one frame before the mode loads and the redirect
 * effect strips the tab. While the row is still loading, a data-only ?tab= is
 * "pending": the hub holds its body until the mode is known, THEN resolves for
 * real. A shared tab (overview, photos, chat, specs, time, warehouse, logs) is
 * never pending — both kinds of job show it — so a data job's normal load, and
 * every warm-cache load, is untouched.
 */
export function tabPendingModes(
  tabParam: string | null | undefined,
  modesLoading: boolean,
): boolean {
  return modesLoading && DATA_ONLY_TABS.includes(tabParam ?? "");
}
